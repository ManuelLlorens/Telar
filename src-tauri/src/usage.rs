//! Consumo del plan, tal como lo guarda Claude Code en su caché. No se leen credenciales.
use crate::{i18n::tr, sessions::claude_dir};
use serde::Serialize;
use serde_json::{json, Value};
use std::{path::PathBuf, process::Command};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    fetched_at: u64,
    /// {kind, percent, resets_at, severity, scope}
    limits: Value,
}

pub fn config_file() -> Option<PathBuf> {
    match std::env::var_os("CLAUDE_CONFIG_DIR") {
        Some(_) => Some(claude_dir()?.join(".claude.json")),
        None => Some(std::env::home_dir()?.join(".claude.json")),
    }
}

pub fn read() -> Option<Usage> {
    let v: Value = serde_json::from_slice(&std::fs::read(config_file()?).ok()?).ok()?;
    let cache = &v["cachedUsageUtilization"];
    let u = &cache["utilization"];
    let limits = if u["limits"].as_array().is_some_and(|l| !l.is_empty()) {
        u["limits"].clone()
    } else {
        let row = |kind: &str, w: &Value| {
            w["utilization"].is_number().then(|| json!({"kind": kind, "percent": w["utilization"], "resets_at": w["resets_at"]}))
        };
        json!([row("session", &u["five_hour"]), row("weekly_all", &u["seven_day"])]
            .into_iter()
            .flatten()
            .collect::<Vec<_>>())
    };
    Some(Usage { fetched_at: cache["fetchedAtMs"].as_u64()?, limits })
}

/// `/usage` es un comando local de Claude Code: consulta el consumo sin gastar tokens.
pub fn refresh() -> Result<(), String> {
    let mut cmd = Command::new("claude");
    cmd.args(["-p", "/usage", "--no-session-persistence", "--strict-mcp-config"])
        .args(["--settings", r#"{"disableAllHooks":true}"#])
        .current_dir(std::env::temp_dir())
        .env_remove("CLAUDECODE")
        .stdin(std::process::Stdio::null());
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut cmd, 0x0800_0000); // sin ventana de consola
    let out = cmd.output().map_err(|e| format!("{}: {e}", tr("No se pudo consultar el uso", "Couldn't check usage")))?;
    if out.status.success() { Ok(()) } else { Err(tr("Claude Code no devolvió el uso.", "Claude Code didn't return the usage.").into()) }
}
