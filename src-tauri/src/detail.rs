//! Plan, archivos e imágenes de una sesión, leídos de su transcripción.
//! Solo se leen los bytes añadidos desde la última vez: puede ocupar cientos de MB.
use crate::i18n::tr;
use base64::Engine;
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::{HashMap, HashSet},
    fs::{self, File},
    io::{BufRead, BufReader, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::Mutex,
};

#[derive(Clone, Serialize)]
pub struct Task {
    id: String,
    text: String,
    status: String,
}

#[derive(Clone, Serialize)]
pub struct Touched {
    path: String,
    created: bool,
    edits: u32,
    exists: bool,
    #[serde(skip)]
    at: String,
}

#[derive(Clone, Serialize)]
pub struct Image {
    /// Posición de la línea en el archivo y orden de la imagen dentro de ella.
    offset: u64,
    index: usize,
    label: String,
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Detail {
    tasks: Vec<Task>,
    /// El plan viene de la app de escritorio, que da por hecho el último paso al acabar.
    app_plan: bool,
    plan_doc: Option<String>,
    files: Vec<Touched>,
    images: Vec<Image>,
    background: Vec<Background>,
    links: Vec<String>,
}

/// Subagente u orden lanzados en segundo plano de los que aún no se sabe que hayan acabado.
#[derive(Clone, Serialize)]
pub struct Background {
    id: String,
    label: String,
    at: String,
    /// Archivo donde Claude Code va guardando la salida de la orden.
    output: Option<String>,
    /// Último porcentaje que ha escrito, si escribe alguno.
    progress: Option<u8>,
    /// Orden que Claude está esperando, no una tarea apartada.
    foreground: bool,
    /// Archivo al que la propia orden desvía su salida.
    #[serde(skip)]
    redirect: Option<String>,
}

#[derive(Default)]
struct Scan {
    links: Vec<String>,
    /// Órdenes de consola sin resultado todavía.
    shells: Vec<Background>,
    background: Vec<Background>,
    /// Salida de cada tarea lanzada, también cuando ya ha terminado.
    outputs: HashMap<String, String>,
    redirects: HashMap<String, String>,
    offset: u64,
    pending: HashMap<String, (String, Value)>,
    seen: HashSet<String>,
    tasks: Vec<Task>,
    app_plan: bool,
    plan_doc: Option<String>,
    files: HashMap<String, Touched>,
    images: Vec<Image>,
}

#[derive(Default)]
pub struct Scans(Mutex<HashMap<PathBuf, Scan>>);

fn text(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Array(a) => a.iter().filter_map(|b| b["text"].as_str()).collect::<Vec<_>>().join("\n"),
        _ => String::new(),
    }
}

/// «Output is being written to: C:\…\tasks\x.output. …»
fn output_path(result: &str) -> Option<String> {
    let rest = result.split_once("Output is being written to: ")?.1;
    let end = rest.find(".output")? + ".output".len();
    Some(rest[..end].to_string())
}

/// El último archivo al que una orden desvía su salida (`> registro.log`), si es una ruta absoluta.
fn redirect(command: &str) -> Option<String> {
    command.match_indices('>').rev().find_map(|(i, _)| {
        let rest = &command[i + 1..];
        // Ni los errores (`2>`) ni las uniones (`>&1`).
        if command[..i].ends_with('2') || rest.starts_with(['&', '>']) {
            return None;
        }
        let rest = rest.trim_start();
        let path = match rest.chars().next()? {
            q @ ('"' | '\'') => rest[1..].split(q).next()?,
            _ => rest.split(|c: char| c.is_whitespace() || ";|&)".contains(c)).next()?,
        };
        // Git Bash escribe `C:\…` como `/c/…`.
        let path = match path.as_bytes() {
            [b'/', d, b'/', ..] if cfg!(windows) && d.is_ascii_alphabetic() => format!("{}:{}", d.to_ascii_uppercase() as char, &path[2..]),
            _ => path.to_string(),
        };
        (path != "/dev/null" && Path::new(&path).is_absolute()).then_some(path)
    })
}

/// La salida de una tarea, precedida de lo que la orden haya desviado a un archivo.
fn task_text(file: &str, redirected: Option<&str>, max: u64) -> std::io::Result<String> {
    let own = tail(file, max)?;
    Ok(match redirected.and_then(|f| tail(f, max).ok()) {
        Some(other) => other + &own,
        None => own,
    })
}

