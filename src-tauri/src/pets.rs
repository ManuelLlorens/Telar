//! Mascota de escritorio OpenPets (https://github.com/OpenPetsHQ/openpets), alternativa a Clawd.
//! La aplicación la instala cada uno; Telar solo descarga el paquete que le cuenta, desde sus
//! terminales, qué está haciendo Claude Code. Sin tocar ~/.claude ni añadir nada a la conversación.

use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::Command;
use tauri::{AppHandle, Manager};

/// Versión fija y revisada: se ejecuta con los permisos del usuario en cada turno.
const PACKAGE: &str = "@open-pets/claude@4.1.0";
const MARK: &str = "--openpets-managed";
const EVENTS: [&str; 6] = ["UserPromptSubmit", "PreToolUse", "PermissionRequest", "Notification", "Stop", "StopFailure"];

fn folder(app: &AppHandle) -> Option<PathBuf> {
    Some(app.path().app_local_data_dir().ok()?.join("openpets-4.1.0"))
}

fn cli(dir: &Path) -> PathBuf {
    dir.join("node_modules").join("@open-pets").join("claude").join("dist").join("cli.js")
}

/// Quien ya lo conectó desde OpenPets no debe avisarle dos veces.
fn connected_in_claude() -> bool {
    let Some(home) = std::env::var_os("USERPROFILE") else { return false };
    std::fs::read_to_string(Path::new(&home).join(".claude/settings.json")).is_ok_and(|s| s.contains(MARK))
}

/// Ejecutable de Node y guion del aviso, si está descargado.
pub fn command(app: &AppHandle) -> Option<(String, String)> {
    let dir = folder(app)?;
    let node = std::fs::read_to_string(dir.join("node.txt")).ok()?;
    let cli = cli(&dir);
    (cli.is_file() && Path::new(&node).is_file() && !connected_in_claude()).then(|| (node, cli.to_string_lossy().into_owned()))
}

/// Añade el aviso a los hooks que ya lleve el terminal.
pub fn add_hooks(hooks: &mut Value, (node, cli): &(String, String)) {
    let run = json!({ "hooks": [{ "type": "command", "command": node, "args": [cli, "hook", MARK], "timeout": 3, "async": true }] });
    for event in EVENTS {
        match hooks[event].as_array_mut() {
            Some(list) => list.push(run.clone()),
            None => hooks[event] = json!([run]),
        }
    }
}

/// `npm` y `node` se llaman a través de cmd: en Windows suelen ser guiones .cmd.
fn run(args: &[&str]) -> Result<String, String> {
    let mut cmd = Command::new("cmd");
    cmd.arg("/c").args(args);
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut cmd, 0x0800_0000); // sin ventana de consola
    let out = cmd.output().map_err(|e| format!("No se pudo ejecutar {}: {e}", args[0]))?;
    if out.status.success() {
        return Ok(String::from_utf8_lossy(&out.stdout).trim().to_string());
    }
    Err(format!("{} ha fallado. ¿Tienes Node.js 20 o posterior?\n{}", args[0], String::from_utf8_lossy(&out.stderr).trim()))
}

fn app_installed() -> bool {
    ["LOCALAPPDATA", "PROGRAMFILES"].iter().filter_map(std::env::var_os).any(|base| {
        let base = PathBuf::from(base);
        base.join("Programs/openpets/openpets.exe").is_file() || base.join("OpenPets/openpets.exe").is_file()
    })
}

/// Descarga el paquete; devuelve si la aplicación de OpenPets parece instalada.
#[tauri::command(async)]
pub fn openpets_install(app: AppHandle) -> Result<bool, String> {
    let dir = folder(&app).ok_or("No hay carpeta de datos")?;
    if !cli(&dir).is_file() || !dir.join("node.txt").is_file() {
        let part = dir.with_extension("part");
        let _ = std::fs::remove_dir_all(&part);
        std::fs::create_dir_all(&part).map_err(|e| e.to_string())?;
        let prefix = part.to_str().ok_or("Ruta no válida")?;
        run(&["npm", "install", "--ignore-scripts", "--no-audit", "--no-fund", "--prefix", prefix, PACKAGE])?;
        let node = run(&["node", "-p", "process.execPath"])?;
        std::fs::write(part.join("node.txt"), node).map_err(|e| e.to_string())?;
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::rename(&part, &dir).map_err(|e| e.to_string())?;
    }
    Ok(app_installed())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn adds_to_existing_hooks() {
        let mut hooks = json!({ "PreToolUse": [{ "matcher": "AskUserQuestion", "hooks": [] }] });
        add_hooks(&mut hooks, &("node".into(), "cli.js".into()));
        assert_eq!(hooks["PreToolUse"].as_array().unwrap().len(), 2);
        assert_eq!(hooks["Stop"][0]["hooks"][0]["args"][2], MARK);
    }
}
