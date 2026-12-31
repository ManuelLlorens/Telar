//! Lectura (solo lectura) de lo que Claude Code guarda en ~/.claude.
use crate::i18n::tr;
use rayon::prelude::*;
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::HashMap,
    fs::{self, File},
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::Mutex,
    time::UNIX_EPOCH,
};

/// Hay transcripciones de cientos de MB: solo se leen los extremos.
const HEAD: u64 = 256 * 1024;
const TAIL: u64 = 512 * 1024;
/// Los resultados grandes pueden alejar del final la entrada en la cola.
const QUEUE_TAIL: u64 = 1024 * 1024;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    id: String,
    cwd: String,
    title: String,
    model: Option<String>,
    modified: u64,
    /// Tokens que ocupa la conversación, según la última respuesta.
    context: Option<u64>,
    /// El último turno se cortó por un error que se puede reintentar.
    failed: bool,
    /// El último turno se cortó por el límite de uso.
    limited: bool,
    /// Resumen que Claude Code escribe cuando llevas un rato sin mirar.
    recap: Option<String>,
    /// Lo último que le escribiste.
    last: Option<String>,
    /// Pregunta en texto con la que acabó el último turno.
    question: Option<String>,
    /// Modo de permisos, esfuerzo y modo rápido del último mensaje.
    mode: Option<String>,
    effort: Option<String>,
    fast: bool,
    /// Ha usado Claude in Chrome desde tu último mensaje.
    chrome: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Live {
    pub pid: u32,
    session_id: String,
    cwd: String,
    name: Option<String>,
    pub status: String,
}

type Stamp = (u64, u64);

#[derive(Default)]
pub struct Cache(Mutex<HashMap<PathBuf, (Stamp, Option<Session>)>>);

pub fn claude_dir() -> Option<PathBuf> {
    std::env::var_os("CLAUDE_CONFIG_DIR")
        .map(PathBuf::from)
        .or_else(|| std::env::home_dir().map(|h| h.join(".claude")))
}

fn read_range(f: &mut File, from: u64, len: u64) -> Option<String> {
    f.seek(SeekFrom::Start(from)).ok()?;
    let mut buf = Vec::new();
    f.take(len).read_to_end(&mut buf).ok()?;
    Some(String::from_utf8_lossy(&buf).into_owned())
}

fn text_of(v: &Value) -> Option<String> {
    let content = &v["message"]["content"];
    let raw = match content {
        Value::String(s) => s.as_str(),
        Value::Array(a) => a
            .iter()
            .filter(|b| b["type"] == "text")
            .filter_map(|b| b["text"].as_str())
            .find(|t| !t.trim_start().starts_with('<'))?,
        _ => return None,
    };
    let t = raw.trim();
    // Los mensajes que empiezan por "<" son avisos internos, no texto del usuario.
    if t.is_empty() || t.starts_with('<') {
        return None;
    }
    Some(t.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(90).collect())
}

/// Modelo de una línea de respuesta, sin interpretar el JSON (pueden ser enormes).
fn model_of(line: &str) -> Option<&str> {
    if !line.contains("\"type\":\"assistant\"") || line.contains("\"isSidechain\":true") {
        return None;
    }
    let (_, rest) = line.split_once("\"model\":\"")?;
    // "<synthetic>" son avisos que Claude Code genera por su cuenta.
    rest.split('"').next().filter(|m| !m.is_empty() && !m.starts_with('<'))
}

const SWITCH: &str = "<local-command-stdout>Set model to ";

/// Modelo elegido con `/model`: la siguiente respuesta aún no existe y no lo dice.
fn switched_model(line: &str) -> Option<String> {
    if !line.contains("Set model to ") {
        return None;
    }
    let v: Value = serde_json::from_str(line).ok()?;
    let content = v["message"]["content"].as_str().or(v["content"].as_str())?;
    // El nombre puede venir entre comillas invertidas o resaltado con códigos de color.
    let words: Vec<&str> = content
        .strip_prefix(SWITCH)?
        .split(|c: char| !(c.is_ascii_alphanumeric() || c == '.'))
        .filter(|w| !w.is_empty())
        .collect();
    words.windows(2).find_map(|w| {
        let family = ["Fable", "Opus", "Sonnet", "Haiku"].into_iter().find(|f| w[0].ends_with(f))?;
        let version = w[1].trim_end_matches('.');
        version.starts_with(|c: char| c.is_ascii_digit()).then(|| format!("{family} {}", version.trim_end_matches('m')))
    })
}

