//! Búsqueda en el texto de las conversaciones: lo que escribiste y lo que respondió Claude.
use crate::sessions::{self, Cache};
use rayon::prelude::*;
use serde::Serialize;
use serde_json::Value;
use std::{
    fs::File,
    io::{BufRead, BufReader},
    path::Path,
    sync::atomic::{AtomicU64, Ordering},
};
use tauri::State;

/// Las líneas mayores llevan imágenes o archivos enteros, no conversación.
const MAX_LINE: usize = 512 * 1024;

/// Número de la búsqueda en curso: una nueva interrumpe la anterior.
#[derive(Default)]
pub struct Latest(AtomicU64);

#[derive(Serialize)]
pub struct Hit {
    id: String,
    snippet: String,
}

/// Minúsculas y sin acentos, carácter a carácter para conservar las posiciones.
fn fold(s: &str) -> String {
    s.chars()
        .map(|c| match c.to_lowercase().next().unwrap_or(c) {
            'á' | 'à' | 'ä' | 'â' => 'a',
            'é' | 'è' | 'ë' | 'ê' => 'e',
            'í' | 'ì' | 'ï' | 'î' => 'i',
            'ó' | 'ò' | 'ö' | 'ô' => 'o',
            'ú' | 'ù' | 'ü' | 'û' => 'u',
            'ñ' => 'n',
            'ç' => 'c',
            c => c,
        })
        .collect()
}

#[derive(Serialize)]
pub struct Message {
    /// Lo escribiste tú; si no, es de Claude.
    mine: bool,
    /// Fecha tal como la guarda la transcripción.
    at: String,
    snippet: String,
    text: String,
    /// Dónde están sus imágenes: línea de la transcripción y orden dentro de ella.
    images: Vec<(u64, usize)>,
}

/// Más que esto no se lee de un tirón en la ventana.
const FOUND: usize = 200;
const LONG: usize = 20_000;

/// Lo que dijo alguien en esta línea de la transcripción, sin avisos internos ni subagentes.
fn said(line: &str) -> Option<(bool, String, Vec<String>)> {
    if line.len() > MAX_LINE {
        return None;
    }
    spoken(line)
}

/// Como `said`, sea cual sea el tamaño: un mensaje con una captura pegada es muy largo.
fn spoken(line: &str) -> Option<(bool, String, Vec<String>)> {
    if !["\"type\":\"user\"", "\"type\":\"assistant\"", "\"queued_command\""].iter().any(|t| line.contains(t)) {
        return None;
    }
    let v: Value = serde_json::from_str(line).ok()?;
    if ["isMeta", "isSidechain", "isCompactSummary"].iter().any(|k| v[*k] == true) {
        return None;
    }
    // Lo escrito mientras Claude trabajaba queda como adjunto.
    let (mine, content) = match v["type"].as_str()? {
        "user" => (true, &v["message"]["content"]),
        "assistant" => (false, &v["message"]["content"]),
        "attachment" if v["attachment"]["type"] == "queued_command" => (true, &v["attachment"]["prompt"]),
        _ => return None,
    };
    let texts: Vec<String> = match content {
        Value::String(s) => vec![s.clone()],
        Value::Array(a) => a.iter().filter(|b| b["type"] == "text").filter_map(|b| b["text"].as_str().map(Into::into)).collect(),
        _ => return None,
    };
    let texts: Vec<String> = texts.into_iter().filter(|t| !t.starts_with('<') && !t.trim().is_empty()).collect();
    (!texts.is_empty()).then(|| (mine, v["timestamp"].as_str().unwrap_or_default().into(), texts))
}

