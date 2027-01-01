import { invoke } from "@tauri-apps/api/core";
import { LANG, tr } from "./i18n";
import { on } from "./settings";

interface Limit { kind: string; percent: number; resets_at: string | null; severity?: string; scope?: unknown }
interface Usage { fetchedAt: number; limits: Limit[] }

const STALE = 5 * 60_000;
const NAMES: Record<string, string> = { session: tr("5 horas"), weekly_all: tr("Semana") };
let asking = false;
let lastAsk = 0;
let sig = "";
let warn: (text: string) => void = () => {};
/** La ventana de 5 horas, para programar el «continúa». */
let session: { percent: number; resets: number } | undefined;
export const sessionLimit = () => (session && session.resets > Date.now() ? session : undefined);
export const initUsage = (announce: (text: string) => void) => { warn = announce; };

const clock = (t: number) => new Date(t).toLocaleString(LANG, { weekday: t - Date.now() > 86_400_000 ? "short" : undefined, hour: "2-digit", minute: "2-digit" });

/** Cuándo se agota si se sigue como desde que empezó la ventana; nada, si llega a la renovación. */
function runsOut(l: Limit) {
  if (!l.resets_at || l.percent <= 0 || l.percent >= 100) return;
  const reset = Date.parse(l.resets_at), length = l.kind === "session" ? 5 * 3_600_000 : 7 * 86_400_000;
  const elapsed = Date.now() - (reset - length);
  // Con la ventana recién empezada, cualquier cuenta es ruido.
  if (elapsed < length / 10) return;
  const at = Date.now() + ((100 - l.percent) * elapsed) / l.percent;
  return at < reset ? at : undefined;
}

/** Lo que toca gastar hoy de un límite semanal para llegar a su renovación, y lo que va. */
function today(l: Limit, at: number) {
  if (l.kind === "session" || !l.resets_at) return;
  const reset = Date.parse(l.resets_at), day = new Date(at).toDateString();
  // La primera lectura del día marca desde dónde se cuenta; una de ayer no sirve.
  if (day !== new Date().toDateString()) return;
  const key = `day ${l.kind} ${nameOf(l)}`, window = Math.round(reset / 3_600_000);
  let from: { day: string; window: number; percent: number; at: number } | null = JSON.parse(localStorage.getItem(key) ?? "null");
  if (from?.day !== day || from.window !== window || l.percent < from.percent) {
    from = { day, window, percent: l.percent, at };
    localStorage.setItem(key, JSON.stringify(from));
  }
  const share = (100 - from.percent) / Math.max(1, (reset - from.at) / 86_400_000);
  return tr("Hoy (desde las {time}): {used} % de {share} % que tocan para llegar a la renovación.", {
    time: new Date(from.at).toLocaleTimeString(LANG, { hour: "2-digit", minute: "2-digit" }), used: Math.round(l.percent - from.percent), share: Math.round(share),
  });
}

/** Avisa una vez por ventana al pasar del 80 %. */
function check(l: Limit) {
  if (!on("usage") || l.percent < 80 || !l.resets_at) return;
  const key = `warned ${l.kind} ${nameOf(l)}`, window = String(Math.round(Date.parse(l.resets_at) / 3_600_000));
  if (localStorage.getItem(key) === window) return;
  localStorage.setItem(key, window);
  const at = runsOut(l);
  warn([tr("Llevas el {pct} % de «{name}».", { pct: Math.round(l.percent), name: nameOf(l) }),
    at ? tr("A este ritmo se agota a las {time}.", { time: clock(at) }) : ""].join(" ").trim());
}

function until(iso: string | null) {
  if (!iso) return "";
  const min = Math.round((Date.parse(iso) - Date.now()) / 60000);
  if (min <= 0) return "";
  if (min < 60) return `${min} min`;
  if (min < 1440) return `${Math.floor(min / 60)} h ${min % 60} min`;
  return `${Math.floor(min / 1440)} d ${Math.floor((min % 1440) / 60)} h`;
}

function nameOf(l: Limit) {
  if (NAMES[l.kind]) return NAMES[l.kind];
  const s = l.scope as { model?: { display_name?: string }; display_name?: string } | string | null | undefined;
  const scope = typeof s === "string" ? s : s?.model?.display_name ?? s?.display_name;
  return scope ? tr("Semana {scope}", { scope }) : l.kind.replace(/_/g, " ");
}

function draw(u: Usage) {
  const box = document.getElementById("usage")!;
  // Una ventana ya reiniciada no dice nada del consumo actual.
  const limits = u.limits.filter((l) => !l.resets_at || Date.parse(l.resets_at) > Date.now());
  const five = limits.find((l) => l.kind === "session" && l.resets_at);
  session = five && { percent: five.percent, resets: Date.parse(five.resets_at!) };
  limits.forEach(check);
  const rows = limits.map((l) => ({ name: nameOf(l), pct: Math.round(l.percent), left: until(l.resets_at), out: runsOut(l), day: today(l, u.fetchedAt) }));
  const age = Math.floor((Date.now() - u.fetchedAt) / 60000);
  const next = JSON.stringify([rows, age, asking]);
  if (next === sig) return;
  sig = next;
  box.hidden = !rows.length;
  box.classList.toggle("asking", asking);
  box.title = [
    tr("Uso de tu plan de Claude"),
    ...rows.map((r) => `${r.name}: ${r.pct} %${r.left ? tr(", se reinicia en {left}", { left: r.left }) : ""}${r.out ? `. ${tr("A este ritmo se agota a las {time}.", { time: clock(r.out) })}` : ""}${r.day ? `\n  ${r.day}` : ""}`),
    age < 1 ? tr("Actualizado ahora. Clic para actualizar.") : tr("Actualizado hace {age} min. Clic para actualizar.", { age }),
  ].join("\n");
  box.replaceChildren(...rows.map((r) => {
    const row = document.createElement("span");
    row.className = `limit ${r.pct >= 90 ? "high" : r.pct >= 75 ? "mid" : ""}`;
    const add = (cls: string, text = "") => {
      const e = document.createElement("span");
      e.className = cls;
      e.textContent = text;
      row.append(e);
      return e;
    };
    add("n", r.name);
    add("p", `${r.pct} %`);
    add("r", r.left);
    const fill = document.createElement("i");
    fill.style.width = `${Math.min(100, r.pct)}%`;
    add("track").append(fill);
    return row;
  }));
}

export async function refreshUsage(force = false) {
  const u = await invoke<Usage | null>("usage");
  if (u) draw(u);
  // Las sesiones abiertas ya mantienen el dato al día; solo se pregunta si se ha quedado viejo.
  const old = !u || Date.now() - u.fetchedAt > STALE;
  if (asking || !(force || (old && !document.hidden && Date.now() - lastAsk > STALE))) return;
  asking = true;
  lastAsk = Date.now();
  if (u) draw(u);
  try {
    await invoke("usage_refresh");
  } finally {
    asking = false;
    const fresh = await invoke<Usage | null>("usage");
    if (fresh) draw(fresh);
  }
}
