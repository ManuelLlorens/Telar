//! Motor de un proyecto y las órdenes que declara (`npm run`, `cargo test`…).
//! Nada se ejecuta aquí: solo se leen sus archivos.

use serde::Serialize;
use serde_json::Value;
use std::fs;
use std::path::Path;

#[derive(Serialize)]
pub struct Order {
    name: String,
    line: String,
}

#[derive(Serialize)]
pub struct Stack {
    engine: &'static str,
    /// Subcarpeta, relativa al proyecto; vacía en la raíz.
    dir: String,
    /// Carpeta donde se ejecutan.
    path: String,
    commands: Vec<Order>,
}

const SKIP: [&str; 7] = ["node_modules", "target", "vendor", "dist", "build", "out", "bin"];
const MAX_DIRS: usize = 40;
const MAX_ORDERS: usize = 30;

/// Los nombres salen del repositorio y acaban escritos en un terminal: solo los que no
/// puedan colar otra orden.
fn safe(name: &str) -> bool {
    !name.is_empty() && !name.starts_with('-') && name.chars().all(|c| c.is_alphanumeric() || "_.:-/@".contains(c))
}

fn read(dir: &Path, file: &str) -> Option<String> {
    let path = dir.join(file);
    // Un archivo enorme no es un manifiesto.
    if fs::metadata(&path).ok()?.len() > 1_000_000 {
        return None;
    }
    fs::read_to_string(path).ok().map(|t| t.trim_start_matches('\u{feff}').to_string())
}

fn has(dir: &Path, file: &str) -> bool {
    dir.join(file).exists()
}

fn order(name: &str, line: String) -> Order {
    Order { name: name.to_string(), line }
}

/// Las claves de un objeto de un JSON, como órdenes `{prefix} {clave}`.
fn keys(text: Option<String>, field: &str, prefix: &str) -> Vec<Order> {
    let value: Option<Value> = text.and_then(|t| serde_json::from_str(&t).ok());
    let Some(map) = value.as_ref().and_then(|v| v[field].as_object()) else { return vec![] };
    map.keys().filter(|k| safe(k)).map(|k| order(k, format!("{prefix} {k}"))).collect()
}

fn package_manager(dir: &Path) -> Option<&'static str> {
    [("pnpm-lock.yaml", "pnpm"), ("yarn.lock", "yarn"), ("bun.lockb", "bun"), ("bun.lock", "bun"), ("package-lock.json", "npm")]
        .iter()
        .find(|(file, _)| has(dir, file))
        .map(|(_, pm)| *pm)
}

/// Claves de una sección `[name]` de un TOML, sin interpretarlo entero.
fn toml_keys(text: &str, section: &str) -> Vec<String> {
    text.lines()
        .map(str::trim)
        .skip_while(|l| *l != section)
        .skip(1)
        .take_while(|l| !l.starts_with('['))
        .filter_map(|l| l.split_once('='))
        .map(|(k, _)| k.trim().trim_matches('"').to_string())
        .filter(|k| safe(k))
        .collect()
}

/// Objetivos de un Makefile o recetas sin parámetros de un justfile.
fn targets(text: &str) -> Vec<String> {
    let mut found: Vec<String> = vec![];
    for line in text.lines() {
        if line.starts_with([' ', '\t', '#', '.']) {
            continue;
        }
        let Some((name, rest)) = line.split_once(':') else { continue };
        let name = name.trim().trim_start_matches('@');
        // `X := y` es una variable, no un objetivo.
        if !rest.starts_with('=') && safe(name) && !name.contains(['/', ':']) && !found.iter().any(|f| f == name) {
            found.push(name.to_string());
        }
    }
    found
}

fn python(dir: &Path) -> Option<Vec<Order>> {
    let project = read(dir, "pyproject.toml");
    let requirements = read(dir, "requirements.txt");
    if project.is_none() && requirements.is_none() && !has(dir, "manage.py") {
        return None;
    }
    let project = project.unwrap_or_default();
    let tool = if has(dir, "uv.lock") {
        "uv run "
    } else if has(dir, "poetry.lock") {
        "poetry run "
    } else {
        ""
    };
    let mut orders = vec![];
    for section in ["[project.scripts]", "[tool.poetry.scripts]"] {
        orders.extend(toml_keys(&project, section).iter().map(|k| order(k, format!("{tool}{k}"))));
    }
    if has(dir, "manage.py") {
        orders.push(order("runserver", format!("{tool}python manage.py runserver")));
        orders.push(order("test", format!("{tool}python manage.py test")));
    } else if has(dir, "main.py") {
        orders.push(order("main.py", format!("{tool}python main.py")));
    }
    if has(dir, "tests") || project.contains("pytest") || requirements.is_some_and(|r| r.contains("pytest")) {
        orders.push(order("pytest", if tool.is_empty() { "python -m pytest".into() } else { format!("{tool}pytest") }));
    }
    Some(orders)
}

fn dotnet(dir: &Path) -> Option<Vec<Order>> {
    let extensions: Vec<String> = fs::read_dir(dir)
        .ok()?
        .flatten()
        .filter_map(|e| e.path().extension().map(|x| x.to_string_lossy().to_lowercase()))
        .collect();
    let project = extensions.iter().any(|x| x == "csproj" || x == "fsproj");
    if !project && !extensions.iter().any(|x| x == "sln" || x == "slnx") {
        return None;
    }
    let verbs: &[&str] = if project { &["run", "build", "test"] } else { &["build", "test"] };
    Some(verbs.iter().map(|v| order(v, format!("dotnet {v}"))).collect())
}

