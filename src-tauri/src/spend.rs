//! Tokens gastados por proyecto, sumados de las transcripciones.
use std::{
    collections::{HashMap, HashSet},
    fs,
    io::{BufRead, BufReader},
    path::{Path, PathBuf},
    time::{Duration, SystemTime},
};

use rayon::prelude::*;
use serde::Serialize;
use serde_json::Value;

#[derive(Default, Serialize)]
pub struct Spend {
    cwd: String,
    /// Entrada sin caché más lo escrito en ella.
    input: u64,
    output: u64,
    cached: u64,
}

struct Answer {
    id: String,
    cwd: String,
    tokens: [u64; 3],
}

/// Una respuesta con su consumo, si es posterior a `since` (fecha ISO).
fn answer(line: &str, since: &str) -> Option<Answer> {
    if !line.contains("\"usage\"") || !line.contains("\"type\":\"assistant\"") {
        return None;
    }
    let v: Value = serde_json::from_str(line).ok()?;
    if v["type"] != "assistant" || v["timestamp"].as_str()? < since {
        return None;
    }
    let u = &v["message"]["usage"];
    let n = |k: &str| u[k].as_u64().unwrap_or(0);
    Some(Answer {
        id: v["message"]["id"].as_str()?.to_string(),
        cwd: v["cwd"].as_str()?.to_string(),
        tokens: [n("input_tokens") + n("cache_creation_input_tokens"), n("output_tokens"), n("cache_read_input_tokens")],
    })
}

/// Las transcripciones tocadas desde `oldest`, incluidas las de los subagentes.
fn transcripts(dir: &Path, oldest: SystemTime, depth: u8, out: &mut Vec<PathBuf>) {
    for e in fs::read_dir(dir).into_iter().flatten().flatten() {
        let path = e.path();
        if path.is_dir() {
            if depth > 0 {
                transcripts(&path, oldest, depth - 1, out);
            }
        } else if path.extension().is_some_and(|x| x == "jsonl")
            && e.metadata().and_then(|m| m.modified()).is_ok_and(|t| t >= oldest)
        {
            out.push(path);
        }
    }
}

#[tauri::command(async)]
pub fn spend(days: u64, since: String) -> Vec<Spend> {
    let Some(root) = crate::sessions::claude_dir().map(|d| d.join("projects")) else { return vec![] };
    let oldest = SystemTime::now() - Duration::from_secs(days * 86_400);
    let mut files = vec![];
    // projects/<proyecto>/<sesión>/subagents/<agente>.jsonl
    transcripts(&root, oldest, 3, &mut files);
    let answers: Vec<Answer> = files
        .par_iter()
        .flat_map_iter(|path| {
            fs::File::open(path)
                .into_iter()
                .flat_map(|f| BufReader::new(f).lines().map_while(Result::ok))
                .filter_map(|line| answer(&line, &since))
                .collect::<Vec<_>>()
        })
        .collect();
    total(answers)
}

/// Cada respuesta cuenta una vez: ocupa varias líneas y se copia al bifurcar una sesión.
fn total(answers: Vec<Answer>) -> Vec<Spend> {
    let mut seen = HashSet::new();
    let mut projects: HashMap<String, Spend> = HashMap::new();
    for a in answers {
        if !seen.insert(a.id) {
            continue;
        }
        let p = projects.entry(a.cwd.clone()).or_insert_with(|| Spend { cwd: a.cwd, ..Default::default() });
        p.input += a.tokens[0];
        p.output += a.tokens[1];
        p.cached += a.tokens[2];
    }
    projects.into_values().collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_each_answer_once() {
        let line = r#"{"type":"assistant","timestamp":"2026-12-20T10:00:00Z","cwd":"C:\\p","message":{"id":"m1","usage":{"input_tokens":2,"cache_creation_input_tokens":3,"output_tokens":7,"cache_read_input_tokens":11}}}"#;
        assert!(answer(line, "2026-12-21").is_none());
        let one = || answer(line, "2026-12-01").unwrap();
        let p = total(vec![one(), one()]);
        assert_eq!((p.len(), p[0].input, p[0].output, p[0].cached), (1, 5, 7, 11));
    }
}
