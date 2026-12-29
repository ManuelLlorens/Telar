//! Cronología de las sesiones: cuándo trabajaron, sus subagentes, lo que dejaron en segundo plano
//! y los tokens de cada respuesta. Solo lee.
use std::{
    collections::{HashMap, HashSet},
    fs::{self, File},
    io::{BufRead, BufReader},
    path::{Path, PathBuf},
    process::Command,
    time::{Duration, SystemTime},
};

use rayon::prelude::*;
use serde::Serialize;
use serde_json::Value;

/// Esperando respuesta más de esto, la barra se corta.
const PAUSE: i64 = 15 * 60_000;
/// Ni siquiera una orden larga explica un silencio mayor: el proceso se cerró o se suspendió.
const STALL: i64 = 2 * 3_600_000;

/// Desde y hasta, en milisegundos.
type Span = (i64, i64);

#[derive(Serialize)]
pub struct Session {
    id: String,
    cwd: String,
    /// Tramos en los que la sesión estuvo en uso.
    segments: Vec<Span>,
    /// De ellos, en los que Claude trabajaba.
    work: Vec<Span>,
    answers: Vec<Answer>,
    agents: Vec<Agent>,
    shells: Vec<Shell>,
    title: String,
}

#[derive(Serialize)]
struct Agent {
    label: String,
    segments: Vec<Span>,
    answers: Vec<Answer>,
}

#[derive(Serialize)]
struct Shell {
    label: String,
    start: i64,
    end: i64,
    /// No hay aviso de que terminara: `end` es el final de la sesión.
    unknown: bool,
}

/// Momento; tokens de salida, de entrada sin caché y leídos de ella; los de salida que fueron
/// razonamiento, si el registro lo dice; el esfuerzo (`EFFORTS`, o 0 si no consta); y el modelo.
#[derive(Clone, Serialize)]
struct Answer(i64, u64, u64, u64, Option<u64>, u8, String);

const EFFORTS: [&str; 5] = ["low", "medium", "high", "xhigh", "max"];

struct Event {
    at: i64,
    uuid: Option<String>,
    /// Lo que hubo antes de este evento fue esperar al usuario (o a un aviso), no trabajar.
    after_wait: bool,
    answer: Option<(String, Answer)>,
}

#[derive(Default)]
struct Transcript {
    events: Vec<Event>,
    /// Tareas en segundo plano, con su descripción y cuándo empezaron.
    shells: Vec<(String, String, i64)>,
    agents: HashMap<String, String>,
    ends: HashMap<String, i64>,
    cwd: String,
    custom: Option<String>,
    ai: Option<String>,
    first: Option<String>,
}

/// Milisegundos desde 1970 de una fecha `AAAA-MM-DDTHH:MM:SS[.mmm]Z`.
fn millis(date: &str) -> Option<i64> {
    let n = |from: usize, to: usize| date.get(from..to)?.parse::<i64>().ok();
    let (y, m, d) = (n(0, 4)?, n(5, 7)?, n(8, 10)?);
    // Días desde 1970 (algoritmo «days from civil»).
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * ((m + 9) % 12) + 2) / 5 + d - 1;
    let days = era * 146_097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719_468;
    let seconds = days * 86_400 + n(11, 13)? * 3600 + n(14, 16)? * 60 + n(17, 19)?;
    let fraction = if date.get(19..20) == Some(".") { n(20, 23).unwrap_or(0) } else { 0 };
    Some(seconds * 1000 + fraction)
}

fn short(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(100).collect()
}

/// El texto que escribió el usuario; los avisos internos empiezan por "<".
fn prompt(content: &Value) -> Option<&str> {
    let text = content.as_str().or_else(|| content.as_array()?.iter().find(|b| b["type"] == "text")?["text"].as_str())?;
    Some(text.trim()).filter(|t| !t.is_empty() && !t.starts_with('<'))
}

