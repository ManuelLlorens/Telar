// Cronología: cuándo trabajó cada sesión de un proyecto, qué lanzó y cuántos tokens gastó.
import { invoke } from "@tauri-apps/api/core";
import { ChevronRight, createElement } from "lucide";
import { LANG, tr } from "./i18n";

type Span = [number, number];
/** Momento; tokens de salida, de entrada sin caché y leídos de ella; razonamiento, si consta; esfuerzo; modelo. */
type Answer = [number, number, number, number, number | null, number, string];
/** Como los numera el lado nativo; 0 es que no consta. */
const EFFORTS = ["sin dato", "bajo", "medio", "alto", "muy alto", "máximo"].map((e) => tr(e));
interface Agent { label: string; segments: Span[]; answers: Answer[] }
interface Shell { label: string; start: number; end: number; unknown: boolean }
interface Session extends Agent { id: string; cwd: string; title: string; work: Span[]; agents: Agent[]; shells: Shell[] }
interface Commit { at: number; hash: string; subject: string }
interface Deps {
  el: (tag: string, cls?: string, text?: string) => HTMLElement;
  toast: (msg: unknown) => void;
  /** Agrupa los worktrees con su proyecto. */
  root: (cwd: string) => string;
  folder: (cwd: string) => string;
  /** Nombre puesto en Telar, si lo tiene. */
  name: (id: string) => string | undefined;
  open: (id: string) => void;
}

