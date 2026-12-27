#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod detail;
mod mcp;
mod sessions;
mod system;
mod usage;

use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use std::{
    collections::HashMap,
    io::{Read, Write},
    path::Path,
    sync::{Arc, Mutex},
};
use tauri::{
    ipc::{Channel, InvokeResponseBody, Response},
    AppHandle, Emitter, Manager, State,
};
use tauri_plugin_opener::OpenerExt;

struct Term {
    master: Box<dyn MasterPty + Send>,
    writer: Arc<Mutex<Box<dyn Write + Send>>>,
    killer: Box<dyn portable_pty::ChildKiller + Send + Sync>,
    pid: u32,
}

#[derive(Default)]
struct Terms(Mutex<HashMap<String, Term>>);

impl Terms {
    fn pids(&self) -> Vec<u32> {
        self.0.lock().unwrap().values().map(|t| t.pid).collect()
    }
}

type Res<T> = Result<T, String>;

const PLAN_PROMPT: &str = "Antes de empezar un trabajo que requiera modificar archivos, ejecutar órdenes \
o dar varios pasos, crea una lista de tareas con las herramientas de tareas y mantenla al día: marca cada \
tarea al empezarla y al terminarla, y añade las que surjan. Para preguntas que se responden sin actuar no hace falta.";

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize { cols: cols.max(2), rows: rows.max(2), pixel_width: 0, pixel_height: 0 }
}