/// Los mensajes de una sesión con todas las palabras, del más reciente al más antiguo; sin
/// palabras, todos. `who` es «mine», «claude» o cualquier otra cosa para ambos.
fn messages(lines: impl Iterator<Item = String>, words: &[String], who: &str, most: usize, long: usize) -> Vec<Message> {
    let mut found: Vec<Message> = lines
        .filter_map(|l| said(&l))
        .filter(|(mine, ..)| if *mine { who != "claude" } else { who != "mine" })
        .flat_map(|(mine, at, texts)| texts.into_iter().map(move |t| (mine, at.clone(), t)))
        .filter_map(|(mine, at, text)| {
            let start = || text.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(110).collect();
            let snippet = if words.is_empty() { start() } else { snippet(&text, words)? };
            Some(Message { mine, at, snippet, text: text.chars().take(long).collect(), images: vec![] })
        })
        .collect();
    // Un prompt encolado puede quedar además como mensaje: el mismo, en el mismo minuto.
    found.dedup_by(|a, b| a.mine == b.mine && a.text == b.text && a.at.get(..16) == b.at.get(..16));
    found.reverse();
    found.truncate(most);
    found
}

#[tauri::command(async)]
pub fn session_search(cache: State<Cache>, id: String, query: String, who: String) -> Result<Vec<Message>, String> {
    let words: Vec<String> = fold(&query).split_whitespace().map(Into::into).collect();
    // Una sesión recién abierta aún no tiene transcripción.
    let Some(path) = sessions::path_of(&cache, &id) else { return Ok(vec![]) };
    let file = File::open(path).map_err(|e| e.to_string())?;
    Ok(messages(BufReader::new(file).lines().map_while(Result::ok), &words, &who, FOUND, LONG))
}

/// La conversación en orden, cada imagen junto al mensaje que la trae o la pidió: las tuyas van
/// contigo; las de las herramientas, con lo último que dijo Claude o, si aún no ha dicho nada en
/// ese turno, con lo siguiente que diga.
fn conversation(lines: impl Iterator<Item = (u64, String)>) -> Vec<Message> {
    let mut all: Vec<Message> = Vec::new();
    let mut waiting: Vec<(u64, usize)> = Vec::new();
    let mut last = String::new();
    for (offset, line) in lines {
        let pictured = line.contains("\"image\"");
        if line.len() > MAX_LINE && !pictured {
            continue;
        }
        let (mut images, mut own) = (Vec::new(), false);
        if pictured {
            if let Ok(v) = serde_json::from_str::<Value>(&line) {
                if v["isSidechain"] != true {
                    for (index, (_, tool)) in crate::detail::images_in(&v).into_iter().enumerate() {
                        images.push((offset, index));
                        own = tool.is_none() && v["type"] != "assistant";
                    }
                    last = v["timestamp"].as_str().unwrap_or_default().into();
                }
            }
        }
        if let Some((mine, at, texts)) = spoken(&line) {
            for text in texts {
                // Un prompt encolado puede quedar además como mensaje.
                if all.last().is_some_and(|m| m.mine == mine && m.text == text && m.at.get(..16) == at.get(..16)) {
                    continue;
                }
                let mut with = Vec::new();
                if !mine {
                    with.append(&mut waiting);
                }
                all.push(Message { mine, at: at.clone(), snippet: String::new(), text, images: with });
            }
            if mine && own {
                if let Some(m) = all.last_mut() {
                    m.images.append(&mut images);
                }
            }
        }
        if images.is_empty() {
            continue;
        }
        if own {
            all.push(Message { mine: true, at: last.clone(), snippet: String::new(), text: String::new(), images });
        } else if let Some(m) = all.last_mut().filter(|m| !m.mine) {
            m.images.append(&mut images);
        } else {
            waiting.append(&mut images);
        }
    }
    if !waiting.is_empty() {
        all.push(Message { mine: false, at: last, snippet: String::new(), text: String::new(), images: waiting });
    }
    all
}

#[tauri::command(async)]
pub fn session_read(cache: State<Cache>, id: String) -> Vec<Message> {
    let Some(file) = sessions::path_of(&cache, &id).and_then(|p| File::open(p).ok()) else { return vec![] };
    let mut reader = BufReader::with_capacity(1 << 20, file);
    let mut offset = 0;
    conversation(std::iter::from_fn(move || {
        let mut line = String::new();
        let n = reader.read_line(&mut line).ok().filter(|n| *n > 0)?;
        let at = offset;
        offset += n as u64;
        Some((at, line))
    }))
}