/// Contexto que deja una línea: la entrada de una respuesta o lo que queda tras compactar.
fn context_of(line: &str) -> Option<u64> {
    let v: Value = serde_json::from_str(line).ok()?;
    if v["subtype"] == "compact_boundary" {
        return v["compactMetadata"]["postTokens"].as_u64();
    }
    let usage = &v["message"]["usage"];
    let total = ["input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"]
        .iter()
        .filter_map(|k| usage[*k].as_u64())
        .sum::<u64>();
    (v["type"] == "assistant" && total > 0).then_some(total)
}

/// Si la línea cambia el resultado del último turno: `true` cuando quedó cortado.
fn failure_of(line: &str) -> Option<bool> {
    if line.contains("\"isSidechain\":true") || line.contains("\"isMeta\":true") {
        return None;
    }
    if line.contains("\"type\":\"user\"") {
        return Some(false);
    }
    if !line.contains("\"type\":\"assistant\"") {
        return None;
    }
    // Los límites de uso o una sesión caducada no se arreglan repitiendo.
    let final_errors = ["rate_limit", "authentication_failed", "billing_error", "invalid_request"];
    Some(
        line.contains("\"isApiErrorMessage\":true")
            && !final_errors.iter().any(|e| line.contains(&format!("\"error\":\"{e}\""))),
    )
}

/// Como `failure_of`: `true` si el turno se cortó por agotar el límite de uso.
fn limit_of(line: &str) -> Option<bool> {
    failure_of(line)?;
    Some(line.contains("\"isApiErrorMessage\":true") && line.contains("\"error\":\"rate_limit\""))
}

/// Si la línea cambia el resumen: uno nuevo, o ninguno porque la conversación ha seguido.
fn recap_of(line: &str) -> Option<Option<String>> {
    if line.contains("\"subtype\":\"away_summary\"") {
        let v: Value = serde_json::from_str(line).ok()?;
        let text = v["content"].as_str()?.trim();
        return Some(Some(text.trim_end_matches("(disable recaps in /config)").trim_end().to_string()));
    }
    let asked = line.contains("\"type\":\"user\"")
        && !["\"isMeta\":true", "\"isSidechain\":true", "\"tool_result\""].iter().any(|k| line.contains(k));
    asked.then_some(None)
}

/// Como `recap_of`: la pregunta con la que Claude ha dejado el turno, mientras no se conteste.
fn question_of(line: &str) -> Option<Option<String>> {
    if line.contains("\"isSidechain\":true") || line.contains("\"isMeta\":true") {
        return None;
    }
    if line.contains("\"type\":\"user\"") {
        return Some(None);
    }
    if !line.contains("\"type\":\"assistant\"") {
        return None;
    }
    let v: Value = serde_json::from_str(line).ok()?;
    let blocks = v["message"]["content"].as_array()?;
    if blocks.iter().any(|b| b["type"] == "tool_use") {
        return Some(None);
    }
    let text = blocks.iter().rev().find_map(|b| b["text"].as_str())?.trim();
    let end = text.rsplit("\n\n").next()?.trim();
    Some(end.trim_end_matches(['*', '_', ')', ' ']).ends_with('?').then(|| end.replace("**", "")))
}

/// El valor de un campo de texto, sin interpretar la línea entera.
fn field<'a>(line: &'a str, key: &str) -> Option<&'a str> {
    line.split_once(&format!("\"{key}\":\""))?.1.split('"').next()
}

fn mode_of(line: &str) -> Option<&str> {
    let says = line.contains("\"type\":\"permission-mode\"") || line.contains("\"type\":\"user\"");
    field(line, "permissionMode").filter(|_| says && !line.contains("\"isSidechain\":true"))
}

