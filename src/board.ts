// La vista de planes y lo que dice en qué está cada sesión.
import { State, sessions, live, tabs, current, board, plans, memory, toState, openTab, select, layout, leaveBoard, render, pending, serverButtons, answers } from "./main";
import { $, folder, root, ago, modelName, el, icon, copyBranch } from "./ui";
import { invoke } from "@tauri-apps/api/core";
import { tr } from "./i18n";
import { contextParts, loadDetail, planSection, progress } from "./panel";
import type { Detail } from "./panel";

// ---------- planes ----------

export const isBusy = (state?: State) => state === "busy" || state === "wait";

export interface Active { id: string; title: string; cwd: string; state: State; failed?: boolean; open: () => void }

/** Trabajo en segundo plano del terminal de Telar; de sesiones abiertas fuera no se puede saber. */
export function running(id: string, d = plans.get(id)) {
  const t = tabs.find((t) => t.id === id && t.state !== "ended");
  // Las de primer plano, solo mientras trabaja y si tardan: las rápidas parpadearían.
  return t ? (d?.background ?? []).filter((b) => Date.parse(b.at) >= t.since && (!b.foreground || (t.state === "busy" && Date.now() - Date.parse(b.at) > 4000))) : [];
}

export function contextOf(id: string, d?: Detail) {
  const s = sessions.find((s) => s.id === id);
  return { id, recap: s?.recap, last: s?.last, running: running(id, d) };
}

export const MODES: Record<string, string> = {
  default: tr("Pide permiso"), acceptEdits: tr("Acepta ediciones"), plan: tr("Planificando"), auto: tr("Automático"),
  bypassPermissions: tr("Sin permisos"), dontAsk: tr("No pregunta"),
};
export const EFFORTS: Record<string, string> = { low: tr("bajo"), medium: tr("medio"), high: tr("alto"), xhigh: tr("muy alto"), max: tr("máximo") };

/** Los modos con los que respondió por última vez, como etiquetas. */
export function modes(id: string) {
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
export const usingChrome = (id: string) => modes(id).some((m) => m.kind === "chrome");
export const chips = (id: string) => modes(id).map((m) => el("span", `chip is-${m.kind}`, m.text));

export interface Git { branch: string; changed: number; conflicts: number; ahead: number | null; behind: number | null }
/** Por carpeta: varias sesiones pueden compartirla. */
export const gits = new Map<string, Git>();

export function gitChip(cwd: string) {
  const g = gits.get(cwd);
  if (!g) return undefined;
  const parts = [
    g.conflicts && tr("{n} en conflicto", { n: g.conflicts }),
    g.changed && tr("{n} sin guardar", { n: g.changed }),
    g.ahead && `↑${g.ahead}`,
    g.behind && `↓${g.behind}`,
  ].filter(Boolean);
  const chip = el("button", `chip git${g.conflicts ? " conflict" : ""}`) as HTMLButtonElement;
  chip.type = "button";
  // En la tarjeta, sin abrir la sesión.
  chip.onclick = (e) => { e.stopPropagation(); copyBranch(g.branch); };
  chip.append(icon("GitBranch"), [g.branch, ...parts].join(" · "));
  chip.title = [
    tr("Rama {branch}", { branch: g.branch }),
    g.changed ? tr("{n} archivos con cambios sin commit", { n: g.changed }) : tr("Sin cambios pendientes"),
    g.ahead === null ? tr("No sigue a ninguna rama remota") : tr("{ahead} commits por subir y {behind} por bajar (según la última consulta al remoto)", { ahead: g.ahead, behind: g.behind }),
    tr("Clic: copiar el nombre de la rama"),
  ].join("\n");
  return chip;
}

export async function refreshGit() {
  const folders = new Set(board ? activeSessions().map((a) => a.cwd) : current ? [current.cwd] : []);
  const before = JSON.stringify([...gits]);
  await Promise.all([...folders].map(async (path) => {
    const g = await invoke<Git | null>("git_status", { path });
    if (g) gits.set(path, g);
    else gits.delete(path);
  }));
  if (JSON.stringify([...gits]) !== before) render();
}

export const commandCount = (n: number) => (n === 1 ? tr("1 orden en marcha") : tr("{n} órdenes en marcha", { n }));
export const sessionCount = (n: number) => (n === 1 ? tr("1 sesión") : tr("{n} sesiones", { n }));

/** Qué hace o por qué está parada cada sesión de la vista de planes. */
/** Ha terminado el turno preguntando algo que aún no se ha contestado ni descartado. */
export function asking(id: string, state: State | undefined) {
  if (state !== "idle") return false;
  const t = tabs.find((t) => t.id === id);
  const question = t ? t.question : sessions.find((s) => s.id === id)?.question;
  return !!question && question !== t?.dismissed;
}
export const dotState = (id: string, state: State) => (asking(id, state) ? "wait" : state);

export function situation(a: Active) {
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
export function activeSessions(): Active[] {
  const mine: Active[] = tabs.filter((t) => !t.shell && t.state !== "ended")
    .map((t) => ({ id: t.id, title: t.title, cwd: t.cwd, state: t.state, failed: t.failed, open: () => select(t) }));
  const outside = sessions.filter((s) => !tabs.some((t) => t.id === s.id)).flatMap((s) => {
    const l = live.find((l) => l.sessionId === s.id);
    return l ? [{ id: s.id, title: s.title, cwd: s.cwd, state: toState(l.status), failed: s.failed, open: () => void openTab(s, true) }] : [];
  });
  return [...mine, ...outside];
}

export async function refreshPlans(only?: string[]) {
  let changed = false;
  await Promise.all(activeSessions().filter((a) => !only || only.includes(a.id)).map(async ({ id }) => {
    // Una sesión sin mensajes todavía no tiene transcripción.
    const d = await loadDetail(id).catch(() => null);
    if (JSON.stringify(d ?? undefined) === JSON.stringify(plans.get(id))) return;
    changed = true;
    if (d) plans.set(id, d);
    else plans.delete(id);
  }));
  if (changed) render();
}

export let boardSig = "";

/** Modelo y ocupación del contexto de una sesión, esté abierta aquí o en otra ventana. */
export function sessionFacts(id: string) {
  const s = tabs.find((t) => t.id === id) ?? sessions.find((s) => s.id === id);
  return { model: modelName(s?.model), memory: s ? memory(s) : undefined };
}

export function renderBoard() {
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
    head.onclick = () => { leaveBoard(); a.open(); layout(); };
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
