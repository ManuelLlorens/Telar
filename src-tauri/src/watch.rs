//! Avisa cuando cambian las transcripciones, para no releerlas cada pocos segundos.
use crate::sessions::claude_dir;
use notify::{RecursiveMode, Watcher};
use std::{
    collections::HashSet,
    path::{Path, PathBuf},
    sync::{mpsc, Mutex},
    time::Duration,
};
use tauri::{AppHandle, Emitter, State};

#[derive(Default)]
pub struct Watching(Mutex<bool>);

/// La sesión a la que pertenece un archivo de `projects`: su transcripción o algo de su carpeta.
fn session_of(root: &Path, path: &Path) -> Option<String> {
    let mut parts = path.strip_prefix(root).ok()?.components();
    parts.next()?;
    let name = parts.next()?.as_os_str().to_str()?;
    let id = name.strip_suffix(".jsonl").unwrap_or(name);
    (id != "memory").then(|| id.to_string())
}

/// `false` si no se puede vigilar: entonces se sigue preguntando cada pocos segundos.
#[tauri::command(async)]
pub fn watch_sessions(app: AppHandle, watching: State<Watching>) -> bool {
    let mut on = watching.0.lock().unwrap();
    if *on {
        return true;
    }
    let Some(root) = claude_dir().map(|d| d.join("projects")) else { return false };
    let (send, changes) = mpsc::channel::<PathBuf>();
    let watcher = notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
        for path in event.into_iter().filter(|e| !e.kind.is_access()).flat_map(|e| e.paths) {
            let _ = send.send(path);
        }
    });
    let Ok(mut watcher) = watcher else { return false };
    if watcher.watch(&root, RecursiveMode::Recursive).is_err() {
        return false;
    }
    std::thread::spawn(move || {
        // El vigilante vive lo que este hilo.
        let _watcher = watcher;
        while let Ok(first) = changes.recv() {
            // Una respuesta se escribe en muchas veces seguidas: se juntan.
            std::thread::sleep(Duration::from_millis(500));
            let ids: HashSet<String> = std::iter::once(first).chain(changes.try_iter()).filter_map(|p| session_of(&root, &p)).collect();
            if !ids.is_empty() {
                let _ = app.emit("transcripts", ids);
            }
        }
    });
    *on = true;
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knows_which_session_changed() {
        let root = Path::new("p");
        let of = |p: &str| session_of(root, &root.join(p));
        assert_eq!(of("D--x/abc.jsonl").as_deref(), Some("abc"));
        assert_eq!(of("D--x/abc/subagents/agent-1.jsonl").as_deref(), Some("abc"));
        assert_eq!(of("D--x/memory/MEMORY.md"), None);
        assert_eq!(of("D--x"), None);
    }
}
