// «Continuar al renovarse»: pide a una sesión que siga cuando vuelva a haber límite de uso.
import { LANG, tr } from "./i18n";
import { sessionLimit } from "./usage";
import { on } from "./settings";

interface Deps {
  announce: (text: string) => void;
  redraw: () => void;
  /** El título de la sesión si se le ha pedido que siga; `false` si no está libre. */
  resume: (id: string) => string | false;
}

/** Margen tras la renovación, para no adelantarse. */
const MARGIN = 60_000;
/** Pasado esto sin poder entregarlo, ya no tiene sentido. */
const EXPIRES = 6 * 3_600_000;

let deps: Deps;
let shown: string | undefined;
const read = (): Record<string, number> => JSON.parse(localStorage.getItem("later") ?? "{}");
const write = (all: Record<string, number>) => localStorage.setItem("later", JSON.stringify(all));
const clock = (t: number) => new Date(t).toLocaleTimeString(LANG, { hour: "2-digit", minute: "2-digit" });
const button = () => document.getElementById("later") as HTMLButtonElement;

/** El botón sale si el límite cortó la sesión o está a punto de hacerlo, o si ya hay algo programado. */
export function drawLater(session: { id: string; limited: boolean } | undefined) {
  const b = button();
  shown = session?.id;
  const at = session && read()[session.id];
  const limit = sessionLimit();
  b.hidden = !session || !(at || (limit && (session.limited || limit.percent >= 90)));
  if (b.hidden) return;
  const label = at ? tr("Continuará a las {time}", { time: clock(at) }) : tr("Continuar al renovarse");
  b.lastChild!.textContent = label;
  b.setAttribute("aria-pressed", String(!!at));
  b.title = at ? tr("Pulsa para anularlo. Telar tiene que seguir abierto.") : tr("Pedirle que continúe cuando se renueve el límite de 5 horas ({time})", { time: clock(limit!.resets) });
}

function toggle() {
  if (!shown) return;
  const all = read();
  const limit = sessionLimit();
  if (all[shown]) delete all[shown];
  else if (limit) all[shown] = limit.resets + MARGIN;
  write(all);
  deps.redraw();
}

function due() {
  // Desactivada, lo programado no se envía.
  if (!on("later")) return;
  const all = read();
  for (const [id, at] of Object.entries(all)) {
    if (Date.now() < at) continue;
    const title = Date.now() - at < EXPIRES && deps.resume(id);
    if (title) deps.announce(tr("Límite renovado: «{title}» continúa.", { title }));
    if (title || Date.now() - at >= EXPIRES) delete all[id];
  }
  write(all);
  deps.redraw();
}

export function initLater(d: Deps) {
  deps = d;
  button().onclick = toggle;
  setInterval(() => { if (Object.values(read()).some((at) => Date.now() >= at)) due(); }, 20_000);
}
