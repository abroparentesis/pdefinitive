//! Envoltorio de escritorio (ADR-001): ventana, diálogos y ficheros. Nada de lógica de PDF.

mod state;

use std::io::Write;
use std::path::{Path, PathBuf};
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
    let path = picked
        .into_path()
        .map_err(|e| FileError::new(FileErrorCode::Other, e))?;
    let canonical = lock(&state).choose_to_save(&path)?;
    Ok(Some(canonical.to_string_lossy().into_owned()))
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
    Other,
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
/// falla sin crear ni tocar nada (D-01).
#[tauri::command]
async fn write_atomic(request: Request<'_>, state: Shared<'_>) -> Result<(), WriteError> {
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
    let target = lock(&state).check_write(Path::new(path.as_ref()));
    write_checked(target, data, sha256)
}

/// Escribe solo si la ruta pasó la lista (D-01); si no, falla sin tocar el disco. Sin un SHA-256
/// válido de los bytes (D-04), tampoco.
fn write_checked(
    target: Result<PathBuf, FileError>,
    data: &[u8],
    sha256: Option<&str>,
) -> Result<(), WriteError> {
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
    write_atomically_with(&target, data, &expected, |_| Ok(()))
}

/// Escritura atómica de lo que escribe la propia app (ajustes, recientes): el hash es el de los
/// mismos bytes, y la relectura comprueba que llegaron enteros al disco.
pub(crate) fn write_atomically(target: &Path, data: &[u8]) -> Result<(), WriteError> {
    write_atomically_with(target, data, &sha256(data), |_| Ok(()))
}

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

/// `before_rename` recibe el temporal ya escrito y volcado a disco, antes de releerlo. Solo los
/// tests lo usan, para simular un fallo o un temporal estropeado justo antes de sustituir el original.
fn write_atomically_with(
    target: &Path,
    data: &[u8],
    expected: &[u8; 32],
    before_rename: impl FnOnce(&Path) -> std::io::Result<()>,
) -> Result<(), WriteError> {
    use WriteErrorCode::*;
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
    let mut temp_name = std::ffi::OsString::from(".");
    temp_name.push(name);
    temp_name.push(format!(".{}.tmp", std::process::id()));
    let temp: PathBuf = folder.join(temp_name);

    let written = (|| {
        let mut file = std::fs::File::create(&temp)?;
        file.write_all(data)?;
        file.sync_all()?;
        drop(file);
        before_rename(&temp)
    })();
    let result = match written {
        Err(e) => {
            let code = if e.kind() == std::io::ErrorKind::PermissionDenied {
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
            Ok(_) => std::fs::rename(&temp, target)
                .map_err(|e| WriteError::new(if in_use(&e) { Locked } else { Other }, target, e)),
        },
    };
    if result.is_err() {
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

/// La interfaz ya guardó lo pendiente: la ventana se cierra.
#[tauri::command]
fn close_window(window: tauri::Window) {
    let _ = window.destroy();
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
                // tiempo, la ventana se cierra igual.
                api.prevent_close();
                let _ = window.emit("app-closing", ());
                let window = window.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(CLOSE_GRACE);
                    let _ = window.destroy();
                });
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            open_dialog,
            save_dialog,
            read_file,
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
            open_external
        ])
        .run(tauri::generate_context!())
        .expect("error al arrancar Pdefinitive");
}

#[cfg(test)]
mod tests {
    use super::*;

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
        let error =
            write_checked(state.check_write(&not_chosen), b"new", Some(&hex(b"new"))).unwrap_err();
        assert_eq!(error.code, WriteErrorCode::NotAllowed);
        assert!(!not_chosen.exists());
        let error =
            write_checked(state.check_write(&target), b"new", Some(&hex(b"new"))).unwrap_err();
        assert_eq!(error.code, WriteErrorCode::NotAllowed);
        assert_eq!(std::fs::read(&target).unwrap(), ORIGINAL);
        let error = read_checked(state.check_read(&target)).unwrap_err();
        assert_eq!(error.code, FileErrorCode::NotAllowed);
        assert!(serde_json::to_string(&error)
            .unwrap()
            .contains(r#""code":"not_allowed""#));

        // La misma ruta, abierta como por argumento: se lee y se escribe.
        state.choose_to_open(&target).unwrap();
        assert_eq!(read_checked(state.check_read(&target)).unwrap(), ORIGINAL);
        write_checked(state.check_write(&target), b"new", Some(&hex(b"new"))).unwrap();
        assert_eq!(std::fs::read(&target).unwrap(), b"new");

        // Tras reiniciar, la de recientes se sigue leyendo; la otra, no.
        let state = AppState::load(folder.join("data"));
        assert_eq!(read_checked(state.check_read(&target)).unwrap(), b"new");
        assert_eq!(
            write_checked(state.check_write(&not_chosen), b"x", Some(&hex(b"x")))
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
        let error =
            write_checked(state.check_write(&target), b"new", Some(&hex(b"other"))).unwrap_err();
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
            let error = write_checked(state.check_write(&target), b"new", bad).unwrap_err();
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
        let error =
            write_atomically_with(&target, b"new content", &sha256(b"new content"), |temp| {
                std::fs::write(temp, b"new c0ntent")
            })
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
        let result =
            write_atomically_with(&target, b"new content", &sha256(b"new content"), |temp| {
                // El fallo llega con el temporal ya escrito y volcado a disco.
                temp_seen = Some(std::fs::read(temp).unwrap());
                Err(std::io::Error::other("fallo simulado antes de renombrar"))
            });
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
