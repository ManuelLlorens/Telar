import { Channel, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getVersion } from "@tauri-apps/api/app";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow, ProgressBarStatus, UserAttentionType } from "@tauri-apps/api/window";
import { readImage, readText, writeText } from "@tauri-apps/plugin-clipboard-manager";
import { ask, message } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { WebglAddon } from "@xterm/addon-webgl";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { LANG, tr, translateDom } from "./i18n";
import { OS, WINDOWS } from "./platform";
import { checkUpdate, initUpdate } from "./update";
import { showNews } from "./news";
import { watchProgress } from "./progress";
import { engines, forgetStacks, type Order, runnable, scan, type Stack, stacksOf } from "./project";
import { initUsage, refreshUsage } from "./usage";
import { drawLater, initLater } from "./later";
import { initPrompts } from "./prompts";
import { contextParts, type Detail, initPanel, loadDetail, planSection, progress, refreshPanel, showOutput } from "./panel";
import { initClaude, openClaude } from "./claude";
import { initMcp } from "./mcp";
import { initFind, openFind } from "./find";
import { type Ask, answerBox, loadMenu } from "./ask";
import { askName, askNewSession, type NewOptions } from "./dialogs";
import { initSpend } from "./spend";
import { initTimeline, openTimeline } from "./timeline";
import { claudeTheme, initSettings, joinLigatures, lightTerminal, openSettings, settings, termOptions, update } from "./settings";
import {
  Gauge, GitFork, Maximize, Minimize, Download, MessageSquare, SquareTerminal, Star, Play, Archive, ArchiveRestore, BrushCleaning, ChevronRight, ChevronsDownUp, ChevronsUpDown, Columns2, createElement, FolderOpen,
  FileDiff, GitBranch, ListChecks, Pencil,  LayoutGrid, ListCollapse, Minus, PanelBottom, PanelRight, Plug, Plus, RotateCw, Search, Settings, Smartphone, Trash2, X, ZoomIn, ZoomOut, ChevronLeft, SlidersHorizontal, Bookmark, Clock, ChartColumn, ChartGantt, Globe, History,
} from "lucide";

interface Session { id: string; cwd: string; title: string; model: string | null; modified: number; context: number | null; failed: boolean; recap: string | null; last: string | null; question: string | null; mode: string | null; effort: string | null; fast: boolean; chrome: boolean; queued: boolean; limited: boolean }
interface Live { pid: number; sessionId: string; cwd: string; name: string | null; status: string }
type State = "busy" | "idle" | "wait" | "ended";
interface Tab {
  key: string; id: string; cwd: string; title: string; model: string | null; context?: number | null; failed?: boolean; pid: number;
  /** Un terminal del sistema en la carpeta del proyecto, no una sesión de Claude. */
  shell?: boolean;
  /** Sesión de la que se bifurcó, por si hay que reabrirla antes de que tenga transcripción. */
  fork?: string;
  /** Hay que pedirle que continúe en cuanto esté libre: la actualización la cortó. */
  resumeUntil?: number;
  /** Porcentaje de lo que se ejecuta en un terminal del sistema. */
  progress?: number | null;
  /** Esfuerzo pedido desde la barra; manda hasta la siguiente respuesta. */
  effort?: string;
  /** Última vez que se vio, se escribió en ella o trabajó. */
  used: number;
  /** Cuándo arrancó este terminal: lo lanzado antes en segundo plano ya no existe. */
  since: number;
  /** Menú de opciones que tiene abierto en el terminal. */
  menu?: Ask;
  question?: string | null;
  /** Pregunta que se ha contestado o descartado y no hay que volver a ofrecer. */
  dismissed?: string;
  /** Puertos web que escuchan sus procesos. */
  ports?: number[];
  mascot: string;
  /** Aspecto de claude-skins que tiene puesto, si se abrió con él. */
  skin?: string;
  state: State; ready: boolean; unread: boolean; term: Terminal; fit: FitAddon; head: HTMLElement; el: HTMLElement; gl?: WebglAddon;
}

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const win = getCurrentWindow();
const PER_GROUP = 5;

let sessions: Session[] = [];
let live: Live[] = [];
let loaded = false;
const tabs: Tab[] = [];
/** El terminal con el foco; siempre es uno de los visibles. */
let current: Tab | undefined;
let shown: Tab[] = [];
const MAX_SHOWN = 6;
const expanded = new Set<string>();
const unfolded = new Set<string>();
const archived = new Set<string>(JSON.parse(localStorage.getItem("archived") ?? "[]"));
let showArchived = false;
/** Cuándo se archivó cada una; las anteriores a esta función empiezan a contar ahora. */
const archivedAt: Record<string, number> = JSON.parse(localStorage.getItem("archivedAt") ?? "{}");
for (const id of archived) archivedAt[id] ??= Date.now();
localStorage.setItem("archivedAt", JSON.stringify(archivedAt));
/** Vista que sustituye a los terminales por los planes de las sesiones activas. */
let board = false;
const plans = new Map<string, Detail>();
const itemRank = new Map<string, number>();
const groupRank = new Map<string, number>();

// ---------- utilidades ----------

const norm = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const folder = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p;
/** Los worktrees que crea Claude cuelgan del proyecto: se agrupan con él. */
const WORKTREE = /[\\/]\.claude[\\/]worktrees[\\/]([^\\/]+)[\\/]?$/i;
const root = (p: string) => p.replace(WORKTREE, "");
const groupKey = (p: string) => root(p).replace(/[\\/]+$/, "").toLowerCase();

/** Nombres puestos en Telar; la transcripción de Claude no se toca. */
const names: Record<string, string> = JSON.parse(localStorage.getItem("names") ?? "{}");
/** Sesiones cuya conversación contiene lo buscado, con el fragmento. */
let hits = new Map<string, string>();
let searching = false;

function ago(ms: number) {
  const min = Math.floor((Date.now() - ms) / 60000);
  if (min < 1) return tr("ahora");
  if (min < 60) return `${min} min`;
  if (min < 1440) return `${Math.floor(min / 60)} h`;
  if (min < 43200) return `${Math.floor(min / 1440)} d`;
  return new Date(ms).toLocaleDateString(LANG, { month: "short", year: "2-digit" });
}

/** Ventanas de compactación fijadas en los ajustes de Claude Code. */
let windows: { all: number | null; models: Record<string, number> } = { all: null, models: {} };

/** Qué parte de la ventana de contexto ocupa la sesión, como lo calcula Claude Code. */
function memory(t: { context?: number | null; model?: string | null }) {
  if (!t.context) return undefined;
  const id = t.model ?? "";
  // Los modelos anteriores a la ventana de 1M compactan al llegar a 200k; el resto, por defecto, a 400k.
  const short = /claude-(3|haiku-4|sonnet-4|opus-4(-[0-6])?(-|$))/.test(id);
  let size = windows.models[id] ?? windows.all ?? (short ? 200_000 : 400_000);
  // Si ya se ha pasado, es que se amplió con /autocompact.
  if (t.context > size) size = 1_000_000;
  const pct = Math.min(100, Math.round((t.context / size) * 100));
  const k = (n: number) => `${Math.round(n / 1000)}k`;
  return {
    pct,
    level: pct >= 85 ? "high" : pct >= 70 ? "mid" : "",
    detail: tr("Contexto: {used} de {size} tokens ({pct} %).\nAl llenarse, Claude Code compacta la conversación.", { used: k(t.context), size: k(size), pct }),
  };
}

function drawMemory() {
  // Un terminal del sistema no tiene contexto: ahí va el progreso de su orden, si lo dice.
  const task = current?.shell && current.state !== "ended" && current.progress != null ? current.progress : undefined;
  const m = task !== undefined ? { level: "task", pct: task, detail: tr("Progreso de la orden en marcha") } : current && memory(current);
  const box = $("memory");
  box.hidden = !m;
  const menu = $("context-box");
  // El progreso de un terminal del sistema no tiene nada que compactar.
  (box as HTMLButtonElement).popoverTargetElement = task === undefined ? menu : null;
  if ((!m || task !== undefined) && menu.matches(":popover-open")) menu.hidePopover();
  if (!m) return;
  $("context-detail").textContent = m.detail;
  // Escribir la orden durante un trabajo o un permiso podría contestarlo sin querer.
  const free = !!current?.ready && current.state === "idle";
  $<HTMLButtonElement>("compact").disabled = !free;
  $<HTMLButtonElement>("context-clear").disabled = !free;
  box.className = m.level;
  box.querySelector("em")!.textContent = task !== undefined ? tr("Progreso") : tr("Contexto");
  box.setAttribute("aria-label", `${task !== undefined ? tr("Progreso de la orden en marcha") : tr("Contexto de la sesión")}: ${m.pct} %`);
  box.title = m.detail;
  box.querySelector<HTMLElement>("i")!.style.width = `${m.pct}%`;
  box.querySelector("span")!.textContent = `${m.pct} %`;
}

/** "claude-opus-5-6" → "Opus 5.6"; lo que no encaje se muestra tal cual. */
function modelName(id: string | null | undefined) {
  if (!id) return "";
  const m = /claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?!\d)/.exec(id);
  return m ? `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ""}` : id;
}

const toState = (s: string): State => (s === "busy" ? "busy" : s === "idle" || s === "shell" ? "idle" : "wait");
const LABEL: Record<State, string> = { busy: tr("trabajando"), idle: tr("lista"), wait: tr("te espera"), ended: tr("cerrada") };

