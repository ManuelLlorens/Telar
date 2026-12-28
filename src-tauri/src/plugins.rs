//! Mods de terceros para Claude Code: Telar no los distribuye. Los descarga quien los activa,
//! en una versión fija y revisada, y los carga solo en sus terminales. Cambiar un commit exige
//! volver a revisar el código: se ejecuta con los permisos del usuario.

use crate::i18n::tr;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

pub struct Plugin {
    name: &'static str,
    repo: &'static str,
    commit: &'static str,
    /// Cómo aparece en la lista de Claude Code si ya está instalado por otra vía.
    installed: &'static str,
}

/// Clawd animado, https://github.com/samyin999/busy-clawd (MIT; el personaje es de Anthropic).
const CLAWD: Plugin = Plugin {
    name: "busy-clawd",
    repo: "https://github.com/samyin999/busy-clawd.git",
    commit: "f8c024a720c52c32b970284628eac06c699838d2", // 2.6.3
    installed: "\"busy-clawd@",
};

/// Aspectos para la pantalla de Claude Code, https://github.com/hellosverre/claude-skins (MIT).
pub const SKINS: Plugin = Plugin {
    name: "claude-skins",
    repo: "https://github.com/hellosverre/claude-skins.git",
    commit: "564029b5557f68230e3448be925f4efd2eeb6263", // 0.6.0
    installed: "\"skins@hellosverre",
};

/// Clawd encima de la caja de escribir (sin archivo de licencia).
const BUDDY: Plugin = Plugin {
    name: "clawd-buddy",
    repo: "https://github.com/zhanbodev/clawd-buddy.git",
    commit: "78673f1773552ab794487c1e5df30bd325b1f6bb", // 1.4.0
    installed: "\"clawd-buddy@",
};

/// Cangrejo en pixel art (MIT).
const CRAB: Plugin = Plugin {
    name: "crab-buddy",
    repo: "https://github.com/pvjbuilds/crab-buddy.git",
    commit: "4b6c269fdb962f7c004e93199169b22a564a2d43", // 0.13.0
    installed: "\"crab-buddy@",
};

/// Clawd de compañía (Apache 2.0). Sus sugerencias gastan cuota: Telar las apaga.
const PET: Plugin = Plugin {
    name: "clawd-pet",
    repo: "https://github.com/HaHa-B0t/clawd-pet.git",
    commit: "a52dda1282905075ae207ffef0c3351515e39581", // 0.4.0
    installed: "\"clawd-pet@",
};

/// busy-clawd redibujado para terminal (MIT).
const BUSY_TERM: Plugin = Plugin {
    name: "busy-clawd-terminal",
    repo: "https://github.com/FrediFrech/busy-clawd-terminal.git",
    commit: "9f1e7cb676502bde5ad72ca43676c6506c93c33b", // 2.1.1
    installed: "\"busy-clawd-terminal@",
};

const ALL: [&Plugin; 6] = [&CLAWD, &SKINS, &BUDDY, &CRAB, &PET, &BUSY_TERM];

fn by_name(name: &str) -> Option<&'static Plugin> {
    ALL.into_iter().find(|p| p.name == name)
}

/// La mascota elegida en Ajustes; «clawd» es busy-clawd, como se guardaba antes de haber más.
pub fn mascot(choice: &str) -> Option<&'static Plugin> {
    match choice {
        "clawd" => Some(&CLAWD),
        other => by_name(other).filter(|p| p.name != SKINS.name),
    }
}

fn folder(app: &AppHandle, p: &Plugin) -> Option<PathBuf> {
    Some(app.path().app_local_data_dir().ok()?.join(format!("{}-{}", p.name, &p.commit[..7])))
}

/// Quien ya lo tiene instalado en Claude Code no necesita una segunda copia.
fn installed_in_claude(p: &Plugin) -> bool {
    let Some(home) = std::env::var_os("USERPROFILE") else { return false };
    std::fs::read_to_string(Path::new(&home).join(".claude/plugins/installed_plugins.json"))
        .is_ok_and(|s| s.contains(p.installed))
}

/// Carpeta que hay que pasar a Claude Code, si está descargado.
pub fn plugin_dir(app: &AppHandle, p: &Plugin) -> Option<PathBuf> {
    folder(app, p).filter(|d| d.join(".claude-plugin/plugin.json").is_file() && !installed_in_claude(p))
}

/// El chat es de Telar y va dentro del programa: se escribe en disco para pasárselo a Claude Code.
pub fn chat_dir(app: &AppHandle) -> Option<PathBuf> {
    let dir = app.path().app_local_data_dir().ok()?.join("telar-chat");
    let files = [
        (".claude-plugin/plugin.json", include_str!("../../mods/telar-chat/.claude-plugin/plugin.json")),
        ("hooks/hooks.json", include_str!("../../mods/telar-chat/hooks/hooks.json")),
        ("hooks/register.tsx", include_str!("../../mods/telar-chat/hooks/register.tsx")),
    ];
    for (name, text) in files {
        let path = dir.join(name);
        // Solo si cambia: reescribirlo recargaría el mod en los terminales abiertos.
        if std::fs::read_to_string(&path).is_ok_and(|old| old == text) {
            continue;
        }
        std::fs::create_dir_all(path.parent()?).ok()?;
        std::fs::write(&path, text).ok()?;
    }
    Some(dir)
}

fn git(dir: &Path, args: &[&str]) -> Result<(), String> {
    let mut cmd = std::process::Command::new("git");
    cmd.arg("-C").arg(dir).args(args);
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut cmd, 0x0800_0000); // sin ventana de consola
    let out = cmd.output().map_err(|e| format!("{}: {e}", tr("No se pudo ejecutar git", "Couldn't run git")))?;
    if out.status.success() {
        return Ok(());
    }
    Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
}

#[tauri::command(async)]
pub fn plugin_install(app: AppHandle, name: String) -> Result<(), String> {
    let p = by_name(&name).ok_or_else(|| tr("Mod desconocido", "Unknown mod"))?;
    let dir = folder(&app, p).ok_or_else(|| tr("No hay carpeta de datos", "No data folder"))?;
    if installed_in_claude(p) || dir.join(".claude-plugin/plugin.json").is_file() {
        return Ok(());
    }
    // Se descarga aparte y se renombra al final: una descarga a medias nunca se carga.
    let part = dir.with_extension("part");
    let _ = std::fs::remove_dir_all(&part);
    std::fs::create_dir_all(&part).map_err(|e| e.to_string())?;
    git(&part, &["init", "-q"])?;
    git(&part, &["fetch", "-q", "--depth", "1", p.repo, p.commit])?;
    git(&part, &["checkout", "-q", "FETCH_HEAD"])?;
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::rename(&part, &dir).map_err(|e| e.to_string())
}