/// La ruta de un archivo nombrado en la conversación. Claude suele dar solo el nombre o el final
/// de la ruta: si no está tal cual, se busca por la carpeta de la sesión.
#[tauri::command(async)]
pub fn find_file(cwd: String, path: String) -> Result<String, String> {
    let direct = Path::new(&cwd).join(&path);
    let found = if direct.is_file() { Some(direct) } else { search_file(Path::new(&cwd), Path::new(&path)) };
    found
        .map(|p| p.components().collect::<std::path::PathBuf>().to_string_lossy().into_owned())
        .ok_or_else(|| format!("{}: {path}", crate::i18n::tr("No se encuentra el archivo", "File not found")))
}

/// El menos hondo que termine así, sin entrar en dependencias ni compilados.
fn search_file(root: &Path, end: &Path) -> Option<std::path::PathBuf> {
    let mut folders = std::collections::VecDeque::from([root.to_path_buf()]);
    let mut left = 20_000;
    while let Some(folder) = folders.pop_front() {
        for entry in std::fs::read_dir(folder).into_iter().flatten().flatten() {
            left -= 1;
            if left == 0 {
                return None;
            }
            let (path, Ok(kind)) = (entry.path(), entry.file_type()) else { continue };
            if kind.is_dir() {
                if !["node_modules", "target", ".git"].iter().any(|n| entry.file_name() == *n) {
                    folders.push_back(path);
                }
            } else if path.ends_with(end) {
                return Some(path);
            }
        }
    }
    None
}

/// Una imagen que Claude nombra en su respuesta, relativa a la carpeta de la sesión.
#[tauri::command(async)]
pub fn file_image(cwd: String, path: String) -> Result<tauri::ipc::Response, String> {
    picture(&Path::new(&cwd).join(path)).map(tauri::ipc::Response::new).ok_or_else(Default::default)
}

fn picture(full: &Path) -> Option<Vec<u8>> {
    let ext = full.extension()?.to_str()?.to_lowercase();
    // Solo imágenes y de un tamaño razonable: la ruta sale del texto de la conversación.
    if !["png", "jpg", "jpeg", "gif", "webp", "svg"].contains(&ext.as_str()) || std::fs::metadata(full).ok()?.len() > 20 << 20 {
        return None;
    }
    std::fs::read(full).ok()
}

#[derive(Serialize)]
pub struct Mark {
    at: String,
    /// «prompt», «question» (algo que Claude te pregunta) o «reply».
    kind: &'static str,
    text: String,
    length: usize,
}

/// Las preguntas con opciones no son texto de la conversación.
fn menu_of(line: &str) -> Option<Mark> {
    if line.len() > MAX_LINE || !line.contains("\"AskUserQuestion\"") {
        return None;
    }
    let v: Value = serde_json::from_str(line).ok()?;
    if v["isSidechain"] == true {
        return None;
    }
    let asked = v["message"]["content"].as_array()?.iter().find(|b| b["type"] == "tool_use" && b["name"] == "AskUserQuestion")?;
    let text = asked["input"]["questions"][0]["question"].as_str()?;
    Some(Mark { at: v["timestamp"].as_str().unwrap_or_default().into(), kind: "question", text: text.chars().take(200).collect(), length: text.len() })
}

/// Lo que se dibuja en el mapa de la conversación, en orden.
fn marks_of(lines: impl Iterator<Item = String>) -> Vec<Mark> {
    let mut menus = Vec::new();
    let all = messages(lines.inspect(|l| menus.extend(menu_of(l))), &[], "all", FOUND, LONG);
    let mut marks: Vec<Mark> = all
        .into_iter()
        .map(|m| {
            let end = m.text.trim().rsplit("\n\n").next().unwrap_or_default().trim().trim_end_matches(['*', '_', ')', ' ']);
            let (kind, shown) = match m.mine {
                true => ("prompt", m.text.trim()),
                false if end.ends_with('?') => ("question", end),
                false => ("reply", m.text.trim()),
            };
            Mark { kind, text: shown.chars().take(200).collect(), length: m.text.len(), at: m.at }
        })
        .collect();
    let first = marks.iter().map(|m| m.at.clone()).min().unwrap_or_default();
    marks.extend(menus.into_iter().filter(|m| m.at >= first));
    marks.sort_by(|a, b| a.at.cmp(&b.at));
    marks
}

