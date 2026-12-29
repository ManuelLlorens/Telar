//! Lo que Claude Code permite configurar, para el panel «Claude»: CLAUDE.md, memoria, permisos,
//! skills, plugins, hooks, subagentes y cuánto se conservan las conversaciones.
use std::collections::HashMap;
use crate::{err, i18n::tr, mcp, sessions::claude_dir, Res};
use serde::Serialize;
use serde_json::{json, Map, Value};
use std::{
    fs,
    path::{Path, PathBuf},
};

#[derive(Serialize)]
pub struct File {
    path: String,
    name: String,
    scope: &'static str,
    exists: bool,
}

#[derive(Serialize)]
pub struct Item {
    name: String,
    scope: &'static str,
    about: String,
    path: String,
    on: bool,
}

#[derive(Serialize)]
pub struct Permissions {
    scope: &'static str,
    path: String,
    allow: Vec<String>,
    ask: Vec<String>,
    deny: Vec<String>,
    mode: Option<String>,
    error: Option<String>,
}

#[derive(Serialize)]
pub struct Hook {
    scope: &'static str,
    event: String,
    matcher: String,
    command: String,
}

#[derive(Serialize)]
pub struct Overview {
    docs: Vec<File>,
    memory: Vec<File>,
    permissions: Vec<Permissions>,
    cleanup: Option<u64>,
    skills: Vec<Item>,
    agents: Vec<Item>,
    hooks: Vec<Hook>,
}

fn base() -> Res<PathBuf> {
    claude_dir().ok_or_else(|| tr("No se encuentra la carpeta.", "Folder not found.").into())
}

fn text(p: &Path) -> String {
    p.to_string_lossy().into_owned()
}

/// Claude Code nombra la carpeta de cada proyecto cambiando por «-» todo lo que no sea letra o cifra.
fn slug(path: &str) -> String {
    path.trim_end_matches(['/', '\\']).chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect()
}

fn file(path: PathBuf, name: &str, scope: &'static str) -> File {
    File { name: name.into(), scope, exists: path.is_file(), path: text(&path) }
}

/// Los CLAUDE.md que Claude Code carga para este proyecto, existan o no.
fn docs(base: &Path, project: Option<&Path>) -> Vec<File> {
    let mut found = vec![file(base.join("CLAUDE.md"), "CLAUDE.md", "user")];
    if let Some(p) = project {
        found.push(file(p.join("CLAUDE.md"), "CLAUDE.md", "project"));
        let inner = p.join(".claude/CLAUDE.md");
        if inner.is_file() {
            found.push(file(inner, ".claude/CLAUDE.md", "project"));
        }
        found.push(file(p.join("CLAUDE.local.md"), "CLAUDE.local.md", "local"));
    }
    found
}

fn markdown(dir: &Path) -> Vec<PathBuf> {
    let mut found: Vec<PathBuf> = fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|e| e == "md") && p.is_file())
        .collect();
    // El índice, primero.
    found.sort_by_key(|p| (p.file_name().is_some_and(|n| n != "MEMORY.md"), p.clone()));
    found
}

fn memory(base: &Path, project: Option<&str>) -> Vec<File> {
    let Some(project) = project else { return vec![] };
    markdown(&base.join("projects").join(slug(project)).join("memory"))
        .into_iter()
        .map(|p| {
            let name = p.file_name().unwrap_or_default().to_string_lossy().into_owned();
            File { name, scope: "project", exists: true, path: text(&p) }
        })
        .collect()
}

fn settings_files(base: &Path, project: Option<&Path>) -> Vec<(&'static str, PathBuf)> {
    let mut found = vec![("user", base.join("settings.json"))];
    if let Some(p) = project {
        // Con la carpeta de usuario como proyecto, el suyo es el de usuario.
        if p.join(".claude") != base {
            found.push(("project", p.join(".claude/settings.json")));
        }
        found.push(("local", p.join(".claude/settings.local.json")));
    }
    found
}

/// Vacío si el archivo no existe; error si no se entiende, para no sobrescribirlo.
fn load(path: &Path) -> Res<Map<String, Value>> {
    let raw = match fs::read_to_string(path) {
        Ok(raw) => raw,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Map::new()),
        Err(e) => return Err(err(e)),
    };
    if raw.trim().is_empty() {
        return Ok(Map::new());
    }
    serde_json::from_str(raw.trim_start_matches('\u{feff}')).map_err(|e| {
        format!("{}: {} ({e})", tr("No se entiende el archivo y no se toca", "The file can't be parsed and is left alone"), text(path))
    })
}

