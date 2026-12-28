// Prototipo: cronología de los proyectos de Claude Code en un HTML autónomo.
//   node scripts/cronologia.mjs [--dias 30] [--proyecto texto] [--pausa 15] [--salida cronologia.html] [--demo]
// Solo lee las transcripciones y `git log`; no envía nada a ningún sitio.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { parseArgs } from "node:util";

const { values: opt } = parseArgs({
  options: {
    dias: { type: "string", default: "30" },
    proyecto: { type: "string", default: "" },
    pausa: { type: "string", default: "15" },
    salida: { type: "string", default: "cronologia.html" },
    demo: { type: "boolean", default: false },
  },
});
const days = Number(opt.dias), gap = Number(opt.pausa) * 60_000;
if (!(days > 0) || !(gap > 0)) throw new Error("--dias y --pausa deben ser números positivos");
const since = Date.now() - days * 86_400_000;

const list = (dir) => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : []);
const jsonl = (dir) =>
  list(dir).flatMap((e) =>
    e.isDirectory() ? jsonl(join(dir, e.name)) : e.name.endsWith(".jsonl") ? [join(dir, e.name)] : []);
const short = (s) => String(s).replace(/\s+/g, " ").trim().slice(0, 100);
// Las copias de trabajo (worktrees) cuentan para su proyecto.
const project = (cwd) => cwd.replace(/[\\/]\.claude[\\/]worktrees[\\/].*$/, "");

/** Tramos de actividad: se corta cuando pasan más de `gap` ms sin ningún evento. */
function segments(times) {
  const out = [];
  for (const t of [...times].sort((a, b) => a - b)) {
    const last = out.at(-1);
    if (last && t - last[1] <= gap) last[1] = t;
    else out.push([t, t]);
  }
  return out;
}

// Al bifurcar o reanudar una sesión se copian líneas: cada una cuenta una sola vez.
const seenLines = new Set(), seenAnswers = new Map();

function transcript(file) {
  const r = { times: [], answers: [], shells: new Map(), agents: new Map(), title: "", first: "", cwd: "", ends: new Map() };
  const calls = new Map();
  for (const line of readFileSync(file, "utf8").split("\n")) {
    let v;
    try { v = JSON.parse(line); } catch { continue; }
    if (v.type === "custom-title") r.custom = v.customTitle;
    if (v.type === "ai-title") r.title = v.aiTitle;
    const t = Date.parse(v.timestamp);
    if (!t) continue;
    r.cwd ||= v.cwd ?? "";

    // Avisos de fin de tarea: solo los de Claude Code, no los que aparezcan citados en una salida.
    const notice = [v.content, v.message?.content, v.attachment?.prompt]
      .find((c) => typeof c === "string" && c.startsWith("<task-notification>"));
    if (notice?.includes("<status>"))
      for (const [, id] of notice.matchAll(/<task-id>(.*?)<\/task-id>/g)) r.ends.set(id, t);

    if (v.type !== "user" && v.type !== "assistant") continue;
    if (v.uuid) {
      if (seenLines.has(v.uuid)) continue;
      seenLines.add(v.uuid);
    }
    r.times.push(t);
    const content = v.message?.content;
    if (!r.first && v.type === "user" && !v.isMeta) {
      const text = typeof content === "string" ? content : content?.find?.((b) => b.type === "text")?.text;
      if (text && !text.startsWith("<")) r.first = short(text);
    }
    const u = v.message?.usage, id = v.message?.id;
    if (v.type === "assistant" && u && id) {
      // Una respuesta ocupa varias líneas; se queda el mayor consumo que declare.
      let a = seenAnswers.get(id);
      if (!a) {
        seenAnswers.set(id, (a = [t, 0, 0, 0]));
        r.answers.push(a);
      }
      a[1] = Math.max(a[1], u.output_tokens ?? 0);
      a[2] = Math.max(a[2], (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0));
      a[3] = Math.max(a[3], u.cache_read_input_tokens ?? 0);
    }
    for (const b of Array.isArray(content) ? content : []) {
      if (b.type === "tool_use") calls.set(b.id, { name: b.name, input: b.input ?? {} });
      if (b.type !== "tool_result") continue;
      const call = calls.get(b.tool_use_id), res = v.toolUseResult;
      if (!call || !res) continue;
      const label = short(call.input.description ?? call.input.command ?? call.name);
      const task = res.backgroundTaskId ?? (call.name === "Monitor" ? res.taskId : undefined);
      if (task) r.shells.set(task, { label, start: t });
      if (res.agentId) r.agents.set(res.agentId, label);
      if (call.name === "TaskStop" && res.task_id) r.ends.set(res.task_id, t);
    }
  }
  return r;
}