/// Abre un `claude` en un terminal nuevo. Devuelve el PID del proceso.
#[tauri::command(async)]
fn term_open(
    app: AppHandle,
    terms: State<Terms>,
    key: String,
    session_id: String,
    resume: bool,
    plan: String,
    remote: bool,
    phone_push: bool,
    cwd: String,
    cols: u16,
    rows: u16,
    output: Channel<InvokeResponseBody>,
) -> Res<u32> {
    if !Path::new(&cwd).is_dir() {
        return Err(format!("La carpeta ya no existe: {cwd}"));
    }
    let mut cmd = claude_command(&cwd);
    cmd.arg(if resume { "--resume" } else { "--session-id" });
    cmd.arg(&session_id);
    // Opciones documentadas de Claude Code que alimentan el panel de detalles:
    // lista de tareas en todos los modelos y registro de lo que cambia Bash.
    for name in ["CLAUDE_CODE_ENABLE_TODO_TOOLS", "CLAUDE_CODE_BASH_EDIT_DIFF"] {
        if std::env::var_os(name).is_none() {
            cmd.env(name, "1");
        }
    }
    if plan != "free" {
        cmd.args(["--append-system-prompt", PLAN_PROMPT]);
    }
    if plan == "approve" {
        cmd.args(["--permission-mode", "plan"]);
    }
    // Solo para las sesiones de Telar: no se cambia ~/.claude/settings.json.
    if phone_push {
        cmd.args(["--settings", r#"{"inputNeededNotifEnabled":true}"#]);
    }
    if remote {
        cmd.arg("--remote-control");
    }
    spawn_terminal(app, &terms, key, cmd, cols, rows, output)
}

/// Variables con las que una sesión de Claude identifica a sus procesos hijos.
fn inherited(name: &std::ffi::OsStr) -> bool {
    // Si Telar se lanzó desde otra sesión de Claude, no heredar su identidad.
    let name = name.to_string_lossy();
    std::env::var_os("CLAUDECODE").is_some() && (name == "CLAUDECODE" || name.starts_with("CLAUDE_CODE_"))
}

fn claude_command(cwd: impl AsRef<std::ffi::OsStr>) -> CommandBuilder {
    let mut cmd = CommandBuilder::new("claude");
    cmd.cwd(cwd);
    for (k, _) in std::env::vars_os() {
        if inherited(&k) {
            cmd.env_remove(&k);
        }
    }
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    cmd
}

/// Lanza el proceso en un pseudoterminal y envía su salida a la interfaz.
fn spawn_terminal(
    app: AppHandle,
    terms: &Terms,
    key: String,
    cmd: CommandBuilder,
    cols: u16,
    rows: u16,
    output: Channel<InvokeResponseBody>,
) -> Res<u32> {
    let pair = native_pty_system().openpty(size(cols, rows)).map_err(err)?;
    let mut child: Box<dyn Child + Send + Sync> = pair
        .slave
        .spawn_command(cmd)
        .map_err(|e| format!("No se pudo ejecutar «claude»: {e}"))?;
    drop(pair.slave);
    let pid = child.process_id().unwrap_or(0);
    let mut reader = pair.master.try_clone_reader().map_err(err)?;
    let writer = Arc::new(Mutex::new(pair.master.take_writer().map_err(err)?));
    terms.0.lock().unwrap().insert(
        key.clone(),
        Term { master: pair.master, writer, killer: child.clone_killer(), pid },
    );

    std::thread::spawn(move || {
        let mut buf = vec![0u8; 64 * 1024];
        while let Ok(n) = reader.read(&mut buf) {
            if n == 0 || output.send(InvokeResponseBody::Raw(buf[..n].to_vec())).is_err() {
                break;
            }
        }
    });
    // En Windows la lectura no termina hasta cerrar el pseudoterminal,
    // así que el final se detecta esperando al proceso.
    std::thread::spawn(move || {
        let code = child.wait().map(|s| s.exit_code()).unwrap_or(1);
        let term = app.state::<Terms>().0.lock().unwrap().remove(&key);
        drop(term);
        let _ = app.emit("term-exit", (key, code));
    });
    Ok(pid)
}

#[tauri::command(async)]
fn term_write(terms: State<Terms>, key: String, data: String) -> Res<()> {
    let writer = terms.0.lock().unwrap().get(&key).map(|t| t.writer.clone());
    if let Some(w) = writer {
        let mut w = w.lock().unwrap();
        w.write_all(data.as_bytes()).and_then(|_| w.flush()).map_err(err)?;
    }
    Ok(())
}

#[tauri::command]
fn term_resize(terms: State<Terms>, key: String, cols: u16, rows: u16) -> Res<()> {
    match terms.0.lock().unwrap().get(&key) {
        Some(t) => t.master.resize(size(cols, rows)).map_err(err),
        None => Ok(()),
    }
}

#[tauri::command(async)]
fn term_kill(terms: State<Terms>, key: String) {
    if let Some(t) = terms.0.lock().unwrap().get_mut(&key) {
        let _ = t.killer.kill();
    }
}

#[tauri::command(async)]
fn list_sessions(cache: State<sessions::Cache>) -> Vec<sessions::Session> {
    sessions::list(&cache)
}

#[tauri::command(async)]
fn list_live() -> Vec<sessions::Live> {
    sessions::live()
}

#[tauri::command(async)]
fn delete_session(cache: State<sessions::Cache>, id: String) -> Res<()> {
    sessions::delete(&cache, &id)
}

#[tauri::command(async)]
fn open_folder(app: AppHandle, path: String) -> Res<()> {
    if !Path::new(&path).is_dir() {
        return Err(format!("La carpeta ya no existe: {path}"));
    }
    app.opener().open_path(path, None::<&str>).map_err(err)
}

#[tauri::command(async)]
fn session_detail(
    cache: State<sessions::Cache>,
    scans: State<detail::Scans>,
    id: String,
) -> Res<Option<detail::Detail>> {
    // Una sesión recién creada no tiene transcripción hasta el primer mensaje.
    sessions::path_of(&cache, &id).map(|p| detail::detail(&scans, &p)).transpose()
}

#[tauri::command(async)]
fn session_image(cache: State<sessions::Cache>, id: String, offset: u64, index: usize) -> Res<Response> {
    sessions::path_of(&cache, &id)
        .and_then(|p| detail::image(&p, offset, index))
        .map(Response::new)
        .ok_or_else(|| "No se pudo leer la imagen.".into())
}

#[tauri::command(async)]
fn usage() -> Option<usage::Usage> {
    usage::read()
}

#[tauri::command(async)]
fn usage_refresh() -> Res<()> {
    usage::refresh()
}

/// Tipos que se abren con su programa. El resto se muestra en su carpeta:
/// en Windows, «abrir» un .js, .bat o .ps1 puede ejecutarlo.
const VIEWABLE: &[&str] = &[
    "txt", "md", "typ", "tex", "json", "csv", "xml", "yaml", "yml", "toml", "log", "css", "html", "htm", "pdf",
    "docx", "xlsx", "pptx", "odt", "png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "mp3", "wav", "mp4", "webm",
];

#[tauri::command(async)]
fn open_file(app: AppHandle, path: String, reveal: bool) -> Res<()> {
    let p = Path::new(&path);
    if !p.is_file() {
        return Err(format!("El archivo ya no existe: {path}"));
    }
    let ext = p.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    if !reveal && VIEWABLE.contains(&ext.as_str()) {
        app.opener().open_path(path, None::<&str>).map_err(err)
    } else {
        app.opener().reveal_item_in_dir(p).map_err(err)
    }
}

/// Familias de ancho fijo instaladas en el sistema.
#[tauri::command(async)]
fn list_fonts() -> Vec<String> {
    let mut db = fontdb::Database::new();
    db.load_system_fonts();
    let names: std::collections::BTreeSet<String> = db
        .faces()
        .filter(|f| f.monospaced)
        .filter_map(|f| f.families.first().map(|(n, _)| n.clone()))
        .collect();
    names.into_iter().collect()
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| system::show(app)))
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec![system::AUTOSTART_ARG]),
        ))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .manage(Terms::default())
        .manage(sessions::Cache::default())
        .manage(detail::Scans::default())
        .manage(system::KeepAwake::default())
        .setup(|app| Ok(system::setup(app.handle())?))
        .invoke_handler(tauri::generate_handler![
            term_open, term_write, term_resize, term_kill, list_sessions, list_live,
            delete_session, open_folder, list_fonts,
            session_detail, session_image, open_file, usage, usage_refresh,
            system::system_apply, system::system_ready, system::autostart_get, system::autostart_set,
            mcp::mcp_list, mcp::mcp_add, mcp::mcp_remove, mcp::mcp_login
        ])
        .run(tauri::generate_context!())
        .expect("no se pudo iniciar Telar");
}