#[tauri::command(async)]
pub fn session_marks(cache: State<Cache>, id: String) -> Vec<Mark> {
    let Some(file) = sessions::path_of(&cache, &id).and_then(|p| File::open(p).ok()) else { return vec![] };
    marks_of(BufReader::new(file).lines().map_while(Result::ok))
}

/// La conversación entera, en orden, como Markdown.
fn markdown(title: &str, mut all: Vec<Message>) -> String {
    all.reverse();
    let mut out = format!("# {title}\n");
    for m in all {
        let who = if m.mine { crate::i18n::tr("Tú", "You") } else { "Claude" };
        out.push_str(&format!("\n## {who} · {}\n\n{}\n", m.at.get(..16).unwrap_or_default().replace('T', " "), m.text.trim()));
    }
    out
}

#[tauri::command(async)]
pub fn session_export(cache: State<Cache>, id: String, title: String, path: String) -> Result<(), String> {
    // Solo Markdown: la orden no debe servir para escribir cualquier archivo.
    if !path.to_lowercase().ends_with(".md") {
        return Err(crate::i18n::tr("El archivo debe terminar en .md", "The file must end in .md").into());
    }
    let source = sessions::path_of(&cache, &id).ok_or_else(|| crate::i18n::tr("La sesión aún no tiene conversación.", "The session has no conversation yet."))?;
    let file = File::open(source).map_err(|e| e.to_string())?;
    let all = messages(BufReader::new(file).lines().map_while(Result::ok), &[], "all", usize::MAX, usize::MAX);
    std::fs::write(path, markdown(&title, all)).map_err(|e| e.to_string())
}

/// Fragmento alrededor de la primera palabra, si el texto las contiene todas.
fn snippet(text: &str, words: &[String]) -> Option<String> {
    let folded = fold(text);
    if !words.iter().all(|w| folded.contains(w.as_str())) {
        return None;
    }
    let at = folded[..folded.find(words.first()?.as_str())?].chars().count();
    let around: String = text.chars().skip(at.saturating_sub(30)).take(110).collect();
    Some(around.split_whitespace().collect::<Vec<_>>().join(" "))
}

fn in_line(line: &str, words: &[String]) -> Option<String> {
    let message = line.contains("\"type\":\"user\"") || line.contains("\"type\":\"assistant\"");
    if !message || line.len() > MAX_LINE {
        return None;
    }
    let v: Value = serde_json::from_str(line).ok()?;
    if v["isMeta"] == true || !(v["type"] == "user" || v["type"] == "assistant") {
        return None;
    }
    match &v["message"]["content"] {
        Value::String(s) if !s.starts_with('<') => snippet(s, words),
        Value::Array(a) => a
            .iter()
            .filter(|b| b["type"] == "text")
            .filter_map(|b| b["text"].as_str())
            .filter(|t| !t.starts_with('<'))
            .find_map(|t| snippet(t, words)),
        _ => None,
    }
}

fn in_file(path: &Path, words: &[String], stop: impl Fn() -> bool) -> Option<String> {
    let mut reader = BufReader::with_capacity(1 << 20, File::open(path).ok()?);
    let mut line = Vec::new();
    while !stop() {
        line.clear();
        if reader.read_until(b'\n', &mut line).ok()? == 0 {
            break;
        }
        if let Some(found) = std::str::from_utf8(&line).ok().and_then(|l| in_line(l, words)) {
            return Some(found);
        }
    }
    None
}

