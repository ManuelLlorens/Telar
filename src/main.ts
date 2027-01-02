import { Channel, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getVersion } from "@tauri-apps/api/app";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow, ProgressBarStatus, UserAttentionType } from "@tauri-apps/api/window";
import { ask, message } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import { FitAddon } from "@xterm/addon-fit";
import { } from "@xterm/addon-web-links";
import { WebglAddon } from "@xterm/addon-webgl";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { LANG, tr, translateDom } from "./i18n";
import { OS } from "./platform";
import { checkUpdate, initUpdate } from "./update";
import { showNews } from "./news";
import { watchProgress } from "./progress";
import { engines, forgetStacks, type Order, runnable, scan, type Stack, stacksOf } from "./project";
import { initUsage, refreshUsage } from "./usage";
import { drawLater, initLater } from "./later";
import { initPrompts } from "./prompts";
import { type Detail, initPanel, loadDetail, progress, refreshPanel, showOutput } from "./panel";
import { initClaude, openClaude } from "./claude";
import { initMcp } from "./mcp";
import { initFind, openFind } from "./find";
import { attachRail, type Rail } from "./rail";
import { attachReader, readers, type Reader } from "./reader";
import { type Ask, answerBox, loadMenu } from "./ask";
import { askName, askNewSession, type NewOptions } from "./dialogs";
import { initSpend } from "./spend";
import { initTimeline } from "./timeline";
import { cancelShutdown, initShutdown } from "./shutdown";
import { claudeTheme, initSettings, lightTerminal, on, openSettings, saving, setOnBattery, settings, termOptions, update } from "./settings";
import { $, folder, root, groupKey, modelName, toast, el, ICONS, icon, iconButton, WORKTREE } from "./ui";
import { makeTerm } from "./terminal";
import { isBusy, running, contextOf, EFFORTS, usingChrome, chips, gitChip, refreshGit, commandCount, refreshPlans, renderBoard } from "./board";
import { collect, deliver, isWorker, toggleCoordinator } from "./team";
import { leaveArchive, leaveArchiveView, toggleArchived, openFolder, fillCleanMenu, purgeArchived, activeGroups, unfoldOnly, openGroups, renderList } from "./sidebar";

export interface Session { id: string; cwd: string; title: string; model: string | null; modified: number; context: number | null; failed: boolean; recap: string | null; last: string | null; question: string | null; mode: string | null; effort: string | null; fast: boolean; chrome: boolean; limited: boolean }
export interface Live { pid: number; sessionId: string; cwd: string; name: string | null; status: string }
export type State = "busy" | "idle" | "wait" | "ended";
export interface Tab {
  key: string; id: string; cwd: string; title: string; model: string | null; context?: number | null; failed?: boolean; pid: number;
  /** Un terminal del sistema en la carpeta del proyecto, no una sesión de Claude. */
  shell?: boolean;
  /** Sesión de la que se bifurcó, por si hay que reabrirla antes de que tenga transcripción. */
  fork?: string;
  /** Hay que pedirle que continúe en cuanto esté libre: la actualización la cortó. */
  resumeUntil?: number;
  /** Última vez que escribió algo un terminal del sistema. */
  output?: number;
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
  /** Desde cuándo espera un mensaje tuyo a que Claude lo recoja. */
  queued?: number;
  /** Mensaje en cola al que ya se le ha pedido que se envíe. */
  hurried?: number;
  /** Puertos web que escuchan sus procesos. */
  ports?: number[];
  mascot: string;
  /** Aspecto de claude-skins que tiene puesto, si se abrió con él. */
  skin?: string;
  state: State; ready: boolean; unread: boolean; term: Terminal; fit: FitAddon; rail?: Rail; reader?: Reader; head: HTMLElement; el: HTMLElement; gl?: WebglAddon;
}

export const win = getCurrentWindow();