/// Los motores que hay en una carpeta. `manager` es el gestor de paquetes del proyecto,
/// que heredan los paquetes sin archivo de bloqueo propio.
fn stacks(dir: &Path, manager: &str) -> Vec<(&'static str, Vec<Order>)> {
    let mut found = vec![];
    if has(dir, "package.json") {
        let pm = package_manager(dir).unwrap_or(manager);
        found.push(("Node.js", keys(read(dir, "package.json"), "scripts", &format!("{pm} run"))));
    }
    if let Some(text) = read(dir, "deno.json").or_else(|| read(dir, "deno.jsonc")) {
        found.push(("Deno", keys(Some(text), "tasks", "deno task")));
    }
    if has(dir, "composer.json") {
        let mut orders = keys(read(dir, "composer.json"), "scripts", "composer run-script");
        orders.retain(|o| !o.name.starts_with("pre-") && !o.name.starts_with("post-"));
        found.push(("PHP", orders));
    }
    if let Some(manifest) = read(dir, "Cargo.toml") {
        let binary = has(dir, "src/main.rs") || has(dir, "src/bin") || manifest.contains("[[bin]]");
        let verbs = ["run", "build", "test", "check"].iter().filter(|v| binary || **v != "run");
        found.push(("Rust", verbs.map(|v| order(v, format!("cargo {v}"))).collect()));
    }
    if has(dir, "go.mod") {
        let mut orders = vec![order("build", "go build ./...".into()), order("test", "go test ./...".into())];
        if has(dir, "main.go") {
            orders.insert(0, order("run", "go run .".into()));
        }
        found.push(("Go", orders));
    }
    if let Some(orders) = python(dir) {
        found.push(("Python", orders));
    }
    if let Some(orders) = dotnet(dir) {
        found.push((".NET", orders));
    }
    if let Some(spec) = read(dir, "pubspec.yaml") {
        let flutter = spec.contains("sdk: flutter");
        let tool = if flutter { "flutter" } else { "dart" };
        let orders = ["run", "test"].iter().map(|v| order(v, format!("{tool} {v}"))).collect();
        found.push((if flutter { "Flutter" } else { "Dart" }, orders));
    }
    if let Some(text) = read(dir, "Makefile").or_else(|| read(dir, "makefile")) {
        found.push(("Make", targets(&text).iter().map(|t| order(t, format!("make {t}"))).collect()));
    }
    if let Some(text) = read(dir, "justfile").or_else(|| read(dir, "Justfile")) {
        found.push(("just", targets(&text).iter().map(|t| order(t, format!("just {t}"))).collect()));
    }
    found
}

/// La carpeta del proyecto y sus subcarpetas inmediatas.
pub fn detect(root: &Path) -> Vec<Stack> {
    let manager = package_manager(root).unwrap_or("npm");
    let mut dirs: Vec<String> = fs::read_dir(root)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| !n.starts_with('.') && !SKIP.contains(&n.as_str()))
        .collect();
    dirs.sort();
    dirs.truncate(MAX_DIRS);
    let mut all = vec![];
    for dir in std::iter::once(String::new()).chain(dirs) {
        let path = if dir.is_empty() { root.to_path_buf() } else { root.join(&dir) };
        for (engine, mut commands) in stacks(&path, manager) {
            commands.truncate(MAX_ORDERS);
            all.push(Stack { engine, dir: dir.clone(), path: path.to_string_lossy().into_owned(), commands });
        }
    }
    all
}

#[tauri::command(async)]
pub fn project_commands(path: String) -> Vec<Stack> {
    detect(Path::new(&path))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_stacks_and_commands() {
        let root = std::env::temp_dir().join(format!("telar-project-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("native/src")).unwrap();
        fs::create_dir_all(root.join("node_modules/x")).unwrap();
        fs::write(root.join("package.json"), r#"{"scripts":{"dev":"vite","x; rm -rf .":"no"}}"#).unwrap();
        fs::write(root.join("pnpm-lock.yaml"), "").unwrap();
        fs::write(root.join("node_modules/x/package.json"), "{}").unwrap();
        fs::write(root.join("native/Cargo.toml"), "[package]").unwrap();
        fs::write(root.join("native/src/main.rs"), "").unwrap();
        fs::write(root.join("Makefile"), "CC := gcc\n.PHONY: all\nall: build\n\techo: no\nbuild:\n").unwrap();
        let found = detect(&root);
        let lines: Vec<String> = found.iter().flat_map(|s| s.commands.iter().map(move |c| format!("{}|{}|{}", s.engine, s.dir, c.line))).collect();
        fs::remove_dir_all(&root).unwrap();
        assert_eq!(
            lines,
            [
                "Node.js||pnpm run dev", "Make||make all", "Make||make build",
                "Rust|native|cargo run", "Rust|native|cargo build", "Rust|native|cargo test", "Rust|native|cargo check",
            ]
        );
    }

    #[test]
    fn reads_python_script_names() {
        assert_eq!(toml_keys("[project]\nname = \"a\"\n[project.scripts]\nserve = \"a:main\"\n[x]\ny = 1", "[project.scripts]"), ["serve"]);
    }
}
