// Consumo por proyecto: cuántos tokens se ha llevado cada carpeta.
import { invoke } from "@tauri-apps/api/core";
import { LANG, tr } from "./i18n";

interface Spend { cwd: string; input: number; output: number; cached: number }
interface Deps {
  el: (tag: string, cls?: string, text?: string) => HTMLElement;
  toast: (msg: unknown) => void;
  /** Agrupa los worktrees con su proyecto. */
  root: (cwd: string) => string;
  folder: (cwd: string) => string;
}

const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const short = (n: number) => (n >= 1e6 ? `${(n / 1e6).toLocaleString(LANG, { maximumFractionDigits: 1 })} M` : `${Math.round(n / 1000)} k`);
// Proporción de precios de la API: la salida cuesta mucho más que releer la caché.
const weight = (s: Spend) => s.input + s.output * 5 + s.cached * 0.1;

let deps: Deps;
let asked = 0;

async function load() {
  const days = Number(get<HTMLSelectElement>("g-days").value);
  const table = get("g-table");
  const mine = ++asked;
  table.replaceChildren(deps.el("p", "hint", tr("Sumando…")));
  const rows = await invoke<Spend[]>("spend", { days, since: new Date(Date.now() - days * 86_400_000).toISOString() });
  if (mine !== asked) return;
  const projects = new Map<string, Spend>();
  for (const r of rows) {
    const cwd = deps.root(r.cwd);
    const p = projects.get(cwd.toLowerCase());
    if (!p) projects.set(cwd.toLowerCase(), { ...r, cwd });
    else { p.input += r.input; p.output += r.output; p.cached += r.cached; }
  }
  const list = [...projects.values()].sort((a, b) => weight(b) - weight(a));
  const all = list.reduce((sum, s) => sum + weight(s), 0);
  if (!all) return void table.replaceChildren(deps.el("p", "hint", tr("No hay respuestas en ese periodo.")));
  const t = document.createElement("table");
  const head = t.createTHead().insertRow();
  for (const h of ["Proyecto", "Nuevos", "Salida", "De caché", "Peso estimado"]) head.append(deps.el("th", "", tr(h)));
  const body = t.createTBody();
  for (const s of list) {
    const row = body.insertRow();
    const name = deps.el("td", "", deps.folder(s.cwd));
    name.title = s.cwd;
    const share = Math.round((weight(s) / all) * 100);
    const bar = deps.el("td", "share", `${share || "<1"} %`);
    bar.style.setProperty("--share", `${share}%`);
    row.append(name, deps.el("td", "", short(s.input)), deps.el("td", "", short(s.output)), deps.el("td", "", short(s.cached)), bar);
  }
  table.replaceChildren(t);
}

export function initSpend(d: Deps) {
  deps = d;
  const run = () => void load().catch(deps.toast);
  get("g-days").onchange = run;
  get("spend").onclick = () => { get<HTMLDialogElement>("spend-dialog").showModal(); run(); };
}
