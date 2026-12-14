//! Envoltorio de escritorio (ADR-001): ventana, diálogos y ficheros. Nada de lógica de PDF.

mod state;

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard};

use serde_json::Value;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Emitter, Manager, State, WindowEvent};
use tauri_plugin_dialog::DialogExt;

use state::{AppState, FileError, FileErrorCode, FileInfo, RecentEntry};

type Shared<'a> = State<'a, Mutex<AppState>>;

fn lock<'a>(state: &'a Shared<'_>) -> MutexGuard<'a, AppState> {
    // Un pánico con el candado cogido no deja el estado a medias: cada cambio es atómico.
    state.lock().unwrap_or_else(|e| e.into_inner())
}

const PDF_EXTENSIONS: &[&str] = &["pdf"];

/// Diálogo de abrir (D-01): la ruta elegida queda permitida y pasa a recientes.
#[tauri::command]
async fn open_dialog(
    window: tauri::Window,
    state: Shared<'_>,
) -> Result<Option<FileInfo>, FileError> {
    let picked = window
        .dialog()
        .file()
        .set_parent(&window)
        .add_filter("PDF", PDF_EXTENSIONS)
        .blocking_pick_file();
    let Some(picked) = picked else {
        return Ok(None);
    };
    let path = picked
        .into_path()
        .map_err(|e| FileError::new(FileErrorCode::Other, e))?;
    lock(&state).choose_to_open(&path).map(Some)
}

/// Diálogo de guardar (D-01): la ruta elegida queda permitida para escribir.
#[tauri::command]
async fn save_dialog(
    window: tauri::Window,
    state: Shared<'_>,
    suggested_name: String,
) -> Result<Option<String>, FileError> {
    let path = match save_answer(std::env::var_os("PDEFINITIVE_SAVE_AS_DIR"), &suggested_name) {
        Some(path) => path,
        None => {
            let picked = window
                .dialog()
                .file()
                .set_parent(&window)
                .add_filter("PDF", PDF_EXTENSIONS)
                .set_file_name(suggested_name)
                .blocking_save_file();
            let Some(picked) = picked else {
                return Ok(None);
            };
            picked
                .into_path()
                .map_err(|e| FileError::new(FileErrorCode::Other, e))?
        }
    };
    let canonical = lock(&state).choose_to_save(&path)?;
    Ok(Some(canonical.to_string_lossy().into_owned()))
}

/// Gancho de pruebas de CA9 (spec 002), en D-03 como `PDEFINITIVE_DATA_DIR`: no puede llegar al
/// binario que se publique (antes de H5). Con `PDEFINITIVE_SAVE_AS_DIR`, «Guardar como» no abre el
/// diálogo y contesta como si el usuario aceptara el nombre propuesto en esa carpeta. La ruta sigue el
/// mismo camino que la del diálogo (D-01, `choose_to_save`). Solo el nombre: nunca otra carpeta.
fn save_answer(dir: Option<std::ffi::OsString>, suggested_name: &str) -> Option<PathBuf> {
    let name = Path::new(suggested_name).file_name()?;
    Some(PathBuf::from(dir?).join(name))
}

/// Lee un fichero permitido entero y lo devuelve en binario por el IPC (sin pasar por JSON). Una
/// ruta que el usuario no eligió falla sin leer nada.
#[tauri::command]
async fn read_file(path: String, state: Shared<'_>) -> Result<Response, FileError> {
    let canonical = lock(&state).check_read(Path::new(&path));
    read_checked(canonical).map(Response::new)
}

/// Lee solo si la ruta pasó la lista (D-01); si no, falla sin leer nada.
fn read_checked(canonical: Result<PathBuf, FileError>) -> Result<Vec<u8>, FileError> {
    let canonical = canonical?;
    std::fs::read(&canonical).map_err(|e| {
        let code = if e.kind() == std::io::ErrorKind::NotFound {
            FileErrorCode::NotFound
        } else {
            FileErrorCode::Other
        };
        FileError::new(code, format!("{}: {e}", canonical.display()))
    })
}

/// Tamaño y fecha de un fichero permitido, sin leerlo: tras una caída del motor, la interfaz los compara
/// con los del último guardado o apertura antes de volver a aplicar los cambios (spec 002, CA17).
#[tauri::command]
fn file_mark(path: String, state: Shared<'_>) -> Result<FileInfo, FileError> {
    let canonical = lock(&state).check_read(Path::new(&path));
    mark_checked(canonical)
}

/// La marca solo si la ruta pasó la lista (D-01).
fn mark_checked(canonical: Result<PathBuf, FileError>) -> Result<FileInfo, FileError> {
    state::file_info(&canonical?)
}

/// Abre un reciente sin diálogo. Si el fichero ya no existe, sale de la lista (`not_found`).
#[tauri::command]
fn open_recent(path: String, state: Shared<'_>) -> Result<FileInfo, FileError> {
    lock(&state).open_recent(&path)
}

#[tauri::command]
fn recent_files(state: Shared<'_>) -> Vec<RecentEntry> {
    lock(&state).recents().to_vec()
}

/// Identidad, páginas y posición de un reciente que ya existe. No añade rutas.
#[tauri::command]
fn update_recent(
    path: String,
    identity: Option<String>,
    page_count: Option<u32>,
    position: Option<Value>,
    state: Shared<'_>,
) {
    lock(&state).update_recent(&path, identity, page_count, position);
}

/// ¿Sigue existiendo el fichero de un reciente? (F-07: movido o copia). Solo rutas de recientes.
#[tauri::command]
fn recent_exists(path: String, state: Shared<'_>) -> Result<bool, FileError> {
    lock(&state).recent_exists(&path)
}

#[tauri::command]
fn forget_recent(path: String, state: Shared<'_>) {
    lock(&state).forget(&path);
}

#[tauri::command]
fn read_settings(state: Shared<'_>) -> Value {
    lock(&state).read_settings()
}

#[tauri::command]
fn save_settings(settings: Value, state: Shared<'_>) -> Result<(), FileError> {
    lock(&state).save_settings(&settings)
}