/// Esfuerzo y si fue rápida, de una respuesta de la conversación principal.
fn speed_of(line: &str) -> Option<(Option<&str>, bool)> {
    let main = line.contains("\"type\":\"assistant\"") && !line.contains("\"isSidechain\":true") && line.contains("\"usage\"");
    main.then(|| (field(line, "effort"), line.contains("\"speed\":\"fast\"")))
}

/// Como `recap_of`: `true` si la línea usa el navegador, `false` si empieza otro turno.
fn chrome_of(line: &str) -> Option<bool> {
    if line.contains("\"isSidechain\":true") {
        return None;
    }
    if line.contains("\"type\":\"assistant\"") {
        return line.contains("\"name\":\"mcp__claude-in-chrome__").then_some(true);
    }
    recap_of(line).filter(Option::is_none).map(|_| false)
}

/// Aplica un movimiento de la cola de mensajes: texto y hora de cada uno. Los avisos internos
/// empiezan por "<" o no traen texto.
fn queue_step(queue: &mut Vec<(String, String)>, line: &str) {
    if !line.starts_with("{\"type\":\"queue-operation\"") {
        return;
    }
    let Ok(v) = serde_json::from_str::<Value>(line) else { return };
    let content = v["content"].as_str().unwrap_or_default();
    match v["operation"].as_str() {
        Some("enqueue") => queue.push((content.to_string(), v["timestamp"].as_str().unwrap_or_default().to_string())),
        Some("dequeue") if !queue.is_empty() => drop(queue.remove(0)),
        Some("remove") => {
            // Si el texto no coincide con ninguno, es uno de los que se apuntaron sin él.
            if let Some(i) = queue.iter().position(|q| q.0 == content).or_else(|| queue.iter().position(|q| q.0.is_empty())) {
                queue.remove(i);
            }
        }
        Some("popAll") => queue.clear(),
        _ => {}
    }
}

fn last_prompt_of(line: &str) -> Option<String> {
    if !line.contains("\"type\":\"last-prompt\"") {
        return None;
    }
    let v: Value = serde_json::from_str(line).ok()?;
    v["lastPrompt"].as_str().filter(|s| !s.trim().is_empty()).map(str::to_string)
}

fn parse(path: &Path, len: u64, modified: u64) -> Option<Session> {
    let id = path.file_stem()?.to_str()?.to_string();
    let mut f = File::open(path).ok()?;
    let (mut cwd, mut prompt) = (None, None);
    let mut model: Option<String> = None;
    let (mut custom, mut ai, mut relocated) = (None, None, None);

    let mut context = None;
    let mut failed = false;
    let mut limited = false;
    let (mut recap, mut last_prompt, mut question) = (None, None, None);
    let (mut mode, mut effort, mut fast) = (None, None, false);
    let mut chrome = false;
    let mut scan = |text: &str| {
        // Solo se interpreta la última línea que dice algo del contexto.
        let last = text.lines().rev().filter(|l| {
            (model_of(l).is_some() && l.contains("\"usage\"")) || l.contains("\"subtype\":\"compact_boundary\"")
        });
        context = last.take(3).find_map(context_of).or(context);
        failed = text.lines().rev().find_map(failure_of).unwrap_or(failed);
        limited = text.lines().rev().find_map(limit_of).unwrap_or(limited);
        if let Some(found) = text.lines().rev().find_map(recap_of) {
            recap = found;
        }
        if let Some(found) = text.lines().rev().find_map(question_of) {
            question = found;
        }
        mode = text.lines().rev().find_map(mode_of).map(str::to_string).or(mode.take());
        if let Some((e, f)) = text.lines().rev().find_map(speed_of) {
            (effort, fast) = (e.map(str::to_string), f);
        }
        chrome = text.lines().rev().find_map(chrome_of).unwrap_or(chrome);
        last_prompt = text.lines().rev().find_map(last_prompt_of).or(last_prompt.take());
        for line in text.lines() {
            if let Some(m) = model_of(line).map(str::to_string).or_else(|| switched_model(line)) {
                model = Some(m);
            }
            // Filtro barato antes de interpretar el JSON.
            let titled = line.contains("-title\"") || line.contains("\"relocated\"");
            if !(titled || cwd.is_none() || prompt.is_none()) {
                continue;
            }
            let Ok(v) = serde_json::from_str::<Value>(line) else { continue };
            let s = |k: &str| v[k].as_str().filter(|s| !s.is_empty()).map(str::to_string);
            match v["type"].as_str() {
                Some("custom-title") => custom = s("customTitle").or(custom.take()),
                Some("ai-title") => ai = s("aiTitle").or(ai.take()),
                Some("relocated") => relocated = s("relocatedCwd").or(relocated.take()),
                Some("user") if prompt.is_none() && v["isMeta"] != true => prompt = text_of(&v),
                _ => {}
            }
            if cwd.is_none() {
                cwd = s("cwd");
            }
        }
    };
    scan(&read_range(&mut f, 0, HEAD)?);
    if len > HEAD {
        let from = len.saturating_sub(TAIL).max(HEAD);
        scan(&read_range(&mut f, from, len - from)?);
    }

    Some(Session {
        id,
        cwd: relocated.or(cwd)?,
        title: custom.or(ai).or(prompt)?,
        model,
        modified,
        context,
        failed,
        limited,
        recap,
        last: last_prompt,
        question,
        mode,
        effort,
        fast,
        chrome,
    })
}