function read() {
  const root = join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"), "projects");
  const files = list(root).flatMap((p) =>
    p.isDirectory()
      ? list(join(root, p.name)).filter((e) => e.isFile() && e.name.endsWith(".jsonl")).map((e) => join(root, p.name, e.name))
      : []);
  const born = (f) => statSync(f).birthtimeMs || statSync(f).mtimeMs;
  const sessions = [];
  for (const file of files.filter((f) => statSync(f).mtimeMs >= since).sort((a, b) => born(a) - born(b))) {
    const main = transcript(file);
    if (!main.times.length || !main.cwd) continue;
    const subs = jsonl(join(file.slice(0, -".jsonl".length), "subagents")).map((f) => ({ f, r: transcript(f) }));
    const all = [main, ...subs.map((s) => s.r)];
    const agents = subs.filter((s) => s.r.times.length).map(({ f, r }) => {
      const id = basename(f, ".jsonl").replace(/^agent-/, "");
      let meta = {};
      try { meta = JSON.parse(readFileSync(f.replace(/\.jsonl$/, ".meta.json"), "utf8")); } catch {}
      return {
        label: short(meta.description ?? main.agents.get(id) ?? (r.first || "Subagente")),
        segments: segments(r.times),
        answers: r.answers,
      };
    });
    const times = all.flatMap((r) => r.times);
    const end = times.reduce((a, b) => Math.max(a, b), 0);
    const shells = all.flatMap((r) => [...r.shells].map(([id, s]) => {
      const done = all.map((x) => x.ends.get(id)).find(Boolean);
      return { label: s.label, start: s.start, end: done ?? end, unknown: !done };
    }));
    sessions.push({
      project: project(main.cwd),
      title: short(main.custom || main.title || main.first || basename(file, ".jsonl")),
      segments: segments(main.times),
      answers: main.answers,
      agents,
      shells,
    });
  }
  return sessions;
}

function commits(dirs) {
  const out = {};
  for (const dir of dirs) {
    try {
      const log = execFileSync("git", ["-C", dir, "log", "--all", `--since=${Math.floor(since / 1000)}`, "--format=%ct%x09%h%x09%s"],
        { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 1 << 26 });
      out[dir] = log.split("\n").filter(Boolean).map((l) => {
        const [t, hash, subject] = l.split("\t");
        return { t: t * 1000, hash, subject: short(subject) };
      });
    } catch {} // no es un repositorio, o la carpeta ya no existe
  }
  return out;
}

/** Datos inventados, para ver el aspecto sin sesiones propias. */
function demo() {
  let seed = 7;
  const rnd = (a, b) => a + ((seed = (seed * 48271) % 2147483647) / 2147483647) * (b - a);
  const H = 3_600_000, now = Date.now();
  const answers = (segs) => segs.flatMap(([a, b]) =>
    Array.from({ length: Math.ceil((b - a) / 90_000) }, () => [rnd(a, b), rnd(100, 3000), rnd(500, 9000), rnd(20000, 120000)]));
  const titles = ["Vista de cronología", "Arreglar avisos en Linux", "Pruebas del chat", "Exportar el plan a PDF",
    "Revisar permisos", "Actualizador firmado", "Temas claros", "Buscar en sesiones"];
  const sessions = titles.map((title, i) => {
    const t = now - (titles.length - i) * 19 * H + rnd(0, 6 * H);
    const mid = t + rnd(0.3, 1.2) * H;
    const segs = [[t, mid], [mid + rnd(0.5, 2) * H, mid + rnd(2.5, 4) * H]];
    const agents = Array.from({ length: Math.floor(rnd(0, 3.5)) }, (_, k) => {
      const a = rnd(t, mid - 600_000), s = [[a, a + rnd(3, 14) * 60_000]];
      return { label: ["Explorar el código", "Revisar los cambios", "Leer la documentación"][k], segments: s, answers: answers(s) };
    });
    const shells = i % 3 === 2 ? [] : [{ label: i % 2 ? "npm run dev" : "cargo test", start: t + 0.1 * H, end: mid, unknown: i % 4 === 0 }];
    return { project: i % 4 === 2 ? "C:\\demo\\Apuntes" : "C:\\demo\\Telar", title, segments: segs, answers: answers(segs), agents, shells };
  });
  const git = {};
  for (const s of sessions) (git[s.project] ??= []).push({ t: s.segments.at(-1)[1], hash: "abc1234", subject: s.title });
  return { sessions, git };
}

const sessions = opt.demo ? [] : read();
const data = opt.demo ? demo() : { sessions, git: commits(new Set(sessions.map((s) => s.project))) };
data.sessions = data.sessions.filter((s) => s.project.toLowerCase().includes(opt.proyecto.toLowerCase()));
data.since = since;
data.gap = gap;
if (!data.sessions.length) {
  console.error("No hay sesiones en ese periodo.");
  process.exit(1);
}
const template = readFileSync(new URL("./cronologia.html", import.meta.url), "utf8");
writeFileSync(opt.salida, template.replace("/*DATOS*/null", () => JSON.stringify(data).replace(/</g, "\\u003c")));
console.log(`${data.sessions.length} sesiones → ${resolve(opt.salida)}`);