fn transcript(path: &Path) -> Transcript {
    let mut t = Transcript::default();
    let mut calls: HashMap<String, (String, Value)> = HashMap::new();
    let Ok(file) = File::open(path) else { return t };
    for line in BufReader::new(file).lines().map_while(Result::ok) {
        // Los registros "api-request" repiten el contenido de los mensajes.
        if line.starts_with("{\"type\":\"api-request") {
            continue;
        }
        let Ok(v) = serde_json::from_str::<Value>(&line) else { continue };
        let s = |key: &str| v[key].as_str().filter(|s| !s.is_empty()).map(short);
        match v["type"].as_str() {
            Some("custom-title") => t.custom = s("customTitle").or(t.custom.take()),
            Some("ai-title") => t.ai = s("aiTitle").or(t.ai.take()),
            _ => {}
        }
        let Some(at) = v["timestamp"].as_str().and_then(millis) else { continue };
        if t.cwd.is_empty() {
            t.cwd = v["cwd"].as_str().unwrap_or_default().to_string();
        }
        let content = &v["message"]["content"];

        // Avisos de fin de tarea: solo los de Claude Code, no los que aparezcan citados en una salida.
        let notice = [&v["content"], content, &v["attachment"]["prompt"]]
            .into_iter()
            .filter_map(Value::as_str)
            .find(|c| c.starts_with("<task-notification>"));
        if let Some(n) = notice.filter(|n| n.contains("<status>")) {
            for part in n.split("<task-id>").skip(1) {
                if let Some((id, _)) = part.split_once("</task-id>") {
                    t.ends.insert(id.to_string(), at);
                }
            }
        }

        let kind = v["type"].as_str();
        if kind != Some("user") && kind != Some("assistant") {
            continue;
        }
        let typed = (kind == Some("user") && v["isMeta"] != true).then(|| prompt(content)).flatten();
        if t.first.is_none() {
            t.first = typed.map(short);
        }
        let mut after_wait = typed.is_some() || (kind == Some("user") && notice.is_some());

        let usage = &v["message"]["usage"];
        let n = |key: &str| usage[key].as_u64().unwrap_or(0);
        let answer = v["message"]["id"].as_str().filter(|_| kind == Some("assistant") && usage.is_object()).map(|id| {
            let input = n("input_tokens") + n("cache_creation_input_tokens");
            let thinking = usage["output_tokens_details"]["thinking_tokens"].as_u64();
            // El del turno cuenta por encima del de la sesión.
            let effort = v["perTurnEffort"].as_str().or(v["effort"].as_str());
            let effort = effort.and_then(|e| EFFORTS.iter().position(|x| *x == e)).map_or(0, |i| i as u8 + 1);
            // Las respuestas que escribe el propio Claude Code llevan `<synthetic>`.
            let model = v["message"]["model"].as_str().filter(|m| !m.starts_with('<')).unwrap_or_default();
            (id.to_string(), Answer(at, n("output_tokens"), input, n("cache_read_input_tokens"), thinking, effort, model.to_string()))
        });

        for b in content.as_array().into_iter().flatten() {
            if b["type"] == "tool_use" {
                if let (Some(id), Some(name)) = (b["id"].as_str(), b["name"].as_str()) {
                    calls.insert(id.to_string(), (name.to_string(), b["input"].clone()));
                }
            }
            if b["type"] != "tool_result" {
                continue;
            }
            let Some((name, input)) = b["tool_use_id"].as_str().and_then(|id| calls.remove(id)) else { continue };
            // Contestar una pregunta o un plan también es esperar al usuario.
            after_wait |= matches!(name.as_str(), "AskUserQuestion" | "ExitPlanMode");
            let result = &v["toolUseResult"];
            let label = short(input["description"].as_str().or(input["command"].as_str()).unwrap_or(&name));
            let task = result["backgroundTaskId"].as_str().or_else(|| result["taskId"].as_str().filter(|_| name == "Monitor"));
            if let Some(task) = task {
                t.shells.push((task.to_string(), label.clone(), at));
            }
            if let Some(agent) = result["agentId"].as_str() {
                t.agents.insert(agent.to_string(), label);
            }
            if name == "TaskStop" {
                if let Some(task) = result["task_id"].as_str() {
                    t.ends.insert(task.to_string(), at);
                }
            }
        }
        t.events.push(Event { at, uuid: v["uuid"].as_str().map(str::to_string), after_wait, answer });
    }
    t
}