/// Entero o nada: se escribe aparte y se cambia de nombre.
fn write(path: &Path, content: &str) -> Res<()> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(err)?;
    }
    let mut tmp = path.as_os_str().to_owned();
    tmp.push(".telar-tmp");
    fs::write(&tmp, content).map_err(err)?;
    fs::rename(&tmp, path).map_err(err)
}

fn save(path: &Path, value: Map<String, Value>) -> Res<()> {
    write(path, &(serde_json::to_string_pretty(&value).map_err(err)? + "\n"))
}

fn strings(v: Option<&Value>) -> Vec<String> {
    v.and_then(Value::as_array).map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default()
}

/// `name` y `description` de la cabecera de un SKILL.md o de un subagente.
fn front(content: &str, key: &str) -> Option<String> {
    let mut lines = content.lines();
    if lines.next()?.trim() != "---" {
        return None;
    }
    let mut lines = lines.take_while(|l| l.trim() != "---");
    let value = lines.find_map(|l| l.strip_prefix(key)?.strip_prefix(':'))?.trim();
    // Un bloque (`>` o `|`) sigue en la línea siguiente.
    let value = if value.starts_with(['>', '|']) { lines.next()?.trim() } else { value };
    Some(value.trim_matches(['"', '\'']).to_string())
}

fn item(path: PathBuf, fallback: String, scope: &'static str) -> Option<Item> {
    let content = fs::read_to_string(&path).ok()?;
    Some(Item {
        name: front(&content, "name").unwrap_or(fallback),
        about: front(&content, "description").unwrap_or_default(),
        scope,
        path: text(&path),
        on: true,
    })
}

fn roots(base: &Path, project: Option<&Path>) -> Vec<(&'static str, PathBuf)> {
    let mut found = vec![("user", base.to_path_buf())];
    // Con la carpeta de usuario como proyecto, lo suyo saldría dos veces.
    if let Some(p) = project.map(|p| p.join(".claude")).filter(|p| p != base) {
        found.push(("project", p));
    }
    found
}

fn skills(base: &Path, project: Option<&Path>) -> Vec<Item> {
    // Manda el ajuste más cercano: el local, después el del proyecto y después el de usuario.
    let mut states = Map::new();
    for (_, path) in settings_files(base, project) {
        if let Some(Value::Object(o)) = load(&path).unwrap_or_default().remove("skillOverrides") {
            states.extend(o);
        }
    }
    let mut found = Vec::new();
    for (scope, root) in roots(base, project) {
        for entry in fs::read_dir(root.join("skills")).into_iter().flatten().flatten() {
            let folder = entry.file_name().to_string_lossy().into_owned();
            if let Some(mut s) = item(entry.path().join("SKILL.md"), folder, scope) {
                s.on = states.get(&s.name).and_then(Value::as_str) != Some("off");
                found.push(s);
            }
        }
    }
    found.sort_by_key(|s| (s.scope != "user", s.name.to_lowercase()));
    found
}

fn agents(base: &Path, project: Option<&Path>) -> Vec<Item> {
    roots(base, project)
        .into_iter()
        .flat_map(|(scope, root)| {
            markdown(&root.join("agents")).into_iter().filter_map(move |p| {
                let name = p.file_stem().unwrap_or_default().to_string_lossy().into_owned();
                item(p, name, scope)
            })
        })
        .collect()
}

fn hooks(scope: &'static str, settings: &Map<String, Value>) -> Vec<Hook> {
    let mut found = Vec::new();
    for (event, groups) in settings.get("hooks").and_then(Value::as_object).into_iter().flatten() {
        for group in groups.as_array().into_iter().flatten() {
            let matcher = group["matcher"].as_str().unwrap_or_default();
            for hook in group["hooks"].as_array().into_iter().flatten() {
                let command = ["command", "prompt", "url"].iter().find_map(|k| hook[k].as_str()).unwrap_or_default();
                found.push(Hook { scope, event: event.clone(), matcher: matcher.into(), command: command.into() });
            }
        }
    }
    found
}

#[tauri::command(async)]
pub fn claude_overview(project: Option<String>) -> Res<Overview> {
    let base = base()?;
    let folder = project.as_deref().map(Path::new).filter(|p| p.is_dir());
    let mut permissions = Vec::new();
    let mut hooked = Vec::new();
    let mut cleanup = None;
    for (scope, path) in settings_files(&base, folder) {
        let (settings, error) = match load(&path) {
            Ok(s) => (s, None),
            Err(e) => (Map::new(), Some(e)),
        };
        let p = settings.get("permissions");
        let list = |k: &str| strings(p.and_then(|p| p.get(k)));
        permissions.push(Permissions {
            scope,
            path: text(&path),
            allow: list("allow"),
            ask: list("ask"),
            deny: list("deny"),
            mode: p.and_then(|p| p["defaultMode"].as_str()).map(String::from),
            error,
        });
        if scope == "user" {
            cleanup = settings.get("cleanupPeriodDays").and_then(Value::as_u64);
        }
        hooked.extend(hooks(scope, &settings));
    }
    Ok(Overview {
        docs: docs(&base, folder),
        memory: memory(&base, folder.and(project.as_deref())),
        permissions,
        cleanup,
        skills: skills(&base, folder),
        agents: agents(&base, folder),
        hooks: hooked,
    })
}

