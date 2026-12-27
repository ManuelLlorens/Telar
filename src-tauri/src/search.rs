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
    fn finds_words_ignoring_case_and_accents() {
        let words = vec!["suspension".to_string(), "pc".to_string()];
        let line = r#"{"type":"user","message":{"content":"Evita la Suspensión del PC, por favor"}}"#;
        assert_eq!(in_line(line, &words).as_deref(), Some("Evita la Suspensión del PC, por favor"));
        assert!(in_line(&line.replace("PC", "equipo"), &words).is_none());
        assert!(in_line(&line.replace("\"user\"", "\"system\""), &words).is_none());
    }
}