export let sessions: Session[] = [];
export let live: Live[] = [];
export let loaded = false;
export const tabs: Tab[] = [];
/** El terminal con el foco; siempre es uno de los visibles. */
export let current: Tab | undefined;
export let shown: Tab[] = [];
export const MAX_SHOWN = 6;
export const QUEUE_PATIENCE = 2500;
export const expanded = new Set<string>();
export const unfolded = new Set<string>();
/** Vista que sustituye a los terminales por los planes de las sesiones activas. */
export let board = false;
export const plans = new Map<string, Detail>();
export const itemRank = new Map<string, number>();
export const groupRank = new Map<string, number>();

// ---------- utilidades ----------

/** Nombres puestos en Telar; la transcripción de Claude no se toca. */
export const names: Record<string, string> = JSON.parse(localStorage.getItem("names") ?? "{}");
/** Sesiones cuya conversación contiene lo buscado, con el fragmento. */
export let hits = new Map<string, string>();
export let searching = false;

/** Ventanas de compactación fijadas en los ajustes de Claude Code. */
export let windows: { all: number | null; models: Record<string, number> } = { all: null, models: {} };

/** Qué parte de la ventana de contexto ocupa la sesión, como lo calcula Claude Code. */
export function memory(t: { context?: number | null; model?: string | null }) {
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

export function drawMemory() {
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

export const toState = (s: string): State => (s === "busy" ? "busy" : s === "idle" || s === "shell" ? "idle" : "wait");
export const LABEL: Record<State, string> = { busy: tr("trabajando"), idle: tr("lista"), wait: tr("te espera"), ended: tr("cerrada") };

// ---------- terminales ----------

/** Cómo se pidió ver cada sesión, para repetirlo al reanudarla. */
export const views: Record<string, Pick<NewOptions, "fullscreen" | "focus" | "effort">> = JSON.parse(localStorage.getItem("views") ?? "{}");

export async function openTab(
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
  leaveArchive(s.id);

  if (chosen.fullscreen || chosen.focus || chosen.effort) {
    views[s.id] = { fullscreen: chosen.fullscreen, focus: chosen.focus, effort: chosen.effort };
    localStorage.setItem("views", JSON.stringify(views));
  }
  // Al reanudar vale el último nivel usado, que puede haberse cambiado desde que se creó.
  const view = { ...views[s.id] };
  if (view.effort) view.effort = sessions.find((x) => x.id === s.id)?.effort ?? view.effort;
  const key = crypto.randomUUID();
  const { term, fit, head, pane, body } = makeTerm(key);
  const tab: Tab = { fork: chosen.fork, failed: sessions.find((x) => x.id === s.id)?.failed, question: sessions.find((x) => x.id === s.id)?.question, key, id: s.id, cwd: s.cwd, title: s.title, model: s.model ?? null, pid: 0, used: Date.now(), since: Date.now(), state: "busy", mascot: on("mascot") ? settings.mascot : "", skin: on("look") && settings.skins ? settings.skinSent : undefined, ready: false, unread: false, term, fit, head, el: pane };
  pane.addEventListener("focusin", () => { if (current !== tab) { current = tab; layout(); } });
  head.append(el("span", "t"), el("span", "model"), iconButton("X", tr("Quitar de la vista (sigue abierto)"), () => hide(tab)));
  tabs.push(tab);
  tab.reader = attachReader(body, () => tab.id, () => term.focus(), s.cwd, (text) => {
    // Con un permiso o un menú delante, el texto lo contestaría sin querer.
    if (!tab.ready || (tab.state !== "idle" && tab.state !== "busy")) {
      toast(tr("Abre la sesión y contesta lo que tenga pendiente antes de escribir en ella."));
      return false;
    }
    command(tab, text);
    return true;
  });
  tab.rail = attachRail(
    body, term, () => tab.id, (data) => invoke("term_write", { key, data }),
    () => toast(tr("Ese punto ya no está en el historial del terminal.")),
    (mark) => tab.reader!.go(mark),
  );
  select(tab, beside);
  void tab.rail.load().catch(console.error);
  if (on("reader") && readers.has(s.id)) tab.reader.show(true);
  void refreshPlans([s.id]).catch(console.error);

  const output = new Channel<ArrayBuffer>();
  output.onmessage = (d) => term.write(new Uint8Array(d));
  try {
    tab.pid = await invoke<number>("term_open", {
      key, sessionId: s.id, resume, cwd: s.cwd,
      options: { plan: settings.plan, remote: on("remote") && settings.remoteControl, phonePush: on("remote") && settings.phonePush, mascot: on("mascot") ? settings.mascot : "", skins: on("look") && settings.skins, chat: on("look") && settings.chat, light: lightTerminal(), claudeTheme: claudeTheme(), ...view, ...chosen, worker: isWorker(s.cwd, s.id, chosen.worktree !== undefined) }, cols: term.cols, rows: term.rows, output,
    });
    // Un id recién creado nunca es ya la coordinadora: alternar la nombra.
    if (chosen.coordinator) { toggleCoordinator(s.cwd, s.id); render(); }
    // El tamaño pudo cambiar mientras arrancaba el proceso.
    void invoke("term_resize", { key, cols: term.cols, rows: term.rows });
  } catch (e) {
    dispose(tab);
    toast(e);
  }
}

/** Un terminal del sistema en la carpeta: se ve y se reparte como el de una sesión. */
/** `job`: una orden del proyecto, que se escribe en cuanto el intérprete responde. */
export async function openShell(cwd: string, beside = false, id = `shell:${crypto.randomUUID()}`, job?: { name: string; line: string; path: string }) {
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
    tab.output = Date.now();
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
export function drawStacks(cwd: string) {
  const found = stacksOf(cwd, () => { if (current?.cwd === cwd) drawStacks(cwd); });
  $("engine").textContent = engines(found);
  $("run").hidden = !runnable(found);
}

/** Las órdenes del proyecto, junto al botón que las pide. Cada una abre su terminal. */
export async function runMenu(cwd: string, anchor: HTMLElement, beside: boolean) {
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
export function select(tab?: Tab, beside = false) {
  beside &&= on("split");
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

export function hide(tab: Tab) {
  shown = shown.filter((t) => t !== tab);
  if (current === tab) current = shown.at(-1);
  select(current);
}

/** Alterna entre ver todos los terminales abiertos y ver solo el actual. */
export function toggleSplit() {
  if (!current) return;
  shown = shown.length > 1 ? [current] : [current, ...tabs.filter((t) => t !== current)].slice(0, MAX_SHOWN)
    .sort((a, b) => tabs.indexOf(a) - tabs.indexOf(b));
  select(current);
}

export function fitShown() {
  if (board) return;
  for (const t of shown) t.fit.fit();
}

export let statusOpen = localStorage.getItem("status") !== "0";

/** La sesión sola en toda la pantalla: sin el lateral ni las demás. */
export let full = false;

export function toggleFull(on = !full) {
  if (on === full || (on && !current)) return;
  full = on;
  document.body.classList.toggle("full", full);
  $("full").replaceChildren(icon(full ? "Minimize" : "Maximize"), tr("Pantalla completa"));
  $("full").setAttribute("aria-pressed", String(full));
  void win.setFullscreen(full).catch(toast);
  layout();
}

export function layout() {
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

export const updatePanel = () => refreshPanel(current?.shell ? undefined : current, (d) => contextOf(current!.id, d)).catch(console.error);
export let panelOpen = localStorage.getItem("panel") !== "0";

export function togglePanel() {
  panelOpen = !panelOpen;
  localStorage.setItem("panel", panelOpen ? "1" : "0");
  render();
  void updatePanel();
}

export function dispose(tab: Tab) {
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
export async function askServers(open: Tab[], title: string, note: string) {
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
export async function confirmUpdate() {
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

export const stopServers = (owners: Tab[]) => Promise.all(owners.map((t) => invoke("stop_servers", { pid: t.pid }).catch(toast)));

export async function closeTab(tab: Tab) {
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

export async function newSession(cwd?: string) {
  const chosen = await askNewSession(cwd ?? (current && root(current.cwd)) ?? (sessions[0] && root(sessions[0].cwd)));
  if (chosen) await openTab({ id: crypto.randomUUID(), cwd: chosen.cwd, title: tr("Sesión nueva") }, false, false, chosen.options);
}

/** Una sesión nueva que parte de la conversación de otra, vista igual que ella. */
export const fork = (s: { id: string; cwd: string; title: string }) =>
  openTab({ id: crypto.randomUUID(), cwd: s.cwd, title: tr("Bifurcación de {title}", { title: s.title }) }, false, false, { ...views[s.id], fork: s.id });

export async function rename(id: string, title: string) {
  const name = await askName(title);
  if (name === undefined) return;
  if (name) names[id] = name;
  else delete names[id];
  localStorage.setItem("names", JSON.stringify(names));
  await refresh();
}

// ---------- planes ----------

/** El terminal vuelve a la vista. */
export function leaveBoard() {
  board = false;
}

export function toggleBoard() {
  board = !board;
  // Si el terminal conservara el foco, se escribiría en él sin verlo.
  if (board) (document.activeElement as HTMLElement | null)?.blur();
  layout();
  if (board) void refreshPlans().then(refreshGit).catch(console.error);
  else current?.term.focus();
}

export function render() {
  if (current) {
    $("title").textContent = current.title;
    $("title").classList.toggle("shell", !!current.shell);
    for (const id of ["btw", "prompts", "find", "reader", "rewind", "effort", "remote", "map", "details"]) $(id).hidden = !!current.shell;
    $("cwd").textContent = current.cwd;
    drawStacks(current.cwd);
    const effort = sessions.find((s) => s.id === current!.id)?.effort;
    $("model").textContent = current.shell ? "" : [modelName(current.model), effort && (EFFORTS[effort as keyof typeof EFFORTS] ?? effort)].filter(Boolean).join(" · ");
    drawMemory();
    drawLater(current.shell ? undefined : { id: current.id, limited: !!sessions.find((s) => s.id === current!.id)?.limited });
    // Solo tiene sentido mientras trabaja: después, la cola se entrega sola.
    // Lo normal es que se entregue en un par de segundos: antes de eso el botón solo parpadearía.
    $("queued").hidden = board || current.state !== "busy" || !current.queued || current.hurried === current.queued || Date.now() - current.queued < QUEUE_PATIENCE;
    $("continue").hidden = !(current.failed && current.ready && current.state === "idle");
    $("restart").hidden = current.state !== "ended";
    $("reader").setAttribute("aria-pressed", String(!!current.reader?.open));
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
      t.reader?.status(t.state);
      t.head.children[0].textContent = t.title;
      const m = memory(t);
      t.head.children[1].textContent = [modelName(t.model), m && `${m.pct} %`, t.shell && t.progress != null && `${t.progress} %`].filter(Boolean).join(" · ");
      (t.head.children[1] as HTMLElement).title = m?.detail ?? "";
    }
  }
  $("panel").hidden = !current || !panelOpen || board || !!current.shell || !on("details");
  renderBoard();
  renderAsk();
  $("details").setAttribute("aria-pressed", String(panelOpen));
  $("map").setAttribute("aria-pressed", String(settings.rail));
  renderList();
  saveOpen();
  trayState();
  taskbarProgress();
}

// ---------- sincronización ----------

/** El orden se fija al arrancar; lo nuevo entra arriba y nada más cambia de sitio. */
export function rank(ranks: Map<string, number>, keys: string[]) {
  if (!ranks.size) return keys.forEach((k) => ranks.has(k) || ranks.set(k, ranks.size));
  let top = Math.min(...ranks.values());
  for (const k of keys.reverse()) if (!ranks.has(k)) ranks.set(k, --top);
}

export async function refresh() {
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

/** Si ha terminado con un informe, lo deja para la coordinadora de su proyecto. */
async function handOver(t: Tab) {
  if (t.shell) return;
  // La carpeta de su transcripción: la de una sesión nueva en un worktree aún es la del proyecto.
  const known = sessions.find((s) => s.id === t.id);
  const cwd = [known?.cwd, live.find((l) => l.pid === t.pid)?.cwd].find((c) => c && WORKTREE.test(c)) ?? t.cwd;
  if (!(await collect(t.id, cwd, names[t.id] ?? known?.title ?? t.title).catch((e) => (console.error(e), false)))) return;
  deliverReports();
  render();
}

/** Una entrega en curso aún no ha pulsado Intro: otra encima la borraría. */
let deliveredAt = 0;

function deliverReports() {
  if (Date.now() - deliveredAt < 5000) return;
  const sent = deliver((id) => {
    const t = tabs.find((t) => t.id === id);
    return t?.ready && t.state === "idle" ? (text) => { deliveredAt = Date.now(); command(t, text); } : undefined;
  });
  if (sent) render();
}

export async function refreshLive() {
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
    // También al reabrirla: pudo terminar con Telar cerrado.
    if (ends || (!t.ready && next === "idle")) setTimeout(() => void handOver(t), 1500);
    t.ready = true;
    t.state = next;
    if (waits || ends) notify(t);
    if (t.resumeUntil && next === "idle") {
      if (Date.now() < t.resumeUntil) setTimeout(() => keepGoing(t), 1500);
      t.resumeUntil = undefined;
    }
  }
  setupMods();
  deliverReports();
  if (current && !current.shell && current.state === "busy") {
    const at = await invoke<string | null>("queued_since", { id: current.id });
    current.queued = at ? Date.parse(at) : undefined;
  }
  await Promise.all(tabs.map(async (t) => {
    const found = t.state === "wait" ? (await loadMenu(t.id))?.questions : undefined;
    t.menu = found?.length ? { kind: "menu", questions: found } : undefined;
  }));
  // Redibujar cada segundo sin que haya cambiado nada solo gasta.
  const sig = JSON.stringify([live, board, tabs.map((t) => [t.id, t.state, t.ready, t.menu, running(t.id).map((b) => b.id), !!t.queued && Date.now() - t.queued >= QUEUE_PATIENCE])]);
  if (sig === liveSig) return;
  liveSig = sig;
  render();
}
export let liveSig = "";

/** Con las transcripciones vigiladas solo se relee lo que cambia. */
export let watching = false;
export const changed = new Set<string>();
export let changeTimer = 0;
export let readAt = 0;

/** Junta los avisos: una sesión que trabaja escribe sin parar. */
export function transcriptsChanged(ids: string[]) {
  for (const id of ids) changed.add(id);
  changeTimer ||= window.setTimeout(readChanges, Math.max(0, readAt + (saving() ? 12_000 : 4000) - Date.now()));
}

export async function readChanges() {
  changeTimer = 0;
  readAt = Date.now();
  const ids = [...changed];
  changed.clear();
  if (onScreen) await refresh().catch(console.error);
  for (const t of tabs) {
    if (!ids.includes(t.id)) continue;
    void t.rail?.load().catch(console.error);
    void t.reader?.load().catch(console.error);
  }
  if (onScreen && current && ids.includes(current.id)) await updatePanel();
  if (inTaskbar) await refreshPlans(ids).catch(console.error);
}

/** Algo avanza sin escribir en la transcripción: el porcentaje de una orden en segundo plano. */
export const moving = (t: Tab) => isBusy(t.state) || running(t.id).length > 0;

/** Lo que se puede contestar ahora mismo en un terminal. */
export function pending(t: Tab | undefined): Ask | undefined {
  if (!t?.ready || !on("ask")) return;
  if (t.state === "wait") return t.menu;
  if (t.state === "idle" && t.question && t.question !== t.dismissed) return { kind: "text", question: t.question };
}

export const openServer = (port: number) => void openUrl(`http://localhost:${port}`).catch(toast);

/** Con un servidor, su botón; con varios, uno solo que los despliega para no desbordar la barra. */
export function serverButtons(ports: number[]) {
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

export let serverSig = "";
export function drawServers(t: Tab) {
  const ports = t.state === "ended" ? [] : t.ports ?? [];
  const sig = `${t.key} ${ports}`;
  if (sig === serverSig) return;
  serverSig = sig;
  $("servers").replaceChildren(...serverButtons(ports));
}

export async function refreshServers() {
  const open = tabs.filter((t) => t.pid && t.state !== "ended");
  if (!open.length || !on("servers")) return;
  const found = await invoke<Record<number, number[]>>("servers", { pids: open.map((t) => t.pid) });
  const changed = open.some((t) => String(t.ports) !== String(found[t.pid]));
  for (const t of open) t.ports = found[t.pid];
  if (changed) render();
}

export function answers(t: Tab, ask: Ask, typing: boolean) {
  const done = () => {
    if (ask.kind === "text") t.dismissed = ask.question;
    else t.menu = undefined;
    render();
  };
  return answerBox({ key: t.key, paste: (text) => t.term.paste(text), done, fail: (e) => { toast(e); render(); } }, ask, typing);
}

export let askSig = "";
export function renderAsk() {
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

export function notify(t: Tab) {
  const focused = document.hasFocus();
  if (shown.includes(t) && focused && !board) return;
  t.unread = true;
  if (!on("notify")) return;
  if (!focused) void win.requestUserAttention(UserAttentionType.Informational);
  if (settings.notify) {
    const body = t.state === "wait" ? tr("Te está esperando.") : tr("Ha terminado.");
    void invoke("notify", { key: t.key, title: t.title, body }).catch(console.error);
  }
}

// ---------- bandeja y sesiones abiertas ----------

export let traySig = "[[],0]";
export function trayState() {
  const waiting = tabs.filter((t) => t.state === "wait" || t.unread).map((t) => ({ key: t.key, title: t.title }));
  const running = tabs.filter((t) => t.ready && t.state === "busy").length;
  const sig = JSON.stringify([waiting, running]);
  if (sig === traySig) return;
  traySig = sig;
  void invoke("tray_state", { waiting, running }).catch(console.error);
}

export let progressSig = "";
/** Avance conjunto de los planes y las órdenes en marcha; en amarillo si alguno te espera. */
export function taskbarProgress() {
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

export interface Saved { tabs: { id: string; cwd: string; shell?: boolean }[]; shown: string[]; current?: string }
/** Lo que había abierto la última vez; se lee antes de que nada lo sobrescriba. */
export const saved: Saved | null = JSON.parse(localStorage.getItem("open") ?? "null");
export let restored = false;

export function saveOpen() {
  if (!restored) return;
  localStorage.setItem("open", JSON.stringify({
    tabs: tabs.map((t) => ({ id: t.id, cwd: t.cwd, shell: t.shell })), shown: shown.map((t) => t.id), current: current?.id,
  } satisfies Saved));
}

/** Lo que se apuntó al actualizar; solo vale si de verdad ha arrancado otra versión. */
export async function toResume() {
  const note: { from: string; ids: string[] } | null = JSON.parse(localStorage.getItem("resume") ?? "null");
  localStorage.removeItem("resume");
  return note && note.from !== (await getVersion()) ? note.ids : [];
}

export async function restore() {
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
  void refreshPlans().catch(console.error);
}

/** Cierra los terminales parados que llevan demasiado sin usarse; la sesión sigue en la lista. */
export async function closeIdle() {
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

export let connected = true;
export let failures = 0;
export let lostAt = 0;

export function announce(body: string) {
  toast(body);
  if (on("notify") && settings.notify) void invoke("notify", { key: "", title: "Telar", body }).catch(console.error);
}

/** Con terminales abiertos, vigila la conexión; dos fallos seguidos para no avisar por un parpadeo. */
export async function checkNetwork() {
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
export function every(ms: number | (() => number), fn: () => Promise<void>) {
  const run = () => fn().catch(console.error).finally(() => setTimeout(run, typeof ms === "number" ? ms : ms()));
  void run();
}

/** Cada cuánto repetir algo: lo normal o, ahorrando batería, más despacio. */
export const pace = (normal: () => number, slow: number) => () => (saving() ? Math.max(slow, normal()) : normal());

/** Si la ventana está oculta o minimizada no hay nada que pintar: se ahorra batería. */
export let onScreen = true;
/** Minimizada no se pinta, pero su botón de la barra de tareas sigue a la vista. */
export let inTaskbar = true;
export async function checkScreen() {
  inTaskbar = await win.isVisible();
  onScreen = inTaskbar && !(await win.isMinimized());
}
export const whileOnScreen = (fn: () => Promise<void>) => async () => { if (onScreen) await fn(); };

// ---------- eventos ----------

export function isShortcut(e: KeyboardEvent) {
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
  else if ((k === "d" && !on("split")) || (k === "e" && !on("details")) || (k === "p" && !on("plans")) || (k === "f11" && !on("full")) || (k === "f" && !on("search"))) return;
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
$("archived").onclick = toggleArchived;
$("details").onclick = togglePanel;
$("map").onclick = () => { update({ rail: !settings.rail }); current?.term.focus(); };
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
export function keepGoing(t: Tab) {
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
  current.hurried = current.queued;
  $("queued").hidden = true;
  current.term.focus();
};
$("reader").onclick = () => {
  if (!current?.reader) return;
  current.reader.show(!current.reader.open, true);
  render();
};
$("find").onclick = () => { if (current) openFind(current.id, current.title); };
$("rewind").onclick = () => {
  if (current?.state !== "idle") return;
  void invoke("term_write", { key: current.key, data: "/rewind\r" }).catch(toast);
  current.term.focus();
};
export let shellsSig = "";
/** Botón de la barra con lo que la sesión tiene ejecutándose. */
export function renderShells(id: string) {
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
export function command(t: Tab, text: string) {
  // Ctrl+E y Ctrl+U apartan lo que hubiera a medio escribir (Ctrl+Y lo recupera).
  void invoke("term_write", { key: t.key, data: "\x05\x15" }).then(() => {
    t.term.paste(text);
    setTimeout(() => void invoke("term_write", { key: t.key, data: "\r" }).catch(toast), 600);
  }).catch(toast);
}

/** Órdenes pendientes para los mods, de una en una y solo en terminales libres. */
export function setupMods() {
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
export function contextOrder(order: string) {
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
export let searchTimer = 0;
export let searchSeq = 0;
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
export function setSide(px: number) {
  const w = Math.min(520, Math.max(200, px));
  document.documentElement.style.setProperty("--side-w", `${w}px`);
  localStorage.setItem("side", String(w));
}
setSide(Number(localStorage.getItem("side")) || 280);

export let fitFrame = 0;
new ResizeObserver(() => {
  cancelAnimationFrame(fitFrame);
  fitFrame = requestAnimationFrame(fitShown);
}).observe($("terms"));

void listen<string[]>("transcripts", ({ payload }) => transcriptsChanged(payload));
void invoke<boolean>("watch_sessions").then((on) => { watching = on; }, console.error);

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
export async function confirmQuit() {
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
export const quote = (p: string) => (/[\s'&()]/.test(p) ? `"${p}"` : p);

/** Terminal visible bajo el puntero (la posición llega en píxeles físicos). */
export function tabAt({ x, y }: { x: number; y: number }) {
  const [px, py] = [x / devicePixelRatio, y / devicePixelRatio];
  return shown.find((t) => {
    const r = t.el.getBoundingClientRect();
    return px >= r.left && px < r.right && py >= r.top && py < r.bottom;
  }) ?? current;
}

export let dragged = 0;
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
initShutdown();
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
export function paste(text: string) {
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
export let shortcut: string | undefined;
export function applySystem() {
  void invoke("system_apply", { closeToTray: settings.closeToTray, keepAwake: settings.keepAwake, minBattery: Number(settings.minBattery) }).catch(toast);
  // Solo al cambiar: registrarlo de nuevo repetiría el aviso si está ocupado.
  if (settings.shortcut === shortcut) return;
  shortcut = settings.shortcut;
  void invoke("set_shortcut", { shortcut }).catch(toast);
}
export function styleTerms() {
  for (const t of tabs) {
    t.term.options = termOptions();
    // Las ligaduras no son una opción de xterm: hay que repintar para que se noten.
    t.term.refresh(0, t.term.rows - 1);
    void t.rail?.load().catch(console.error);
  }
}
export async function checkPower() {
  if (setOnBattery(await invoke<boolean>("battery_powered"))) styleTerms();
}
void invoke("set_language", { lang: LANG }).catch(console.error);
/** Al desactivar una función, se deja lo que estuviera haciendo. */
function applyFeatures() {
  if (!on("full") && full) toggleFull(false);
  if (!on("plans") && board) leaveBoard();
  if (!on("split") && shown.length > 1) shown = current ? [current] : [];
  if (!on("archive")) leaveArchiveView();
  if (!on("reader")) for (const t of tabs) if (t.reader?.open) t.reader.show(false);
  if (!on("shutdown")) cancelShutdown();
  const search = $<HTMLInputElement>("search");
  if (!on("search") && search.value) {
    search.value = "";
    search.dispatchEvent(new Event("input"));
  }
}
initSettings(() => {
  applyFeatures();
  applySystem();
  styleTerms();
  layout();
});
render();
void invoke("system_ready", { closeToTray: settings.closeToTray }).catch(toast);
// Las sesiones se reabren cuando ya se sabe cuáles existen.
void refresh().then(restore, (e) => { restored = true; toast(e); }).finally(() => {
  // Vigilando, solo de tarde en tarde, para las horas («hace 5 min») y lo que se escape.
  every(pace(() => (watching ? 60_000 : 4000), 12_000), whileOnScreen(refresh));
  every(3_600_000, purgeArchived);
});
every(1000, checkScreen);
every(15_000, closeIdle);
every(pace(() => (onScreen ? 8000 : 60_000), 30_000), async () => { if (onScreen) await refreshGit(); });
every(pace(() => (onScreen ? 5000 : 30_000), 20_000), refreshServers);
every(pace(() => (connected && !failures ? 15_000 : 5000), 30_000), checkNetwork);
every(30_000, checkPower);
export const used = !!saved || localStorage.getItem("settings") !== null;
void getVersion().then((v) => {
  $("version").textContent = `v${v}`;
  if (on("news")) showNews(v, used);
  else localStorage.setItem("version", v);
});
// El estado se sigue siempre, para los avisos y la bandeja; a ciegas, más despacio.
every(pace(() => (onScreen ? 1000 : 3000), 2000), refreshLive);
every(pace(() => 5000, 30_000), whileOnScreen(() => refreshUsage()));
every(pace(() => 2000, 5000), whileOnScreen(async () => { if (!watching || (current && moving(current))) await updatePanel(); }));
every(pace(() => (onScreen ? 2000 : 10_000), 6000), async () => { if (inTaskbar && (!watching || board || tabs.some(moving))) await refreshPlans(); });