/// Por qué no se pudo guardar. La interfaz pone el texto (i18n) a partir del código.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
enum WriteErrorCode {
    /// El destino está marcado como de solo lectura.
    ReadOnly,
    /// Otro programa tiene el destino abierto y no deja sustituirlo.
    Locked,
    /// Sin permiso para escribir en la carpeta.
    PermissionDenied,
    /// La ruta no la eligió el usuario ni está en recientes (D-01).
    NotAllowed,
    /// Lo que quedó en el temporal no tiene el SHA-256 que mandó la interfaz (D-04).
    Integrity,
    /// No queda sitio en el disco (o se agotó la cuota).
    DiskFull,
    /// El fichero cambió fuera de la app desde que se abrió o se guardó: otro tamaño u otra fecha, o
    /// ya no está (spec 002, CA12). No se escribe nada.
    Changed,
    Other,
}

/// Tamaño y fecha de modificación (ms) de un fichero, tomados al abrirlo y tras cada guardado: Guardar
/// los compara antes de escribir (spec 002, CA12).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Mark {
    size: u64,
    modified: u64,
}

impl Mark {
    fn of(info: &FileInfo) -> Self {
        Self {
            size: info.size,
            modified: info.modified,
        }
    }

    /// La cabecera `x-mark`: `<tamaño>:<fecha en ms>`.
    fn parse(text: &str) -> Option<Self> {
        let (size, modified) = text.split_once(':')?;
        Some(Self {
            size: size.parse().ok()?,
            modified: modified.parse().ok()?,
        })
    }

    /// ¿Sigue el fichero como se abrió o se guardó? Si ya no está, no.
    fn matches(self, target: &Path) -> bool {
        state::file_info(target).is_ok_and(|info| Mark::of(&info) == self)
    }
}

#[derive(Debug, serde::Serialize)]
struct WriteError {
    code: WriteErrorCode,
    /// Detalle técnico para el registro, no para la interfaz.
    detail: String,
}

impl WriteError {
    fn new(code: WriteErrorCode, target: &Path, cause: impl std::fmt::Display) -> Self {
        Self {
            code,
            detail: format!("{}: {cause}", target.display()),
        }
    }
}

impl std::fmt::Display for WriteError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{:?}: {}", self.code, self.detail)
    }
}

/// Escribe los bytes del cuerpo en la ruta de la cabecera `x-path` (codificada como URI) de forma
/// atómica: temporal junto al destino, volcado a disco, releído y comparado con el SHA-256 de la
/// cabecera `x-sha256` (D-04), y renombrado (constitución §3). Una ruta que el usuario no eligió
/// falla sin crear ni tocar nada (D-01). Con la cabecera `x-mark` (Guardar), si el fichero ya no
/// tiene ese tamaño y esa fecha, da `changed` y no escribe (spec 002, CA12). Devuelve el fichero
/// escrito (su marca nueva), que pasa a ser el primero de recientes (Guardar como).
#[tauri::command]
async fn write_atomic(request: Request<'_>, state: Shared<'_>) -> Result<FileInfo, WriteError> {
    let other = |cause: &str| WriteError {
        code: WriteErrorCode::Other,
        detail: cause.into(),
    };
    let InvokeBody::Raw(data) = request.body() else {
        return Err(other("se esperaba un cuerpo binario"));
    };
    let path = request
        .headers()
        .get("x-path")
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| other("falta la cabecera x-path"))?;
    let path = percent_encoding::percent_decode_str(path)
        .decode_utf8()
        .map_err(|e| other(&e.to_string()))?;
    let sha256 = request
        .headers()
        .get("x-sha256")
        .and_then(|v| v.to_str().ok());
    let mark = match request.headers().get("x-mark") {
        None => None,
        Some(value) => Some(
            value
                .to_str()
                .ok()
                .and_then(Mark::parse)
                .ok_or_else(|| other("la cabecera x-mark no es <tamaño>:<fecha>"))?,
        ),
    };
    let target = lock(&state).check_write(Path::new(path.as_ref()));
    let info = write_checked(target, data, sha256, mark)?;
    lock(&state).saved(&info);
    Ok(info)
}

/// Escribe solo si la ruta pasó la lista (D-01); si no, falla sin tocar el disco. Sin un SHA-256
/// válido de los bytes (D-04), tampoco. Es la escritura de un PDF del usuario: lleva el gancho de
/// pausa (D-03) y devuelve el fichero tal como quedó.
fn write_checked(
    target: Result<PathBuf, FileError>,
    data: &[u8],
    sha256: Option<&str>,
    mark: Option<Mark>,
) -> Result<FileInfo, WriteError> {
    let target = target.map_err(|e| WriteError {
        code: WriteErrorCode::NotAllowed,
        detail: e.detail,
    })?;
    let expected = sha256.and_then(parse_sha256).ok_or_else(|| {
        WriteError::new(
            WriteErrorCode::Other,
            &target,
            "falta la cabecera x-sha256 o no es un SHA-256",
        )
    })?;
    write_atomically_with(
        &target,
        data,
        &expected,
        mark,
        &mut |file, data| file.write_all(data),
        &mut |_| {
            pause_if_asked("after-temp");
            Ok(())
        },
    )?;
    pause_if_asked("after-rename");
    // Ya escrito: si no se pudiera leer su fecha, la marca no coincidirá y el siguiente Guardar
    // avisará de que cambió, en vez de dar por fallido un guardado que sí se hizo.
    Ok(state::file_info(&target).unwrap_or_else(|_| FileInfo {
        path: target.to_string_lossy().into_owned(),
        name: target
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default(),
        folder: target
            .parent()
            .map(|p| p.to_string_lossy().into_owned())
            .unwrap_or_default(),
        size: data.len() as u64,
        modified: 0,
    }))
}

/// Gancho de pruebas de CA12 (spec 002), en D-03 como `PDEFINITIVE_DATA_DIR`: no puede llegar al
/// binario que se publique (antes de H5). Con `PDEFINITIVE_SAVE_PAUSE=after-temp` o `after-rename`,
/// guardar un PDF se queda parado en ese paso para que la comprobación mate la app ahí.
fn pause_if_asked(step: &str) {
    if std::env::var("PDEFINITIVE_SAVE_PAUSE").is_ok_and(|v| v == step) {
        loop {
            std::thread::sleep(std::time::Duration::from_secs(3600));
        }
    }
}

/// Escritura atómica de lo que escribe la propia app (ajustes, recientes): el hash es el de los
/// mismos bytes, y la relectura comprueba que llegaron enteros al disco.
pub(crate) fn write_atomically(target: &Path, data: &[u8]) -> Result<(), WriteError> {
    write_atomically_with(
        target,
        data,
        &sha256(data),
        None,
        &mut |file, data| file.write_all(data),
        &mut |_| Ok(()),
    )
}