const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const LEFT = 250, ROW = 22, TOP = 112, SEP = 14;
const UNDER = 14;
/** Alto de las dos líneas de modelo y esfuerzo. */
const SETTINGS = 26;
/** Huecos sin actividad menores que esto no se recortan del eje. */
const GAP = 15 * 60_000;
const number = new Intl.NumberFormat(LANG, { notation: "compact", maximumFractionDigits: 1 });
const when = (t: number) => new Date(t).toLocaleString(LANG, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const length = (ms: number) => { const m = Math.round(ms / 60000); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; };
const sum = (answers: Answer[], i: 1 | 2 | 3) => answers.reduce((n, a) => n + a[i], 0);
const thought = (answers: Answer[]) => answers.reduce((n, a) => n + (a[4] ?? 0), 0);
/** Qué parte de la salida fue razonamiento, contando solo las respuestas que lo dicen. */
const thinking = (answers: Answer[]) => {
  const known = answers.filter((a) => a[4] !== null);
  if (!known.length) return "—";
  return `${number.format(thought(known))} (${Math.round((thought(known) / Math.max(sum(known, 1), 1)) * 100)} %)`;
};
const efforts = (answers: Answer[]) => [...new Set(answers.map((a) => a[5]))].filter(Boolean).sort().map((e) => EFFORTS[e]).join(", ") || "—";
/** «claude-sonnet-5-6-20261001» → «Sonnet 5.6». */
const modelName = (id: string) => {
  const [family = "", ...version] = id.replace(/^claude-/, "").replace(/\[.*\]$|-\d{8}$/g, "").split("-");
  return `${family.charAt(0).toUpperCase()}${family.slice(1)} ${version.join(".")}`.trim();
};
const models = (answers: Answer[]) => [...new Set(answers.map((a) => modelName(a[6])))].filter(Boolean).join(", ") || "—";
/** Tramos seguidos con el mismo valor: desde cuándo y cuál. */
function runs(answers: Answer[], value: (a: Answer) => string) {
  const found: { at: number; text: string }[] = [];
  for (const a of [...answers].sort((x, y) => x[0] - y[0])) {
    const text = value(a);
    if (text && found.at(-1)?.text !== text) found.push({ at: a[0], text });
  }
  return found;
}
const total = (spans: Span[]) => spans.reduce((n, [a, b]) => n + b - a, 0);
const all = (s: Session) => [s, ...s.agents].flatMap((x) => x.answers);
const key = (cwd: string) => deps.root(cwd).replace(/[\\/]+$/, "").toLowerCase();

let deps: Deps;
let data: Session[] = [];
let commits: Commit[] = [];
/** Lo que se ve del eje: desde y hasta; nada, todo. */
let view: Span | undefined;
let zoomed = false;
let scale: ReturnType<typeof axis>;
let asked = 0;

const project = () => get<HTMLSelectElement>("c-project").value;
/** Con las sesiones plegadas, el proyecto entero cabe en una línea. */
let folded = localStorage.getItem("timelineFolded") === "1";
/** Sesiones plegadas una a una: sin sus subagentes ni sus órdenes en segundo plano. */
// Las sesiones salen plegadas: se recuerdan las que se han desplegado.
const opened = new Set<string>(JSON.parse(localStorage.getItem("timelineOpen") ?? "[]"));
const nested = (s: Session) => s.agents.length + s.shells.length;
/** Proyecto desde el que se ha abierto. */
let wanted = "";
const days = () => Number(get<HTMLSelectElement>("c-days").value);
const compact = () => get<HTMLInputElement>("c-compact").checked;
const visible = () => data.filter((s) => key(s.cwd) === project()).sort((a, b) => a.segments[0][0] - b.segments[0][0]);

function message(text: string) {
  get("c-chart").replaceChildren(deps.el("p", "hint", text));
  get("c-left").hidden = get("c-right").hidden = true;
  get("c-tiles").replaceChildren();
  get("c-table").replaceChildren();
  get("c-effort").replaceChildren();
}

/** Icono de carga y el hueco de cada parte, para que se vea que viene algo y dónde. */
function loading() {
  message("");
  data = [];
  view = undefined;
  const box = (cls: string) => deps.el("i", `skeleton ${cls}`);
  const note = deps.el("p", "loading");
  note.setAttribute("role", "status");
  note.append(deps.el("i"), tr("Leyendo las sesiones…"));
  get("c-chart").replaceChildren(note, box("bars"), box("row"), box("row"), box("row"));
  get("c-tiles").replaceChildren(...Array.from({ length: 7 }, () => box("tile")));
  get("c-effort").replaceChildren(box("pie"));
  for (const id of ["c-out", "c-in", "c-reset"]) get<HTMLButtonElement>(id).disabled = true;
}

async function load() {
  const mine = ++asked;
  loading();
  const rows = await invoke<Session[]>("timeline", { days: days() }).catch((e) => {
    if (mine === asked) message(String(e));
    throw e;
  });
  if (mine !== asked) return;
  data = rows.map((s) => ({ ...s, title: deps.name(s.id) ?? s.title }));
  const select = get<HTMLSelectElement>("c-project");
  const before = select.value || key(wanted);
  const projects = new Map(data.map((s) => [key(s.cwd), deps.root(s.cwd)]));
  // El pedido se muestra aunque no tenga actividad en el periodo.
  if (!projects.has(before)) projects.set(before, deps.root(wanted));
  select.replaceChildren(...[...projects]
    .sort(([, a], [, b]) => deps.folder(a).localeCompare(deps.folder(b)))
    .map(([k, cwd]) => Object.assign(new Option(deps.folder(cwd), k), { title: cwd })));
  select.value = before;
  await choose();
}

async function choose() {
  const mine = asked;
  const chosen = project();
  view = undefined;
  zoomed = false;
  commits = [];
  const session = visible()[0];
  if (!session) return message(tr("No hay respuestas en ese periodo."));
  draw();
  const found = await invoke<Commit[]>("timeline_commits", { path: deps.root(session.cwd), days: days() });
  if (mine !== asked || chosen !== project()) return;
  commits = found;
  draw();
}

/** Eje de tiempo: tramos con actividad puestos uno tras otro, o el tiempo real. */
function axis(sessions: Session[]) {
  const spans: Span[] = sessions.flatMap((s) => [...s.segments, ...s.agents.flatMap((a) => a.segments), ...s.shells.map((b): Span => [b.start, b.end])])
    .concat(commits.map((c): Span => [c.at, c.at]))
    .sort((a, b) => a[0] - b[0]);
  const parts: { a: number; b: number; x: number }[] = [];
  for (const [a, b] of spans) {
    const last = parts.at(-1);
    if (last && (!compact() || a - last.b <= GAP)) last.b = Math.max(last.b, b);
    else parts.push({ a, b, x: 0 });
  }
  let x = 0;
  const before = (at: (p: { a: number; x: number }) => number, v: number) => [...parts].reverse().find((p) => at(p) <= v) ?? parts[0];
  const space = Math.max(parts.reduce((n, p) => n + p.b - p.a, 0) / 100, 60_000); // separación visible entre bloques
  for (const p of parts) { p.x = x; x += p.b - p.a + space; }
  return {
    parts,
    end: Math.max(x - space, 60_000),
    to(t: number) { const p = before((p) => p.a, t); return p.x + Math.min(Math.max(t - p.a, 0), p.b - p.a); },
    from(x: number) { const p = before((p) => p.x, x); return p.a + Math.min(Math.max(x - p.x, 0), p.b - p.a); },
  };
}

function svg(parent: Element, tag: string, attrs: Record<string, string | number> = {}, tip?: string, session?: string) {
  const e = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (tip) e.dataset.tip = tip;
  if (session) e.dataset.session = session;
  parent.append(e);
  return e;
}
function write(parent: Element, x: number, y: number, text: string, cls = "", tip?: string, session?: string) {
  svg(parent, "text", { x, y, class: cls }, tip, session).textContent = text;
}

function draw() {
  const sessions = visible();
  const chart = get("c-chart");
  if (!sessions.length) return;
  scale = axis(sessions);
  // Sin zoom se ve todo, aunque la sesión en marcha siga alargando el periodo.
  if (!zoomed) view = undefined;
  const [from, to] = (view ??= [0, scale.end]);
  get<HTMLButtonElement>("c-in").disabled = false;
  get<HTMLButtonElement>("c-reset").disabled = get<HTMLButtonElement>("c-out").disabled = !zoomed;
  // Con medio segundo de margen: el redondeo no debe dejar una flecha encendida en el borde.
  get("c-left").hidden = from <= 500;
  get("c-right").hidden = to >= scale.end - 500;
  const width = Math.max(chart.clientWidth, 560), plot = width - LEFT - 12;
  const px = (t: number) => LEFT + ((scale.to(t) - from) / (to - from)) * plot;
  const lanes = folded ? 1 : sessions.reduce((n, s) => n + 1 + (opened.has(s.id) ? nested(s) : 0), 0);
  // Plegada, lo que lanzó una sesión va en dos carriles bajo su barra.
  const under = (s: Session) => (nested(s) ? UNDER : 0);
  const extra = folded ? Math.max(...sessions.map(under)) : sessions.reduce((n, s) => n + (opened.has(s.id) ? 0 : under(s)), 0);
  const height = TOP + lanes * ROW + (folded ? 1 : sessions.length) * (SEP + SETTINGS) + extra + 12;
  get("c-fold").setAttribute("aria-expanded", String(!folded));
  get("c-fold").replaceChildren(createElement(ChevronRight), `${tr("Sesiones")} (${sessions.length})`);

  chart.replaceChildren();
  const root = svg(chart, "svg", { width, height });
  const defs = svg(root, "defs");
  svg(svg(defs, "clipPath", { id: "c-clip" }), "rect", { x: LEFT - 6, y: 0, width: plot + 18, height });
  svg(svg(defs, "pattern", { id: "c-stripes", width: 6, height: 6, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" }),
    "rect", { width: 3, height: 6, class: "shell" });
  const g = svg(root, "g", { "clip-path": "url(#c-clip)" });

  // Histograma de tokens, con los mismos intervalos que el eje.
  const measure = Number(get<HTMLSelectElement>("c-measure").value) as 1 | 2 | 3 | 4;
  const bins = Math.floor(plot / 8), size = (to - from) / bins;
  // Los intervalos son fijos y la altura se mide contra todo el periodo: al desplazarse, las
  // barras solo se mueven. El razonamiento es parte de la salida: solo en ella se puede pintar
  // dentro de la barra.
  const totals: number[] = [], reasoning: number[] = [];
  for (const a of sessions.flatMap(all)) {
    const i = Math.floor(scale.to(a[0]) / size);
    totals[i] = (totals[i] ?? 0) + (a[measure] ?? 0);
    if (measure === 1) reasoning[i] = (reasoning[i] ?? 0) + (a[4] ?? 0);
  }
  const max = Object.values(totals).reduce((m, n) => Math.max(m, n), 1);
  totals.forEach((n, i) => {
    if (!n || (i + 1) * size <= from || i * size >= to) return;
    const h = Math.max((n / max) * 56, 2), thought = reasoning[i] ?? 0;
    const x = LEFT + ((i * size - from) / (to - from)) * plot, w = plot / bins - 2;
    const tip = [when(scale.from(i * size)), `${number.format(n)} tokens`,
      ...(thought ? [tr("Razonamiento: {n}", { n: number.format(thought) })] : [])].join("\n");
    svg(g, "rect", { x, y: 76 - h, width: w, height: h, rx: 2, class: "tokens" }, tip);
    const inner = Math.min((thought / n) * h, h);
    if (inner) svg(g, "rect", { x, y: 76 - inner, width: w, height: inner, rx: Math.min(2, inner / 2), class: "thinking" }, tip);
  });
  write(root, 0, 30, tr("Tokens por intervalo"), "name");
  write(root, 0, 46, tr("máximo {n}", { n: number.format(max) }));
  write(root, 0, 106, "Commits", "name");

  // Fechas y líneas verticales.
  const marks = Array.from({ length: 9 }, (_, i) => scale.from(from + ((to - from) * i) / 8));
  if (compact()) marks.push(...scale.parts.map((p) => p.a));
  let last = -Infinity;
  for (const t of marks.sort((a, b) => a - b)) {
    const x = px(t);
    if (x < LEFT || x > width - 90 || x - last < 95) continue;
    last = x;
    svg(g, "line", { x1: x, x2: x, y1: 80, y2: height, class: "rule" });
    write(g, x + 3, 90, when(t));
  }
  for (const c of commits) svg(g, "path", { d: `M${px(c.at)} 97l5 5-5 5-5-5z`, class: "commit" }, `Commit ${c.hash} · ${when(c.at)}\n${c.subject}`);

  let y = TOP;
  const bar = (a: number, b: number, top: number, h: number, cls: string, tip: string, session: string) => {
    const x = px(a);
    svg(g, "rect", { x, y: top, width: Math.max(px(b) - x, 3), height: h, rx: 3, class: cls }, tip, session);
  };
  const label = (text: string, session: Session, sub = false) => {
    const max = sub ? 32 : 31;
    write(root, sub ? 28 : 14, y + 15, text.length > max ? `${text.slice(0, max - 1)}…` : text, sub ? "" : "name", text, session.id);
  };
  const chevron = (s: Session) => {
    if (!nested(s)) return;
    const closed = !opened.has(s.id);
    const tip = closed ? tr("Desplegar la sesión") : tr("Plegar la sesión");
    // El mismo chevrón de Lucide que en el resto de la app: a la derecha o, abierto, hacia abajo.
    svg(root, "path", { d: closed ? `M2 ${y + 7}l4 4-4 4` : `M0 ${y + 9}l4 4 4-4`, class: "mark" });
    svg(root, "rect", { x: -2, y: y + 2, width: 14, height: 18, class: "chevron" }, tip).dataset.fold = s.id;
  };
  const agentBar = (s: Session, a: Agent, top: number, h: number) => {
    for (const [c, d] of a.segments) {
      bar(c, d, top, h, "agent", `${tr("Subagente: {name}", { name: a.label })}\n${when(c)} · ${length(d - c)}\n${tr("{n} tokens de salida", { n: number.format(sum(a.answers, 1)) })}\n${models(a.answers)}`, s.id);
    }
  };
  const shellBar = (s: Session, b: Shell, top: number, h: number) => bar(b.start, b.end, top, h, b.unknown ? "shell unknown" : "shell",
    `${tr("En segundo plano: {name}", { name: b.label })}\n${when(b.start)} · ${b.unknown ? tr("fin desconocido") : length(b.end - b.start)}`, s.id);
  const below = (s: Session) => {
    for (const a of s.agents) agentBar(s, a, y + 21 + SETTINGS, 6);
    for (const b of s.shells) shellBar(s, b, y + 29 + SETTINGS, 4);
  };
  // Bajo la barra, una línea para el modelo y otra para el esfuerzo, con una marca en cada cambio.
  // El nombre solo sale si cabe hasta el siguiente y no pisa al anterior (plegadas, comparten línea).
  const lines: ((a: Answer) => string)[] = [(a) => modelName(a[6]), (a) => (a[5] ? EFFORTS[a[5]] : "")];
  const written = new Map<number, number>();
  const settings = (s: Session) => {
    const [start, end] = [s.segments[0][0], s.segments.at(-1)![1]];
    lines.forEach((value, line) => {
      const list = runs(s.answers, value), top = y + 19 + line * 12;
      list.forEach((r, i) => {
        // El primero vale desde el principio de la sesión.
        const since = i ? r.at : start, x = px(since), next = px(list[i + 1]?.at ?? end);
        const tip = `${s.title}\n${when(since)}\n${r.text}`;
        svg(g, "rect", { x, y: top, width: Math.max(next - x, 3), height: 12, class: "run" }, tip, s.id);
        svg(g, "line", { x1: x, x2: x, y1: top + 2, y2: top + 11, class: "change" });
        const at = Math.max(x, LEFT) + 3;
        if (next - at < r.text.length * 5.4 || at < (written.get(top) ?? -Infinity)) return;
        write(g, at, top + 10, r.text, "setting", tip, s.id);
        written.set(top, at + r.text.length * 5.8);
      });
    });
  };
  const legend = () => [tr("Modelo"), tr("Esfuerzo")].forEach((text, line) => write(root, 28, y + 29 + line * 12, text));
  for (const s of sessions) {
    svg(root, "line", { x1: 0, x2: width, y1: y + 3, y2: y + 3, class: "rule" });
    y += SEP / 2 + 2;
    if (!folded) {
      chevron(s);
      label(s.title, s);
      legend();
    }
    for (const [a, b] of s.segments) {
      const inside = s.work.filter((w) => w[0] >= a && w[1] <= b);
      const answered = s.answers.filter((x) => x[0] >= a && x[0] <= b);
      const tip = [s.title, `${when(a)} · ${length(b - a)}`, tr("Claude trabajando: {time}", { time: length(total(inside)) }),
        tr("{n} tokens de salida", { n: number.format(sum(answered, 1)) }), tr("Razonamiento: {n}", { n: thinking(answered) }),
        tr("Esfuerzo {level}", { level: efforts(answered) }), models(answered)].join("\n");
      bar(a, b, y + 4, 14, "session", tip, s.id);
      for (const [c, d] of inside) bar(c, d, y + 4, 14, "work", tip, s.id);
    }
    settings(s);
    // Plegadas, todas comparten línea.
    if (folded) { below(s); y -= SEP / 2 + 2; continue; }
    if (!opened.has(s.id)) { below(s); y += ROW + SETTINGS + under(s) + SEP / 2 - 2; continue; }
    y += ROW + SETTINGS;
    for (const a of s.agents) {
      label(a.label, s, true);
      agentBar(s, a, y + 6, 10);
      y += ROW;
    }
    for (const b of s.shells) {
      label(b.label, s, true);
      shellBar(s, b, y + 8, 6);
      y += ROW;
    }
    y += SEP / 2 - 2;
  }
  if (folded) write(root, 0, TOP + SEP / 2 + 17, deps.folder(deps.root(sessions[0].cwd)), "name");
  summary(sessions);
}

function summary(sessions: Session[]) {
  const answers = sessions.flatMap(all);
  const tiles: [string, string | number][] = [
    [tr("Sesiones"), sessions.length],
    [tr("Claude trabajando"), length(sessions.reduce((n, s) => n + total(s.work), 0))],
    [tr("Salida"), number.format(sum(answers, 1))],
    [tr("Razonamiento"), thinking(answers)],
    [tr("Nuevos"), number.format(sum(answers, 2))],
    [tr("De caché"), number.format(sum(answers, 3))],
    [tr("Subagentes"), sessions.reduce((n, s) => n + s.agents.length, 0)],
    [tr("Segundo plano"), sessions.reduce((n, s) => n + s.shells.length, 0)],
  ];
  get("c-tiles").replaceChildren(...tiles.map(([name, value]) => {
    const tile = deps.el("div");
    tile.append(deps.el("b", "", String(value)), deps.el("span", "", name));
    return tile;
  }));
  const table = document.createElement("table");
  const head = table.createTHead().insertRow();
  for (const h of [tr("Sesión"), tr("Inicio"), tr("Claude trabajando"), tr("Salida"), tr("Nuevos"), tr("De caché"), tr("Razonamiento"), tr("Modelo"), tr("Esfuerzo"), tr("Subagentes"), tr("Segundo plano")]) {
    head.append(deps.el("th", "", h));
  }
  const body = table.createTBody();
  for (const s of sessions) {
    const row = body.insertRow();
    const open = deps.el("button", "", s.title);
    open.dataset.session = s.id;
    row.insertCell().append(open);
    const a = all(s);
    for (const cell of [when(s.segments[0][0]), length(total(s.work)), number.format(sum(a, 1)), number.format(sum(a, 2)), number.format(sum(a, 3)), thinking(a), models(a), efforts(a), s.agents.length, s.shells.length]) {
      row.insertCell().textContent = String(cell);
    }
  }
  get("c-table").replaceChildren(table);
  byEffort(answers);
}

/** Tarta de la salida que se lleva cada nivel de esfuerzo, subagentes incluidos. */
function byEffort(answers: Answer[]) {
  const levels = EFFORTS.map((name, level) => {
    const own = answers.filter((a) => a[5] === level);
    return { name, level, own, output: sum(own, 1) };
  }).filter((l) => l.output);
  const all = levels.reduce((n, l) => n + l.output, 0);
  if (!all) return void get("c-effort").replaceChildren();
  const pie = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  pie.setAttribute("viewBox", "-1 -1 2 2");
  pie.setAttribute("role", "img");
  pie.setAttribute("aria-label", tr("Consumo por nivel de esfuerzo"));
  const legend = deps.el("ul");
  let turn = 0;
  for (const l of levels) {
    const share = l.output / all;
    const tip = `${l.name}\n${tr("{n} tokens de salida", { n: number.format(l.output) })}\n${tr("Razonamiento: {n}", { n: thinking(l.own) })}`;
    const at = (t: number) => `${Math.sin(2 * Math.PI * t)} ${-Math.cos(2 * Math.PI * t)}`;
    // Un arco que empieza donde acaba no se dibuja: la tarta entera es un círculo.
    const slice = share > 0.9999
      ? svg(pie, "circle", { r: 1, class: `level-${l.level}` })
      : svg(pie, "path", { d: `M0 0L${at(turn)}A1 1 0 ${share > 0.5 ? 1 : 0} 1 ${at(turn + share)}Z`, class: `level-${l.level}` });
    svg(slice, "title").textContent = tip;
    turn += share;
    const item = deps.el("li");
    item.title = tip;
    item.append(deps.el("i", `level-${l.level}`), deps.el("span", "", l.name), deps.el("b", "", `${Math.round(share * 100) || "<1"} %`));
    legend.append(item);
  }
  get("c-effort").replaceChildren(pie, legend);
}

function move(from: number, to: number) {
  const span = Math.min(Math.max(to - from, 60_000), scale.end);
  const a = Math.min(Math.max(from, 0), scale.end - span);
  view = [a, a + span];
  zoomed = span < scale.end;
  draw();
}

/** Acerca o aleja sin mover el centro de lo que se ve. */
function zoom(factor: number) {
  if (!view) return;
  const middle = (view[0] + view[1]) / 2, half = ((view[1] - view[0]) * factor) / 2;
  move(middle - half, middle + half);
}

/** Desplaza media pantalla hacia un lado. */
function pan(side: number) {
  if (!view) return;
  const step = ((view[1] - view[0]) / 2) * side;
  move(view[0] + step, view[1] + step);
}

let show: (cwd: string) => void;
export const openTimeline = (cwd: string) => show(cwd);

export function initTimeline(d: Deps) {
  deps = d;
  const dialog = get<HTMLDialogElement>("timeline-dialog");
  const chart = get("c-chart"), tip = get("c-tip");
  const run = () => void load().catch((e) => { message(""); deps.toast(e); });
  const redraw = () => { zoomed = false; draw(); };
  get("c-in").onclick = () => zoom(0.5);
  get("c-out").onclick = () => zoom(2);
  get("c-left").onclick = () => pan(-1);
  get("c-right").onclick = () => pan(1);
  const keys: Record<string, () => void> = { "+": () => zoom(0.5), "=": () => zoom(0.5), "-": () => zoom(2), "0": redraw, ArrowLeft: () => pan(-1), ArrowRight: () => pan(1) };
  dialog.addEventListener("keydown", (e) => {
    // En las listas, las flechas y las letras son suyas.
    if (e.ctrlKey || e.altKey || e.metaKey || (e.target as HTMLElement).closest("select, input") || !keys[e.key]) return;
    e.preventDefault();
    keys[e.key]();
  });
  const open = (id: string) => { dialog.close(); deps.open(id); };

  show = (cwd) => {
    wanted = cwd;
    get<HTMLSelectElement>("c-project").replaceChildren();
    dialog.showModal();
    run();
  };
  get("c-fold").onclick = () => {
    folded = !folded;
    localStorage.setItem("timelineFolded", folded ? "1" : "0");
    draw();
  };
  get("c-days").onchange = run;
  get("c-project").onchange = () => void choose().catch(deps.toast);
  get("c-compact").onchange = get("c-reset").onclick = redraw;
  get("c-measure").onchange = draw;
  addEventListener("resize", () => { if (dialog.open) draw(); });
  get("c-table").onclick = (e) => {
    const id = (e.target as HTMLElement).dataset.session;
    if (id) open(id);
  };

  chart.addEventListener("wheel", (e) => {
    if (!e.ctrlKey || !view) return;
    e.preventDefault();
    const r = chart.getBoundingClientRect();
    const f = Math.min(Math.max((e.clientX - r.left - LEFT) / (r.width - LEFT - 12), 0), 1);
    const at = view[0] + f * (view[1] - view[0]), span = (view[1] - view[0]) * Math.exp(e.deltaY / 500);
    move(at - f * span, at + (1 - f) * span);
  }, { passive: false });

  /** Punto del eje bajo una x de la ventana, sin salirse de lo dibujado. */
  const place = (clientX: number) => {
    const r = chart.querySelector("svg")!.getBoundingClientRect(), plot = r.width - LEFT - 12;
    const x = Math.min(Math.max(clientX - r.left, LEFT), LEFT + plot);
    return { x, at: view![0] + ((x - LEFT) / plot) * (view![1] - view![0]) };
  };

  // Una línea fina acompaña al cursor, con la fecha y la hora de ese punto; al elegir un rango,
  // además se sombrea desde donde se empezó.
  const cursor = (e?: PointerEvent, since?: number) => {
    chart.querySelector(".cursor")?.remove();
    const root = chart.querySelector("svg");
    if (!e || !view || !root) return;
    const r = root.getBoundingClientRect(), inside = e.clientX - r.left;
    if (since === undefined && (inside < LEFT || inside > r.width - 12)) return;
    const { x, at } = place(e.clientX);
    const g = svg(root, "g", { class: "cursor" });
    const height = Number(root.getAttribute("height"));
    if (since !== undefined) {
      const start = place(since).x;
      svg(g, "rect", { x: Math.min(start, x), y: 14, width: Math.abs(x - start), height: height - 14, class: "selection" });
      svg(g, "line", { x1: start, x2: start, y1: 14, y2: height });
    }
    svg(g, "line", { x1: x, x2: x, y1: 14, y2: height });
    const text = svg(g, "text", { x: Math.min(Math.max(x, LEFT + 45), r.width - 45), y: 11, "text-anchor": "middle" });
    text.textContent = when(scale.from(at));
  };

  /** La franja de los tokens y las fechas, a la derecha de los nombres. */
  const picks = (e: PointerEvent) => {
    const r = chart.querySelector("svg")?.getBoundingClientRect();
    return !!r && e.clientX - r.left >= LEFT && e.clientY - r.top < TOP;
  };

  // Arrastrar por la franja de arriba elige un rango y lo amplía; por las sesiones, desplaza. Pulsar
  // sin moverse abre la sesión de la barra o del nombre.
  let drag: { x: number; view: Span; moved: boolean; pick: boolean; session?: string; fold?: string } | undefined;
  chart.onpointerdown = (e) => {
    if (e.button !== 0 || !view) return;
    const { session, fold } = (e.target as HTMLElement).dataset ?? {};
    drag = { x: e.clientX, view, moved: false, pick: picks(e), session, fold };
    chart.setPointerCapture(e.pointerId);
  };
  chart.onpointerup = (e) => {
    const done = drag;
    drag = undefined;
    if (!done) return;
    if (done.moved) {
      if (!done.pick) return;
      cursor();
      const [a, b] = [place(done.x).at, place(e.clientX).at].sort((x, y) => x - y);
      // Un rango menor que el mínimo se amplía alrededor de su centro.
      const half = Math.max(b - a, 60_000) / 2;
      if (b > a) move((a + b) / 2 - half, (a + b) / 2 + half);
      return;
    }
    if (done.fold) {
      if (!opened.delete(done.fold)) opened.add(done.fold);
      localStorage.setItem("timelineOpen", JSON.stringify([...opened]));
      draw();
    } else if (done.session) open(done.session);
  };
  chart.onpointercancel = () => { drag = undefined; cursor(); };
  chart.onpointermove = (e) => {
    if (drag) {
      drag.moved ||= Math.abs(e.clientX - drag.x) > 4;
      if (!drag.moved) return;
      tip.hidden = true;
      if (drag.pick) return cursor(e, drag.x);
      const delta = ((drag.x - e.clientX) / (chart.clientWidth - LEFT - 12)) * (drag.view[1] - drag.view[0]);
      return move(drag.view[0] + delta, drag.view[1] + delta);
    }
    cursor(e);
    chart.style.cursor = picks(e) ? "crosshair" : "";
    const text = (e.target as HTMLElement).dataset?.tip;
    tip.hidden = !text;
    if (!text) return;
    tip.textContent = text;
    tip.style.left = `${Math.min(e.clientX + 14, innerWidth - tip.offsetWidth - 8)}px`;
    tip.style.top = `${Math.min(e.clientY + 14, innerHeight - tip.offsetHeight - 8)}px`;
  };
  chart.onpointerleave = () => { tip.hidden = true; cursor(); };
}
