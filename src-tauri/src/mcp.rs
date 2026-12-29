//! Servidores MCP y conectores. Todo pasa por `claude mcp`: no se tocan sus archivos.
use crate::{claude_command, err, i18n::tr, spawn_terminal, Res, Terms};
use serde::{Deserialize, Serialize};
use std::{path::PathBuf, process::Command};
use tauri::{
    ipc::{Channel, InvokeResponseBody},
    AppHandle, State,
};

#[derive(Serialize)]
pub struct Server {
    name: String,
    target: String,
    /// ok, auth, error u other.
    state: &'static str,
    detail: String,
}

#[derive(Deserialize)]
pub struct NewServer {
    name: String,
    transport: String,
    scope: String,
    /// URL, o programa y argumentos ya separados.
    target: Vec<String>,
    /// `CLAVE=valor` para stdio; `Cabecera: valor` para HTTP y SSE.
    extra: Vec<String>,
}

/// Los ámbitos «local» y «project» dependen de la carpeta desde la que se ejecuta.
fn folder(cwd: Option<String>) -> Res<PathBuf> {
    cwd.map(PathBuf::from)
        .filter(|p| p.is_dir())
        .or_else(std::env::home_dir)
        .ok_or_else(|| tr("No se encuentra la carpeta.", "Folder not found.").into())
}

pub fn run(cwd: Option<String>, args: &[&str]) -> Res<String> {
    let mut cmd = Command::new("claude");
    cmd.args(args).current_dir(folder(cwd)?).stdin(std::process::Stdio::null());
    for (k, _) in std::env::vars_os() {
        if crate::inherited(&k) {
            cmd.env_remove(&k);
        }
    }
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut cmd, 0x0800_0000); // sin ventana de consola
    let out = cmd.output().map_err(|e| format!("{}: {e}", tr("No se pudo ejecutar «claude»", "Couldn't run “claude”")))?;
    let stdout = String::from_utf8_lossy(&out.stdout).into_owned();
    if out.status.success() {
        return Ok(stdout);
    }
    let stderr = String::from_utf8_lossy(&out.stderr);
    let message = if stderr.trim().is_empty() { stdout.trim() } else { stderr.trim() };
    Err(message.to_string())
}

/// Línea de `claude mcp list`: `nombre: destino - ✔ Connected`.
fn parse(line: &str) -> Option<Server> {
    let (name, rest) = line.split_once(": ")?;
    let (target, status) = rest.rsplit_once(" - ")?;
    let detail = status.trim_start_matches(|c: char| !c.is_alphabetic()).trim();
    let lower = detail.to_lowercase();
    let state = if lower.starts_with("connected") {
        "ok"
    } else if lower.contains("auth") {
        "auth"
    } else if lower.contains("fail") || lower.contains("error") {
        "error"
    } else {
        "other"
    };
    Some(Server {
        name: name.trim().into(),
        target: target.trim_end_matches([' ', '-']).trim().into(),
        state,
        detail: detail.into(),
    })
}

/// Ni los nombres ni los valores pueden colarse como opciones de la orden.
pub fn check(value: &str) -> Res<&str> {
    if value.trim().is_empty() || value.starts_with('-') {
        return Err(format!("{}: «{value}»", tr("Valor no válido", "Invalid value")));
    }
    Ok(value)
}

fn servers(cwd: Option<String>) -> Res<Vec<Server>> {
    Ok(run(cwd, &["mcp", "list"])?.lines().filter_map(parse).collect())
}

fn json(path: &std::path::Path) -> serde_json::Value {
    std::fs::read_to_string(path).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
}

fn names(v: &serde_json::Value) -> impl Iterator<Item = String> + '_ {
    v["mcpServers"].as_object().into_iter().flat_map(|o| o.keys().cloned())
}

/// Nombres de los servidores propios de una carpeta (ámbito local o `.mcp.json`). De esos
/// archivos solo se miran los nombres: el resto puede llevar claves.
fn own(folder: &str) -> Vec<String> {
    let config = crate::usage::config_file().map(|p| json(&p)).unwrap_or_default();
    let key = |p: &str| {
        let p = p.replace('\\', "/");
        let p = p.trim_end_matches('/');
        if cfg!(windows) { p.to_lowercase() } else { p.to_string() }
    };
    let local = config["projects"].as_object().into_iter().flatten().filter(|(p, _)| key(p) == key(folder));
    local.flat_map(|(_, entry)| names(entry)).chain(names(&json(&PathBuf::from(folder).join(".mcp.json")))).collect()
}

/// Con carpeta, solo los suyos; sin ella, los comunes a todos los proyectos.
#[tauri::command(async)]
pub fn mcp_list(cwd: Option<String>) -> Res<Vec<Server>> {
    let Some(folder) = cwd else { return servers(None) };
    let own = own(&folder);
    // Sin servidores propios no hace falta preguntar.
    if own.is_empty() {
        return Ok(Vec::new());
    }
    let mut list = servers(Some(folder))?;
    list.retain(|s| own.contains(&s.name));
    Ok(list)
}

#[tauri::command(async)]
pub fn mcp_add(cwd: Option<String>, server: NewServer) -> Res<()> {
    let name = check(&server.name)?;
    let stdio = server.transport == "stdio";
    let mut args = vec!["add", "--transport", &server.transport, "--scope", &server.scope, name];
    let (first, rest) = server.target.split_first().ok_or_else(|| tr("Falta la URL o el comando.", "Missing URL or command."))?;
    if !stdio {
        args.push(check(first)?);
    }
    // -e y -H admiten varios valores: van detrás del nombre para no tragárselo.
    for value in &server.extra {
        args.extend([if stdio { "-e" } else { "-H" }, check(value)?]);
    }
    if stdio {
        args.extend(["--", first]);
        args.extend(rest.iter().map(String::as_str));
    }
    args.insert(0, "mcp");
    run(cwd, &args).map(drop)
}

#[tauri::command(async)]
pub fn mcp_remove(cwd: Option<String>, name: String) -> Res<()> {
    run(cwd, &["mcp", "remove", check(&name)?]).map(drop)
}

/// La autenticación abre el navegador y puede pedir datos: necesita un terminal.
#[tauri::command(async)]
pub fn mcp_login(
    app: AppHandle,
    terms: State<Terms>,
    key: String,
    name: String,
    cwd: Option<String>,
    cols: u16,
    rows: u16,
    output: Channel<InvokeResponseBody>,
) -> Res<()> {
    let mut cmd = claude_command(folder(cwd).map_err(err)?);
    cmd.args(["mcp", "login", check(&name)?]);
    spawn_terminal(app, &terms, key, cmd, cols, rows, output).map(drop)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_list_lines() {
        let s = parse("claude.ai Google Docs: https://x.com/mcp/v1 - ✔ Connected").unwrap();
        assert_eq!((s.name.as_str(), s.state), ("claude.ai Google Docs", "ok"));
        let s = parse("plugin:design:slack: https://mcp.slack.com/mcp (HTTP) - ! Needs authentication").unwrap();
        assert_eq!((s.name.as_str(), s.state), ("plugin:design:slack", "auth"));
        let s = parse("plugin:design:google calendar:  (HTTP) - - Not configured").unwrap();
        assert_eq!((s.name.as_str(), s.target.as_str(), s.detail.as_str()), ("plugin:design:google calendar", "(HTTP)", "Not configured"));
        assert!(parse("Checking MCP server health…").is_none());
    }

    #[test]
    fn rejects_values_that_look_like_options() {
        assert!(check("--scope").is_err() && check(" ").is_err() && check("sentry").is_ok());
    }
}