/// Solo se lee lo que el panel enseña, y solo se escribe en los CLAUDE.md y la memoria.
fn allowed(project: Option<&str>, path: &str, writing: bool) -> Res<PathBuf> {
    let base = base()?;
    let folder = project.map(Path::new).filter(|p| p.is_dir());
    let mut ok: Vec<String> = docs(&base, folder).into_iter().chain(memory(&base, folder.and(project))).map(|f| f.path).collect();
    if !writing {
        ok.extend(skills(&base, folder).into_iter().chain(agents(&base, folder)).map(|i| i.path));
    }
    ok.iter()
        .any(|p| p == path)
        .then(|| PathBuf::from(path))
        .ok_or_else(|| tr("Ese archivo no se puede tocar desde aquí.", "That file can't be touched from here.").into())
}

#[tauri::command(async)]
pub fn claude_read(project: Option<String>, path: String) -> Res<String> {
    let path = allowed(project.as_deref(), &path, false)?;
    match fs::read_to_string(&path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(String::new()),
        other => other.map_err(err),
    }
}

#[tauri::command(async)]
pub fn claude_write(project: Option<String>, path: String, content: String) -> Res<()> {
    write(&allowed(project.as_deref(), &path, true)?, &content)
}

/// Borra un recuerdo y su línea del índice.
#[tauri::command(async)]
pub fn claude_forget(project: String, path: String) -> Res<()> {
    let base = base()?;
    let found = memory(&base, Some(&project)).into_iter().find(|f| f.path == path);
    let Some(found) = found.filter(|f| f.name != "MEMORY.md") else {
        return Err(tr("Ese archivo no se puede borrar desde aquí.", "That file can't be deleted from here.").into());
    };
    let path = PathBuf::from(found.path);
    fs::remove_file(&path).map_err(err)?;
    let index = path.with_file_name("MEMORY.md");
    if let Ok(content) = fs::read_to_string(&index) {
        let link = format!("]({})", found.name);
        let kept: String = content.split_inclusive('\n').filter(|l| !l.contains(&link)).collect();
        if kept != content {
            write(&index, &kept)?;
        }
    }
    Ok(())
}

fn settings_file(project: Option<&str>, scope: &str) -> Res<PathBuf> {
    let base = base()?;
    let folder = project.map(Path::new).filter(|p| p.is_dir());
    settings_files(&base, folder)
        .into_iter()
        .find(|(s, _)| *s == scope)
        .map(|(_, p)| p)
        .ok_or_else(|| tr("Falta el proyecto.", "Missing project.").into())
}

/// Cambia una clave de un objeto de los ajustes; sin valor, la quita.
fn put(settings: &mut Map<String, Value>, object: &str, key: &str, value: Option<Value>) {
    let entry = settings.entry(object).or_insert_with(|| json!({}));
    if let Value::Object(o) = entry {
        match value {
            Some(v) => {
                o.insert(key.into(), v);
            }
            None => {
                o.shift_remove(key);
            }
        }
        if o.is_empty() {
            settings.shift_remove(object);
        }
    }
}

#[tauri::command(async)]
pub fn claude_permissions(
    project: Option<String>,
    scope: String,
    allow: Vec<String>,
    ask: Vec<String>,
    deny: Vec<String>,
    mode: Option<String>,
) -> Res<()> {
    let path = settings_file(project.as_deref(), &scope)?;
    let mut settings = load(&path)?;
    for (key, rules) in [("allow", allow), ("ask", ask), ("deny", deny)] {
        put(&mut settings, "permissions", key, (!rules.is_empty()).then(|| json!(rules)));
    }
    put(&mut settings, "permissions", "defaultMode", mode.filter(|m| !m.is_empty()).map(Value::String));
    save(&path, settings)
}

#[tauri::command(async)]
pub fn claude_cleanup(days: u32) -> Res<()> {
    // Claude Code rechaza el 0.
    if days == 0 {
        return Err(tr("Tiene que ser al menos 1 día.", "It has to be at least 1 day.").into());
    }
    let path = settings_file(None, "user")?;
    let mut settings = load(&path)?;
    settings.insert("cleanupPeriodDays".into(), json!(days));
    save(&path, settings)
}

