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
}

/// Más que esto no se lee de un tirón en la ventana.
const FOUND: usize = 200;
const LONG: usize = 20_000;

/// Lo que dijo alguien en esta línea de la transcripción, sin avisos internos ni subagentes.
fn said(line: &str) -> Option<(bool, String, Vec<String>)> {
    if line.len() > MAX_LINE || !["\"type\":\"user\"", "\"type\":\"assistant\"", "\"queued_command\""].iter().any(|t| line.contains(t)) {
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
            Some(Message { mine, at, snippet, text: text.chars().take(long).collect() })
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
    fn finds_words_ignoring_case_and_accents() {
        let words = vec!["suspension".to_string(), "pc".to_string()];
        let line = r#"{"type":"user","message":{"content":"Evita la Suspensión del PC, por favor"}}"#;
        assert_eq!(in_line(line, &words).as_deref(), Some("Evita la Suspensión del PC, por favor"));
        assert!(in_line(&line.replace("PC", "equipo"), &words).is_none());
        assert!(in_line(&line.replace("\"user\"", "\"system\""), &words).is_none());
    }
}