pub fn list(cache: &Cache) -> Vec<Session> {
    let Some(root) = claude_dir().map(|d| d.join("projects")) else { return vec![] };
    let files: Vec<(PathBuf, Stamp)> = fs::read_dir(root)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|d| fs::read_dir(d.path()).ok())
        .flat_map(|d| d.flatten())
        .filter(|e| e.path().extension().is_some_and(|x| x == "jsonl"))
        .filter_map(|e| {
            let m = e.metadata().ok()?;
            let t = m.modified().ok()?.duration_since(UNIX_EPOCH).ok()?.as_millis() as u64;
            Some((e.path(), (m.len(), t)))
        })
        .collect();

    let old = std::mem::take(&mut *cache.0.lock().unwrap());
    let fresh: HashMap<_, _> = files
        .into_par_iter()
        .map(|(p, stamp)| {
            let s = match old.get(&p) {
                Some((st, s)) if *st == stamp => s.clone(),
                _ => parse(&p, stamp.0, stamp.1),
            };
            (p, (stamp, s))
        })
        .collect();
    let mut out: Vec<Session> = fresh.values().filter_map(|(_, s)| s.clone()).collect();
    *cache.0.lock().unwrap() = fresh;
    out.sort_by(|a, b| b.modified.cmp(&a.modified));
    out
}

/// Ventanas de compactación que el usuario haya fijado: la general y las de cada modelo.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Windows {
    all: Option<u64>,
    models: HashMap<String, u64>,
}

pub fn compact_windows() -> Windows {
    let settings: Value = claude_dir()
        .and_then(|d| fs::read(d.join("settings.json")).ok())
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default();
    let env = std::env::var("CLAUDE_CODE_AUTO_COMPACT_WINDOW").ok().and_then(|v| v.parse().ok());
    let models = settings["modelSettings"]
        .as_object()
        .into_iter()
        .flatten()
        .filter_map(|(m, s)| Some((m.clone(), s["autoCompactWindow"].as_u64()?)))
        .collect();
    Windows { all: env.or_else(|| settings["autoCompactWindow"].as_u64()), models }
}

/// Las sesiones listadas y sus transcripciones.
pub fn paths(cache: &Cache) -> Vec<(String, PathBuf)> {
    let cache = cache.0.lock().unwrap();
    cache
        .iter()
        .filter(|(_, (_, s))| s.is_some())
        .filter_map(|(p, _)| Some((p.file_stem()?.to_str()?.to_string(), p.clone())))
        .collect()
}

/// Transcripción de una sesión ya listada.
pub fn path_of(cache: &Cache, id: &str) -> Option<PathBuf> {
    cache.0.lock().unwrap().keys().find(|p| p.file_stem().is_some_and(|s| s == id)).cloned()
}