/// ¿Es un temporal de guardar (`.<nombre>.pdefinitive-<16 cifras hex>.tmp`)? Solo esos se borran.
fn is_save_temp(name: &str) -> bool {
    let Some(rest) = name.strip_prefix('.').and_then(|n| n.strip_suffix(".tmp")) else {
        return false;
    };
    let Some((base, random)) = rest.rsplit_once(".pdefinitive-") else {
        return false;
    };
    !base.is_empty()
        && random.len() == 16
        && random
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// Borra de la carpeta los temporales de un guardado que no terminó (la app se cerró o murió a mitad)
/// y nada más: solo ficheros con el patrón de `is_save_temp`. Devuelve cuántos borró.
fn remove_save_temps(folder: &Path) -> usize {
    let Ok(entries) = std::fs::read_dir(folder) else {
        return 0;
    };
    entries
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_file()))
        .filter(|e| e.file_name().to_str().is_some_and(is_save_temp))
        .filter(|e| std::fs::remove_file(e.path()).is_ok())
        .count()
}

/// Al arrancar: los temporales que quedaron en las carpetas de los recientes.
fn clean_recent_folders(state: &AppState) -> usize {
    let mut folders: Vec<&Path> = state
        .recents()
        .iter()
        .filter_map(|e| Path::new(&e.key).parent())
        .collect();
    folders.sort();
    folders.dedup();
    folders.into_iter().map(remove_save_temps).sum()
}

/// Sufijo aleatorio del temporal, sin dependencias: `RandomState` toma claves nuevas del sistema.
fn random_suffix() -> String {
    use std::hash::{BuildHasher, Hasher};
    let mut hasher = std::collections::hash_map::RandomState::new().build_hasher();
    hasher.write_u32(std::process::id());
    if let Ok(now) = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH) {
        hasher.write_u128(now.as_nanos());
    }
    format!("{:016x}", hasher.finish())
}

/// ¿Falló por falta de sitio? Por su tipo o por el código del sistema: Windows 112 (ERROR_DISK_FULL)
/// y 39 (ERROR_HANDLE_DISK_FULL); Linux y macOS 28 (ENOSPC).
fn disk_full(e: &std::io::Error) -> bool {
    let codes: &[i32] = if cfg!(windows) { &[39, 112] } else { &[28] };
    matches!(
        e.kind(),
        std::io::ErrorKind::StorageFull | std::io::ErrorKind::QuotaExceeded
    ) || e.raw_os_error().is_some_and(|c| codes.contains(&c))
}

/// Un guardado cada vez: la limpieza de temporales de uno no puede borrar el de otro a medias.
static WRITING: Mutex<()> = Mutex::new(());

/// SHA-256 de unos bytes (D-04).
fn sha256(data: &[u8]) -> [u8; 32] {
    use sha2::{Digest, Sha256};
    let mut out = [0u8; 32];
    out.copy_from_slice(&Sha256::digest(data));
    out
}

/// Un SHA-256 en hexadecimal (64 caracteres), como lo manda la interfaz.
fn parse_sha256(hex: &str) -> Option<[u8; 32]> {
    if hex.len() != 64 {
        return None;
    }
    let mut out = [0u8; 32];
    for (i, byte) in out.iter_mut().enumerate() {
        *byte = u8::from_str_radix(hex.get(2 * i..2 * i + 2)?, 16).ok()?;
    }
    Some(out)
}

/// La escritura atómica. Con `mark`, el destino tiene que seguir con ese tamaño y esa fecha antes de
/// escribir y antes de renombrar; si no, `changed`. Antes de escribir, borra los temporales que dejó
/// en la carpeta un guardado a medias. `fill` escribe los bytes en el temporal y `before_rename`
/// recibe el temporal ya escrito y volcado a disco, antes de releerlo: los tests simulan con ellos
/// un disco que se llena o un fallo justo antes de sustituir el original, y el gancho de pausa (D-03)
/// para ahí. Con cualquier error, el temporal se borra y el destino queda como estaba.
fn write_atomically_with(
    target: &Path,
    data: &[u8],
    expected: &[u8; 32],
    mark: Option<Mark>,
    fill: &mut dyn FnMut(&mut std::fs::File, &[u8]) -> std::io::Result<()>,
    before_rename: &mut dyn FnMut(&Path) -> std::io::Result<()>,
) -> Result<(), WriteError> {
    use WriteErrorCode::*;
    let _writing = WRITING.lock().unwrap_or_else(|e| e.into_inner());
    let changed = || {
        WriteError::new(
            Changed,
            target,
            "el fichero cambió fuera de la app desde que se abrió o se guardó",
        )
    };
    if mark.is_some_and(|m| !m.matches(target)) {
        return Err(changed());
    }
    // En Linux y macOS, renombrar sustituye aunque el destino sea de solo lectura: se comprueba
    // antes, para que el resultado sea el mismo en todas las plataformas.
    if let Ok(meta) = std::fs::metadata(target) {
        if meta.permissions().readonly() {
            return Err(WriteError::new(
                ReadOnly,
                target,
                "el fichero es de solo lectura",
            ));
        }
    }
    let folder = target
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    let name = target
        .file_name()
        .ok_or_else(|| WriteError::new(Other, target, "ruta sin nombre de fichero"))?;
    remove_save_temps(folder);
    let mut temp_name = std::ffi::OsString::from(".");
    temp_name.push(name);
    temp_name.push(format!(".pdefinitive-{}.tmp", random_suffix()));
    let temp: PathBuf = folder.join(temp_name);

    let mut created = false;
    let written = (|| {
        // create_new: nunca se escribe ni se borra un fichero que no creó este guardado.
        let mut file = std::fs::File::create_new(&temp)?;
        created = true;
        fill(&mut file, data)?;
        file.sync_all()?;
        drop(file);
        before_rename(&temp)
    })();
    let result = match written {
        Err(e) => {
            let code = if disk_full(&e) {
                DiskFull
            } else if e.kind() == std::io::ErrorKind::PermissionDenied {
                PermissionDenied
            } else {
                Other
            };
            Err(WriteError::new(code, target, e))
        }
        // D-04: lo que quedó en disco, releído, tiene que ser lo que mandó la interfaz.
        Ok(()) => match std::fs::read(&temp) {
            Err(e) => Err(WriteError::new(Other, target, e)),
            Ok(on_disk) if sha256(&on_disk) != *expected => Err(WriteError::new(
                Integrity,
                target,
                "el temporal no tiene el SHA-256 de los bytes que se mandaron",
            )),
            // Otra app pudo escribirlo mientras: se mira otra vez justo antes de sustituirlo.
            Ok(_) if mark.is_some_and(|m| !m.matches(target)) => Err(changed()),
            Ok(_) => std::fs::rename(&temp, target)
                .map_err(|e| WriteError::new(if in_use(&e) { Locked } else { Other }, target, e)),
        },
    };
    if result.is_err() && created {
        let _ = std::fs::remove_file(&temp);
    }
    result
}