/// Lo que cabe leer en pantalla: el final de la salida.
const TAIL: u64 = 64 * 1024;

/// Final de un archivo, como texto sin códigos de consola.
fn tail(file: &str, max: u64) -> std::io::Result<String> {
    use std::io::{Read, Seek, SeekFrom};
    let mut f = fs::File::open(file)?;
    let len = f.metadata()?.len();
    f.seek(SeekFrom::Start(len.saturating_sub(max)))?;
    let mut bytes = Vec::new();
    f.read_to_end(&mut bytes)?;
    Ok(plain(&String::from_utf8_lossy(&bytes)))
}

/// El avance más reciente: «45 %», «45.3%», «[3/12]» o «(3/12)».
fn progress(text: &str) -> Option<u8> {
    text.rsplit(['\n', '\r']).take(40).find_map(|line| {
        line.char_indices().rev().find_map(|(i, c)| match c {
            '%' if !line[i + 1..].starts_with(|c: char| c.is_alphanumeric()) => {
                let head = line[..i].trim_end();
                let start = head.rfind(|c: char| !c.is_ascii_digit() && c != '.').map_or(0, |p| p + head[p..].chars().next().map_or(1, char::len_utf8));
                head[start..].parse::<f32>().ok().filter(|n| (0.0..=100.0).contains(n)).map(|n| n as u8)
            }
            ']' | ')' => {
                let open = line[..i].rfind(['[', '('])?;
                let (n, m) = line[open + 1..i].split_once('/')?;
                let (n, m) = (n.trim().parse::<u64>().ok()?, m.trim().parse::<u64>().ok()?);
                (m > 0 && n <= m).then(|| (n * 100 / m) as u8)
            }
            _ => None,
        })
    })
}

/// Quita los códigos de color y de cursor de la consola.
fn plain(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut chars = s.chars();
    while let Some(c) = chars.next() {
        if c == '\x1b' {
            if chars.next() == Some('[') {
                chars.find(|c| c.is_ascii_alphabetic() || *c == '~');
            }
        } else if c == '\r' {
            // Un retorno suelto redibuja la línea: se muestra como otra.
            if chars.clone().next() != Some('\n') {
                out.push('\n');
            }
        } else {
            out.push(c);
        }
    }
    out
}

#[derive(Serialize)]
pub struct Output {
    text: String,
    running: bool,
    progress: Option<u8>,
}

pub fn output(scans: &Scans, path: &Path, task: &str) -> Result<Output, String> {
    let (file, redirected, running) = {
        let mut scans = scans.0.lock().unwrap();
        let s = scans.entry(path.into()).or_default();
        s.read(path).map_err(|e| e.to_string())?;
        (s.outputs.get(task).cloned(), s.redirects.get(task).cloned(), s.background.iter().any(|b| b.id == task))
    };
    let file = file.ok_or_else(|| tr("No se conoce la salida de esta tarea.", "This task's output is unknown."))?;
    let text = task_text(&file, redirected.as_deref(), TAIL).map_err(|_| tr("Claude Code ya ha borrado el archivo de salida.", "Claude Code has already deleted the output file."))?;
    let progress = progress(&text);
    Ok(Output { text, running, progress })
}

/// Las direcciones web de un texto, sin la puntuación ni las marcas que las rodean.
fn links(text: &str) -> Vec<String> {
    text.split(|c: char| c.is_whitespace() || "<>\"'`()[]{}|*«»".contains(c))
        .filter_map(|w| w.find("http://").or_else(|| w.find("https://")).map(|i| &w[i..]))
        .map(|u| u.trim_end_matches(['.', ',', ';', ':', '!', '?', '_']))
        // Los ejemplos con huecos o puntos suspensivos no llevan a ningún sitio.
        .filter(|u| !u.ends_with("//") && !u.contains('…') && !u.contains('$'))
        .map(str::to_string)
        .collect()
}

fn is_image(b: &Value) -> bool {
    b["type"] == "image" && b["source"]["data"].is_string()
}