/// Manda a la papelera la transcripción y su carpeta de datos auxiliares.
pub fn delete(cache: &Cache, id: &str) -> Result<(), String> {
    if live().iter().any(|l| l.session_id == id) {
        return Err(tr("La sesión está en marcha. Ciérrala antes de borrarla.", "The session is running. Close it before deleting it.").into());
    }
    // Solo rutas encontradas al listar: el id nunca se usa para construir una ruta.
    let files: Vec<PathBuf> = cache
        .0
        .lock()
        .unwrap()
        .keys()
        .filter(|p| p.file_stem().is_some_and(|s| s == id))
        .cloned()
        .collect();
    if files.is_empty() {
        return Err(tr("No se encuentra la sesión.", "Session not found.").into());
    }
    for f in files {
        let extra = f.with_extension("");
        trash::delete(&f).map_err(|e| format!("{}: {e}", tr("No se pudo borrar la sesión", "Couldn't delete the session")))?;
        if extra.is_dir() {
            trash::delete(&extra).map_err(|e| format!("{}: {e}", tr("No se pudieron borrar los datos auxiliares", "Couldn't delete the auxiliary data")))?;
        }
    }
    Ok(())
}

/// Desde cuándo espera tu mensaje más antiguo a que Claude lo recoja. Se lee aparte de la lista,
/// cada segundo, porque se suele entregar en unos segundos.
pub fn queued(path: &Path) -> Option<String> {
    let mut f = File::open(path).ok()?;
    let len = f.metadata().ok()?.len();
    let from = len.saturating_sub(QUEUE_TAIL);
    let text = read_range(&mut f, from, len - from)?;
    let mut queue = Vec::new();
    for line in text.lines() {
        queue_step(&mut queue, line);
    }
    queue.into_iter().find(|(q, _)| !q.is_empty() && !q.starts_with('<')).map(|(_, at)| at)
}

/// Procesos de Claude Code en marcha, con el estado que ellos mismos publican.
pub fn live() -> Vec<Live> {
    let Some(root) = claude_dir().map(|d| d.join("sessions")) else { return vec![] };
    fs::read_dir(root)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.path().extension().is_some_and(|x| x == "json"))
        .filter_map(|e| {
            let v: Value = serde_json::from_slice(&fs::read(e.path()).ok()?).ok()?;
            let pid = v["pid"].as_u64()? as u32;
            if !alive(pid, v["procStart"].as_str().and_then(|s| s.parse().ok())) {
                return None;
            }
            Some(Live {
                pid,
                session_id: v["sessionId"].as_str()?.into(),
                cwd: v["cwd"].as_str().unwrap_or_default().into(),
                name: v["name"].as_str().map(Into::into),
                status: v["status"].as_str().unwrap_or("idle").into(),
            })
        })
        .collect()
}

/// Windows reutiliza los PID: se compara también la hora de arranque.
#[cfg(windows)]
fn alive(pid: u32, started: Option<u64>) -> bool {
    use windows_sys::Win32::{
        Foundation::{CloseHandle, FILETIME, STILL_ACTIVE},
        System::Threading::{
            GetExitCodeProcess, GetProcessTimes, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
        },
    };
    unsafe {
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if h.is_null() {
            return false;
        }
        let mut code = 0;
        let zero = FILETIME { dwLowDateTime: 0, dwHighDateTime: 0 };
        let (mut c, mut x, mut k, mut u) = (zero, zero, zero, zero);
        let ok = GetExitCodeProcess(h, &mut code) != 0
            && GetProcessTimes(h, &mut c, &mut x, &mut k, &mut u) != 0;
        CloseHandle(h);
        let created = (c.dwHighDateTime as u64) << 32 | c.dwLowDateTime as u64;
        // Margen de 2 s (en unidades de 100 ns).
        ok && code == STILL_ACTIVE as u32
            && started.map_or(true, |s| s.abs_diff(created) < 20_000_000)
    }
}

