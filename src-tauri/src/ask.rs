//! Preguntas con opciones. Claude Code no las guarda en la transcripción hasta que se
//! contestan, así que las avisa él: un *hook* vuelve a llamar a Telar, que las deja en un archivo.
use std::{fs, io::Read, path::PathBuf};

use serde_json::{json, Value};

pub const FLAG: &str = "--question-hook";

fn file(id: &str) -> Option<PathBuf> {
    let safe = !id.is_empty() && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    safe.then(|| std::env::temp_dir().join("telar-ask").join(format!("{id}.json")))
}

/// Guarda la pregunta al hacerla y la borra al contestarla o al escribir otra cosa.
fn record(event: &Value) {
    let Some(path) = event["session_id"].as_str().and_then(file) else { return };
    if event["hook_event_name"] == "PreToolUse" {
        let _ = fs::create_dir_all(path.parent().unwrap());
        let _ = fs::write(path, event["tool_input"].to_string());
    } else {
        let _ = fs::remove_file(path);
    }
}

/// Lo que ejecuta el *hook*. No escribe nada: la pregunta sigue su curso en el terminal.
pub fn hook() {
    let mut text = String::new();
    if std::io::stdin().read_to_string(&mut text).is_ok() {
        if let Ok(event) = serde_json::from_str(&text) {
            record(&event);
        }
    }
}

/// Los ajustes que Telar añade a sus sesiones para enterarse de las preguntas.
pub fn hooks() -> Option<Value> {
    let exe = std::env::current_exe().ok()?;
    let run = json!([{ "type": "command", "command": exe.to_str()?, "args": [FLAG] }]);
    let asking = json!([{ "matcher": "AskUserQuestion", "hooks": run }]);
    Some(json!({ "PreToolUse": asking, "PostToolUse": asking, "UserPromptSubmit": [{ "hooks": run }] }))
}

#[tauri::command(async)]
pub fn question(id: String) -> Option<Value> {
    serde_json::from_str(&fs::read_to_string(file(&id)?).ok()?).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_the_question_until_it_is_answered() {
        let id = "prueba-0000";
        record(&json!({ "session_id": id, "hook_event_name": "PreToolUse", "tool_input": { "questions": [] } }));
        assert!(question(id.into()).is_some());
        record(&json!({ "session_id": id, "hook_event_name": "PostToolUse" }));
        assert!(question(id.into()).is_none());
        assert!(file("..\\fuera").is_none());
    }
}