/// ¿Falló el renombrado porque otro programa tiene el destino abierto? En Windows: violación de
/// uso compartido (32), de bloqueo (33) o acceso denegado (5) sobre un destino que no es de solo
/// lectura (ya comprobado antes). En Linux y macOS no hay bloqueos obligatorios.
fn in_use(e: &std::io::Error) -> bool {
    cfg!(windows) && matches!(e.raw_os_error(), Some(5 | 32 | 33))
}

/// El PDF de la línea de órdenes: el primer argumento, tras el programa, que no es una opción.
fn file_argument(args: impl IntoIterator<Item = String>) -> Option<String> {
    args.into_iter().skip(1).find(|a| !a.starts_with('-'))
}

/// El fichero de arranque, ya registrado como elegido al lanzar la app (o por qué no se pudo).
struct Startup(Option<Result<FileInfo, FileError>>);

/// El PDF con que se lanzó la app («Abrir con» en Windows y Linux).
#[tauri::command]
fn startup_file(startup: State<'_, Startup>) -> Result<Option<FileInfo>, FileError> {
    startup.0.clone().transpose()
}

/// Ficheros que llegan soltados o desde otra instancia, para que la interfaz los abra.
#[derive(Clone, serde::Serialize)]
struct OpenRequest {
    files: Vec<FileInfo>,
    /// Nombres de lo que no se pudo registrar (una carpeta, un fichero que ya no está).
    failed: Vec<String>,
}

/// Registra como elegidas las rutas que llegan (soltar, instancia única) y avisa a la interfaz.
fn request_open(app: &AppHandle, paths: impl IntoIterator<Item = PathBuf>) {
    let state = app.state::<Mutex<AppState>>();
    let mut request = OpenRequest {
        files: Vec::new(),
        failed: Vec::new(),
    };
    for path in paths {
        match lock(&state).choose_to_open(&path) {
            Ok(info) => request.files.push(info),
            Err(_) => request.failed.push(
                path.file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .unwrap_or_else(|| path.to_string_lossy().into_owned()),
            ),
        }
    }
    if !request.files.is_empty() || !request.failed.is_empty() {
        let _ = app.emit("open-request", request);
    }
}

/// Plazo para que la interfaz guarde la posición al cerrar la ventana antes de cerrarla igualmente.
const CLOSE_GRACE: std::time::Duration = std::time::Duration::from_millis(1500);

/// Cierres de la ventana pedidos, numerados. Pasado el plazo, un cierre se hace aunque la interfaz no
/// conteste, salvo que lo haya retenido para preguntar por los cambios sin guardar (spec 002, F-11).
#[derive(Default)]
struct CloseRequests {
    requested: AtomicU64,
    held: AtomicU64,
}

impl CloseRequests {
    /// Un cierre nuevo: su número.
    fn request(&self) -> u64 {
        self.requested.fetch_add(1, Ordering::SeqCst) + 1
    }

    /// La interfaz retiene el último cierre pedido: no se cierra al acabar el plazo.
    fn hold(&self) {
        self.held
            .store(self.requested.load(Ordering::SeqCst), Ordering::SeqCst);
    }

    /// Al acabar el plazo de `request`: se cierra si sigue siendo el último y nadie lo retuvo.
    fn expires(&self, request: u64) -> bool {
        self.requested.load(Ordering::SeqCst) == request
            && self.held.load(Ordering::SeqCst) != request
    }
}

static CLOSES: CloseRequests = CloseRequests {
    requested: AtomicU64::new(0),
    held: AtomicU64::new(0),
};

/// La interfaz ya guardó lo pendiente: la ventana se cierra.
#[tauri::command]
fn close_window(window: tauri::Window) {
    let _ = window.destroy();
}

/// La interfaz pregunta por los cambios sin guardar antes de cerrar: el cierre en curso no se hace
/// solo al acabar el plazo. Si se cancela, la ventana sigue abierta.
#[tauri::command]
fn hold_close() {
    CLOSES.hold();
}

/// Enlaces externos (spec, F-03): solo `http`, `https` y `mailto`, con las mismas reglas que
/// `externalUrl` de la interfaz (src/platform/external.ts), que ya los normaliza. Se vuelve a
/// comprobar aquí: esta orden es lo único que llega al navegador del sistema.
fn openable_url(url: &str) -> Option<&str> {
    let unsafe_char = |c: char| {
        let c = c as u32;
        c <= 0x20 || (0x7f..=0xa0).contains(&c) || c == 0x2028 || c == 0x2029 || c == 0xfffd
    };
    if url.is_empty() || url.chars().any(unsafe_char) {
        return None;
    }
    let lower = url.to_ascii_lowercase();
    let rest = ["https://", "http://", "mailto:"]
        .iter()
        .find_map(|scheme| lower.strip_prefix(scheme))?;
    // Con algo detrás del esquema: el host en http y https, la dirección en mailto.
    let first = rest.chars().next()?;
    if lower.starts_with("http") && matches!(first, '/' | '?' | '#' | '\\') {
        return None;
    }
    Some(url)
}

/// Abre en el navegador del sistema un enlace que la interfaz ya confirmó con el usuario. La app no
/// hace la petición (RNF-04).
#[tauri::command]
fn open_external(url: String) -> Result<(), String> {
    let url = openable_url(&url).ok_or_else(|| "Enlace no admitido.".to_string())?;
    tauri_plugin_opener::open_url(url, None::<&str>).map_err(|e| e.to_string())
}

/// Carpeta de datos (ADR-004): la de la app que da Tauri. `PDEFINITIVE_DATA_DIR` la cambia, para que
/// las comprobaciones de escritorio no toquen la del usuario.
fn data_dir(app: &AppHandle) -> PathBuf {
    std::env::var_os("PDEFINITIVE_DATA_DIR")
        .map(PathBuf::from)
        .or_else(|| app.path().app_data_dir().ok())
        .unwrap_or_else(|| PathBuf::from("."))
}