let toastTimer = 0;
function toast(msg: unknown, undo?: () => void) {
  $("toast").textContent = String(msg);
  $("toast").classList.toggle("info", !!undo);
  if (undo) {
    const b = el("button", "", tr("Deshacer"));
    b.onclick = () => { $("toast").hidden = true; undo(); };
    $("toast").append(b);
  }
  $("toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => ($("toast").hidden = true), 7000);
}

function el(tag: string, cls = "", text = "") {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

// ---------- terminales ----------

function makeTerm(key: string) {
  const term = new Terminal({
    ...termOptions(),
    allowProposedApi: true,
    ...(WINDOWS && { windowsPty: { backend: "conpty" as const, buildNumber: 26000 } }),
    // Enlaces tras un texto (OSC 8): sin esto xterm pide confirmación con un diálogo que aquí no existe.
    linkHandler: { activate: (_, uri) => void openUrl(uri).catch(toast) },
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  term.loadAddon(new WebLinksAddon((_, uri) => void openUrl(uri).catch(toast)));
  const pane = el("div", "term");
  const head = el("div", "head");
  const box = el("div", "screen");
  pane.append(head, box);
  $("terms").append(pane);
  term.open(box);
  joinLigatures(term);
  // Cuenta como uso lo que haces tú, no las respuestas que el terminal envía solo.
  const touch = () => { const t = tabs.find((t) => t.key === key); if (t) t.used = Date.now(); };
  for (const type of ["keydown", "paste", "pointerdown", "wheel"]) box.addEventListener(type, touch, { capture: true, passive: true });

  const isShell = () => !!tabs.find((t) => t.key === key)?.shell;

  const send = (data: string) => void invoke("term_write", { key, data }).catch(toast);
  term.onData(send);
  term.onBinary(send);
  term.onResize(({ cols, rows }) => void invoke("term_resize", { key, cols, rows }));

  term.attachCustomKeyEventHandler((e) => {
    if (isShortcut(e)) return false;
    const ctrl = e.ctrlKey && !e.altKey && !e.metaKey;
    // Mayús+Intro inserta una línea nueva en Claude Code.
    if (e.key === "Enter" && e.shiftKey && !e.ctrlKey && !isShell()) {
      if (e.type === "keydown") send("\x1b\r");
      e.preventDefault();
      return false;
    }
    if (ctrl && e.key.toLowerCase() === "c" && (term.hasSelection() || e.shiftKey)) {
      if (e.type === "keydown" && term.hasSelection()) copy(term);
      e.preventDefault();
      return false;
    }
    // Se deja que el navegador dispare su evento de pegar, que xterm recoge.
    if (ctrl && e.key.toLowerCase() === "v") return false;
    return true;
  });
  // Una imagen no se puede escribir en el terminal: Claude Code la lee del portapapeles con Alt+V en
  // Windows y con Ctrl+V en los demás.
  const pasteImage = () => send(WINDOWS ? "\x1bv" : "\x16");
  box.addEventListener("paste", (e) => {
    const data = e.clipboardData;
    if (isShell() || !data || data.getData("text/plain") || ![...data.items].some((i) => i.type.startsWith("image/"))) return;
    e.preventDefault();
    e.stopPropagation();
    pasteImage();
  }, true);
  box.addEventListener("contextmenu", async () => {
    if (term.hasSelection()) return copy(term);
    const text = await readText().catch(() => "");
    if (text) return term.paste(text);
    if (isShell()) return;
    await readImage().then((image) => { pasteImage(); return image.close(); }, () => {});
  });
  return { term, fit, head, pane };
}

function copy(term: Terminal) {
  void writeText(term.getSelection()).catch(toast);
  term.clearSelection();
}

/** Cómo se pidió ver cada sesión, para repetirlo al reanudarla. */
const views: Record<string, Pick<NewOptions, "fullscreen" | "focus" | "effort">> = JSON.parse(localStorage.getItem("views") ?? "{}");

async function openTab(
  s: { id: string; cwd: string; title: string; model?: string | null }, resume: boolean, beside = false, chosen: NewOptions = {},
) {
  const existing = tabs.find((t) => t.id === s.id);
  if (existing && existing.state !== "ended") return select(existing, beside);
  if (resume && live.some((l) => l.sessionId === s.id)) {
    const ok = await ask(
      tr("Esta sesión ya está en marcha fuera de Telar. Si la abres también aquí, las dos escribirán en la misma conversación."),
      { title: tr("Sesión en uso"), kind: "warning", okLabel: tr("Abrir igualmente"), cancelLabel: tr("Cancelar") },
    );
    if (!ok) return;
  }
  if (existing) {
    beside ||= shown.length > 1 && shown.includes(existing);
    dispose(existing);
  }
  unfolded.add(groupKey(s.cwd));
  if (showArchived) { showArchived = false; setArchived(s.id, false); }

  if (chosen.fullscreen || chosen.focus || chosen.effort) {
    views[s.id] = { fullscreen: chosen.fullscreen, focus: chosen.focus, effort: chosen.effort };
    localStorage.setItem("views", JSON.stringify(views));
  }
  // Al reanudar vale el último nivel usado, que puede haberse cambiado desde que se creó.
  const view = { ...views[s.id] };
  if (view.effort) view.effort = sessions.find((x) => x.id === s.id)?.effort ?? view.effort;
  const key = crypto.randomUUID();
  const { term, fit, head, pane } = makeTerm(key);
  const tab: Tab = { fork: chosen.fork, failed: sessions.find((x) => x.id === s.id)?.failed, question: sessions.find((x) => x.id === s.id)?.question, key, id: s.id, cwd: s.cwd, title: s.title, model: s.model ?? null, pid: 0, used: Date.now(), since: Date.now(), state: "busy", mascot: settings.mascot, skin: settings.skins ? settings.skinSent : undefined, ready: false, unread: false, term, fit, head, el: pane };
  pane.addEventListener("focusin", () => { if (current !== tab) { current = tab; layout(); } });
  head.append(el("span", "t"), el("span", "model"), iconButton("X", tr("Quitar de la vista (sigue abierto)"), () => hide(tab)));
  tabs.push(tab);
  select(tab, beside);

  const output = new Channel<ArrayBuffer>();
  output.onmessage = (d) => term.write(new Uint8Array(d));
  try {
    tab.pid = await invoke<number>("term_open", {
      key, sessionId: s.id, resume, cwd: s.cwd,
      options: { plan: settings.plan, remote: settings.remoteControl, phonePush: settings.phonePush, mascot: settings.mascot, skins: settings.skins, chat: settings.chat, light: lightTerminal(), claudeTheme: claudeTheme(), ...view, ...chosen }, cols: term.cols, rows: term.rows, output,
    });
    // El tamaño pudo cambiar mientras arrancaba el proceso.
    void invoke("term_resize", { key, cols: term.cols, rows: term.rows });
  } catch (e) {
    dispose(tab);
    toast(e);
  }
}

/** Un terminal del sistema en la carpeta: se ve y se reparte como el de una sesión. */
/** `job`: una orden del proyecto, que se escribe en cuanto el intérprete responde. */
async function openShell(cwd: string, beside = false, id = `shell:${crypto.randomUUID()}`, job?: { name: string; line: string; path: string }) {
  const key = crypto.randomUUID();
  const { term, fit, head, pane } = makeTerm(key);
  const base = job ? `${job.name} · ${folder(cwd)}` : tr("Terminal · {folder}", { folder: folder(cwd) });
  let title = base;
  for (let n = 2; tabs.some((t) => t.title === title); n++) title = `${base} (${n})`;
  const tab: Tab = { shell: true, key, id, cwd, title, model: null, pid: 0, used: Date.now(), since: Date.now(), state: "idle", mascot: "", ready: true, unread: false, term, fit, head, el: pane };
  pane.classList.add("shell");
  pane.addEventListener("focusin", () => { if (current !== tab) { current = tab; layout(); } });
  head.append(el("span", "t"), el("span", "model"), iconButton("X", tr("Quitar de la vista (sigue abierto)"), () => hide(tab)));
  tabs.push(tab);
  unfolded.add(groupKey(cwd));
  select(tab, beside);
  watchProgress(term, (value) => {
    tab.progress = value;
    render();
    taskbarProgress();
  });
  const output = new Channel<ArrayBuffer>();
  let pending = job?.line;
  output.onmessage = (d) => {
    term.write(new Uint8Array(d));
    if (!pending) return;
    const data = `${pending}\r`;
    pending = undefined;
    setTimeout(() => void invoke("term_write", { key, data }).catch(toast), 400);
  };
  try {
    tab.pid = await invoke<number>("shell_open", { key, cwd: job?.path ?? cwd, program: settings.shellProgram, cols: term.cols, rows: term.rows, output });
    void invoke("term_resize", { key, cols: term.cols, rows: term.rows });
  } catch (e) {
    dispose(tab);
    toast(e);
  }
}

/** El motor en la barra de estado y el botón de sus órdenes. */
function drawStacks(cwd: string) {
  const found = stacksOf(cwd, () => { if (current?.cwd === cwd) drawStacks(cwd); });
  $("engine").textContent = engines(found);
  $("run").hidden = !runnable(found);
}

/** Las órdenes del proyecto, junto al botón que las pide. Cada una abre su terminal. */
async function runMenu(cwd: string, anchor: HTMLElement, beside: boolean) {
  const r = anchor.getBoundingClientRect();
  // Al abrir se vuelve a mirar: los archivos pueden haber cambiado.
  const found: Stack[] = await scan(cwd);
  const menu = $("run-menu");
  const items = found.filter((s) => s.commands.length).flatMap((s) => [
    el("h4", "", s.dir ? `${s.engine} · ${s.dir}` : s.engine),
    ...s.commands.map((order: Order) => {
      const item = el("button");
      item.append(el("b", "", order.name), el("span", "", order.line));
      item.title = order.line;
      item.onclick = () => {
        menu.hidePopover();
        void openShell(cwd, beside, undefined, { ...order, path: s.path });
      };
      return item;
    }),
  ]);
  if (!items.length) return;
  menu.replaceChildren(...items);
  menu.style.inset = `${r.bottom + 4}px auto auto ${Math.max(8, Math.min(r.left, innerWidth - 328))}px`;
  menu.showPopover();
  menu.style.maxHeight = `${innerHeight - r.bottom - 16}px`;
}

/** Muestra un terminal: en el hueco del actual o, con `beside`, en uno nuevo. */
function select(tab?: Tab, beside = false) {
  if (tab) board = false;
  if (!tab) shown = [];
  else if (!shown.includes(tab)) {
    const i = current ? shown.indexOf(current) : -1;
    if (i < 0 || (beside && shown.length < MAX_SHOWN)) shown.push(tab);
    else shown[i] = tab;
  }
  current = tab;
  layout();
  tab?.term.focus();
  void refreshGit().catch(console.error);
}

function hide(tab: Tab) {
  shown = shown.filter((t) => t !== tab);
  if (current === tab) current = shown.at(-1);
  select(current);
}

/** Alterna entre ver todos los terminales abiertos y ver solo el actual. */
function toggleSplit() {
  if (!current) return;
  shown = shown.length > 1 ? [current] : [current, ...tabs.filter((t) => t !== current)].slice(0, MAX_SHOWN)
    .sort((a, b) => tabs.indexOf(a) - tabs.indexOf(b));
  select(current);
}

function fitShown() {
  if (board) return;
  for (const t of shown) t.fit.fit();
}

let statusOpen = localStorage.getItem("status") !== "0";

/** La sesión sola en toda la pantalla: sin el lateral ni las demás. */
let full = false;

function toggleFull(on = !full) {
  if (on === full || (on && !current)) return;
  full = on;
  document.body.classList.toggle("full", full);
  $("full").replaceChildren(icon(full ? "Minimize" : "Maximize"), tr("Pantalla completa"));
  $("full").setAttribute("aria-pressed", String(full));
  void win.setFullscreen(full).catch(toast);
  layout();
}

function layout() {
  if (full && !current) return toggleFull(false);
  const visible = full ? [current!] : shown;
  $("empty").hidden = !!current;
  $("bar").hidden = !current || board;
  $("info").hidden = !current || board || !statusOpen;
  if (!current || board) $("queued").hidden = true;
  $("status").setAttribute("aria-pressed", String(statusOpen));
  const n = visible.length;
  const cols = n <= 3 ? n : Math.ceil(n / 2);
  $("terms").classList.toggle("split", n > 1);
  // Ocultos del todo con los planes delante; con `visibility` xterm seguiría dibujando.
  $("terms").style.display = board ? "none" : "";
  $("terms").style.gridTemplateColumns = `repeat(${Math.max(1, cols)}, minmax(0, 1fr))`;
  for (const t of tabs) {
    // Con los planes delante no se dibuja ningún terminal ni ocupa la aceleración gráfica.
    const on = !board && visible.includes(t);
    t.el.classList.toggle("on", on);
    t.el.classList.toggle("focused", t === current);
    t.el.style.order = String(visible.indexOf(t));
    if (on) t.unread = false;
    if (on && !t.gl) {
      try {
        const gl = new WebglAddon();
        gl.onContextLoss(() => { gl.dispose(); t.gl = undefined; });
        t.term.loadAddon(gl);
        t.gl = gl;
      } catch { /* sin WebGL, xterm dibuja con el DOM */ }
    } else if (!on && t.gl) {
      // Los contextos WebGL son limitados: solo los usan los terminales visibles.
      t.gl.dispose();
      t.gl = undefined;
    }
  }
  fitShown();
  render();
  void updatePanel();
}

const updatePanel = () => refreshPanel(current?.shell ? undefined : current, (d) => contextOf(current!.id, d)).catch(console.error);
let panelOpen = localStorage.getItem("panel") !== "0";

function togglePanel() {
  panelOpen = !panelOpen;
  localStorage.setItem("panel", panelOpen ? "1" : "0");
  render();
  void updatePanel();
}

function dispose(tab: Tab) {
  const i = tabs.indexOf(tab);
  if (i < 0) return;
  tabs.splice(i, 1);
  if (shown.includes(tab)) hide(tab);
  if (!current && tabs.length) select(tabs[Math.min(i, tabs.length - 1)]);
  tab.gl?.dispose();
  tab.term.dispose();
  tab.el.remove();
  render();
}

/** Qué hacer con los servidores que levantaron estos terminales; nada si se cancela. */
async function askServers(open: Tab[], title: string, note: string) {
  const live = open.filter((t) => t.pid && t.state !== "ended");
  const found = live.length
    ? await invoke<Record<number, number[]>>("servers", { pids: live.map((t) => t.pid) }).catch(() => ({} as Record<number, number[]>))
    : {};
  const owners = live.filter((t) => found[t.pid]);
  if (!owners.length) return { owners, stop: false };
  const ports = owners.flatMap((t) => found[t.pid]).map((p) => `localhost:${p}`);
  const [yes, no] = [tr("Detener"), tr("Dejar en marcha")];
  const question = ports.length === 1 ? "Sigue en marcha un servidor: {ports}.\n¿Quieres detenerlo?" : "Siguen en marcha varios servidores: {ports}.\n¿Quieres detenerlos?";
  const answer = await message(
    note + tr(question, { ports: ports.join(", ") }),
    { title, kind: "warning", buttons: { yes, no, cancel: tr("Cancelar") } },
  );
  return answer === yes || answer === no ? { owners, stop: answer === yes } : undefined;
}

/**
 * Antes de actualizar: además de los servidores, qué hacer con las sesiones que trabajan.
 * Las que haya que continuar se apuntan para cuando vuelva a arrancar la versión nueva.
 */
async function confirmUpdate() {
  const busy = tabs.filter((t) => !t.shell && t.ready && t.state === "busy");
  const title = tr("Actualizar Telar");
  const servers = await askServers(tabs, title, "");
  if (!servers) return false;
  let ids: string[] = [];
  if (busy.length) {
    const [yes, no] = [tr("Actualizar y continuar"), tr("Solo actualizar")];
    const note = busy.length === 1 ? tr("Hay 1 sesión trabajando. ") : tr("Hay {n} sesiones trabajando. ", { n: busy.length });
    const answer = await message(
      note + tr("Actualizar detiene su trabajo. Telar puede reabrirlas al volver y pedirles que continúen."),
      { title, kind: "warning", buttons: { yes, no, cancel: tr("Cancelar") } },
    );
    if (answer !== yes && answer !== no) return false;
    if (answer === yes) ids = busy.map((t) => t.id);
  }
  if (servers.stop) await stopServers(servers.owners);
  localStorage.setItem("resume", JSON.stringify({ from: await getVersion(), ids }));
  return true;
}

const stopServers = (owners: Tab[]) => Promise.all(owners.map((t) => invoke("stop_servers", { pid: t.pid }).catch(toast)));

async function closeTab(tab: Tab) {
  const busy = tab.ready && tab.state === "busy";
  const servers = await askServers([tab], tr("Cerrar terminal"), busy ? tr("«{title}» está trabajando y se detendrá. ", { title: tab.title }) : "");
  if (!servers) return;
  // La pregunta de los servidores ya avisa y deja cancelar.
  if (busy && !servers.owners.length && !(await ask(
    tr("«{title}» está trabajando. Si cierras el terminal, se detendrá; podrás reanudarla después.", { title: tab.title }),
    { title: tr("Cerrar terminal"), kind: "warning", okLabel: tr("Cerrar terminal"), cancelLabel: tr("Cancelar") },
  ))) return;
  if (servers.stop) await stopServers(servers.owners);
  if (tab.state !== "ended") await invoke("term_kill", { key: tab.key });
  dispose(tab);
  void refresh();
}

async function newSession(cwd?: string) {
  const chosen = await askNewSession(cwd ?? (current && root(current.cwd)) ?? (sessions[0] && root(sessions[0].cwd)));
  if (chosen) await openTab({ id: crypto.randomUUID(), cwd: chosen.cwd, title: tr("Sesión nueva") }, false, false, chosen.options);
}

/** Una sesión nueva que parte de la conversación de otra, vista igual que ella. */
const fork = (s: { id: string; cwd: string; title: string }) =>
  openTab({ id: crypto.randomUUID(), cwd: s.cwd, title: tr("Bifurcación de {title}", { title: s.title }) }, false, false, { ...views[s.id], fork: s.id });

async function rename(id: string, title: string) {
  const name = await askName(title);
  if (name === undefined) return;
  if (name) names[id] = name;
  else delete names[id];
  localStorage.setItem("names", JSON.stringify(names));
  await refresh();
}

// ---------- planes ----------

const isBusy = (state?: State) => state === "busy" || state === "wait";

interface Active { id: string; title: string; cwd: string; state: State; failed?: boolean; open: () => void }

/** Trabajo en segundo plano del terminal de Telar; de sesiones abiertas fuera no se puede saber. */
function running(id: string, d = plans.get(id)) {
  const t = tabs.find((t) => t.id === id && t.state !== "ended");
  // Las de primer plano, solo mientras trabaja y si tardan: las rápidas parpadearían.
  return t ? (d?.background ?? []).filter((b) => Date.parse(b.at) >= t.since && (!b.foreground || (t.state === "busy" && Date.now() - Date.parse(b.at) > 4000))) : [];
}

function contextOf(id: string, d?: Detail) {
  const s = sessions.find((s) => s.id === id);
  return { id, recap: s?.recap, last: s?.last, running: running(id, d) };
}

const MODES: Record<string, string> = {
  default: tr("Pide permiso"), acceptEdits: tr("Acepta ediciones"), plan: tr("Planificando"), auto: tr("Automático"),
  bypassPermissions: tr("Sin permisos"), dontAsk: tr("No pregunta"),
};
const EFFORTS: Record<string, string> = { low: tr("bajo"), medium: tr("medio"), high: tr("alto"), xhigh: tr("muy alto"), max: tr("máximo") };

/** Los modos con los que respondió por última vez, como etiquetas. */
function modes(id: string) {
  const s = sessions.find((s) => s.id === id);
  // El uso del navegador solo cuenta mientras el turno sigue en marcha.
  const state = tabs.find((t) => t.id === id)?.state ?? toState(live.find((l) => l.sessionId === id)?.status ?? "idle");
  return [
    s?.chrome && isBusy(state) && { kind: "chrome", text: tr("Usando Chrome") },
    s?.mode && { kind: s.mode, text: MODES[s.mode] ?? s.mode },
    s?.effort && { kind: "effort", text: tr("Esfuerzo {level}", { level: EFFORTS[s.effort] ?? s.effort }) },
    s?.fast && { kind: "fast", text: tr("Rápido") },
  ].filter((m) => !!m);
}
const usingChrome = (id: string) => modes(id).some((m) => m.kind === "chrome");
const chips = (id: string) => modes(id).map((m) => el("span", `chip is-${m.kind}`, m.text));

interface Git { branch: string; changed: number; conflicts: number; ahead: number | null; behind: number | null }
/** Por carpeta: varias sesiones pueden compartirla. */
const gits = new Map<string, Git>();

function gitChip(cwd: string) {
  const g = gits.get(cwd);
  if (!g) return undefined;
  const parts = [
    g.conflicts && tr("{n} en conflicto", { n: g.conflicts }),
    g.changed && tr("{n} sin guardar", { n: g.changed }),
    g.ahead && `↑${g.ahead}`,
    g.behind && `↓${g.behind}`,
  ].filter(Boolean);
  const chip = el("span", `chip git${g.conflicts ? " conflict" : ""}`);
  chip.append(icon("GitBranch"), [g.branch, ...parts].join(" · "));
  chip.title = [
    tr("Rama {branch}", { branch: g.branch }),
    g.changed ? tr("{n} archivos con cambios sin commit", { n: g.changed }) : tr("Sin cambios pendientes"),
    g.ahead === null ? tr("No sigue a ninguna rama remota") : tr("{ahead} commits por subir y {behind} por bajar (según la última consulta al remoto)", { ahead: g.ahead, behind: g.behind }),
  ].join("\n");
  return chip;
}

async function refreshGit() {
  const folders = new Set(board ? activeSessions().map((a) => a.cwd) : current ? [current.cwd] : []);
  await Promise.all([...folders].map(async (path) => {
    const g = await invoke<Git | null>("git_status", { path });
    if (g) gits.set(path, g);
    else gits.delete(path);
  }));
  render();
}

const commandCount = (n: number) => (n === 1 ? tr("1 orden en marcha") : tr("{n} órdenes en marcha", { n }));
const sessionCount = (n: number) => (n === 1 ? tr("1 sesión") : tr("{n} sesiones", { n }));

/** Qué hace o por qué está parada cada sesión de la vista de planes. */
/** Ha terminado el turno preguntando algo que aún no se ha contestado ni descartado. */
function asking(id: string, state: State | undefined) {
  if (state !== "idle") return false;
  const t = tabs.find((t) => t.id === id);
  const question = t ? t.question : sessions.find((s) => s.id === id)?.question;
  return !!question && question !== t?.dismissed;
}
const dotState = (id: string, state: State) => (asking(id, state) ? "wait" : state);

function situation(a: Active) {
  if (a.state === "busy") return { kind: "busy", text: tr("Trabajando") };
  if (a.state === "wait") return { kind: "wait", text: tr("En pausa · te espera") };
  if (a.failed) return { kind: "wait", text: tr("En pausa · se cortó") };
  if (asking(a.id, a.state)) return { kind: "wait", text: tr("En pausa · te espera") };
  const behind = running(a.id).length;
  if (behind) return { kind: "busy", text: tr("{n} en segundo plano", { n: behind }) };
  const last = sessions.find((s) => s.id === a.id)?.modified;
  const since = last ? ago(last) : tr("ahora");
  const phrase = /^\d+ (min|h|d)$/.test(since) ? "Inactiva · hace {since}" : "Inactiva · desde {since}";
  return { kind: "idle", text: since === tr("ahora") ? tr("Inactiva") : tr(phrase, { since }) };
}

/** Los terminales de Telar y las sesiones en marcha en otras ventanas. */
function activeSessions(): Active[] {
  const mine: Active[] = tabs.filter((t) => !t.shell && t.state !== "ended")
    .map((t) => ({ id: t.id, title: t.title, cwd: t.cwd, state: t.state, failed: t.failed, open: () => select(t) }));
  const outside = sessions.filter((s) => !tabs.some((t) => t.id === s.id)).flatMap((s) => {
    const l = live.find((l) => l.sessionId === s.id);
    return l ? [{ id: s.id, title: s.title, cwd: s.cwd, state: toState(l.status), failed: s.failed, open: () => void openTab(s, true) }] : [];
  });
  return [...mine, ...outside];
}

async function refreshPlans() {
  await Promise.all(activeSessions().map(async ({ id }) => {
    // Una sesión sin mensajes todavía no tiene transcripción.
    const d = await loadDetail(id).catch(() => null);
    if (d) plans.set(id, d);
    else plans.delete(id);
  }));
  render();
}

let boardSig = "";

/** Modelo y ocupación del contexto de una sesión, esté abierta aquí o en otra ventana. */
function sessionFacts(id: string) {
  const s = tabs.find((t) => t.id === id) ?? sessions.find((s) => s.id === id);
  return { model: modelName(s?.model), memory: s ? memory(s) : undefined };
}

function renderBoard() {
  $("board").hidden = !board;
  $("plans").setAttribute("aria-pressed", String(board));
  if (!board) return void (boardSig = "");
  const list = activeSessions();
  const sig = JSON.stringify(list.map((a) => [a.id, sessionFacts(a.id), a.title, a.state, situation(a).text, plans.get(a.id)?.tasks, plans.get(a.id)?.planDoc, contextOf(a.id), pending(tabs.find((t) => t.id === a.id)), modes(a.id), gits.get(a.cwd), tabs.find((t) => t.id === a.id)?.ports]));
  if (sig === boardSig) return;
  boardSig = sig;
  const cards = list.map((a) => {
    const now = situation(a);
    const card = el("article", `card ${now.kind}`);
    const head = el("button", "card-head");
    head.title = `${a.cwd}\n${tr("Ir al terminal")}`;
    const facts = sessionFacts(a.id);
    head.append(el("span", `dot ${dotState(a.id, a.state)}`), el("strong", "", a.title), el("span", `badge ${now.kind}`, now.text), el("span", "when", [folder(root(a.cwd)), facts.model].filter(Boolean).join(" · ")));
    const cmds = running(a.id).length;
    if (cmds) {
      const mark = el("span", "shells");
      mark.append(icon("SquareTerminal"), String(cmds));
      mark.title = commandCount(cmds);
      head.querySelector(".when")!.prepend(mark);
    }
    if (usingChrome(a.id)) {
      const mark = el("span", "shells");
      mark.append(icon("Globe"), "Chrome");
      mark.title = tr("Claude está usando Chrome en esta sesión");
      head.querySelector(".when")!.prepend(mark);
    }
    if (facts.memory) {
      const meter = el("div", `meter ${facts.memory.level}`);
      const track = el("b");
      track.append(el("i"));
      (track.firstChild as HTMLElement).style.width = `${facts.memory.pct}%`;
      meter.append(tr("Contexto"), track, el("span", "", `${facts.memory.pct} %`));
      meter.title = facts.memory.detail;
      head.append(meter);
    }
    head.onclick = () => { board = false; a.open(); layout(); };
    const d = plans.get(a.id) ?? { tasks: [], appPlan: false, planDoc: null, files: [], images: [], background: [], links: [] };
    const about = el("div", "about");
    const how = el("div", "modes");
    const git = gitChip(a.cwd);
    how.append(...chips(a.id), ...(git ? [git] : []));
    about.append(...contextParts(contextOf(a.id)));
    const body = el("div", "card-body");
    body.append(about);
    card.append(head, body);
    const tab = tabs.find((t) => t.id === a.id);
    const ask = pending(tab);
    if (ask) body.append(answers(tab!, ask, false));
    if (tab?.ports) {
      const row = el("div", "devservers");
      row.append(...serverButtons(tab.ports));
      body.append(row);
    }
    const plan = planSection(d, isBusy(a.state));
    const count = progress(d, isBusy(a.state));
    if (count) {
      const bar = el("div", "progress");
      bar.append(el("i"));
      (bar.firstChild as HTMLElement).style.width = `${(100 * count.done) / count.total}%`;
      plan.querySelector("h3")?.after(bar);
    }
    body.append(plan);
    if (how.childElementCount) {
      how.classList.add("card-foot");
      card.append(how);
    }
    return card;
  });
  $("cards").replaceChildren(...(cards.length ? cards : [el("p", "hint", tr("No hay ninguna sesión activa."))]));
}

function toggleBoard() {
  board = !board;
  // Si el terminal conservara el foco, se escribiría en él sin verlo.
  if (board) (document.activeElement as HTMLElement | null)?.blur();
  layout();
  if (board) void refreshPlans().then(refreshGit).catch(console.error);
  else current?.term.focus();
}

// ---------- lateral ----------

const ICONS = { Gauge, GitFork, Maximize, Minimize, Download, MessageSquare, SquareTerminal, Star, ChartColumn, ChartGantt, Globe, History, Play, FileDiff, Archive, ArchiveRestore, BrushCleaning, ChevronRight, ChevronsDownUp, ChevronsUpDown, Columns2, FolderOpen, GitBranch, ListChecks, Pencil, LayoutGrid, ListCollapse, Minus, PanelBottom, PanelRight, Plug, Plus, RotateCw, Search, Settings, Smartphone, Trash2, X, ZoomIn, ZoomOut, ChevronLeft, SlidersHorizontal, Bookmark, Clock };
const icon = (name: keyof typeof ICONS) => {
  const svg = createElement(ICONS[name]);
  svg.setAttribute("aria-hidden", "true");
  return svg;
};

function iconButton(name: keyof typeof ICONS, label: string, onclick: () => void, cls = "ib") {
  const b = el("button", cls);
  b.append(icon(name));
  b.title = label;
  b.setAttribute("aria-label", label);
  b.onclick = onclick;
  return b;
}

const openFolder = (path: string) => void invoke("open_folder", { path }).catch(toast);

function setArchived(ids: string | string[], on: boolean) {
  for (const id of [ids].flat()) {
    if (on) {
      archived.add(id);
      archivedAt[id] ??= Date.now();
    } else {
      archived.delete(id);
      delete archivedAt[id];
    }
  }
  localStorage.setItem("archived", JSON.stringify([...archived]));
  localStorage.setItem("archivedAt", JSON.stringify(archivedAt));
  if (!archived.size) showArchived = false;
  render();
}

const AGES: [string, number][] = [[tr("1 semana"), 7], [tr("2 semanas"), 14], [tr("1 mes"), 30], [tr("3 meses"), 90]];

/** Sin archivar, sin terminal abierto y sin actividad en ese número de días. */
const olderThan = (days: number) => sessions.filter((s) =>
  s.modified < Date.now() - days * 86400000 && !archived.has(s.id)
  && !tabs.some((t) => t.id === s.id) && !live.some((l) => l.sessionId === s.id)).map((s) => s.id);

function fillCleanMenu() {
  const menu = $("clean-menu");
  menu.replaceChildren(el("p", "", tr("Archivar las que llevan sin usarse más de")), ...AGES.map(([label, days]) => {
    const n = olderThan(days).length;
    const b = el("button", "", label) as HTMLButtonElement;
    b.append(el("span", "", sessionCount(n)));
    b.disabled = !n;
    b.onclick = () => {
      const ids = olderThan(days);
      menu.hidePopover();
      setArchived(ids, true);
      toast(ids.length === 1 ? tr("1 sesión archivada.") : tr("{n} sesiones archivadas.", { n: ids.length }), () => setArchived(ids, false));
    };
    return b;
  }));
  const r = $("clean").getBoundingClientRect();
  menu.style.inset = `${r.bottom + 4}px auto auto ${Math.max(8, r.left - 80)}px`;
}

async function deleteSession(s: Session) {
  const ok = await ask(tr("«{title}» se moverá a la papelera y dejará de aparecer también en Claude Code.", { title: s.title }), {
    title: tr("Borrar sesión"), kind: "warning", okLabel: tr("Borrar"), cancelLabel: tr("Cancelar"),
  });
  if (!ok) return;
  try {
    await invoke("delete_session", { id: s.id });
    setArchived(s.id, false);
  } catch (e) {
    toast(e);
  }
  await refresh();
}

/** Manda a la papelera las archivadas que cumplen el plazo sin haberse vuelto a usar. */
async function purgeArchived() {
  if (!settings.deleteArchived) return;
  const limit = Date.now() - settings.deleteArchived * 86400000;
  const running = await invoke<Live[]>("list_live");
  const due = sessions.filter((s) => archived.has(s.id) && Math.max(archivedAt[s.id], s.modified) < limit
    && !tabs.some((t) => t.id === s.id) && !running.some((l) => l.sessionId === s.id));
  const gone: string[] = [];
  for (const { id } of due) await invoke("delete_session", { id }).then(() => gone.push(id), console.error);
  if (!gone.length) return;
  setArchived(gone, false);
  toast(gone.length === 1 ? tr("1 sesión archivada se ha movido a la papelera.") : tr("{n} sesiones archivadas se han movido a la papelera.", { n: gone.length }));
  await refresh();
}

/** Proyectos con algún terminal abierto en Telar o en otra ventana. */
const activeGroups = () => new Set([
  ...tabs.map((t) => groupKey(t.cwd)),
  ...sessions.filter((s) => live.some((l) => l.sessionId === s.id)).map((s) => groupKey(s.cwd)),
]);

function unfoldOnly(keys: Iterable<string>) {
  unfolded.clear();
  for (const k of keys) unfolded.add(k);
  render();
}

interface Row { k: string; sig: string; make: () => HTMLElement }

/** Favoritos primero y, después, el orden fijado al arrancar. */
function byProject(a: string, b: string) {
  const order = (k: string) => groupRank.get(k) ?? Number.MAX_SAFE_INTEGER;
  return Number(favorites.has(b)) - Number(favorites.has(a)) || order(a) - order(b);
}

/** Las abiertas, agrupadas por proyecto en el orden en que se ven. */
function openGroups(list: Tab[]) {
  const groups = new Map<string, Tab[]>();
  for (const t of list) {
    const k = groupKey(t.cwd);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(t);
  }
  return [...groups].sort(([a], [b]) => byProject(a, b));
}

/** Proyectos plegados en «Abiertas»; arriba se despliegan salvo que se pliegue. */
const folded = new Set<string>();

function itemRow(s: Session | Tab, tab?: Tab): Row {
  const out = tab ? undefined : live.find((l) => l.sessionId === s.id);
  const state = tab?.state ?? (out && toState(out.status));
  const cut = !!tab?.failed && state === "idle";
  const asks = !cut && !!state && asking(s.id, state);
  const label = tab ? (cut ? tr("cortada") : asks ? LABEL.wait : tab.ready || tab.state === "ended" ? LABEL[tab.state] : tr("abriendo")) : out ? tr("fuera") : ago((s as Session).modified);
  const model = modelName(s.model);
  const isCurrent = !!tab && tab === current;
  const isShown = !!tab && shown.length > 1 && shown.includes(tab);
  const isArchived = archived.has(s.id);
  const count = state && state !== "ended" ? progress(plans.get(s.id), isBusy(state)) : undefined;
  const tasks = count ? `${count.done}/${count.total}` : "";
  const percentage = tab?.progress != null ? `${tab.progress} %` : "";
  const k = tab ? tab.key : s.id;
  const shell = !!tab?.shell;
  const behind = tab ? running(s.id).length : 0;
  // Sin transcripción no hay nada que bifurcar.
  const known = !tab?.shell && sessions.some((x) => x.id === s.id);
  const tree = WORKTREE.exec(s.cwd)?.[1];
  const found = hits.get(s.id);
  const make = () => {
    const row = el("div", "item in");
    const b = el("button", "main");
    if (state) b.append(el("span", `dot ${shell && state !== "ended" ? "shell" : asks ? "wait" : state}`));
    b.append(el("span", "t", s.title));
    if (tree) {
      const tag = el("span", "tree");
      tag.append(icon("GitBranch"));
      tag.title = `Worktree ${tree}`;
      b.append(tag);
    }
    if (behind) {
      const mark = el("span", "behind");
      mark.append(icon("SquareTerminal"), behind > 1 ? String(behind) : "");
      mark.title = commandCount(behind);
      b.append(mark);
    }
    if (tasks) b.append(el("span", "count", tasks));
    if (percentage) b.append(el("span", "count", percentage));
    // En las abiertas importa el avance; el modelo queda en la ayuda y en la barra.
    if (!tab && model && settings.showModel) b.append(el("span", "model", model));
    if (!shell || state === "ended") b.append(el("span", `when ${cut || asks ? "wait" : tab ? tab.state : ""}`, label));
    const about = contextOf(s.id);
    const how = modes(s.id).map((m) => m.text).join(" · ");
    b.title = [s.title, s.cwd, found && `«…${found}…»`, about.recap, about.last && tr("Tú: {text}", { text: about.last.slice(0, 200) }), model && tr("Modelo: {model}", { model }), tasks && tr("Tareas: {tasks}", { tasks }), ...(plans.get(s.id)?.tasks.filter((t) => t.status === "in_progress").map((t) => tr("En marcha: {text}", { text: t.text })) ?? []), how, out && tr("Abierta en otra ventana")].filter(Boolean).join("\n");
    b.dataset.k = k;
    b.onclick = (e) => (tab ? select(tab, e.ctrlKey) : void openTab(s, true, e.ctrlKey));
    row.classList.toggle("shown", isShown);
    row.classList.toggle("unread", !!tab?.unread);
    if (isCurrent) b.setAttribute("aria-current", "true");
    const actions = el("div", "actions");
    if (isShown) actions.append(iconButton("Minus", tr("Quitar de la vista (sigue abierto)"), () => hide(tab!)));
    else if (current && !isCurrent && !isArchived) {
      actions.append(iconButton("Columns2", tr("Ver al lado (Ctrl+clic)"), () => (tab ? select(tab, true) : void openTab(s, true, true))));
    }
    if (!shell) {
      actions.append(iconButton("Pencil", tr("Renombrar (F2)"), () => void rename(s.id, s.title)));
      b.onkeydown = (e) => { if (e.key === "F2") void rename(s.id, s.title); };
    }
    if (known) actions.append(iconButton("GitFork", tr("Bifurcar: seguir en una copia, sin tocar esta conversación"), () => void fork(s)));
    if (tab) {
      actions.append(iconButton("X", tr("Cerrar terminal"), () => void closeTab(tab)));
      b.onauxclick = (e) => { if (e.button === 1) void closeTab(tab); };
    } else {
      actions.append(isArchived
        ? iconButton("ArchiveRestore", tr("Sacar del archivo"), () => setArchived(s.id, false))
        : iconButton("Archive", tr("Archivar"), () => setArchived(s.id, true)));
      if (!out) actions.append(iconButton("Trash2", tr("Borrar"), () => void deleteSession(s as Session)));
    }
    row.append(b, actions);
    if (found) {
      row.classList.add("found");
      row.append(el("p", "snippet", found));
    }
    return row;
  };
  return { k, sig: JSON.stringify([s.title, s.cwd, found, model, tasks, percentage, settings.showModel, behind, state, label, !!tab?.unread, isCurrent, isShown, !!current, isArchived, known, asks]), make };
}

/** Proyectos favoritos: clave de grupo → carpeta, para mostrarlos aunque no quede ninguna sesión. */
const favorites = new Map<string, string>(Object.entries(JSON.parse(localStorage.getItem("favorites") ?? "{}") as Record<string, string>));

function toggleFavorite(k: string, cwd: string) {
  if (!favorites.delete(k)) favorites.set(k, cwd);
  localStorage.setItem("favorites", JSON.stringify(Object.fromEntries(favorites)));
  render();
}

/** `empty`: todas sus sesiones están arriba, en «Abiertas»; no hay nada que desplegar. */
function groupRow(k: string, cwd: string, isOpen: boolean, empty: boolean, above = false): Row {
  const key = `${above ? "o" : "g"}:${k}`;
  const fav = favorites.has(k);
  const found = stacksOf(cwd, render);
  const make = () => {
    const h = el("div", fav ? "group fav" : "group");
    const name = el("button", "name");
    name.append(empty ? el("i") : icon("ChevronRight"), el("span", "", folder(cwd)));
    name.title = cwd;
    name.dataset.k = key;
    if (!empty) {
      name.setAttribute("aria-expanded", String(isOpen));
      name.onclick = () => {
        const set = above ? folded : unfolded;
        set.has(k) ? set.delete(k) : set.add(k);
        render();
      };
    }
    const play = runnable(found) && iconButton("Play", tr("Comandos de {folder}", { folder: folder(cwd) }), () => {});
    if (play) play.onclick = () => void runMenu(cwd, play, false);
    const term = iconButton("SquareTerminal", tr("Abrir un terminal en {folder}", { folder: cwd }), () => {});
    term.onclick = (e) => void openShell(cwd, e.ctrlKey);
    h.append(
      name,
      iconButton("Star", fav ? tr("Quitar de favoritos") : tr("Marcar como favorito"), () => toggleFavorite(k, cwd), "ib star"),
      iconButton("FolderOpen", tr("Abrir la carpeta {folder}", { folder: cwd }), () => openFolder(cwd)),
      iconButton("ChartGantt", tr("Cronología de {folder}", { folder: folder(cwd) }), () => openTimeline(cwd)),
      iconButton("SlidersHorizontal", tr("Configurar Claude en {folder}", { folder: folder(cwd) }), () => openClaude(root(cwd))),
      ...(play ? [play] : []),
      term,
      iconButton("Plus", tr("Nueva sesión en {folder}", { folder: cwd }), () => void newSession(cwd)),
    );
    return h;
  };
  return { k: key, sig: JSON.stringify([cwd, isOpen, empty, fav, runnable(found)]), make };
}

const drawn = new Map<string, { sig: string; node: HTMLElement }>();

/** Solo toca las filas que cambian: así no se pierde el foco, el desplazamiento ni la animación. */
function reconcile(list: HTMLElement, rows: Row[]) {
  const focused = (document.activeElement as HTMLElement | null)?.dataset?.k;
  const keep = new Set(rows.map((r) => r.k));
  for (const [k, d] of drawn) if (!keep.has(k)) { d.node.remove(); drawn.delete(k); }
  rows.forEach((r, i) => {
    let d = drawn.get(r.k);
    if (d?.sig !== r.sig) {
      const node = r.make();
      d?.node.replaceWith(node);
      d = { sig: r.sig, node };
      drawn.set(r.k, d);
    }
    if (list.children[i] !== d!.node) list.insertBefore(d!.node, list.children[i] ?? null);
  });
  if (focused && (document.activeElement as HTMLElement | null)?.dataset?.k !== focused) {
    list.querySelector<HTMLElement>(`[data-k="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
  }
}

function render() {
  if (current) {
    $("title").textContent = current.title;
    $("title").classList.toggle("shell", !!current.shell);
    for (const id of ["btw", "prompts", "find", "rewind", "effort", "remote", "details"]) $(id).hidden = !!current.shell;
    $("cwd").textContent = current.cwd;
    drawStacks(current.cwd);
    const effort = sessions.find((s) => s.id === current!.id)?.effort;
    $("model").textContent = current.shell ? "" : [modelName(current.model), effort && (EFFORTS[effort as keyof typeof EFFORTS] ?? effort)].filter(Boolean).join(" · ");
    drawMemory();
    drawLater(current.shell ? undefined : { id: current.id, limited: !!sessions.find((s) => s.id === current!.id)?.limited });
    // Solo tiene sentido mientras trabaja: después, la cola se entrega sola.
    $("queued").hidden = board || current.state !== "busy" || !sessions.find((s) => s.id === current!.id)?.queued;
    $("continue").hidden = !(current.failed && current.ready && current.state === "idle");
    $("restart").hidden = current.state !== "ended";
    renderShells(current.id);
    $("chrome-mark").hidden = !usingChrome(current.id);
    drawServers(current);
    const git = gitChip(current.cwd);
    $("modes").replaceChildren(...chips(current.id), ...(git ? [git] : []));
    // Sirve también mientras trabaja; con un permiso o un menú delante, lo contestaría.
    $<HTMLButtonElement>("btw").disabled = !(current.ready && (current.state === "idle" || current.state === "busy"));
    $<HTMLButtonElement>("rewind").disabled = !(current.ready && current.state === "idle");
    // Escribir la orden durante un permiso o un trabajo podría contestarlo sin querer.
    $<HTMLButtonElement>("remote").disabled = !(current.ready && current.state === "idle");
    $<HTMLButtonElement>("effort").disabled = !(current.ready && current.state === "idle");
    $("split").hidden = tabs.length < 2;
    $("split").lastChild!.textContent = shown.length > 1 ? tr("Ver solo este") : tr("Ver todos");
    for (const t of shown) {
      t.head.children[0].textContent = t.title;
      const m = memory(t);
      t.head.children[1].textContent = [modelName(t.model), m && `${m.pct} %`, t.shell && t.progress != null && `${t.progress} %`].filter(Boolean).join(" · ");
      (t.head.children[1] as HTMLElement).title = m?.detail ?? "";
    }
  }
  const q = norm($<HTMLInputElement>("search").value.trim());
  const match = (s: { id: string; title: string; cwd: string }) =>
    !q || hits.has(s.id) || q.split(/\s+/).every((w) => norm(`${s.title} ${s.cwd}`).includes(w));
  $("panel").hidden = !current || !panelOpen || board || !!current.shell;
  renderBoard();
  renderAsk();
  $("details").setAttribute("aria-pressed", String(panelOpen));
  $("archived").hidden = !archived.size;
  $("archived").setAttribute("aria-pressed", String(showArchived));

  const rows: Row[] = [];
  const text = (k: string, cls: string, t: string) => rows.push({ k, sig: t, make: () => el("p", cls, t) });

  const open = showArchived ? [] : tabs.filter(match);
  if (searching) text("h:search", "none", tr("Buscando en las conversaciones…"));
  if (open.length) text("h:open", "heading", tr("Abiertas"));
  for (const [k, list] of openGroups(open)) {
    const isOpen = !!q || !folded.has(k);
    rows.push(groupRow(k, root(list[0].cwd), isOpen, false, true));
    if (isOpen) rows.push(...list.map((t) => itemRow(t, t)));
  }
  if (showArchived) text("h:arch", "heading", tr("Archivadas"));

  const opened = new Set(tabs.map((t) => t.id));
  const groups = new Map<string, { cwd: string; items: Session[] }>();
  for (const s of sessions) {
    if (archived.has(s.id) !== showArchived || !match(s)) continue;
    const k = groupKey(s.cwd);
    if (!groups.has(k)) groups.set(k, { cwd: root(s.cwd), items: [] });
    if (!opened.has(s.id)) groups.get(k)!.items.push(s);
  }
  // Los favoritos van primero y siguen ahí sin sesiones; buscando, también por el nombre de la carpeta.
  if (!showArchived) {
    for (const [k, cwd] of favorites) {
      if (!groups.has(k) && (!q || match({ id: "", title: "", cwd }))) groups.set(k, { cwd, items: [] });
    }
  }
  // Sin nada que desplegar no hay línea, salvo los favoritos que no estén ya arriba, en «Abiertas».
  const above = new Set(open.map((t) => groupKey(t.cwd)));
  const byRank = [...groups].filter(([k, g]) => g.items.length || (!showArchived && favorites.has(k) && !above.has(k))).sort(([a], [b]) => byProject(a, b));
  if (open.length && byRank.length) text("h:rest", "heading", tr("Otras sesiones"));
  for (const [k, { cwd, items }] of byRank) {
    const isOpen = !!q || showArchived || unfolded.has(k);
    rows.push(groupRow(k, cwd, isOpen, !items.length));
    if (!isOpen) continue;
    const all = !!q || showArchived || expanded.has(k);
    rows.push(...items.slice(0, all ? undefined : PER_GROUP).map((s) => itemRow(s)));
    const rest = items.length - PER_GROUP;
    if (!all && rest > 0) {
      rows.push({
        k: `m:${k}`, sig: String(rest), make: () => {
          const more = el("button", "more", tr("Ver {n} más", { n: rest }));
          more.onclick = () => { expanded.add(k); render(); };
          return more;
        },
      });
    }
  }
  if (!byRank.length && !open.length) {
    text("none", "none", tr(!loaded ? "Leyendo sesiones…" : q ? "Ninguna sesión coincide con la búsqueda." : "Todavía no hay sesiones. Crea la primera con «Nueva sesión»."));
  }
  reconcile($("list"), rows);
  saveOpen();
  trayState();
  taskbarProgress();
}

// ---------- sincronización ----------

/** El orden se fija al arrancar; lo nuevo entra arriba y nada más cambia de sitio. */
function rank(ranks: Map<string, number>, keys: string[]) {
  if (!ranks.size) return keys.forEach((k) => ranks.has(k) || ranks.set(k, ranks.size));
  let top = Math.min(...ranks.values());
  for (const k of keys.reverse()) if (!ranks.has(k)) ranks.set(k, --top);
}

async function refresh() {
  const next = await invoke<Session[]>("list_sessions"); // de más a menos reciente
  windows = await invoke<typeof windows>("compact_windows");
  if (!loaded) live = await invoke<Live[]>("list_live");
  for (const s of next) s.title = names[s.id] ?? s.title;
  rank(itemRank, next.map((s) => s.id));
  rank(groupRank, next.map((s) => groupKey(s.cwd)));
  sessions = next.sort((a, b) => itemRank.get(a.id)! - itemRank.get(b.id)!);
  if (!loaded) {
    loaded = true;
    for (const k of activeGroups()) unfolded.add(k);
  }
  for (const t of tabs) {
    const s = sessions.find((s) => s.id === t.id);
    if (s) { t.title = s.title; t.model = s.model; t.context = s.context; t.failed = s.failed; t.question = s.question; t.cwd = s.cwd; }
    else t.title = names[t.id] ?? t.title;
  }
  render();
}

async function refreshLive() {
  live = await invoke<Live[]>("list_live");
  for (const t of tabs) {
    if (t.state === "ended") continue;
    const l = live.find((l) => l.pid === t.pid);
    if (!l) continue;
    t.id = l.sessionId; // cambia al usar /clear o /resume dentro del terminal
    const next = toState(l.status);
    // El primer estado es el arranque, no el final de un trabajo.
    const waits = next === "wait" && t.state !== "wait";
    const ends = t.ready && t.state === "busy" && next === "idle";
    t.ready = true;
    t.state = next;
    if (waits || ends) notify(t);
    if (t.resumeUntil && next === "idle") {
      if (Date.now() < t.resumeUntil) setTimeout(() => keepGoing(t), 1500);
      t.resumeUntil = undefined;
    }
  }
  setupMods();
  await Promise.all(tabs.map(async (t) => {
    const found = t.state === "wait" ? (await loadMenu(t.id))?.questions : undefined;
    t.menu = found?.length ? { kind: "menu", questions: found } : undefined;
  }));
  render();
}

/** Lo que se puede contestar ahora mismo en un terminal. */
function pending(t: Tab | undefined): Ask | undefined {
  if (!t?.ready) return;
  if (t.state === "wait") return t.menu;
  if (t.state === "idle" && t.question && t.question !== t.dismissed) return { kind: "text", question: t.question };
}

const openServer = (port: number) => void openUrl(`http://localhost:${port}`).catch(toast);

/** Con un servidor, su botón; con varios, uno solo que los despliega para no desbordar la barra. */
function serverButtons(ports: number[]) {
  if (!ports.length) return [];
  const b = el("button", "devserver") as HTMLButtonElement;
  if (ports.length === 1) {
    b.append(icon("Globe"), el("span", "", `:${ports[0]}`));
    b.title = tr("Abrir {url}", { url: `http://localhost:${ports[0]}` });
    b.onclick = () => openServer(ports[0]);
    return [b];
  }
  const menu = $("servers-menu");
  b.append(icon("Globe"), el("span", "", tr("{n} servidores ▾", { n: ports.length })));
  b.title = ports.map((p) => `localhost:${p}`).join("\n");
  b.popoverTargetElement = menu;
  b.onclick = () => {
    menu.replaceChildren(...ports.map((port) => {
      const item = el("button", "", `localhost:${port}`);
      item.onclick = () => { menu.hidePopover(); openServer(port); };
      return item;
    }));
    const r = b.getBoundingClientRect();
    const top = r.bottom + 4;
    // Junto al borde se corre hacia dentro; si no cabe entero, se desplaza.
    menu.style.inset = `${top}px auto auto ${Math.max(8, Math.min(r.left, innerWidth - 208))}px`;
    menu.style.maxHeight = `${Math.max(120, innerHeight - top - 8)}px`;
  };
  return [b];
}

let serverSig = "";
function drawServers(t: Tab) {
  const ports = t.state === "ended" ? [] : t.ports ?? [];
  const sig = `${t.key} ${ports}`;
  if (sig === serverSig) return;
  serverSig = sig;
  $("servers").replaceChildren(...serverButtons(ports));
}

async function refreshServers() {
  const open = tabs.filter((t) => t.pid && t.state !== "ended");
  if (!open.length) return;
  const found = await invoke<Record<number, number[]>>("servers", { pids: open.map((t) => t.pid) });
  for (const t of open) t.ports = found[t.pid];
  render();
}

function answers(t: Tab, ask: Ask, typing: boolean) {
  const done = () => {
    if (ask.kind === "text") t.dismissed = ask.question;
    else t.menu = undefined;
    render();
  };
  return answerBox({ key: t.key, paste: (text) => t.term.paste(text), done, fail: (e) => { toast(e); render(); } }, ask, typing);
}

let askSig = "";
function renderAsk() {
  const t = board ? undefined : current;
  const ask = pending(t);
  const sig = ask ? JSON.stringify([t!.key, ask]) : "";
  if (sig === askSig) return;
  askSig = sig;
  const bar = $("ask");
  bar.hidden = !ask;
  if (!ask) bar.replaceChildren();
  else bar.replaceChildren(answers(t!, ask, true), iconButton("X", tr("Ocultar"), () => { bar.hidden = true; requestAnimationFrame(fitShown); }));
  requestAnimationFrame(fitShown);
}

function notify(t: Tab) {
  const focused = document.hasFocus();
  if (shown.includes(t) && focused && !board) return;
  t.unread = true;
  if (!focused) void win.requestUserAttention(UserAttentionType.Informational);
  if (settings.notify) {
    const body = t.state === "wait" ? tr("Te está esperando.") : tr("Ha terminado.");
    void invoke("notify", { key: t.key, title: t.title, body }).catch(console.error);
  }
}

// ---------- bandeja y sesiones abiertas ----------

let traySig = "[[],0]";
function trayState() {
  const waiting = tabs.filter((t) => t.state === "wait" || t.unread).map((t) => ({ key: t.key, title: t.title }));
  const running = tabs.filter((t) => t.ready && t.state === "busy").length;
  const sig = JSON.stringify([waiting, running]);
  if (sig === traySig) return;
  traySig = sig;
  void invoke("tray_state", { waiting, running }).catch(console.error);
}

let progressSig = "";
/** Avance conjunto de los planes y las órdenes en marcha; en amarillo si alguno te espera. */
function taskbarProgress() {
  let done = 0;
  let total = 0;
  let waiting = false;
  for (const t of tabs) {
    // Una orden con porcentaje cuenta como cien pasos.
    if (t.progress != null && t.state !== "ended") {
      done += t.progress;
      total += 100;
    }
    if (!t.ready || (t.state !== "busy" && t.state !== "wait")) continue;
    const p = progress(plans.get(t.id), true);
    if (!p) continue;
    done += p.done;
    total += p.total;
    waiting ||= t.state === "wait";
  }
  const status = !total ? ProgressBarStatus.None : waiting ? ProgressBarStatus.Paused : ProgressBarStatus.Normal;
  // Un mínimo visible: con cero tareas hechas la barra no se vería.
  const value = total ? Math.max(3, Math.round((done / total) * 100)) : 0;
  const sig = `${status} ${value}`;
  if (sig === progressSig) return;
  progressSig = sig;
  void win.setProgressBar({ status, progress: value }).catch(console.error);
}

interface Saved { tabs: { id: string; cwd: string; shell?: boolean }[]; shown: string[]; current?: string }
/** Lo que había abierto la última vez; se lee antes de que nada lo sobrescriba. */
const saved: Saved | null = JSON.parse(localStorage.getItem("open") ?? "null");
let restored = false;

function saveOpen() {
  if (!restored) return;
  localStorage.setItem("open", JSON.stringify({
    tabs: tabs.map((t) => ({ id: t.id, cwd: t.cwd, shell: t.shell })), shown: shown.map((t) => t.id), current: current?.id,
  } satisfies Saved));
}

/** Lo que se apuntó al actualizar; solo vale si de verdad ha arrancado otra versión. */
async function toResume() {
  const note: { from: string; ids: string[] } | null = JSON.parse(localStorage.getItem("resume") ?? "null");
  localStorage.removeItem("resume");
  return note && note.from !== (await getVersion()) ? note.ids : [];
}

async function restore() {
  const resume = await toResume();
  if ((settings.restore || resume.length) && saved) {
    live = await invoke<Live[]>("list_live");
    for (const { id, cwd, shell } of saved.tabs) {
      if (shell) { await openShell(cwd, true, id).catch(toast); continue; }
      // Sin transcripción no hay nada que reanudar; lo abierto en otra ventana se deja allí.
      const s = sessions.find((s) => s.id === id);
      if (s && !live.some((l) => l.sessionId === id)) await openTab(s, true, true).catch(toast);
      const opened = resume.includes(id) && tabs.find((t) => t.id === id);
      // Si en dos minutos no queda a la espera, ya no se le escribe nada.
      if (opened) opened.resumeUntil = Date.now() + 120_000;
    }
    const byId = (id?: string) => tabs.find((t) => t.id === id);
    if (tabs.length) {
      shown = saved.shown.map(byId).filter((t): t is Tab => !!t);
      select(byId(saved.current) ?? shown[0] ?? tabs[0]);
    }
  }
  restored = true;
  render();
}

/** Cierra los terminales parados que llevan demasiado sin usarse; la sesión sigue en la lista. */
async function closeIdle() {
  const now = Date.now();
  const limit = now - settings.closeIdle * 60_000;
  for (const t of [...tabs]) {
    // Un terminal del sistema puede tener algo en marcha sin que se note.
    if (t.shell) continue;
    // Lo que está a la vista, trabajando, esperándote o sin ver no se toca.
    if (t.state !== "idle" || t.unread || t.failed || (onScreen && shown.includes(t))) {
      if (t.state !== "ended") t.used = now;
    } else if (settings.closeIdle && t.ready && t.used < limit) {
      // Cerrar el terminal detendría lo que tenga en marcha por detrás.
      const d = await loadDetail(t.id).catch(() => null);
      if (t.ports || (d && running(t.id, d).length)) {
        t.used = now;
        continue;
      }
      await invoke("term_kill", { key: t.key });
      dispose(t);
    }
  }
}

let connected = true;
let failures = 0;
let lostAt = 0;

function announce(body: string) {
  toast(body);
  if (settings.notify) void invoke("notify", { key: "", title: "Telar", body }).catch(console.error);
}

/** Con terminales abiertos, vigila la conexión; dos fallos seguidos para no avisar por un parpadeo. */
async function checkNetwork() {
  if (connected && !tabs.some((t) => t.state !== "ended")) return void (failures = 0);
  if (navigator.onLine && (await invoke<boolean>("online"))) {
    failures = 0;
    if (connected) return;
    connected = true;
    $("offline").hidden = true;
    await invoke("set_offline", { offline: false });
    await refresh();
    const cut = tabs.filter((t) => t.failed && t.state === "idle").length;
    announce(!cut ? tr("Ha vuelto la conexión.") : cut === 1 ? tr("Ha vuelto la conexión. 1 sesión se quedó a medias.") : tr("Ha vuelto la conexión. {n} sesiones se quedaron a medias.", { n: cut }));
  } else if (++failures >= 2 && connected) {
    connected = false;
    lostAt = Date.now();
    $("offline").hidden = false;
    announce(tr("Se ha perdido la conexión a Internet."));
  } else if (!connected && Date.now() - lostAt > 3 * 60_000) {
    // Sin red no avanza nada: que el equipo pueda dormirse.
    await invoke("set_offline", { offline: true });
  }
}

/** Repite sin solaparse, aunque una lectura tarde más que el intervalo. */
function every(ms: number | (() => number), fn: () => Promise<void>) {
  const run = () => fn().catch(console.error).finally(() => setTimeout(run, typeof ms === "number" ? ms : ms()));
  void run();
}

/** Si la ventana está oculta o minimizada no hay nada que pintar: se ahorra batería. */
let onScreen = true;
/** Minimizada no se pinta, pero su botón de la barra de tareas sigue a la vista. */
let inTaskbar = true;
async function checkScreen() {
  inTaskbar = await win.isVisible();
  onScreen = inTaskbar && !(await win.isMinimized());
}
const whileOnScreen = (fn: () => Promise<void>) => async () => { if (onScreen) await fn(); };

// ---------- eventos ----------

function isShortcut(e: KeyboardEvent) {
  const k = e.key.toLowerCase();
  if (k === "f11") return true;
  return e.ctrlKey && !e.altKey && (k === "tab" || (e.shiftKey && ["n", "f", "w", "d", "e", "p"].includes(k)) || ["+", "-", "0", ","].includes(k));
}

window.addEventListener("keydown", (e) => {
  const k = e.key.toLowerCase();
  // Recargar la página dejaría huérfanos los terminales.
  if (k === "f5" || (e.ctrlKey && k === "r")) e.preventDefault();
  if (!isShortcut(e)) return;
  e.preventDefault();
  if (document.querySelector("dialog[open]") && !["+", "-", "0"].includes(k)) return;
  if (k === "tab" && tabs.length) {
    const list = openGroups(tabs).flatMap(([, g]) => g);
    const i = current ? list.indexOf(current) : -1;
    select(list[(i + (e.shiftKey ? -1 : 1) + list.length) % list.length]);
  } else if (k === "n") void newSession();
  else if (k === "d") toggleSplit();
  else if (k === "e") togglePanel();
  else if (k === "p") toggleBoard();
  else if (k === "f11") toggleFull();
  else if (k === ",") void openSettings().catch(toast);
  else if (k === "f") $<HTMLInputElement>("search").select();
  else if (k === "w" && current && !board) void closeTab(current);
  else if (["+", "-", "0"].includes(k)) {
    update({ size: k === "0" ? 14 : settings.size + (k === "+" ? 1 : -1) });
  }
});
window.addEventListener("contextmenu", (e) => {
  if (!(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) e.preventDefault();
});
window.addEventListener("focus", () => {
  forgetStacks();
  for (const t of shown) t.unread = false;
  // Al volver a la vista no se espera al siguiente turno.
  onScreen = true;
  render();
  if (loaded) void refresh().then(updatePanel).catch(console.error);
});

translateDom();
document.documentElement.dataset.os = OS;
for (const b of document.querySelectorAll<HTMLElement>("[data-icon]")) b.prepend(icon(b.dataset.icon as keyof typeof ICONS));
$("clean-menu").addEventListener("beforetoggle", (e) => { if ((e as ToggleEvent).newState === "open") fillCleanMenu(); });
$("fold").onclick = () => unfoldOnly([]);
$("unfold").onclick = () => unfoldOnly(groupRank.keys());
$("active").onclick = () => unfoldOnly(activeGroups());
$("archived").onclick = () => { showArchived = !showArchived; $("list").scrollTop = 0; render(); };
$("details").onclick = togglePanel;
$("full").onclick = () => { toggleFull(); current?.term.focus(); };
$("effort").onclick = () => {
  const r = $("effort").getBoundingClientRect();
  const menu = $("effort-menu");
  menu.style.inset = `${r.bottom + 4}px auto auto ${Math.max(8, Math.min(r.left, innerWidth - 188))}px`;
  const now = current?.effort ?? sessions.find((s) => s.id === current?.id)?.effort;
  menu.replaceChildren(...["low", "medium", "high", "xhigh", "max", "auto"].map((level) => {
    const text = level === "auto" ? tr("el del modelo") : EFFORTS[level];
    const item = el("button", "", text[0].toUpperCase() + text.slice(1));
    item.setAttribute("aria-pressed", String(level === now));
    item.onclick = () => {
      menu.hidePopover();
      if (current?.state !== "idle") return;
      command(current, `/effort ${level}`);
      current.effort = level === "auto" ? undefined : level;
      current.term.focus();
    };
    return item;
  }), el("hr"),
  // Ultracode no es un nivel: se suma al elegido y solo dura lo que la sesión.
  ...([[tr("Activar ultracode"), "/effort ultracode"], [tr("Desactivar ultracode"), "/effort ultracode off"]]).map(([text, order]) => {
    const item = el("button", "", text);
    item.title = tr("Claude reparte cada tarea entre varios agentes. Gasta bastante más.");
    item.onclick = () => {
      menu.hidePopover();
      if (current?.state !== "idle") return;
      command(current, order);
      current.term.focus();
    };
    return item;
  }), el("p", "hint", tr("Claude Code recuerda el nivel para este modelo, salvo «máximo».")));
};
$("status").onclick = () => {
  statusOpen = !statusOpen;
  localStorage.setItem("status", statusOpen ? "1" : "0");
  layout();
};
$("plans").onclick = toggleBoard;
$("board-close").onclick = toggleBoard;
$("split").onclick = toggleSplit;
$("folder").onclick = () => current && openFolder(current.cwd);
$("run").onclick = () => current && void runMenu(current.cwd, $("run"), true);
$("usage").onclick = () => void refreshUsage(true).catch(toast);
/** Le pide que siga con lo que estaba haciendo. */
function keepGoing(t: Tab) {
  // El Intro va aparte: junto al texto, Claude Code lo tomaría como parte de lo pegado.
  t.term.paste(tr("continúa"));
  setTimeout(() => void invoke("term_write", { key: t.key, data: "\r" }).catch(toast), 200);
  t.failed = false;
}

$("continue").onclick = () => {
  const t = current;
  if (!t?.failed || t.state !== "idle") return;
  keepGoing(t);
  t.term.focus();
  render();
};
$("send-now").onclick = () => {
  if (!current) return;
  void invoke("term_write", { key: current.key, data: "\x18\x13" }).catch(toast);
  $("queued").hidden = true;
  current.term.focus();
};
$("find").onclick = () => { if (current) openFind(current.id, current.title); };
$("rewind").onclick = () => {
  if (current?.state !== "idle") return;
  void invoke("term_write", { key: current.key, data: "/rewind\r" }).catch(toast);
  current.term.focus();
};
let shellsSig = "";
/** Botón de la barra con lo que la sesión tiene ejecutándose. */
function renderShells(id: string) {
  const list = running(id);
  const button = $<HTMLButtonElement>("shells");
  button.hidden = !list.length;
  if (!list.length && $("shells-menu").matches(":popover-open")) $("shells-menu").hidePopover();
  const sig = JSON.stringify([id, list.map((b) => [b.id, b.progress])]);
  if (sig === shellsSig) return;
  shellsSig = sig;
  button.replaceChildren(icon("SquareTerminal"), el("span", "", String(list.length)));
  button.title = commandCount(list.length);
  $("shells-menu").replaceChildren(...list.map((b) => {
    const item = el("button", "", b.progress == null ? b.label : `${b.label} · ${b.progress} %`);
    (item as HTMLButtonElement).disabled = !b.output;
    item.title = b.output ? tr("Ver su salida") : tr("Claude la está esperando: su salida saldrá en el terminal al terminar");
    item.onclick = () => {
      $("shells-menu").hidePopover();
      void showOutput(id, b);
    };
    return item;
  }));
}

$("shells").onclick = () => {
  const r = $("shells").getBoundingClientRect();
  $("shells-menu").style.inset = `${r.bottom + 4}px auto auto ${Math.max(8, Math.min(r.left, innerWidth - 368))}px`;
};

/** Escribe una orden en el terminal. */
function command(t: Tab, text: string) {
  // Ctrl+E y Ctrl+U apartan lo que hubiera a medio escribir (Ctrl+Y lo recupera).
  void invoke("term_write", { key: t.key, data: "\x05\x15" }).then(() => {
    t.term.paste(text);
    setTimeout(() => void invoke("term_write", { key: t.key, data: "\r" }).catch(toast), 600);
  }).catch(toast);
}

/** Órdenes pendientes para los mods, de una en una y solo en terminales libres. */
function setupMods() {
  for (const t of tabs) {
    if (t.shell || !t.ready || t.state !== "idle" || Date.now() - t.since < 10_000) continue;
    // Claude Code recuerda ambas cosas: los terminales siguientes ya arrancan así.
    if (t.mascot === "clawd-pet" && !settings.petQuiet) {
      // Por defecto pide sugerencias a un modelo tras las respuestas, con cargo a tu cuota.
      command(t, "/clawd ideas off");
      update({ petQuiet: true });
    } else if (t.skin !== undefined && t.skin !== settings.skin) {
      t.skin = settings.skin;
      command(t, `/skin ${settings.skin}`);
      update({ skinSent: settings.skin });
    }
  }
}

$("btw").onclick = () => {
  const r = $("btw").getBoundingClientRect();
  $("btw-box").style.inset = `${r.bottom + 4}px auto auto ${Math.max(8, Math.min(r.left, innerWidth - 368))}px`;
};
$("btw-form").onsubmit = (e) => {
  e.preventDefault();
  const t = current;
  const input = $<HTMLInputElement>("btw-text");
  const q = input.value.trim();
  if (!q || !t?.ready || (t.state !== "idle" && t.state !== "busy")) return;
  command(t, `/btw ${q}`);
  input.value = "";
  $("btw-box").hidePopover();
  t.term.focus();
};
$("memory").onclick = () => {
  const r = $("memory").getBoundingClientRect();
  $("context-box").style.inset = `${r.bottom + 4}px auto auto ${Math.max(8, Math.min(r.left, innerWidth - 348))}px`;
};
/** Compactar o limpiar: solo con la sesión libre. */
function contextOrder(order: string) {
  if (!current?.ready || current.shell || current.state !== "idle") return;
  command(current, order);
  $("context-box").hidePopover();
  current.term.focus();
}
$("compact-form").onsubmit = (e) => {
  e.preventDefault();
  const input = $<HTMLInputElement>("compact-text");
  contextOrder(`/compact ${input.value.trim()}`.trim());
  input.value = "";
};
$("context-clear").onclick = () => contextOrder("/clear");
$("mcp").onclick = () => openClaude();
$("remote").onclick = () => {
  if (!current?.ready || current.state !== "idle") return;
  void invoke("term_write", { key: current.key, data: "/remote-control\r" }).catch(toast);
  current.term.focus();
};
$("prefs").onclick = () => void openSettings().catch(toast);
$("new").onclick = () => void newSession();
let searchTimer = 0;
let searchSeq = 0;
$("search").oninput = () => {
  clearTimeout(searchTimer);
  const query = $<HTMLInputElement>("search").value.trim();
  const seq = ++searchSeq;
  hits = new Map();
  searching = query.length >= 3;
  render();
  if (!searching) return;
  searchTimer = window.setTimeout(async () => {
    const found = await invoke<{ id: string; snippet: string }[]>("search", { query }).catch(() => []);
    if (seq !== searchSeq) return;
    hits = new Map(found.map((h) => [h.id, h.snippet]));
    searching = false;
    render();
  }, 400);
};
$("search").onkeydown = (e) => {
  if (e.key === "Escape") {
    $<HTMLInputElement>("search").value = "";
    $("search").dispatchEvent(new Event("input"));
    current?.term.focus();
  }
  if (e.key === "Enter") $("list").querySelector<HTMLElement>(".item .main")?.click();
};
$("close").onclick = () => current && void closeTab(current);
$("restart").onclick = () => {
  const t = current;
  if (!t) return;
  if (!t.shell) {
    const known = sessions.some((s) => s.id === t.id);
    return void openTab(t, known, false, !known && t.fork ? { fork: t.fork } : {});
  }
  dispose(t);
  void openShell(t.cwd);
};

$("grip").onpointerdown = (e) => {
  $("grip").setPointerCapture(e.pointerId);
  $("grip").onpointermove = (m) => setSide(m.clientX);
  $("grip").onpointerup = () => { $("grip").onpointermove = null; };
};
function setSide(px: number) {
  const w = Math.min(520, Math.max(200, px));
  document.documentElement.style.setProperty("--side-w", `${w}px`);
  localStorage.setItem("side", String(w));
}
setSide(Number(localStorage.getItem("side")) || 280);

let fitFrame = 0;
new ResizeObserver(() => {
  cancelAnimationFrame(fitFrame);
  fitFrame = requestAnimationFrame(fitShown);
}).observe($("terms"));

void listen<string>("goto", ({ payload: key }) => {
  const t = tabs.find((t) => t.key === key);
  if (t) select(t);
});

void listen<[string, number]>("term-exit", ({ payload: [key, code] }) => {
  const t = tabs.find((t) => t.key === key);
  if (!t) return;
  // Al salir del intérprete con «exit», su terminal sobra.
  if (t.shell && !code) return dispose(t);
  t.state = "ended";
  const ended = t.shell ? tr("El terminal ha terminado (código {code}).", { code })
    : code ? tr("Claude Code ha terminado (código {code}).", { code }) : tr("Claude Code ha terminado.");
  t.term.write(`\r\n\x1b[?25l\x1b[2m${ended}\x1b[0m\r\n`);
  render();
});

/** Antes de cerrar del todo: se pierde el trabajo en marcha. */
async function confirmQuit() {
  const n = tabs.filter((t) => t.ready && t.state === "busy").length;
  const busy = n ? (n === 1 ? tr("Hay 1 sesión trabajando y se detendrá. ") : tr("Hay {n} sesiones trabajando y se detendrán. ", { n })) : "";
  const servers = await askServers(tabs, tr("Cerrar Telar"), busy);
  if (!servers) return false;
  if (servers.stop) await stopServers(servers.owners);
  return !n || servers.owners.length > 0 || ask(
    (n === 1 ? tr("Hay 1 sesión trabajando. ") : tr("Hay {n} sesiones trabajando. ", { n })) + tr("Si cierras Telar, se detendrá el trabajo; podrás reanudarlo después."),
    { title: tr("Cerrar Telar"), kind: "warning", okLabel: tr("Cerrar"), cancelLabel: tr("Cancelar") },
  );
}

void win.onCloseRequested(async (e) => {
  if (settings.closeToTray) {
    e.preventDefault();
    await win.hide();
  } else if (!(await confirmQuit())) e.preventDefault();
});

void listen("tray-quit", async () => {
  // La confirmación necesita la ventana a la vista.
  await win.show();
  await win.setFocus();
  if (await confirmQuit()) await win.destroy();
});

// ---------- arrastrar archivos ----------

/** Entre comillas si hace falta: Claude Code reconoce así las rutas con espacios. */
const quote = (p: string) => (/[\s'&()]/.test(p) ? `"${p}"` : p);

/** Terminal visible bajo el puntero (la posición llega en píxeles físicos). */
function tabAt({ x, y }: { x: number; y: number }) {
  const [px, py] = [x / devicePixelRatio, y / devicePixelRatio];
  return shown.find((t) => {
    const r = t.el.getBoundingClientRect();
    return px >= r.left && px < r.right && py >= r.top && py < r.bottom;
  }) ?? current;
}

let dragged = 0;
void getCurrentWebview().onDragDropEvent(({ payload: e }) => {
  const drop = $("drop");
  if (e.type === "leave") {
    drop.hidden = true;
    return;
  }
  const target = tabAt(e.position);
  const usable = !board && !!target && target.state !== "ended";
  if (e.type === "drop") {
    drop.hidden = true;
    if (!usable || !e.paths.length) return;
    // Pegar, no teclear: así Claude Code convierte las imágenes en adjuntos.
    target.term.paste(`${e.paths.map(quote).join(" ")} `);
    void win.setFocus();
    target.term.focus();
    return;
  }
  if (e.type === "enter") dragged = e.paths.length;
  drop.textContent = usable
    ? tr("Soltar en «{title}»", { title: target.title }) + (dragged > 1 ? tr(" ({n} archivos)", { n: dragged }) : "")
    : board ? tr("Vuelve al terminal para soltar archivos") : tr("Abre una sesión para soltar archivos");
  const base = drop.offsetParent?.getBoundingClientRect() ?? document.querySelector("main")!.getBoundingClientRect();
  const r = (target?.el ?? $("empty")).getBoundingClientRect();
  Object.assign(drop.style, {
    left: `${r.left - base.left + 4}px`, top: `${r.top - base.top + 4}px`,
    width: `${r.width - 8}px`, height: `${r.height - 8}px`,
  });
  drop.hidden = false;
});

initPanel({
  el, iconButton, toast,
  send(id, text) {
    const t = tabs.find((t) => t.id === id);
    // Con un permiso o un menú delante, el texto lo contestaría sin querer.
    if (!t?.ready || (t.state !== "idle" && t.state !== "busy")) {
      toast(tr("Abre la sesión y contesta lo que tenga pendiente antes de enviar los comentarios."));
      return false;
    }
    t.term.paste(text);
    setTimeout(() => void invoke("term_write", { key: t.key, data: "\r" }).catch(toast), 200);
    return true;
  },
});
initSpend({ el, toast, root, folder });
initTimeline({
  el, toast, root, folder,
  name: (id) => names[id],
  open(id) {
    const tab = tabs.find((t) => t.id === id);
    const session = tab ?? sessions.find((s) => s.id === id);
    if (session) void openTab(session, true).catch(toast);
    else toast(tr("No se encuentra esa sesión en la lista."));
  },
});
initUpdate({ toast, announce, confirm: confirmUpdate });
for (const a of document.querySelectorAll<HTMLElement>("[data-url]")) a.onclick = (e) => { e.preventDefault(); void openUrl(a.dataset.url!).catch(toast); };
// Al rato de arrancar, para no competir con la reapertura de sesiones, y luego cada seis horas.
setTimeout(() => every(6 * 3_600_000, async () => { if (settings.autoUpdate) await checkUpdate(); }), 15_000);
initMcp({ el, toast });
initClaude({
  el,
  init: (cwd) => void openTab({ id: crypto.randomUUID(), cwd, title: tr("Sesión nueva") }, false, false, { init: true }),
});
/** Deja un texto escrito en la sesión abierta, sin enviarlo. */
function paste(text: string) {
  // Con un permiso o un menú delante, lo contestaría.
  if (!current?.ready || current.shell || (current.state !== "idle" && current.state !== "busy")) {
    toast(tr("Abre la sesión y contesta lo que tenga pendiente antes de escribir en ella."));
    return false;
  }
  current.term.paste(text);
  current.term.focus();
  return true;
}
initFind({ el, paste });
initPrompts({ el, paste });
initUsage(announce);
initLater({
  announce,
  redraw: () => render(),
  /** Pide que siga si la sesión está abierta y libre; si no, se reintenta. */
  resume(id) {
    const t = tabs.find((t) => t.id === id);
    if (!t?.ready || t.state !== "idle") return false;
    keepGoing(t);
    return t.title;
  },
});
let shortcut: string | undefined;
function applySystem() {
  void invoke("system_apply", { closeToTray: settings.closeToTray, keepAwake: settings.keepAwake, minBattery: Number(settings.minBattery) }).catch(toast);
  // Solo al cambiar: registrarlo de nuevo repetiría el aviso si está ocupado.
  if (settings.shortcut === shortcut) return;
  shortcut = settings.shortcut;
  void invoke("set_shortcut", { shortcut }).catch(toast);
}
void invoke("set_language", { lang: LANG }).catch(console.error);
initSettings(() => {
  applySystem();
  for (const t of tabs) {
    t.term.options = termOptions();
    // Las ligaduras no son una opción de xterm: hay que repintar para que se noten.
    t.term.refresh(0, t.term.rows - 1);
  }
  fitShown();
  render();
});
render();
void invoke("system_ready", { closeToTray: settings.closeToTray }).catch(toast);
// Las sesiones se reabren cuando ya se sabe cuáles existen.
void refresh().then(restore, (e) => { restored = true; toast(e); }).finally(() => {
  every(4000, whileOnScreen(refresh));
  every(3_600_000, purgeArchived);
});
every(1000, checkScreen);
every(15_000, closeIdle);
every(() => (onScreen ? 8000 : 60_000), async () => { if (onScreen) await refreshGit(); });
every(() => (onScreen ? 5000 : 30_000), refreshServers);
every(() => (connected && !failures ? 15_000 : 5000), checkNetwork);
const used = !!saved || localStorage.getItem("settings") !== null;
void getVersion().then((v) => {
  $("version").textContent = `v${v}`;
  showNews(v, used);
});
// El estado se sigue siempre, para los avisos y la bandeja; a ciegas, más despacio.
every(() => (onScreen ? 1000 : 3000), refreshLive);
every(5000, whileOnScreen(() => refreshUsage()));
every(2000, whileOnScreen(updatePanel));
every(() => (onScreen ? 2000 : 10_000), async () => { if (inTaskbar) await refreshPlans(); });
