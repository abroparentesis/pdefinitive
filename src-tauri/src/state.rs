//! Estado de la app de escritorio: las rutas que el usuario eligió (D-01) y los datos propios de la
//! app (ADR-004). Sin Tauri, para probarlo con `cargo test`.
//!
//! - `read_file` y `write_atomic` solo aceptan una ruta elegida en esta sesión (diálogos, argumento,
//!   instancia única o soltar) o una de recientes. Las rutas se comparan canónicas: ni `..`, ni las
//!   mayúsculas de Windows, ni los enlaces simbólicos se saltan la lista.
//! - Solo Rust añade una ruta a recientes, al registrarla como elegida. La interfaz actualiza la
//!   identidad y la posición de una entrada que ya existe, y puede quitarla, pero no añadir rutas: una
//!   interfaz comprometida no puede colar una ruta en recientes para leerla después.
//! - Recientes y ajustes van en JSON versionado (`"version": 1`), con escritura atómica. Un fichero
//!   ilegible o de otra versión da los valores por defecto. Rust no interpreta la posición ni los
//!   ajustes: los valida la interfaz (`src/platform/appdata.ts`), que aplica las mismas reglas.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::Value;

pub const MAX_RECENTS: usize = 10;
const DATA_VERSION: u64 = 1;
const RECENTS_FILE: &str = "recent.json";
const SETTINGS_FILE: &str = "settings.json";

/// Lo que la interfaz sabe de un fichero elegido, sin sus bytes.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileInfo {
    /// Ruta canónica: la clave del fichero (F-01) y de su entrada de recientes.
    pub path: String,
    pub name: String,
    pub folder: String,
    pub size: u64,
    /// Fecha de modificación, en ms desde 1970.
    pub modified: u64,
}

/// Entrada de recientes. Los nombres de campo son los de `RecentFile` en la interfaz.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecentEntry {
    pub key: String,
    pub name: String,
    pub folder: Option<String>,
    pub size: u64,
    pub modified: u64,
    pub opened_at: u64,
    #[serde(default)]
    pub identity: Option<String>,
    #[serde(default)]
    pub page_count: Option<u32>,
    #[serde(default)]
    pub position: Option<Value>,
}

/// Por qué no se pudo leer o elegir un fichero. La interfaz pone el texto (i18n).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum FileErrorCode {
    /// La ruta no la eligió el usuario ni está en recientes (D-01).
    NotAllowed,
    NotFound,
    Other,
}

#[derive(Debug, Clone, Serialize)]
pub struct FileError {
    pub code: FileErrorCode,
    /// Detalle técnico para el registro, no para la interfaz.
    pub detail: String,
}

impl FileError {
    pub fn new(code: FileErrorCode, detail: impl std::fmt::Display) -> Self {
        Self {
            code,
            detail: detail.to_string(),
        }
    }

    fn from_io(path: &Path, e: &std::io::Error) -> Self {
        let code = if e.kind() == std::io::ErrorKind::NotFound {
            FileErrorCode::NotFound
        } else {
            FileErrorCode::Other
        };
        Self::new(code, format!("{}: {e}", path.display()))
    }
}

impl std::fmt::Display for FileError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{:?}: {}", self.code, self.detail)
    }
}