/// Imágenes de un mensaje: las enviadas por el usuario y las devueltas por herramientas.
pub(crate) fn images_in(v: &Value) -> Vec<(&Value, Option<&str>)> {
    let mut out = vec![];
    for b in v["message"]["content"].as_array().into_iter().flatten() {
        if is_image(b) {
            out.push((b, None));
        }
        for c in b["content"].as_array().into_iter().flatten().filter(|c| is_image(c)) {
            out.push((c, b["tool_use_id"].as_str()));
        }
    }
    out
}

impl Scan {
    fn read(&mut self, path: &Path) -> std::io::Result<()> {
        let mut f = File::open(path)?;
        if f.metadata()?.len() < self.offset {
            *self = Scan::default();
        }
        f.seek(SeekFrom::Start(self.offset))?;
        let mut r = BufReader::with_capacity(1 << 20, f);
        let mut line = Vec::new();
        loop {
            line.clear();
            let n = r.read_until(b'\n', &mut line)?;
            if n == 0 || line.last() != Some(&b'\n') {
                return Ok(()); // una línea a medio escribir se lee la próxima vez
            }
            let at = self.offset;
            self.offset += n as u64;
            // Los registros "api-request" repiten el contenido de los mensajes.
            if line.starts_with(b"{\"type\":\"api-request") {
                continue;
            }
            let has = |s: &str| memchr::memmem::find(&line, s.as_bytes()).is_some();
            if has("<task-notification>") && has("<status>") {
                self.ended(&String::from_utf8_lossy(&line));
            }
            let linked = has("\"type\":\"text\"") && has("http");
            if !(linked || has("\"tool_use\"") || has("\"tool_result\"") || has("\"image\"")) {
                continue;
            }
            if let Ok(v) = serde_json::from_slice::<Value>(&line) {
                self.line(&v, at);
            }
        }
    }

    /// Quita las tareas en segundo plano que un aviso da por terminadas.
    fn ended(&mut self, line: &str) {
        for part in line.split("<task-id>").skip(1) {
            if let Some((id, _)) = part.split_once("</task-id>") {
                self.background.retain(|b| b.id != id);
            }
        }
    }

    fn line(&mut self, v: &Value, offset: u64) {
        if v["type"] != "user" && v["type"] != "assistant" {
            return;
        }
        for (index, (_, tool)) in images_in(v).into_iter().enumerate() {
            let label = match tool.map(|id| self.pending.get(id)) {
                None => tr("Enviada por ti", "Sent by you").into(),
                Some(Some((name, input))) => match input["file_path"].as_str() {
                    Some(p) => p.rsplit(['\\', '/']).next().unwrap_or(p).to_string(),
                    None => name.rsplit("__").next().unwrap_or(name).to_string(),
                },
                Some(None) => "Imagen".into(),
            };
            self.images.push(Image { offset, index, label });
        }
        let at = v["timestamp"].as_str().unwrap_or_default();
        for b in v["message"]["content"].as_array().into_iter().flatten() {
            if b["type"] == "text" && v["type"] == "assistant" {
                self.link(b["text"].as_str().unwrap_or_default());
            }
            if b["type"] == "tool_use" {
                let (Some(id), Some(name)) = (b["id"].as_str(), b["name"].as_str()) else { continue };
                if self.seen.insert(id.into()) {
                    self.started(name, &b["input"]);
                    self.pending.insert(id.into(), (name.into(), b["input"].clone()));
                    let input = &b["input"];
                    if matches!(name, "Bash" | "PowerShell") && input["run_in_background"] != true {
                        let label = input["description"].as_str().or(input["command"].as_str()).unwrap_or(name);
                        let label = label.chars().take(120).collect();
                        self.shells.push(Background { id: id.into(), label, at: at.into(), output: None, progress: None, foreground: true, redirect: None });
                    }
                }
            } else if b["type"] == "tool_result" {
                let Some(id) = b["tool_use_id"].as_str() else { continue };
                self.shells.retain(|s| s.id != id);
                if let Some((name, input)) = self.pending.remove(id) {
                    if b["is_error"] != true {
                        self.finished(&name, &input, &text(&b["content"]), &v["toolUseResult"], at);
                    }
                }
            }
        }
    }

    /// Guarda las direcciones que Claude escribe; las últimas 30, sin repetir.
    fn link(&mut self, text: &str) {
        for url in links(text) {
            self.links.retain(|l| *l != url);
            self.links.push(url);
        }
        let extra = self.links.len().saturating_sub(30);
        self.links.drain(..extra);
    }