/// Tramos de uso y, dentro de ellos, de trabajo. Los eventos se ordenan por momento.
fn spans(events: &mut [(i64, bool)]) -> (Vec<Span>, Vec<Span>) {
    events.sort_unstable_by_key(|e| e.0);
    let (mut segments, mut work): (Vec<Span>, Vec<Span>) = (vec![], vec![]);
    for &(at, after_wait) in events.iter() {
        let Some(last) = segments.last_mut() else {
            segments.push((at, at));
            continue;
        };
        let (from, gap) = (last.1, at - last.1);
        if gap > if after_wait { PAUSE } else { STALL } {
            segments.push((at, at));
            continue;
        }
        last.1 = at;
        if !after_wait && gap > 0 {
            match work.last_mut() {
                Some(w) if w.1 == from => w.1 = at,
                _ => work.push((from, at)),
            }
        }
    }
    (segments, work)
}

/// Al bifurcar o reanudar una sesión se copian líneas: cada una cuenta una sola vez.
#[derive(Default)]
struct Seen {
    lines: HashSet<String>,
    answers: HashSet<String>,
}

impl Seen {
    /// Lo nuevo de una transcripción: momentos y consumo de cada respuesta.
    fn take(&mut self, events: Vec<Event>) -> (Vec<(i64, bool)>, Vec<Answer>) {
        let mut times = vec![];
        // Una respuesta ocupa varias líneas; se queda el mayor consumo que declare.
        let mut own: HashMap<String, Answer> = HashMap::new();
        for e in events {
            if e.uuid.is_some_and(|u| !self.lines.insert(u)) {
                continue;
            }
            times.push((e.at, e.after_wait));
            if let Some((id, a)) = e.answer {
                if !self.answers.contains(&id) {
                    let kept = own.entry(id).or_insert_with(|| a.clone());
                    (kept.1, kept.2, kept.3, kept.4) = (kept.1.max(a.1), kept.2.max(a.2), kept.3.max(a.3), kept.4.max(a.4));
                }
            }
        }
        let mut answers = vec![];
        for (id, a) in own {
            self.answers.insert(id);
            answers.push(a);
        }
        answers.sort_unstable_by_key(|a| a.0);
        (times, answers)
    }
}

struct Files {
    id: String,
    born: SystemTime,
    main: Transcript,
    /// Identificador, descripción guardada y transcripción de cada subagente.
    subs: Vec<(String, Option<String>, Transcript)>,
}

fn jsonl(dir: &Path, depth: u8, out: &mut Vec<PathBuf>) {
    for e in fs::read_dir(dir).into_iter().flatten().flatten() {
        let path = e.path();
        if path.is_dir() {
            if depth > 0 {
                jsonl(&path, depth - 1, out);
            }
        } else if path.extension().is_some_and(|x| x == "jsonl") {
            out.push(path);
        }
    }
}

fn read(path: PathBuf, born: SystemTime) -> Files {
    let mut subs = vec![];
    jsonl(&path.with_extension("").join("subagents"), 2, &mut subs);
    let subs = subs
        .into_iter()
        .map(|p| {
            let id = p.file_stem().and_then(|s| s.to_str()).unwrap_or_default().trim_start_matches("agent-").to_string();
            let meta: Option<Value> = fs::read(p.with_extension("meta.json")).ok().and_then(|b| serde_json::from_slice(&b).ok());
            let label = meta.and_then(|m| m["description"].as_str().map(short));
            (id, label, transcript(&p))
        })
        .collect();
    let id = path.file_stem().and_then(|s| s.to_str()).unwrap_or_default().to_string();
    Files { id, born, main: transcript(&path), subs }
}