/// El pellizco del touchpad en WebView2 (spec 001, CA4, F-02). wry pone `IsPinchZoomEnabled` igual que
/// `zoomHotkeysEnabled`, que Tauri deja en false: así WebView2 descarta el pellizco del touchpad y la
/// página no recibe nada. Activado, llega a la página como Ctrl+rueda y el visor hace su zum, sin el de
/// WebView2 (la interfaz cancela esa rueda). `IsZoomControlEnabled` (zum de WebView2 con Ctrl+rueda
/// y Ctrl+más/menos) sigue desactivado: `zoomHotkeysEnabled` en macOS y Linux inyectaría un zum de
/// toda la página.
#[cfg(windows)]
fn enable_pinch(window: &tauri::WebviewWindow) {
    use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings5;
    use windows_core::Interface;
    let _ = window.with_webview(|webview| unsafe {
        let settings = webview
            .controller()
            .CoreWebView2()
            .and_then(|core| core.Settings())
            .and_then(|settings| settings.cast::<ICoreWebView2Settings5>());
        if let Ok(settings) = settings {
            let _ = settings.SetIsPinchZoomEnabled(true);
        }
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // La primera: un segundo lanzamiento pasa su argumento a esta instancia y termina (CA2).
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            if let Some(file) = file_argument(args) {
                request_open(app, [Path::new(&cwd).join(file)]);
            }
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let mut state = AppState::load(data_dir(app.handle()));
            // Temporales de un guardado que no terminó (la app se cerró o murió a mitad).
            clean_recent_folders(&state);
            let startup =
                file_argument(std::env::args_os().map(|a| a.to_string_lossy().into_owned()))
                    .map(|file| state.choose_to_open(Path::new(&file)));
            app.manage(Mutex::new(state));
            app.manage(Startup(startup));
            #[cfg(windows)]
            if let Some(window) = app.get_webview_window("main") {
                enable_pinch(&window);
            }
            Ok(())
        })
        .on_window_event(|window, event| match event {
            WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) => {
                request_open(window.app_handle(), paths.clone());
            }
            WindowEvent::CloseRequested { api, .. } => {
                // La interfaz guarda la posición (F-07) y llama a `close_window`; si no responde a
                // tiempo, la ventana se cierra igual, salvo que retenga el cierre para preguntar por
                // los cambios sin guardar (`hold_close`, spec 002).
                api.prevent_close();
                let request = CLOSES.request();
                let _ = window.emit("app-closing", ());
                let window = window.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(CLOSE_GRACE);
                    if CLOSES.expires(request) {
                        let _ = window.destroy();
                    }
                });
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            open_dialog,
            save_dialog,
            read_file,
            file_mark,
            write_atomic,
            startup_file,
            open_recent,
            recent_files,
            update_recent,
            recent_exists,
            forget_recent,
            read_settings,
            save_settings,
            close_window,
            hold_close,
            open_external
        ])
        .run(tauri::generate_context!())
        .expect("error al arrancar Pdefinitive");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_close_not_held_ends_with_the_grace_and_a_held_one_does_not() {
        let closes = CloseRequests::default();
        let first = closes.request();
        assert!(
            closes.expires(first),
            "sin respuesta de la interfaz, se cierra"
        );
        let second = closes.request();
        closes.hold();
        assert!(!closes.expires(second), "retenido mientras pregunta");
        // Cancelar no cierra; un cierre nuevo vuelve a tener su plazo hasta que se retenga.
        let third = closes.request();
        assert!(closes.expires(third));
        assert!(
            !closes.expires(second),
            "el plazo de un cierre anterior no cierra uno nuevo retenido"
        );
    }

    #[test]
    fn open_external_accepts_only_http_https_and_mailto() {
        for ok in [
            "https://example.org/ruta?x=1",
            "http://example.org/",
            "HTTPS://example.org/",
            "mailto:alguien@example.org",
        ] {
            assert_eq!(openable_url(ok), Some(ok), "{ok}");
        }
        for bad in [
            "file:///C:/Windows/win.ini",
            "FILE:///etc/passwd",
            "ms-msdt:/id PCWDiagnostic",
            "ms-settings:privacy",
            "javascript:alert(1)",
            "JavaScript:alert(1)",
            " javascript:alert(1)",
            "java\tscript:alert(1)",
            "data:text/html,x",
            "pdefinitive-prueba:abc",
            "vbscript:msgbox(1)",
            "ftp://example.org",
            "https://exa mple.org",
            "https://example.org/\nmal",
            "ht\ttps://example.org",
            "https://",
            "https:///sin-host",
            "mailto:",
            "//example.org",
            "",
        ] {
            assert_eq!(openable_url(bad), None, "{bad:?}");
        }
    }

    const ORIGINAL: &[u8] = b"%PDF-1.7 original \x00\xff bytes";

    /// Carpeta temporal propia de cada test, con un `document á.pdf` que contiene ORIGINAL.
    fn setup(test: &str) -> (PathBuf, PathBuf) {
        let folder =
            std::env::temp_dir().join(format!("pdefinitive-{}-{test}", std::process::id()));
        let _ = std::fs::remove_dir_all(&folder);
        std::fs::create_dir_all(&folder).unwrap();
        let target = folder.join("document á.pdf");
        std::fs::write(&target, ORIGINAL).unwrap();
        (folder, target)
    }

    #[test]
    fn the_save_as_hook_answers_a_new_file_in_its_folder_chosen_like_the_dialog() {
        let (folder, _) = setup("save-as-hook");
        let chosen = folder.join("elegida");
        std::fs::create_dir_all(&chosen).unwrap();
        // Sin la variable, no hay respuesta: se abre el diálogo real.
        assert_eq!(save_answer(None, "a.pdf"), None);
        // Con ella, el nombre propuesto en esa carpeta; solo el nombre, nunca otra carpeta.
        let dir = Some(chosen.clone().into_os_string());
        assert_eq!(
            save_answer(dir.clone(), "a.pdf"),
            Some(chosen.join("a.pdf"))
        );
        assert_eq!(
            save_answer(dir.clone(), r"..\..\fuera.pdf"),
            Some(chosen.join("fuera.pdf"))
        );
        assert_eq!(save_answer(dir.clone(), ""), None);

        // La respuesta pasa por D-01 como la del diálogo: antes no se puede escribir; después de
        // elegirla, se escribe el fichero nuevo, y solo ese.
        let mut state = AppState::load(folder.join("data"));
        let target = save_answer(dir, "nuevo á.pdf").unwrap();
        assert!(!target.exists());
        assert_eq!(
            write_checked(state.check_write(&target), b"new", Some(&hex(b"new")), None)
                .unwrap_err()
                .code,
            WriteErrorCode::NotAllowed
        );
        let canonical = state.choose_to_save(&target).unwrap();
        write_checked(
            state.check_write(&canonical),
            b"new",
            Some(&hex(b"new")),
            None,
        )
        .unwrap();
        assert_eq!(std::fs::read(&target).unwrap(), b"new");
        assert_eq!(listing(&chosen), vec!["nuevo á.pdf".to_string()]);
        let _ = std::fs::remove_dir_all(&folder);
    }

    fn listing(folder: &Path) -> Vec<String> {
        let mut names: Vec<String> = std::fs::read_dir(folder)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    fn clear_read_only(path: &Path) {
        let mut permissions = std::fs::metadata(path).unwrap().permissions();
        #[allow(clippy::permissions_set_readonly_false)]
        permissions.set_readonly(false);
        std::fs::set_permissions(path, permissions).unwrap();
    }

    /// CA17 y CA22: el camino de `write_atomic` y `read_file`, sin el IPC.
    #[test]
    fn writing_and_reading_need_a_path_the_user_chose() {
        let (folder, target) = setup("allowed");
        let mut state = AppState::load(folder.join("data"));
        let not_chosen = folder.join("not chosen.pdf");

        // Una ruta que el usuario no eligió: falla sin crear ni tocar el fichero, y sin leer nada.
        let error = write_checked(
            state.check_write(&not_chosen),
            b"new",
            Some(&hex(b"new")),
            None,
        )
        .unwrap_err();
        assert_eq!(error.code, WriteErrorCode::NotAllowed);
        assert!(!not_chosen.exists());
        let error = write_checked(state.check_write(&target), b"new", Some(&hex(b"new")), None)
            .unwrap_err();
        assert_eq!(error.code, WriteErrorCode::NotAllowed);
        assert_eq!(std::fs::read(&target).unwrap(), ORIGINAL);
        let error = read_checked(state.check_read(&target)).unwrap_err();
        assert_eq!(error.code, FileErrorCode::NotAllowed);
        // La marca (tamaño y fecha, para CA17) tampoco se da de una ruta no elegida.
        assert_eq!(
            mark_checked(state.check_read(&target)).unwrap_err().code,
            FileErrorCode::NotAllowed
        );
        assert!(serde_json::to_string(&error)
            .unwrap()
            .contains(r#""code":"not_allowed""#));

        // La misma ruta, abierta como por argumento: se lee y se escribe.
        state.choose_to_open(&target).unwrap();
        assert_eq!(read_checked(state.check_read(&target)).unwrap(), ORIGINAL);
        let mark = mark_checked(state.check_read(&target)).unwrap();
        assert_eq!(mark.size, ORIGINAL.len() as u64);
        assert!(mark.modified > 0);
        write_checked(state.check_write(&target), b"new", Some(&hex(b"new")), None).unwrap();
        assert_eq!(std::fs::read(&target).unwrap(), b"new");

        // Tras reiniciar, la de recientes se sigue leyendo; la otra, no.
        let state = AppState::load(folder.join("data"));
        assert_eq!(read_checked(state.check_read(&target)).unwrap(), b"new");
        assert_eq!(
            write_checked(state.check_write(&not_chosen), b"x", Some(&hex(b"x")), None)
                .unwrap_err()
                .code,
            WriteErrorCode::NotAllowed
        );
        std::fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn the_file_argument_is_the_first_one_that_is_not_an_option() {
        let args = |a: &[&str]| a.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert_eq!(file_argument(args(&["app"])), None);
        assert_eq!(
            file_argument(args(&["app", "--flag", "a.pdf", "b.pdf"])).as_deref(),
            Some("a.pdf")
        );
    }

    fn hex(data: &[u8]) -> String {
        sha256(data).iter().map(|b| format!("{b:02x}")).collect()
    }

    #[test]
    fn a_hash_that_does_not_match_leaves_the_target_intact_and_no_temp_file() {
        // D-04 (CA18): la interfaz mandó el SHA-256 de otros bytes.
        let (folder, target) = setup("hash-header");
        let mut state = AppState::load(folder.join("data"));
        state.choose_to_open(&target).unwrap();
        let error = write_checked(
            state.check_write(&target),
            b"new",
            Some(&hex(b"other")),
            None,
        )
        .unwrap_err();
        assert_eq!(error.code, WriteErrorCode::Integrity, "{error}");
        assert!(serde_json::to_string(&error)
            .unwrap()
            .contains(r#""code":"integrity""#));
        assert_eq!(std::fs::read(&target).unwrap(), ORIGINAL, "destino intacto");
        let files = || -> Vec<String> {
            listing(&folder)
                .into_iter()
                .filter(|n| n != "data")
                .collect()
        };
        assert_eq!(files(), ["document á.pdf"], "sin temporal");
        // Sin cabecera, o con una que no es un SHA-256: no se escribe nada.
        for bad in [None, Some("abc"), Some(&"zz".repeat(32)[..])] {
            let error = write_checked(state.check_write(&target), b"new", bad, None).unwrap_err();
            assert_eq!(error.code, WriteErrorCode::Other, "{error}");
        }
        assert_eq!(std::fs::read(&target).unwrap(), ORIGINAL);
        assert_eq!(files(), ["document á.pdf"]);
        std::fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn a_temp_file_spoilt_on_disk_is_deleted_and_the_target_left_intact() {
        // D-04 (CA18): el hash era el bueno, pero lo que quedó en el temporal no.
        let (folder, target) = setup("spoilt-temp");
        let error = write_atomically_with(
            &target,
            b"new content",
            &sha256(b"new content"),
            None,
            &mut fill_all,
            &mut |temp| std::fs::write(temp, b"new c0ntent"),
        )
        .unwrap_err();
        assert_eq!(error.code, WriteErrorCode::Integrity, "{error}");
        assert_eq!(std::fs::read(&target).unwrap(), ORIGINAL, "destino intacto");
        assert_eq!(listing(&folder), ["document á.pdf"], "sin temporal");
        std::fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn atomic_write_replaces_and_leaves_no_temp_files() {
        let (folder, target) = setup("replaces");
        write_atomically(&target, b"new").unwrap();
        assert_eq!(std::fs::read(&target).unwrap(), b"new");
        assert_eq!(listing(&folder), ["document á.pdf"]);
        std::fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn failure_between_temp_and_rename_leaves_original_intact() {
        let (folder, target) = setup("failure");
        let mut temp_seen = None;
        let result = write_atomically_with(
            &target,
            b"new content",
            &sha256(b"new content"),
            None,
            &mut fill_all,
            &mut |temp| {
                // El fallo llega con el temporal ya escrito y volcado a disco.
                temp_seen = Some(std::fs::read(temp).unwrap());
                Err(std::io::Error::other("fallo simulado antes de renombrar"))
            },
        );
        assert_eq!(temp_seen.as_deref(), Some(&b"new content"[..]));
        let error = result.unwrap_err();
        assert_eq!(error.code, WriteErrorCode::Other);
        assert!(error.detail.contains("fallo simulado"), "{error}");
        assert_eq!(
            std::fs::read(&target).unwrap(),
            ORIGINAL,
            "original byte a byte"
        );
        assert_eq!(
            listing(&folder),
            ["document á.pdf"],
            "sin temporales huérfanos"
        );
        std::fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn read_only_target_clear_error_and_original_intact() {
        let (folder, target) = setup("read-only");
        let mut permissions = std::fs::metadata(&target).unwrap().permissions();
        permissions.set_readonly(true);
        std::fs::set_permissions(&target, permissions).unwrap();

        let error = write_atomically(&target, b"new").unwrap_err();
        assert_eq!(error.code, WriteErrorCode::ReadOnly);
        assert!(
            error.detail.contains("document á.pdf") && error.detail.contains("solo lectura"),
            "{error}"
        );
        assert_eq!(std::fs::read(&target).unwrap(), ORIGINAL);
        assert_eq!(listing(&folder), ["document á.pdf"]);
        // Serializado para la interfaz: código estable en snake_case.
        assert!(serde_json::to_string(&error)
            .unwrap()
            .contains(r#""code":"read_only""#));

        clear_read_only(&target);
        std::fs::remove_dir_all(&folder).unwrap();
    }

    // --- Spec 002, T-18: guardar en la ruta abierta y sus fallos (CA12) ---

    fn mark(path: &Path) -> Mark {
        Mark::of(&state::file_info(path).unwrap())
    }

    fn fill_all(file: &mut std::fs::File, data: &[u8]) -> std::io::Result<()> {
        file.write_all(data)
    }

    fn no_pause(_: &Path) -> std::io::Result<()> {
        Ok(())
    }

    fn json(error: &WriteError) -> String {
        serde_json::to_string(error).unwrap()
    }

    #[test]
    fn a_file_changed_since_it_was_opened_is_not_written() {
        let (folder, target) = setup("changed");
        let opened = mark(&target);
        let write = |expected: Mark| {
            write_atomically_with(
                &target,
                b"new content",
                &sha256(b"new content"),
                Some(expected),
                &mut fill_all,
                &mut no_pause,
            )
        };
        // Otra app lo cambió: otro tamaño.
        std::fs::write(&target, b"changed by another app").unwrap();
        let error = write(opened).unwrap_err();
        assert_eq!(error.code, WriteErrorCode::Changed, "{error}");
        assert!(json(&error).contains(r#""code":"changed""#));
        assert_eq!(std::fs::read(&target).unwrap(), b"changed by another app");
        assert_eq!(listing(&folder), ["document á.pdf"], "sin temporal");
        // El mismo tamaño y otra fecha.
        std::fs::write(&target, ORIGINAL).unwrap();
        let file = std::fs::OpenOptions::new()
            .write(true)
            .open(&target)
            .unwrap();
        file.set_modified(std::time::UNIX_EPOCH + std::time::Duration::from_secs(1_000_000))
            .unwrap();
        drop(file);
        assert_eq!(mark(&target).size, opened.size);
        assert_ne!(mark(&target).modified, opened.modified);
        assert_eq!(write(opened).unwrap_err().code, WriteErrorCode::Changed);
        assert_eq!(std::fs::read(&target).unwrap(), ORIGINAL);
        // Borrado o movido: tampoco se escribe, ni se crea.
        std::fs::remove_file(&target).unwrap();
        assert_eq!(write(opened).unwrap_err().code, WriteErrorCode::Changed);
        assert!(listing(&folder).is_empty(), "{:?}", listing(&folder));
        std::fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn a_change_while_writing_is_caught_before_renaming() {
        let (folder, target) = setup("changed-midway");
        let opened = mark(&target);
        let error = write_atomically_with(
            &target,
            b"new content",
            &sha256(b"new content"),
            Some(opened),
            &mut fill_all,
            &mut |_| std::fs::write(&target, b"another app wrote meanwhile"),
        )
        .unwrap_err();
        assert_eq!(error.code, WriteErrorCode::Changed, "{error}");
        assert_eq!(
            std::fs::read(&target).unwrap(),
            b"another app wrote meanwhile"
        );
        assert_eq!(listing(&folder), ["document á.pdf"], "sin temporal");
        std::fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn with_the_same_mark_it_writes_and_gives_the_new_one() {
        let (folder, target) = setup("same-mark");
        let opened = mark(&target);
        let data = b"%PDF-1.7 saved with a longer content";
        let info = write_checked(Ok(target.clone()), data, Some(&hex(data)), Some(opened)).unwrap();
        assert_eq!(std::fs::read(&target).unwrap(), data);
        assert_eq!(info.size, data.len() as u64);
        assert_eq!(
            Mark::of(&info),
            mark(&target),
            "la marca nueva es la del disco"
        );
        assert_eq!(info.name, "document á.pdf");
        // La marca de antes ya no vale: el siguiente guardado tiene que llevar la nueva.
        let again = write_checked(Ok(target.clone()), b"x", Some(&hex(b"x")), Some(opened));
        assert_eq!(again.unwrap_err().code, WriteErrorCode::Changed);
        assert_eq!(listing(&folder), ["document á.pdf"]);
        std::fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn a_disk_that_fills_up_midway_leaves_the_target_intact_and_no_temp_file() {
        // Un escritor que escribe la mitad y falla como un disco lleno: por su tipo y por el código
        // del sistema (Windows 112, ERROR_DISK_FULL; Linux y macOS 28, ENOSPC).
        let code = if cfg!(windows) { 112 } else { 28 };
        let failures = [
            std::io::Error::from(std::io::ErrorKind::StorageFull),
            std::io::Error::from_raw_os_error(code),
        ];
        for failure in failures {
            let (folder, target) = setup("disk-full");
            let mut failure = Some(failure);
            let mut half_full = |file: &mut std::fs::File, data: &[u8]| {
                file.write_all(&data[..data.len() / 2])?;
                Err(failure.take().unwrap())
            };
            let data = vec![7u8; 64 * 1024];
            let error = write_atomically_with(
                &target,
                &data,
                &sha256(&data),
                Some(mark(&target)),
                &mut half_full,
                &mut no_pause,
            )
            .unwrap_err();
            assert_eq!(error.code, WriteErrorCode::DiskFull, "{error}");
            assert!(json(&error).contains(r#""code":"disk_full""#));
            assert_eq!(std::fs::read(&target).unwrap(), ORIGINAL, "destino intacto");
            assert_eq!(listing(&folder), ["document á.pdf"], "sin temporal");
            std::fs::remove_dir_all(&folder).unwrap();
        }
    }

    #[test]
    fn the_temp_file_is_hidden_next_to_the_target_with_its_pattern() {
        let (folder, target) = setup("temp-name");
        let mut seen = None;
        write_atomically_with(
            &target,
            b"new",
            &sha256(b"new"),
            None,
            &mut fill_all,
            &mut |temp| {
                seen = Some(temp.to_path_buf());
                Ok(())
            },
        )
        .unwrap();
        let temp = seen.unwrap();
        assert_eq!(temp.parent(), target.parent());
        let name = temp.file_name().unwrap().to_str().unwrap();
        assert!(name.starts_with(".document á.pdf.pdefinitive-"), "{name}");
        assert!(is_save_temp(name), "{name}");
        assert_eq!(listing(&folder), ["document á.pdf"]);
        std::fs::remove_dir_all(&folder).unwrap();
    }

    /// Temporales de un guardado que no terminó y ficheros que no lo son.
    fn leave_files(folder: &Path) {
        for name in [
            ".document á.pdf.pdefinitive-0123456789abcdef.tmp",
            ".otro.pdf.pdefinitive-fedcba9876543210.tmp",
            // No son temporales de guardar: se quedan.
            ".document á.pdf.1234.tmp",
            "x.pdf.pdefinitive-0123456789abcdef.tmp",
            ".a.pdf.pdefinitive-0123456789ABCDEF.tmp",
            ".a.pdf.pdefinitive-0123.tmp",
            ".a.pdf.pdefinitive-0123456789abcdef.tmp.bak",
            ".pdefinitive-0123456789abcdef.tmp",
            "notas.tmp",
        ] {
            std::fs::write(folder.join(name), b"x").unwrap();
        }
        std::fs::create_dir(folder.join(".d.pdf.pdefinitive-0123456789abcdef.tmp")).unwrap();
    }

    const NOT_TEMPS: [&str; 9] = [
        ".a.pdf.pdefinitive-0123.tmp",
        ".a.pdf.pdefinitive-0123456789ABCDEF.tmp",
        ".a.pdf.pdefinitive-0123456789abcdef.tmp.bak",
        ".d.pdf.pdefinitive-0123456789abcdef.tmp",
        ".document á.pdf.1234.tmp",
        ".pdefinitive-0123456789abcdef.tmp",
        "document á.pdf",
        "notas.tmp",
        "x.pdf.pdefinitive-0123456789abcdef.tmp",
    ];

    #[test]
    fn cleaning_removes_only_the_save_temps() {
        let (folder, _) = setup("clean");
        leave_files(&folder);
        assert_eq!(remove_save_temps(&folder), 2);
        assert_eq!(listing(&folder), NOT_TEMPS);
        std::fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn a_save_removes_the_temps_left_in_its_folder() {
        let (folder, target) = setup("clean-on-save");
        leave_files(&folder);
        write_checked(
            Ok(target.clone()),
            b"new",
            Some(&hex(b"new")),
            Some(mark(&target)),
        )
        .unwrap();
        assert_eq!(listing(&folder), NOT_TEMPS);
        std::fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn startup_cleans_the_folders_of_the_recents_and_no_other() {
        let (folder, target) = setup("clean-on-start");
        let (other, _) = setup("clean-on-start-other");
        leave_files(&folder);
        leave_files(&other);
        let mut state = AppState::load(folder.join("data"));
        state.choose_to_open(&target).unwrap();
        let state = AppState::load(folder.join("data"));
        assert_eq!(clean_recent_folders(&state), 2);
        let mut kept = NOT_TEMPS.to_vec();
        kept.push("data");
        kept.sort();
        assert_eq!(listing(&folder), kept);
        assert_eq!(
            listing(&other).len(),
            NOT_TEMPS.len() + 2,
            "otra carpeta, intacta"
        );
        std::fs::remove_dir_all(&folder).unwrap();
        std::fs::remove_dir_all(&other).unwrap();
    }

    #[test]
    fn a_saved_file_goes_first_in_the_recents() {
        let (folder, target) = setup("saved-recent");
        let mut state = AppState::load(folder.join("data"));
        let copy = folder.join("copia.pdf");
        let chosen = state.choose_to_save(&copy).unwrap();
        assert!(state.recents().is_empty());
        let info = write_checked(Ok(chosen), b"%PDF copy", Some(&hex(b"%PDF copy")), None).unwrap();
        state.saved(&info);
        assert_eq!(state.recents()[0].key, info.path);
        assert_eq!(state.recents()[0].size, 9);
        assert!(std::fs::read(&target).unwrap() == ORIGINAL);
        std::fs::remove_dir_all(&folder).unwrap();
    }

    /// Otro programa tiene el PDF abierto sin compartirlo (como hacen algunos lectores en Windows).
    #[cfg(windows)]
    #[test]
    fn locked_target_clear_error_and_original_intact() {
        use std::os::windows::fs::OpenOptionsExt;
        let (folder, target) = setup("locked");
        let lock = std::fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(&target)
            .unwrap();

        let error = write_atomically(&target, b"new").unwrap_err();
        assert_eq!(error.code, WriteErrorCode::Locked, "{error}");
        assert_eq!(
            listing(&folder),
            ["document á.pdf"],
            "sin temporales huérfanos"
        );

        drop(lock);
        assert_eq!(std::fs::read(&target).unwrap(), ORIGINAL);
        std::fs::remove_dir_all(&folder).unwrap();
    }
}