#[cfg(not(windows))]
fn alive(pid: u32, _: Option<u64>) -> bool {
    // La señal 0 no envía nada: solo dice si el proceso existe.
    unsafe { libc::kill(pid as i32, 0) == 0 }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn follows_the_message_queue() {
        let op = |o: &str, c: &str| format!(r#"{{"type":"queue-operation","operation":"{o}","content":"{c}"}}"#);
        let mut queue = vec![];
        for line in [op("enqueue", "<aviso>"), op("enqueue", "sigue"), op("dequeue", "")] {
            queue_step(&mut queue, &line);
        }
        assert_eq!(queue.iter().map(|q| q.0.as_str()).collect::<Vec<_>>(), ["sigue"]);
        queue_step(&mut queue, &op("remove", "sigue"));
        assert!(queue.is_empty());
    }

    #[test]
    fn keeps_the_recap_until_you_write_again() {
        let recap = r#"{"type":"system","subtype":"away_summary","content":"Hecho. (disable recaps in /config)"}"#;
        assert_eq!(recap_of(recap), Some(Some("Hecho.".into())));
        assert_eq!(recap_of(r#"{"type":"user","message":{"content":"sigue"}}"#), Some(None));
        assert_eq!(recap_of(r#"{"type":"user","message":{"content":[{"type":"tool_result"}]}}"#), None);
        assert_eq!(last_prompt_of(r#"{"type":"last-prompt","lastPrompt":"sigue"}"#), Some("sigue".into()));
    }

    #[test]
    fn finds_a_question_left_in_the_text() {
        let say = |t: &str| format!(r#"{{"type":"assistant","message":{{"content":[{{"type":"text","text":"{t}"}}]}}}}"#);
        assert_eq!(question_of(&say(r"Hecho.\n\n**¿Lo guardo?**")), Some(Some("¿Lo guardo?".into())));
        assert_eq!(question_of(&say("Hecho.")), Some(None));
        assert_eq!(question_of(r#"{"type":"user","message":{}}"#), Some(None));
    }

    #[test]
    fn reads_the_modes_of_the_session() {
        assert_eq!(mode_of(r#"{"type":"permission-mode","permissionMode":"plan"}"#), Some("plan"));
        let answer = r#"{"type":"assistant","effort":"xhigh","message":{"usage":{"speed":"fast"}}}"#;
        assert_eq!(speed_of(answer), Some((Some("xhigh"), true)));
    }

    #[test]
    fn notices_the_browser_in_the_current_turn() {
        let used = r#"{"type":"assistant","message":{"content":[{"type":"tool_use","name":"mcp__claude-in-chrome__navigate"}]}}"#;
        assert_eq!(chrome_of(used), Some(true));
        assert_eq!(chrome_of(r#"{"type":"user","message":{"content":"otra cosa"}}"#), Some(false));
        assert_eq!(chrome_of(r#"{"type":"user","message":{"content":[{"type":"tool_result"}]}}"#), None);
    }

    #[test]
    fn detects_a_cut_turn() {
        let lost = r#"{"type":"assistant","error":"server_error","isApiErrorMessage":true}"#;
        assert_eq!(failure_of(lost), Some(true));
        assert_eq!(failure_of(&lost.replace("server_error", "rate_limit")), Some(false));
        assert_eq!(failure_of(r#"{"type":"user","message":{}}"#), Some(false));
        assert_eq!(failure_of(r#"{"type":"system","subtype":"api_error"}"#), None);
    }

    #[test]
    fn measures_the_context() {
        let answer = r#"{"type":"assistant","message":{"usage":{"input_tokens":2,"cache_creation_input_tokens":10,"cache_read_input_tokens":100,"output_tokens":50}}}"#;
        assert_eq!(context_of(answer), Some(112));
        let compact = r#"{"type":"system","subtype":"compact_boundary","compactMetadata":{"postTokens":55249}}"#;
        assert_eq!(context_of(compact), Some(55249));
    }

    #[test]
    fn reads_the_model_chosen_with_the_command() {
        let line = |c: &str| serde_json::json!({"type": "user", "message": {"content": c}}).to_string();
        let quoted = format!("{SWITCH}`Sonnet 5.6` and saved as your default");
        assert_eq!(switched_model(&line(&quoted)).as_deref(), Some("Sonnet 5.6"));
        let colored = format!("{SWITCH}\u{1b}[1mOpus 5.6\u{1b}[22m");
        assert_eq!(switched_model(&line(&colored)).as_deref(), Some("Opus 5.6"));
        // Citado dentro de otro texto no cuenta.
        assert!(switched_model(&line(&format!("mira: {quoted}"))).is_none());
    }
}
