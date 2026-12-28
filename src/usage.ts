import { invoke } from "@tauri-apps/api/core";
import { tr } from "./i18n";

interface Limit { kind: string; percent: number; resets_at: string | null; severity?: string; scope?: unknown }
interface Usage { fetchedAt: number; limits: Limit[] }

const STALE = 5 * 60_000;
const NAMES: Record<string, string> = { session: tr("5 horas"), weekly_all: tr("Semana") };
let asking = false;
let lastAsk = 0;
let sig = "";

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
  const rows = limits.map((l) => ({ name: nameOf(l), pct: Math.round(l.percent), left: until(l.resets_at) }));
  const age = Math.floor((Date.now() - u.fetchedAt) / 60000);
  const next = JSON.stringify([rows, age, asking]);
  if (next === sig) return;
  sig = next;
  box.hidden = !rows.length;
  box.classList.toggle("asking", asking);
  box.title = [
    tr("Uso de tu plan de Claude"),
    ...rows.map((r) => `${r.name}: ${r.pct} %${r.left ? tr(", se reinicia en {left}", { left: r.left }) : ""}`),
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