    fn started(&mut self, name: &str, input: &Value) {
        let s = |v: &Value| v.as_str().unwrap_or_default().to_string();
        match name {
            "TodoWrite" => self.replace(&input["todos"], false),
            "ExitPlanMode" => self.plan_doc = input["plan"].as_str().map(Into::into).or(self.plan_doc.take()),
            "TaskUpdate" => {
                let id = input["taskId"].as_str().map(Into::into).unwrap_or_else(|| input["taskId"].to_string());
                if input["status"] == "deleted" {
                    self.tasks.retain(|t| t.id != id);
                } else if let Some(t) = self.tasks.iter_mut().find(|t| t.id == id) {
                    if input["status"].is_string() {
                        t.status = s(&input["status"]);
                    }
                    if input["subject"].is_string() {
                        t.text = s(&input["subject"]);
                    }
                }
            }
            "mcp__ccd_turn__update_plan" => {
                if input["items"].is_array() {
                    return self.replace(&input["items"], true);
                }
                let current = self.tasks.iter().position(|t| t.status == "in_progress");
                let mut set = |i: usize, st: &str| {
                    if let Some(t) = self.tasks.get_mut(i) {
                        t.status = st.into();
                    }
                };
                for n in input["done"].as_array().into_iter().flatten().filter_map(Value::as_u64) {
                    set((n as usize).wrapping_sub(1), "completed");
                }
                if let Some(n) = input["start"].as_u64() {
                    set((n as usize).wrapping_sub(1), "in_progress");
                }
                if input["advance"] == true {
                    if let Some(i) = current {
                        set(i, "completed");
                    }
                    if let Some(t) = self.tasks.iter_mut().find(|t| t.status == "pending") {
                        t.status = "in_progress".into();
                    }
                }
            }
            _ => {}
        }
    }

    fn replace(&mut self, items: &Value, app_plan: bool) {
        self.app_plan = app_plan;
        self.tasks = items
            .as_array()
            .into_iter()
            .flatten()
            .enumerate()
            .map(|(i, t)| Task {
                id: (i + 1).to_string(),
                text: t["content"].as_str().unwrap_or_default().into(),
                status: t["status"].as_str().unwrap_or("pending").into(),
            })
            .collect();
    }

    fn finished(&mut self, name: &str, input: &Value, out: &str, result: &Value, at: &str) {
        // Archivos cambiados por un comando de consola (solo en repositorios Git).
        let diff = &result["bashEditDiff"];
        for p in diff["changedFiles"].as_array().into_iter().flatten() {
            let created = diff["createdFiles"].as_array().is_some_and(|c| c.contains(p));
            self.touch(p.as_str(), created, at);
        }
        let launched = result["backgroundTaskId"]
            .as_str()
            .or_else(|| result["agentId"].as_str().filter(|_| result["status"] == "async_launched"));
        if let Some(id) = launched {
            let label = input["description"].as_str().or(input["command"].as_str()).unwrap_or(name);
            self.background.retain(|b| b.id != id);
            let output = output_path(out);
            if let Some(o) = &output {
                self.outputs.insert(id.into(), o.clone());
            }
            let redirect = input["command"].as_str().and_then(redirect);
            if let Some(r) = &redirect {
                self.redirects.insert(id.into(), r.clone());
            }
            self.background.push(Background { id: id.into(), label: label.chars().take(120).collect(), at: at.into(), output, progress: None, foreground: false, redirect });
        }
        match name {
            "TaskStop" => {
                if let Some(id) = result["task_id"].as_str() {
                    self.background.retain(|b| b.id != id);
                }
            }
            "TaskCreate" => {
                let id = result["task"]["id"].as_str().map(str::to_string).or_else(|| {
                    let digits: String = out.split_once('#')?.1.chars().take_while(char::is_ascii_digit).collect();
                    (!digits.is_empty()).then_some(digits)
                });
                let Some(id) = id else { return };
                // Una lista nueva sustituye a la que ya se había terminado.
                if self.app_plan || self.tasks.iter().all(|t| t.status == "completed") {
                    self.tasks.clear();
                    self.app_plan = false;
                }
                self.tasks.push(Task {
                    id,
                    text: input["subject"].as_str().unwrap_or_default().into(),
                    status: "pending".into(),
                });
            }
            "Write" | "Edit" | "MultiEdit" | "NotebookEdit" => {
                let p = input["file_path"].as_str().or(input["notebook_path"].as_str());
                let created = result["type"] == "create" || out.starts_with("File created");
                self.touch(p, created, at);
            }
            "SendUserFile" => {
                for p in input["files"].as_array().into_iter().flatten() {
                    self.touch(p.as_str(), false, at);
                }
            }
            _ => {}
        }
    }