fn session(seen: &mut Seen, f: Files) -> Option<Session> {
    let Files { id, main, subs, .. } = f;
    let (mut times, answers) = seen.take(main.events);
    if times.is_empty() || main.cwd.is_empty() {
        return None;
    }
    let mut ends = main.ends;
    let mut shells = main.shells;
    let mut end = times.iter().map(|t| t.0).max()?;
    let mut agents = vec![];
    for (agent, label, t) in subs {
        ends.extend(t.ends);
        shells.extend(t.shells);
        let (mut times, answers) = seen.take(t.events);
        let Some(last) = times.iter().map(|t| t.0).max() else { continue };
        end = end.max(last);
        let label = label.or_else(|| main.agents.get(&agent).cloned()).or(t.first).unwrap_or_else(|| "Subagent".into());
        // Un subagente no espera a nadie: solo lo parte un silencio imposible.
        times.iter_mut().for_each(|t| t.1 = false);
        agents.push(Agent { label, segments: spans(&mut times).0, answers });
    }
    agents.sort_by_key(|a| a.segments[0].0);
    let shells = shells
        .into_iter()
        .map(|(task, label, start)| {
            let done = ends.get(&task).copied();
            Shell { label, start, end: done.unwrap_or(end), unknown: done.is_none() }
        })
        .collect();
    let (segments, work) = spans(&mut times);
    let title = main.custom.or(main.ai).or(main.first).unwrap_or_else(|| id.clone());
    Some(Session { id, cwd: main.cwd, segments, work, answers, agents, shells, title })
}

fn sessions(root: &Path, days: u64) -> Vec<Session> {
    let oldest = SystemTime::now() - Duration::from_secs(days * 86_400);
    let files: Vec<(PathBuf, SystemTime)> = fs::read_dir(root)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|d| fs::read_dir(d.path()).ok())
        .flat_map(|d| d.flatten())
        .filter(|e| e.path().extension().is_some_and(|x| x == "jsonl"))
        .filter_map(|e| {
            let m = e.metadata().ok()?;
            let modified = m.modified().ok()?;
            (modified >= oldest).then(|| (e.path(), m.created().unwrap_or(modified)))
        })
        .collect();
    let mut read: Vec<Files> = files.into_par_iter().map(|(p, born)| read(p, born)).collect();
    // Las líneas copiadas cuentan para la sesión más antigua.
    read.sort_by(|a, b| (a.born, &a.id).cmp(&(b.born, &b.id)));
    let mut seen = Seen::default();
    read.into_iter().filter_map(|f| session(&mut seen, f)).collect()
}

#[tauri::command(async)]
pub fn timeline(days: u64) -> Vec<Session> {
    crate::sessions::claude_dir().map(|d| sessions(&d.join("projects"), days)).unwrap_or_default()
}

#[derive(Serialize)]
pub struct Commit {
    at: i64,
    hash: String,
    subject: String,
}