/// Forma canónica de una ruta, para compararla con la lista. Si el fichero aún no existe (el destino
/// de «guardar como»), la carpeta canónica más el nombre.
pub fn canonical(path: &Path) -> std::io::Result<PathBuf> {
    match dunce::canonicalize(path) {
        Ok(p) => Ok(p),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            let name = path
                .file_name()
                .ok_or_else(|| std::io::Error::other("ruta sin nombre de fichero"))?;
            let parent = path
                .parent()
                .filter(|p| !p.as_os_str().is_empty())
                .unwrap_or(Path::new("."));
            Ok(dunce::canonicalize(parent)?.join(name))
        }
        Err(e) => Err(e),
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub(crate) fn file_info(path: &Path) -> Result<FileInfo, FileError> {
    let meta = std::fs::metadata(path).map_err(|e| FileError::from_io(path, &e))?;
    if !meta.is_file() {
        return Err(FileError::new(
            FileErrorCode::Other,
            format!("{}: no es un fichero", path.display()),
        ));
    }
    let modified = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    Ok(FileInfo {
        path: path.to_string_lossy().into_owned(),
        name: path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default(),
        folder: path
            .parent()
            .map(|p| p.to_string_lossy().into_owned())
            .unwrap_or_default(),
        size: meta.len(),
        modified,
    })
}

/// Recientes desde el JSON guardado. Ilegible o de otra versión: lista vacía. Una entrada mal formada
/// se descarta sin perder las demás.
pub fn parse_recents(text: &str) -> Vec<RecentEntry> {
    let Ok(data) = serde_json::from_str::<Value>(text) else {
        return Vec::new();
    };
    if data.get("version").and_then(Value::as_u64) != Some(DATA_VERSION) {
        return Vec::new();
    }
    let Some(entries) = data.get("entries").and_then(Value::as_array) else {
        return Vec::new();
    };
    entries
        .iter()
        .filter_map(|e| serde_json::from_value::<RecentEntry>(e.clone()).ok())
        .filter(|e| !e.key.is_empty())
        .take(MAX_RECENTS)
        .collect()
}

/// Ajustes desde el JSON guardado: un objeto con `"version": 1`, o los de por defecto. Los campos los
/// valida la interfaz.
pub fn parse_settings(text: &str) -> Value {
    match serde_json::from_str::<Value>(text) {
        Ok(v)
            if v.is_object() && v.get("version").and_then(Value::as_u64) == Some(DATA_VERSION) =>
        {
            v
        }
        _ => default_settings(),
    }
}

fn default_settings() -> Value {
    serde_json::json!({ "version": DATA_VERSION })
}

pub struct AppState {
    data_dir: PathBuf,
    /// Rutas canónicas elegidas en esta sesión.
    session: HashSet<PathBuf>,
    recents: Vec<RecentEntry>,
}

impl AppState {
    /// Carga los recientes de `data_dir`. Sin fichero o ilegible: lista vacía.
    pub fn load(data_dir: PathBuf) -> Self {
        let recents = std::fs::read_to_string(data_dir.join(RECENTS_FILE))
            .map(|t| parse_recents(&t))
            .unwrap_or_default();
        Self {
            data_dir,
            session: HashSet::new(),
            recents,
        }
    }

    pub fn recents(&self) -> &[RecentEntry] {
        &self.recents
    }

    /// ¿Se puede leer o escribir esta ruta? Elegida en la sesión o en recientes, comparada canónica.
    /// Las de recientes se comparan tal cual se guardaron (canónicas al elegirlas): un enlace puesto
    /// después en su lugar no lleva a otro fichero.
    fn allowed(&self, path: &Path) -> Result<PathBuf, FileError> {
        let not_allowed = || {
            FileError::new(
                FileErrorCode::NotAllowed,
                format!("{}: ruta no elegida por el usuario", path.display()),
            )
        };
        let canonical = canonical(path).map_err(|_| not_allowed())?;
        let in_recents = self.recents.iter().any(|e| Path::new(&e.key) == canonical);
        if self.session.contains(&canonical) || in_recents {
            Ok(canonical)
        } else {
            Err(not_allowed())
        }
    }

    /// Lee un fichero permitido. Una ruta no permitida falla sin leer nada.
    pub fn check_read(&self, path: &Path) -> Result<PathBuf, FileError> {
        self.allowed(path)
    }

    /// Comprueba que se puede escribir en la ruta, sin tocar el disco.
    pub fn check_write(&self, path: &Path) -> Result<PathBuf, FileError> {
        self.allowed(path)
    }

    /// El usuario eligió un fichero para abrirlo (diálogo, argumento, instancia única, soltar o un
    /// reciente): queda permitido y pasa a ser el primero de recientes.
    pub fn choose_to_open(&mut self, path: &Path) -> Result<FileInfo, FileError> {
        let canonical = canonical(path).map_err(|e| FileError::from_io(path, &e))?;
        let info = file_info(&canonical)?;
        self.session.insert(canonical);
        self.register(&info);
        Ok(info)
    }

    /// El usuario eligió un destino para guardar: queda permitido, sin pasar a recientes.
    pub fn choose_to_save(&mut self, path: &Path) -> Result<PathBuf, FileError> {
        let canonical = canonical(path).map_err(|e| FileError::from_io(path, &e))?;
        self.session.insert(canonical.clone());
        Ok(canonical)
    }

    /// Se escribió un PDF (Guardar o Guardar como): pasa a ser el primero de recientes, con su tamaño
    /// y su fecha nuevos.
    pub fn saved(&mut self, info: &FileInfo) {
        self.register(info);
    }

    /// Abre un reciente sin diálogo. Si ya no existe, sale de la lista y da `not_found`.
    pub fn open_recent(&mut self, key: &str) -> Result<FileInfo, FileError> {
        if !self.recents.iter().any(|e| e.key == key) {
            return Err(FileError::new(
                FileErrorCode::NotAllowed,
                format!("{key}: no está en recientes"),
            ));
        }
        let path = Path::new(key);
        match file_info(path) {
            Ok(info) => {
                self.register(&info);
                Ok(info)
            }
            Err(e) => {
                if e.code == FileErrorCode::NotFound {
                    self.forget(key);
                }
                Err(e)
            }
        }
    }

    fn register(&mut self, info: &FileInfo) {
        let previous = self.recents.iter().position(|e| e.key == info.path);
        let previous = previous.map(|i| self.recents.remove(i));
        let entry = RecentEntry {
            key: info.path.clone(),
            name: info.name.clone(),
            folder: Some(info.folder.clone()),
            size: info.size,
            modified: info.modified,
            opened_at: now_ms(),
            identity: previous.as_ref().and_then(|p| p.identity.clone()),
            page_count: previous.as_ref().and_then(|p| p.page_count),
            position: previous.and_then(|p| p.position),
        };
        self.recents.insert(0, entry);
        self.recents.truncate(MAX_RECENTS);
        self.save_recents();
    }

    /// Identidad, páginas y posición de una entrada que ya existe. Nunca añade una.
    pub fn update_recent(
        &mut self,
        key: &str,
        identity: Option<String>,
        page_count: Option<u32>,
        position: Option<Value>,
    ) {
        if let Some(entry) = self.recents.iter_mut().find(|e| e.key == key) {
            entry.identity = identity;
            entry.page_count = page_count;
            entry.position = position;
            self.save_recents();
        }
    }

    /// ¿Sigue existiendo el fichero de un reciente? Distingue, cuando dos rutas tienen el mismo `/ID`,
    /// un fichero movido (la ruta antigua ya no está) de una copia (están las dos) (F-07). Solo para
    /// rutas de recientes: no sirve para sondear el disco.
    pub fn recent_exists(&self, key: &str) -> Result<bool, FileError> {
        if !self.recents.iter().any(|e| e.key == key) {
            return Err(FileError::new(
                FileErrorCode::NotAllowed,
                format!("{key}: no está en recientes"),
            ));
        }
        // Ante otro error (una unidad de red sin conexión, permisos) se da por existente: así no se
        // pierde una entrada que puede volver.
        match std::fs::metadata(key) {
            Ok(meta) => Ok(meta.is_file()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
            Err(_) => Ok(true),
        }
    }

    pub fn forget(&mut self, key: &str) {
        let before = self.recents.len();
        self.recents.retain(|e| e.key != key);
        if self.recents.len() != before {
            self.save_recents();
        }
    }

    pub fn read_settings(&self) -> Value {
        std::fs::read_to_string(self.data_dir.join(SETTINGS_FILE))
            .map(|t| parse_settings(&t))
            .unwrap_or_else(|_| default_settings())
    }

    pub fn save_settings(&self, settings: &Value) -> Result<(), FileError> {
        if !settings.is_object()
            || settings.get("version").and_then(Value::as_u64) != Some(DATA_VERSION)
        {
            return Err(FileError::new(
                FileErrorCode::Other,
                "ajustes sin \"version\": 1",
            ));
        }
        self.write_data(SETTINGS_FILE, settings)
    }

    fn save_recents(&self) {
        let data = serde_json::json!({ "version": DATA_VERSION, "entries": self.recents });
        // Sin carpeta de datos escribible la app sigue funcionando: solo no recuerda.
        if let Err(e) = self.write_data(RECENTS_FILE, &data) {
            eprintln!("No se pudieron guardar los recientes: {e}");
        }
    }

    fn write_data(&self, name: &str, data: &Value) -> Result<(), FileError> {
        std::fs::create_dir_all(&self.data_dir)
            .map_err(|e| FileError::from_io(&self.data_dir, &e))?;
        let text =
            serde_json::to_vec_pretty(data).map_err(|e| FileError::new(FileErrorCode::Other, e))?;
        crate::write_atomically(&self.data_dir.join(name), &text)
            .map_err(|e| FileError::new(FileErrorCode::Other, e))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Carpeta temporal propia de cada test: `docs/` con dos PDF y `data/` para los datos de la app.
    struct Setup {
        root: PathBuf,
        chosen: PathBuf,
        other: PathBuf,
    }

    impl Setup {
        fn new(test: &str) -> Self {
            let root = std::env::temp_dir()
                .join(format!("pdefinitive-state-{}-{test}", std::process::id()));
            let _ = std::fs::remove_dir_all(&root);
            std::fs::create_dir_all(root.join("docs")).unwrap();
            let chosen = root.join("docs").join("elegido á.pdf");
            let other = root.join("docs").join("otro.pdf");
            std::fs::write(&chosen, b"%PDF-1.7 elegido").unwrap();
            std::fs::write(&other, b"%PDF-1.7 otro").unwrap();
            Self {
                root,
                chosen,
                other,
            }
        }

        fn state(&self) -> AppState {
            AppState::load(self.root.join("data"))
        }
    }

    impl Drop for Setup {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.root);
        }
    }

    #[test]
    fn a_chosen_path_is_allowed_and_any_other_is_not() {
        let s = Setup::new("allowed");
        let mut state = s.state();
        assert_eq!(
            state.check_read(&s.chosen).unwrap_err().code,
            FileErrorCode::NotAllowed
        );
        let info = state.choose_to_open(&s.chosen).unwrap();
        assert_eq!(info.name, "elegido á.pdf");
        assert_eq!(info.size, 16);
        assert!(state.check_read(&s.chosen).is_ok());
        assert!(state.check_write(&s.chosen).is_ok());
        assert_eq!(
            state.check_read(&s.other).unwrap_err().code,
            FileErrorCode::NotAllowed
        );
        assert_eq!(
            state.check_write(&s.other).unwrap_err().code,
            FileErrorCode::NotAllowed
        );
        // Un fichero que no existe, en la misma carpeta: tampoco.
        let new = s.root.join("docs").join("nuevo.pdf");
        assert_eq!(
            state.check_write(&new).unwrap_err().code,
            FileErrorCode::NotAllowed
        );
        assert!(!new.exists());
    }

    #[test]
    fn dot_dot_does_not_bypass_the_list() {
        let s = Setup::new("dotdot");
        let mut state = s.state();
        state.choose_to_open(&s.chosen).unwrap();
        let sneaky = s.root.join("docs").join("..").join("docs").join("otro.pdf");
        assert_eq!(
            state.check_read(&sneaky).unwrap_err().code,
            FileErrorCode::NotAllowed
        );
        // El mismo fichero elegido, escrito con `..`, sí es él.
        let same = s
            .root
            .join("docs")
            .join("..")
            .join("docs")
            .join("elegido á.pdf");
        assert!(state.check_read(&same).is_ok());
    }

    #[cfg(windows)]
    #[test]
    fn case_variants_are_the_same_file_and_do_not_open_another() {
        let s = Setup::new("case");
        let mut state = s.state();
        state.choose_to_open(&s.chosen).unwrap();
        let upper = PathBuf::from(s.chosen.to_string_lossy().to_uppercase());
        assert!(
            state.check_read(&upper).is_ok(),
            "la misma ruta en mayúsculas es el mismo fichero"
        );
        let other_upper = PathBuf::from(s.other.to_string_lossy().to_uppercase());
        assert_eq!(
            state.check_read(&other_upper).unwrap_err().code,
            FileErrorCode::NotAllowed
        );
    }

    #[test]
    fn a_symlink_does_not_bypass_the_list() {
        let s = Setup::new("symlink");
        let mut state = s.state();
        state.choose_to_open(&s.chosen).unwrap();
        let link = s.root.join("docs").join("enlace.pdf");
        #[cfg(windows)]
        let made = std::os::windows::fs::symlink_file(&s.other, &link);
        #[cfg(unix)]
        let made = std::os::unix::fs::symlink(&s.other, &link);
        if let Err(e) = made {
            // Windows sin modo de desarrollador no deja crear enlaces simbólicos.
            eprintln!("enlace simbólico no disponible ({e}): test saltado");
            return;
        }
        assert_eq!(
            state.check_read(&link).unwrap_err().code,
            FileErrorCode::NotAllowed
        );
        // Sustituir el fichero elegido por un enlace a otro tampoco lleva a ese otro.
        std::fs::remove_file(&s.chosen).unwrap();
        #[cfg(windows)]
        std::os::windows::fs::symlink_file(&s.other, &s.chosen).unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(&s.other, &s.chosen).unwrap();
        assert_eq!(
            state.check_read(&s.chosen).unwrap_err().code,
            FileErrorCode::NotAllowed
        );
    }

    #[test]
    fn recents_survive_a_restart_and_stay_allowed() {
        let s = Setup::new("restart");
        let mut state = s.state();
        let info = state.choose_to_open(&s.chosen).unwrap();
        drop(state);
        let state = s.state();
        assert_eq!(state.recents().len(), 1);
        assert_eq!(state.recents()[0].key, info.path);
        assert!(
            state.check_read(&s.chosen).is_ok(),
            "un reciente se puede leer tras reiniciar"
        );
        assert_eq!(
            state.check_read(&s.other).unwrap_err().code,
            FileErrorCode::NotAllowed
        );
    }

    #[test]
    fn the_interface_updates_entries_but_cannot_add_paths() {
        let s = Setup::new("update");
        let mut state = s.state();
        let info = state.choose_to_open(&s.chosen).unwrap();
        let position = serde_json::json!({ "page": 2, "offset": 0.5, "zoom": { "mode": "width" } });
        state.update_recent(
            &info.path,
            Some("id:ab".into()),
            Some(12),
            Some(position.clone()),
        );
        let other = s.other.to_string_lossy().into_owned();
        state.update_recent(&other, Some("id:cd".into()), Some(1), None);
        assert_eq!(state.recents().len(), 1);
        assert_eq!(
            state.check_read(&s.other).unwrap_err().code,
            FileErrorCode::NotAllowed
        );
        let state = s.state();
        assert_eq!(state.recents()[0].identity.as_deref(), Some("id:ab"));
        assert_eq!(state.recents()[0].page_count, Some(12));
        assert_eq!(state.recents()[0].position, Some(position));
    }

    #[test]
    fn registering_keeps_the_last_ten_most_recent_first() {
        let s = Setup::new("ten");
        let mut state = s.state();
        let mut paths = Vec::new();
        for n in 0..12 {
            let p = s.root.join("docs").join(format!("d{n}.pdf"));
            std::fs::write(&p, b"%PDF").unwrap();
            state.choose_to_open(&p).unwrap();
            paths.push(p);
        }
        assert_eq!(state.recents().len(), MAX_RECENTS);
        assert!(state.recents()[0].key.ends_with("d11.pdf"));
        state.choose_to_open(&paths[5]).unwrap();
        assert!(state.recents()[0].key.ends_with("d5.pdf"));
        assert_eq!(state.recents().len(), MAX_RECENTS);
    }

    #[test]
    fn a_missing_recent_is_reported_and_leaves_the_list() {
        let s = Setup::new("missing");
        let mut state = s.state();
        let info = state.choose_to_open(&s.chosen).unwrap();
        std::fs::remove_file(&s.chosen).unwrap();
        assert_eq!(
            state.open_recent(&info.path).unwrap_err().code,
            FileErrorCode::NotFound
        );
        assert!(state.recents().is_empty());
        assert_eq!(
            state.open_recent("C:/no/esta.pdf").unwrap_err().code,
            FileErrorCode::NotAllowed
        );
    }

    #[test]
    fn a_recent_exists_until_it_is_moved_and_only_recents_can_be_asked() {
        let s = Setup::new("exists");
        let mut state = s.state();
        let info = state.choose_to_open(&s.chosen).unwrap();
        assert!(state.recent_exists(&info.path).unwrap());
        // Una copia en otra ruta no cambia nada: la original sigue ahí.
        std::fs::copy(&s.chosen, s.root.join("docs").join("copia.pdf")).unwrap();
        assert!(state.recent_exists(&info.path).unwrap());
        // Movido: la ruta del reciente ya no existe.
        std::fs::rename(&s.chosen, s.root.join("docs").join("movido.pdf")).unwrap();
        assert!(!state.recent_exists(&info.path).unwrap());
        let other = s.other.to_string_lossy().into_owned();
        assert_eq!(
            state.recent_exists(&other).unwrap_err().code,
            FileErrorCode::NotAllowed
        );
    }

    #[test]
    fn unreadable_data_gives_the_defaults() {
        let s = Setup::new("defaults");
        let data = s.root.join("data");
        std::fs::create_dir_all(&data).unwrap();
        for text in ["{", "null", "[]", "7", r#"{"version":2,"entries":[]}"#] {
            std::fs::write(data.join(RECENTS_FILE), text).unwrap();
            std::fs::write(data.join(SETTINGS_FILE), text).unwrap();
            let state = s.state();
            assert!(state.recents().is_empty(), "{text}");
            assert_eq!(state.read_settings(), default_settings(), "{text}");
        }
        std::fs::write(data.join(RECENTS_FILE), r#"{"version":1,"entries":7}"#).unwrap();
        assert!(s.state().recents().is_empty());
        // Una entrada mal formada se descarta sin perder las demás.
        let good = r#"{"key":"C:/a.pdf","name":"a.pdf","folder":"C:/","size":1,"modified":2,"openedAt":3}"#;
        let text = format!(r#"{{"version":1,"entries":[{good},{{"name":"sin clave"}},7]}}"#);
        assert_eq!(parse_recents(&text).len(), 1);
    }

    #[test]
    fn settings_round_trip_and_reject_another_version() {
        let s = Setup::new("settings");
        let state = s.state();
        let settings = serde_json::json!({ "version": 1, "theme": "dark", "invertPages": true });
        state.save_settings(&settings).unwrap();
        assert_eq!(s.state().read_settings(), settings);
        assert!(state
            .save_settings(&serde_json::json!({ "version": 2 }))
            .is_err());
        assert_eq!(s.state().read_settings(), settings);
    }
}