    fn touch(&mut self, path: Option<&str>, created: bool, at: &str) {
        let Some(path) = path.filter(|p| Path::new(p).is_absolute()) else { return };
        let f = self.files.entry(path.to_lowercase().replace('/', "\\")).or_insert_with(|| Touched {
            path: path.into(),
            created: false,
            edits: 0,
            exists: true,
            at: String::new(),
        });
        f.created |= created;
        f.edits += 1;
        f.at = at.into();
    }
}

pub fn detail(scans: &Scans, path: &Path) -> Result<Detail, String> {
    let mut scans = scans.0.lock().unwrap();
    let main = scans.entry(path.into()).or_default();
    main.read(path).map_err(|e| e.to_string())?;
    let mut d = Detail {
        tasks: main.tasks.clone(),
        app_plan: main.app_plan,
        plan_doc: main.plan_doc.clone(),
        images: main.images.clone(),
        background: main.background.iter().chain(&main.shells).cloned().collect(),
        links: main.links.clone(),
        ..Default::default()
    };
    let mut files = main.files.clone();
    // Lo que escriben los subagentes también es de la sesión.
    for e in fs::read_dir(path.with_extension("").join("subagents")).into_iter().flatten().flatten() {
        let p = e.path();
        if p.extension().is_some_and(|x| x == "jsonl") {
            let s = scans.entry(p.clone()).or_default();
            let _ = s.read(&p);
            for (k, f) in &s.files {
                files.entry(k.clone()).or_insert_with(|| f.clone());
            }
        }
    }
    for b in &mut d.background {
        b.progress = b.output.as_deref().and_then(|f| task_text(f, b.redirect.as_deref(), 4096).ok()).and_then(|t| progress(&t));
    }
    d.files = files.into_values().collect();
    d.files.sort_by(|a, b| b.at.cmp(&a.at));
    for f in &mut d.files {
        f.exists = Path::new(&f.path).is_file();
    }
    Ok(d)
}

/// Más líneas no se leen en pantalla y atascan la ventana.
const DIFF_LINES: usize = 4000;

/// Cambios de un resultado de Edit o Write sobre `file`, en formato de diff.
fn patch(result: &Value, file: &str, out: &mut Vec<String>) {
    if !result["filePath"].as_str().is_some_and(|p| same_file(p, file)) {
        return;
    }
    if result["type"] == "create" {
        let content = result["content"].as_str().unwrap_or_default();
        let n = content.lines().count();
        out.push(if crate::i18n::english() { format!("@@ new file, {n} lines @@") } else { format!("@@ archivo nuevo, {n} líneas @@") });
        out.extend(content.lines().map(|l| format!("+{l}")));
        return;
    }
    for h in result["structuredPatch"].as_array().into_iter().flatten() {
        out.push(format!("@@ -{},{} +{},{} @@", h["oldStart"], h["oldLines"], h["newStart"], h["newLines"]));
        out.extend(h["lines"].as_array().into_iter().flatten().filter_map(Value::as_str).map(Into::into));
    }
}

fn same_file(a: &str, b: &str) -> bool {
    a.replace('/', "\\").to_lowercase() == b.replace('/', "\\").to_lowercase()
}