#[tauri::command(async)]
pub fn search(cache: State<Cache>, latest: State<Latest>, query: String) -> Vec<Hit> {
    let mine = latest.0.fetch_add(1, Ordering::SeqCst) + 1;
    let words: Vec<String> = fold(&query).split_whitespace().map(Into::into).collect();
    if words.is_empty() {
        return vec![];
    }
    sessions::paths(&cache)
        .into_par_iter()
        .filter_map(|(id, path)| {
            let stop = || latest.0.load(Ordering::Relaxed) != mine;
            in_file(&path, &words, stop).map(|snippet| Hit { id, snippet })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_what_each_one_said() {
        let lines = [
            r#"{"type":"user","message":{"content":"Pon la lupa"}}"#,
            r#"{"type":"assistant","message":{"content":[{"type":"text","text":"Lupa puesta"},{"type":"tool_use"}]}}"#,
            r#"{"type":"attachment","attachment":{"type":"queued_command","prompt":"Otra lupa"}}"#,
            r#"{"type":"user","isMeta":true,"message":{"content":"lupa interna"}}"#,
        ];
        let got = |who| -> Vec<String> { messages(lines.iter().map(|l| l.to_string()), &["lupa".into()], who, FOUND, LONG).into_iter().map(|m| m.text).collect() };
        assert_eq!(got("all"), ["Otra lupa", "Lupa puesta", "Pon la lupa"]);
        assert_eq!(got("mine"), ["Otra lupa", "Pon la lupa"]);
        assert_eq!(got("claude"), ["Lupa puesta"]);
    }

    #[test]
    fn puts_each_image_with_its_message() {
        let image = r#"{"type":"image","source":{"data":"x"}}"#;
        let lines = [
            format!(r#"{{"type":"user","message":{{"content":[{{"type":"text","text":"Mira"}},{image}]}}}}"#),
            format!(r#"{{"type":"user","message":{{"content":[{{"type":"tool_result","tool_use_id":"a","content":[{image}]}}]}}}}"#),
            r#"{"type":"assistant","message":{"content":[{"type":"text","text":"Hecho"}]}}"#.to_string(),
            format!(r#"{{"type":"user","message":{{"content":[{{"type":"tool_result","tool_use_id":"a","content":[{image}]}}]}}}}"#),
        ];
        let got: Vec<_> = conversation((0u64..).zip(lines)).into_iter().map(|m| (m.text, m.images)).collect();
        assert_eq!(got, [("Mira".to_string(), vec![(0, 0)]), ("Hecho".into(), vec![(1, 0), (3, 0)])]);
    }

    #[test]
    fn finds_a_file_by_the_end_of_its_path() {
        let root = env!("CARGO_MANIFEST_DIR").to_string();
        assert!(find_file(root.clone(), "search.rs".into()).unwrap().ends_with("search.rs"));
        assert!(find_file(root, "no-existe.md".into()).is_err());
    }

    #[test]
    fn marks_prompts_and_questions() {
        let lines = [
            r#"{"type":"user","timestamp":"1","message":{"content":"Pon la lupa"}}"#,
            r#"{"type":"assistant","timestamp":"2","message":{"content":[{"type":"text","text":"Puesta.\n\n¿Sigo?"}]}}"#,
            r#"{"type":"assistant","timestamp":"3","message":{"content":[{"type":"tool_use","name":"AskUserQuestion","input":{"questions":[{"question":"¿Cuál?"}]}}]}}"#,
        ];
        let got: Vec<_> = marks_of(lines.iter().map(|l| l.to_string())).into_iter().map(|m| (m.kind, m.text)).collect();
        assert_eq!(got, [("prompt", "Pon la lupa".to_string()), ("question", "¿Sigo?".into()), ("question", "¿Cuál?".into())]);
    }

    #[test]
    fn finds_words_ignoring_case_and_accents() {
        let words = vec!["suspension".to_string(), "pc".to_string()];
        let line = r#"{"type":"user","message":{"content":"Evita la Suspensión del PC, por favor"}}"#;
        assert_eq!(in_line(line, &words).as_deref(), Some("Evita la Suspensión del PC, por favor"));
        assert!(in_line(&line.replace("PC", "equipo"), &words).is_none());
        assert!(in_line(&line.replace("\"user\"", "\"system\""), &words).is_none());
    }
}