/// Commits del proyecto en el periodo, de todas las ramas.
#[tauri::command(async)]
pub fn timeline_commits(path: String, days: u64) -> Vec<Commit> {
    let mut cmd = Command::new("git");
    // Sin comprobar firmas: la configuración del repositorio haría ejecutar un programa.
    cmd.args(["--no-optional-locks", "-c", "core.fsmonitor=false", "log", "--all", "--no-show-signature", "--format=%ct%x09%h%x09%s"])
        .arg(format!("--since={days}.days"))
        .current_dir(path);
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut cmd, 0x0800_0000); // sin ventana de consola
    let Some(out) = cmd.output().ok().filter(|o| o.status.success()) else { return vec![] };
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter_map(|line| {
            let mut f = line.splitn(3, '\t');
            let at = f.next()?.parse::<i64>().ok()? * 1000;
            Some(Commit { at, hash: f.next()?.into(), subject: short(f.next()?) })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn at(minute: u32) -> String {
        format!("2026-12-20T{:02}:{:02}:00.000Z", 10 + minute / 60, minute % 60)
    }

    fn line(kind: &str, minute: u32, message: Value) -> Value {
        json!({ "type": kind, "timestamp": at(minute), "uuid": format!("{kind}{minute}"), "cwd": "C:\\p", "message": message })
    }

    fn call(minute: u32, id: &str, name: &str, input: Value) -> Value {
        line("assistant", minute, json!({ "id": id, "usage": { "input_tokens": 1, "output_tokens": 10 }, "content": [{ "type": "tool_use", "id": id, "name": name, "input": input }] }))
    }

    fn result(minute: u32, id: &str, out: Value) -> Value {
        let mut v = line("user", minute, json!({ "content": [{ "type": "tool_result", "tool_use_id": id }] }));
        v["toolUseResult"] = out;
        v
    }

    fn write(path: &Path, lines: &[Value]) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, lines.iter().map(|l| format!("{l}\n")).collect::<String>()).unwrap();
    }

    #[test]
    fn reads_dates() {
        assert_eq!(millis("1970-01-01T00:00:00Z"), Some(0));
        assert_eq!(millis("2026-12-20T10:00:00.250Z"), Some(1_797_760_800_250));
    }

    #[test]
    fn separates_work_from_waiting() {
        let min = 60_000;
        // Trabaja 5 min, espera 10 (sin cortar), trabaja 20 seguidos y vuelve tras una hora.
        let mut events = vec![(0, true), (5 * min, false), (15 * min, true), (35 * min, false), (95 * min, true)];
        let (segments, work) = spans(&mut events);
        assert_eq!(segments, vec![(0, 35 * min), (95 * min, 95 * min)]);
        assert_eq!(work, vec![(0, 5 * min), (15 * min, 35 * min)]);
    }

    #[test]
    fn reads_thinking_and_effort() {
        let path = std::env::temp_dir().join(format!("telar-effort-{}.jsonl", std::process::id()));
        let mut first = call(1, "a", "Read", json!({}));
        first["effort"] = json!("medium");
        first["perTurnEffort"] = json!("xhigh");
        first["message"]["usage"]["output_tokens_details"] = json!({ "thinking_tokens": 4 });
        write(&path, &[first, call(2, "b", "Read", json!({}))]);
        let answers = Seen::default().take(transcript(&path).events).1;
        fs::remove_file(&path).unwrap();
        let got: Vec<_> = answers.iter().map(|a| (a.4, a.5)).collect();
        assert_eq!(got, vec![(Some(4), 4), (None, 0)]);
    }

    #[test]
    fn gathers_agents_and_background_work() {
        let root = std::env::temp_dir().join(format!("telar-timeline-{}", std::process::id()));
        let main = [
            line("user", 0, json!({ "content": "Hola" })),
            call(1, "a", "Bash", json!({ "description": "Servidor" })),
            result(2, "a", json!({ "backgroundTaskId": "b1" })),
            call(3, "c", "Bash", json!({ "command": "sleep 100" })),
            result(4, "c", json!({ "backgroundTaskId": "b2" })),
            call(5, "d", "Agent", json!({ "description": "Explorar" })),
            result(6, "d", json!({ "agentId": "x1", "status": "async_launched" })),
            line("user", 9, json!({ "content": "<task-notification><task-id>b1</task-id><status>completed</status>" })),
            call(50, "e", "Read", json!({})),
        ];
        write(&root.join("p/s1.jsonl"), &main);
        write(&root.join("p/s1/subagents/agent-x1.jsonl"), &[call(7, "z", "Read", json!({}))]);
        // Una bifurcación copia las líneas de la original.
        let mut fork = main[..3].to_vec();
        fork.push(line("user", 60, json!({ "content": "sigue" })));
        std::thread::sleep(Duration::from_millis(20));
        write(&root.join("p/s2.jsonl"), &fork);

        let mut out = sessions(&root, 100_000);
        fs::remove_dir_all(&root).unwrap();
        out.sort_by(|a, b| a.id.cmp(&b.id));
        let first = &out[0];
        assert_eq!(first.title, "Hola");
        assert_eq!(first.answers.len(), 4);
        assert_eq!((first.agents[0].label.as_str(), first.agents[0].answers.len()), ("Explorar", 1));
        let shells: Vec<_> = first.shells.iter().map(|s| (s.label.as_str(), (s.end - s.start) / 60_000, s.unknown)).collect();
        assert_eq!(shells, vec![("Servidor", 7, false), ("sleep 100", 46, true)]);
        assert_eq!((out[1].answers.len(), out[1].segments.len()), (0, 1));
    }
}