/// Lo que la sesión (y sus subagentes) cambió en un archivo, por orden.
pub fn diff(path: &Path, file: &str) -> Vec<String> {
    let mut paths = vec![path.to_path_buf()];
    for e in fs::read_dir(path.with_extension("").join("subagents")).into_iter().flatten().flatten() {
        if e.path().extension().is_some_and(|x| x == "jsonl") {
            paths.push(e.path());
        }
    }
    let mut out = vec![];
    for p in paths {
        let Ok(f) = File::open(p) else { continue };
        let mut reader = BufReader::with_capacity(1 << 20, f);
        let mut line = Vec::new();
        while out.len() < DIFF_LINES {
            line.clear();
            if reader.read_until(b'\n', &mut line).unwrap_or(0) == 0 {
                break;
            }
            if memchr::memmem::find(&line, b"\"structuredPatch\"").is_none() {
                continue;
            }
            if let Ok(v) = serde_json::from_slice::<Value>(&line) {
                patch(&v["toolUseResult"], file, &mut out);
            }
        }
    }
    if out.len() > DIFF_LINES {
        out.truncate(DIFF_LINES);
        out.push("@@ cambios recortados @@".into());
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn finds_the_links_of_a_text() {
        let text = "Mira [la guía](https://a.es/x), **http://localhost:5173/** y https://… o `https://$HOST`.";
        assert_eq!(links(text), ["https://a.es/x", "http://localhost:5173/"]);
    }

    #[test]
    fn builds_a_diff_from_tool_results() {
        let mut out = vec![];
        let edit = json!({"filePath": "C:\\a\\B.txt", "structuredPatch": [
            {"oldStart": 1, "oldLines": 1, "newStart": 1, "newLines": 1, "lines": ["-x", "+y"]}]});
        patch(&edit, "c:/a/b.txt", &mut out);
        patch(&json!({"filePath": "C:\\otro", "type": "create", "content": "z"}), "c:/a/b.txt", &mut out);
        assert_eq!(out, ["@@ -1,1 +1,1 @@", "-x", "+y"]);
    }
}

pub fn image(path: &Path, offset: u64, index: usize) -> Option<Vec<u8>> {
    let mut f = File::open(path).ok()?;
    f.seek(SeekFrom::Start(offset)).ok()?;
    let mut line = Vec::new();
    BufReader::new(f).read_until(b'\n', &mut line).ok()?;
    let v: Value = serde_json::from_slice(&line).ok()?;
    let data = images_in(&v).get(index)?.0["source"]["data"].as_str()?.to_string();
    base64::engine::general_purpose::STANDARD.decode(data).ok()
}

#[cfg(test)]
mod background_tests {
    use super::*;

    #[test]
    fn follows_background_work_until_it_reports() {
        let mut s = Scan::default();
        s.line(&serde_json::json!({"type":"assistant","message":{"content":[
            {"type":"tool_use","id":"t1","name":"Agent","input":{"description":"Leer la web"}}]}}), 0);
        s.line(&serde_json::json!({"type":"user","toolUseResult":{"status":"async_launched","agentId":"a1"},
            "message":{"content":[{"type":"tool_result","tool_use_id":"t1","content":"ok"}]}}), 0);
        assert_eq!(s.background[0].label, "Leer la web");
        s.ended("<task-notification><task-id>a1</task-id><status>completed</status>");
        assert!(s.background.is_empty());
        let call = serde_json::json!({ "type": "assistant", "message": { "content": [{ "type": "tool_use", "id": "t2", "name": "Bash", "input": { "command": "npm test" } }] } });
        s.line(&call, 0);
        assert_eq!(s.shells[0].label, "npm test");
        s.line(&serde_json::json!({ "type": "user", "message": { "content": [{ "type": "tool_result", "tool_use_id": "t2", "is_error": true }] } }), 0);
        assert!(s.shells.is_empty());
    }

    #[test]
    fn follows_the_redirected_output() {
        let path = if cfg!(windows) { "C:/t/a.log" } else { "/c/t/a.log" };
        assert_eq!(redirect("npm run x > /c/t/a.log 2>&1; echo salida $?").as_deref(), Some(path));
        assert_eq!(redirect("npm test 2>&1"), None);
        assert_eq!(redirect("x > /dev/null"), None);
    }

    #[test]
    fn finds_the_output_file_and_strips_colors() {
        let r = r"Command running in background with ID: b1. Output is being written to: C:\Temp\tasks\b1.output. You will be notified.";
        assert_eq!(output_path(r).as_deref(), Some(r"C:\Temp\tasks\b1.output"));
        assert_eq!(plain("\x1b[32mlisto\x1b[0m\r\n"), "listo\n");
        assert_eq!(progress("10%\r 45.3 %\nsin datos"), Some(45));
        assert_eq!(progress("Compilando [3/12] modulo"), Some(25));
        assert_eq!(progress("ver http://x/a%20b y 12/2026"), None);
    }
}
