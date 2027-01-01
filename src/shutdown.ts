// «Apagar al terminar»: se pide para una vez, no se recuerda y se puede anular en todo momento.
import { invoke } from "@tauri-apps/api/core";
import { tr } from "./i18n";
import { asking } from "./board";
import { loadDetail } from "./panel";
import { live, refresh, sessions, type Tab, tabs, win } from "./main";
import { $, toast } from "./ui";
import { on } from "./settings";

/** Tiempo sin nada pendiente antes de dar por terminado: entre dos turnos hay pausas. */
const QUIET = 60_000;
/** Cuenta atrás a la vista para echarse atrás. */
const COUNTDOWN = 60_000;

let armed = false;
/** Cambia al activar o anular: una comprobación a medias ya no vale. */
let round = 0;
let quietSince = 0;
let deadline = 0;
let ticked = 0;
let timer = 0;

/** Qué le falta a un terminal para haber terminado; nada si ya está. */
async function pendingIn(t: Tab, busyShells: number[]) {
  if (t.state === "ended") return;
  if (t.shell) {
    // Una orden propia del intérprete no crea procesos: se nota en lo que escribe.
    const working = busyShells.includes(t.pid) || t.progress != null || Date.now() - (t.output ?? t.since) < QUIET;
    return working ? tr("trabajando") : undefined;
  }
  if (!t.ready) return tr("arrancando");
  if (t.state === "busy") return tr("trabajando");
  if (t.state === "wait" || asking(t.id, t.state)) return tr("te espera");
  const session = sessions.find((s) => s.id === t.id);
  if (t.failed || session?.limited) return tr("se cortó");
  if (t.resumeUntil || (on("later") && JSON.parse(localStorage.getItem("later") ?? "{}")[t.id])) return tr("continuará más tarde");
  // «shell»: libre, pero con algo en marcha por detrás.
  if (live.find((l) => l.pid === t.pid)?.status === "shell") return tr("con órdenes en marcha");
  if (await invoke<string | null>("queued_since", { id: t.id })) return tr("con un mensaje en cola");
  const detail = await loadDetail(t.id);
  if (detail?.background.some((b) => !b.foreground && Date.parse(b.at) >= t.since)) return tr("con órdenes en marcha");
}

async function pending() {
  // Con la ventana oculta la lista no se relee sola.
  await refresh();
  const shells = tabs.filter((t) => t.shell && t.state !== "ended").map((t) => t.pid);
  const busy = shells.length ? await invoke<number[]>("busy_shells", { pids: shells }) : [];
  const found = await Promise.all(tabs.map(async (t) => {
    const why = await pendingIn(t, busy);
    return why && `«${t.title}»: ${why}`;
  }));
  return found.filter((x): x is string => !!x);
}

function draw(note = "") {
  const button = $("off");
  button.setAttribute("aria-pressed", String(armed));
  button.lastChild!.textContent = armed ? tr("Anular el apagado") : tr("Apagar al terminar");
  $("off-note").hidden = !armed;
  $("off-note").textContent = note;
}

function stopCountdown() {
  deadline = 0;
  const dialog = $<HTMLDialogElement>("off-dialog");
  if (dialog.open) dialog.close("resume");
}

function set(on: boolean) {
  armed = on;
  round++;
  quietSince = 0;
  clearTimeout(timer);
  stopCountdown();
  draw(on ? tr("Comprobando los terminales…") : "");
  void invoke("set_shutting", { on }).catch(toast);
  if (on) void tick(round);
}

async function tick(mine: number) {
  let left: string[];
  try {
    left = await pending();
  } catch (e) {
    // Sin poder comprobarlo no se apaga.
    console.error(e);
    left = [tr("No se pudo comprobar el estado.")];
  }
  if (mine !== round) return;
  const now = Date.now();
  // Si el equipo o la ventana se quedaron parados, se empieza a contar de nuevo.
  if (now - ticked > 90_000) { quietSince = 0; stopCountdown(); }
  ticked = now;
  if (left.length) {
    quietSince = 0;
    stopCountdown();
    draw(tr("Se apagará cuando termine: {list}", { list: left.join(" · ") }));
  } else {
    quietSince ||= now;
    if (!deadline && now - quietSince >= QUIET) await startCountdown();
    if (mine !== round) return;
    if (deadline && Date.now() >= deadline) return turnOff();
    const seconds = Math.ceil(((deadline || quietSince + QUIET + COUNTDOWN) - Date.now()) / 1000);
    const text = tr("Todo ha terminado. El equipo se apagará en {n} s.", { n: seconds });
    draw(text);
    $("off-count").textContent = text;
  }
  timer = window.setTimeout(() => void tick(mine), deadline ? 1000 : 5000);
}

async function startCountdown() {
  deadline = Date.now() + COUNTDOWN;
  const dialog = $<HTMLDialogElement>("off-dialog");
  dialog.returnValue = "";
  dialog.showModal();
  // Puede estar en la bandeja o minimizada.
  await win.show();
  await win.unminimize();
  await win.setFocus();
}

async function turnOff() {
  set(false);
  await invoke("shutdown").catch(toast);
}

export function cancelShutdown() {
  if (!armed) return;
  stopCountdown();
  set(false);
}

export function initShutdown() {
  $("off").onclick = () => set(!armed);
  const dialog = $<HTMLDialogElement>("off-dialog");
  // Cerrarlo de cualquier forma lo anula, salvo que lo cierre Telar porque algo ha vuelto a empezar.
  dialog.addEventListener("close", () => { if (dialog.returnValue !== "resume" && armed) set(false); });
  $("off-cancel").onclick = () => dialog.close();
  $("off-now").onclick = () => void turnOff();
  draw();
}
