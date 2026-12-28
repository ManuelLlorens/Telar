//! Clawd animado: el mod de terceros busy-clawd (https://github.com/samyin999/busy-clawd, MIT;
//! el personaje es de Anthropic). Telar no lo distribuye: lo descarga quien lo activa, en una
//! versión fija y revisada, y lo carga solo en sus terminales.

use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

const REPO: &str = "https://github.com/samyin999/busy-clawd.git";
/// Versión 2.6.3. Cambiarla exige volver a revisar el código: se ejecuta con los permisos del usuario.
const COMMIT: &str = "f8c024a720c52c32b970284628eac06c699838d2";

fn folder(app: &AppHandle) -> Option<PathBuf> {
    Some(app.path().app_local_data_dir().ok()?.join(format!("busy-clawd-{}", &COMMIT[..7])))
}

/// Quien ya lo tiene instalado en Claude Code no necesita una segunda copia.
fn installed_in_claude() -> bool {
    let Some(home) = std::env::var_os("USERPROFILE") else { return false };
    std::fs::read_to_string(Path::new(&home).join(".claude/plugins/installed_plugins.json"))
        .is_ok_and(|s| s.contains("\"busy-clawd@"))
}

/// Carpeta que hay que pasar a Claude Code, si está descargado.
pub fn plugin_dir(app: &AppHandle) -> Option<PathBuf> {
    folder(app).filter(|d| d.join(".claude-plugin/plugin.json").is_file() && !installed_in_claude())
}

fn git(dir: &Path, args: &[&str]) -> Result<(), String> {
    let mut cmd = std::process::Command::new("git");
    cmd.arg("-C").arg(dir).args(args);
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut cmd, 0x0800_0000); // sin ventana de consola
    let out = cmd.output().map_err(|e| format!("No se pudo ejecutar git: {e}"))?;
    if out.status.success() {
        return Ok(());
    }
    Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
}

#[tauri::command(async)]
pub fn clawd_install(app: AppHandle) -> Result<(), String> {
    let dir = folder(&app).ok_or("No hay carpeta de datos")?;
    if installed_in_claude() || dir.join(".claude-plugin/plugin.json").is_file() {
        return Ok(());
    }
    // Se descarga aparte y se renombra al final: una descarga a medias nunca se carga.
    let part = dir.with_extension("part");
    let _ = std::fs::remove_dir_all(&part);
    std::fs::create_dir_all(&part).map_err(|e| e.to_string())?;
    git(&part, &["init", "-q"])?;
    git(&part, &["fetch", "-q", "--depth", "1", REPO, COMMIT])?;
    git(&part, &["checkout", "-q", "FETCH_HEAD"])?;
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::rename(&part, &dir).map_err(|e| e.to_string())
}