/// Con un proyecto elegido el cambio va a sus ajustes locales y solo le afecta a él.
#[tauri::command(async)]
pub fn claude_skill(project: Option<String>, names: Vec<String>, on: bool) -> Res<()> {
    let path = settings_file(project.as_deref(), own(&project))?;
    let mut settings = load(&path)?;
    for name in &names {
        put(&mut settings, "skillOverrides", name, (!on).then(|| json!("off")));
    }
    save(&path, settings.clone())?;
    // Si la apaga otro ajuste, quitar el de aquí no basta.
    if on {
        let off: Vec<_> = skills(&base()?, project.as_deref().map(Path::new))
            .into_iter()
            .filter(|s| !s.on && names.contains(&s.name))
            .collect();
        if !off.is_empty() {
            for s in off {
                put(&mut settings, "skillOverrides", &s.name, Some(json!("on")));
            }
            save(&path, settings)?;
        }
    }
    Ok(())
}

#[tauri::command(async)]
pub fn claude_plugins(project: Option<String>) -> Res<Value> {
    serde_json::from_str(&mcp::run(project, &["plugin", "list", "--json"])?).map_err(err)
}

/// Los tokens que un plugin añade a cada sesión, según `claude plugin details`.
fn always_on(details: &str) -> Option<u32> {
    let rest = details.split_once("Always-on:")?.1.split_once('~')?.1;
    let number: String = rest.chars().take_while(|c| c.is_ascii_digit() || matches!(c, '.' | ',' | 'k')).collect();
    match number.strip_suffix('k') {
        Some(n) => n.parse::<f64>().ok().map(|n| (n * 1000.0) as u32),
        None => number.replace([',', '.'], "").parse().ok(),
    }
}

#[tauri::command(async)]
pub fn claude_plugin_costs(project: Option<String>, ids: Vec<String>) -> HashMap<String, u32> {
    let mut costs = HashMap::new();
    // Cada consulta arranca `claude`: unas pocas a la vez.
    for some in ids.chunks(6) {
        std::thread::scope(|scope| {
            let asked: Vec<_> = some
                .iter()
                .map(|id| {
                    let project = project.clone();
                    scope.spawn(move || {
                        let out = mcp::run(project, &["plugin", "details", mcp::check(id).ok()?]).ok()?;
                        Some((id.clone(), always_on(&out)?))
                    })
                })
                .collect();
            costs.extend(asked.into_iter().filter_map(|t| t.join().ok().flatten()));
        });
    }
    costs
}

#[tauri::command(async)]
pub fn claude_plugin(project: Option<String>, ids: Vec<String>, on: bool) -> Res<()> {
    // Se escribe aquí y no con `claude plugin disable`, que apaga en todas partes los instalados para el usuario.
    let path = settings_file(project.as_deref(), own(&project))?;
    let mut settings = load(&path)?;
    for id in &ids {
        put(&mut settings, "enabledPlugins", id, Some(json!(on)));
    }
    save(&path, settings)
}

fn own(project: &Option<String>) -> &'static str {
    if project.is_some() { "local" } else { "user" }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_what_a_plugin_costs() {
        assert_eq!(always_on("Projected token cost\n  Always-on:   ~3003 tok   added"), Some(3003));
        assert_eq!(always_on("Always-on: ~1.9k tok"), Some(1900));
        assert_eq!(always_on("nada"), None);
    }

    #[test]
    fn names_project_folders_like_claude() {
        assert_eq!(slug("D:\\Personal\\Telar"), "D--Personal-Telar");
        assert_eq!(slug("/home/ana/mi.web/"), "-home-ana-mi-web");
    }

    #[test]
    fn reads_the_header() {
        let md = "---\nname: \"uno\"\ndescription: >\n  Hace cosas\n---\n\nname: no";
        assert_eq!(front(md, "name").as_deref(), Some("uno"));
        assert_eq!(front(md, "description").as_deref(), Some("Hace cosas"));
        assert_eq!(front("name: x", "name"), None);
    }

    #[test]
    fn edits_settings_without_reordering() {
        let mut s: Map<String, Value> = serde_json::from_str(r#"{"z":1,"permissions":{"deny":["a"]},"b":2}"#).unwrap();
        put(&mut s, "permissions", "allow", Some(json!(["x"])));
        put(&mut s, "permissions", "deny", None);
        assert_eq!(serde_json::to_string(&s).unwrap(), r#"{"z":1,"permissions":{"allow":["x"]},"b":2}"#);
        put(&mut s, "permissions", "allow", None);
        assert_eq!(serde_json::to_string(&s).unwrap(), r#"{"z":1,"b":2}"#);
    }
}
