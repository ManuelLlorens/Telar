// El mapa de la conversación, junto al terminal. Sin pantalla completa es el historial del propio
// terminal en miniatura y lleva a cada punto; en pantalla completa Claude Code guarda el historial,
// así que se dibuja desde la transcripción y cada marca abre la conversación por ahí.
import { invoke } from "@tauri-apps/api/core";
import type { Terminal } from "@xterm/xterm";
import { tr } from "./i18n";
import { saving, settings } from "./settings";

interface Mark { at: string; kind: "prompt" | "question" | "reply"; text: string; length: number }

export interface Rail {
  /** Vuelve a leer la transcripción. */
  load: () => Promise<void>;
  /** Redibuja: el terminal ha cambiado de tamaño, de tema o de visibilidad. */
  draw: () => void;
}

/** Líneas del terminal o mensajes: cada uno ocupa como mucho estos píxeles. */
const ROW = 3;

/** Lo que queda de un texto al quitarle bordes, signos de Markdown y espacios, para reconocerlo. */
const bare = (s: string) => s.replace(/[^\p{L}\p{N}]+/gu, "").toLowerCase();

export function attachRail(
  host: HTMLElement, term: Terminal, session: () => string | undefined, open: (at: string) => void,
): Rail {
  const canvas = document.createElement("canvas");
  canvas.className = "rail";
  canvas.setAttribute("aria-label", tr("Mapa de la conversación"));
  host.append(canvas);

  let marks: Mark[] = [];
  /** Dónde se dibujó cada cosa, para saber qué se ha pulsado. */
  let spots: { y: number; line?: number; mark?: Mark }[] = [];
  let pending = 0;

  const scrolls = () => term.buffer.active.type === "normal";

  /** Línea del historial donde está cada prompt y pregunta, buscándolas en orden. */
  function located(lines: string[]) {
    const found = new Map<number, Mark>();
    let from = 0;
    for (const mark of marks) {
      if (mark.kind === "reply") continue;
      const start = bare(mark.text).slice(0, 24);
      if (!start) continue;
      for (let i = from; i < lines.length; i++) {
        // Con la línea siguiente, por si el terminal la partió.
        const here = bare(lines[i]);
        if (!here || !(here + bare(lines[i + 1] ?? "")).includes(start)) continue;
        found.set(i, mark);
        from = i + 1;
        break;
      }
    }
    return found;
  }

  function paint() {
    pending = 0;
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (!width || !height) return;
    const ratio = devicePixelRatio;
    canvas.width = width * ratio;
    canvas.height = height * ratio;
    const g = canvas.getContext("2d")!;
    g.scale(ratio, ratio);
    const style = getComputedStyle(document.documentElement);
    const text = term.options.theme?.foreground ?? "#888";
    const color = { prompt: style.getPropertyValue("--ready"), question: style.getPropertyValue("--wait"), reply: text };
    const bar = (y: number, h: number, x: number, w: number, fill: string, alpha: number) => {
      g.globalAlpha = alpha;
      g.fillStyle = fill;
      g.fillRect(x, y, Math.max(2, w), h);
    };
    spots = [];
    if (scrolls()) {
      const buffer = term.buffer.active;
      const lines = Array.from({ length: buffer.length }, (_, i) => buffer.getLine(i)?.translateToString(true) ?? "");
      const step = Math.min(ROW, height / Math.max(1, lines.length));
      const found = located(lines);
      lines.forEach((line, i) => {
        const indent = line.length - line.trimStart().length;
        const x = 2 + (indent / term.cols) * (width - 4);
        if (line.trim()) bar(i * step, Math.max(1, step - 1), x, (line.trim().length / term.cols) * (width - 4), text, 0.3);
      });
      for (const [i, mark] of found) {
        bar(i * step, Math.max(3, step), 0, width, color[mark.kind], 0.9);
        spots.push({ y: i * step, line: i, mark });
      }
      bar(buffer.viewportY * step, Math.max(8, term.rows * step), 0, width, text, 0.14);
    } else {
      // Alto según lo largo del mensaje, repartido en el hueco que hay.
      const sizes = marks.map((m) => Math.min(12, 1 + Math.ceil(m.length / 200)));
      const total = sizes.reduce((a, b) => a + b, 0);
      const unit = Math.min(ROW * 2, height / Math.max(1, total));
      let y = 0;
      marks.forEach((mark, i) => {
        const h = sizes[i] * unit;
        const mine = mark.kind === "prompt";
        bar(y, Math.max(mark.kind === "reply" ? 1 : 3, h - 1), mine ? width * 0.3 : 2, mine ? width * 0.7 - 2 : width * 0.7, color[mark.kind], mark.kind === "reply" ? 0.25 : 0.9);
        spots.push({ y, mark });
        y += h;
      });
    }
    g.globalAlpha = 1;
  }

  // Con mucha salida no hace falta seguirla al momento.
  const draw = () => { pending ||= window.setTimeout(paint, saving() ? 1000 : 150); };

  /** Lo pulsado: la marca de prompt o pregunta más cercana, o el mensaje de esa altura. */
  function at(y: number) {
    const marked = spots.filter((s) => s.mark && s.mark.kind !== "reply" && Math.abs(s.y - y) <= 5)
      .sort((a, b) => Math.abs(a.y - y) - Math.abs(b.y - y))[0];
    return marked ?? (scrolls() ? undefined : spots.filter((s) => s.y <= y).at(-1));
  }

  function scrollTo(y: number) {
    const hit = at(y);
    if (hit?.line !== undefined) return term.scrollToLine(Math.max(0, hit.line - 1));
    const step = Math.min(ROW, canvas.clientHeight / Math.max(1, term.buffer.active.length));
    term.scrollToLine(Math.max(0, Math.round(y / step - term.rows / 2)));
  }

  canvas.onpointerdown = (e) => {
    if (e.button) return;
    if (!scrolls()) {
      const hit = at(e.offsetY);
      if (hit?.mark) open(hit.mark.at);
      return;
    }
    scrollTo(e.offsetY);
    canvas.setPointerCapture(e.pointerId);
    canvas.onpointermove = (m) => term.scrollToLine(Math.max(0, Math.round(m.offsetY / Math.min(ROW, canvas.clientHeight / Math.max(1, term.buffer.active.length)) - term.rows / 2)));
    canvas.onpointerup = () => { canvas.onpointermove = null; };
  };
  canvas.addEventListener("pointermove", (e) => {
    const mark = at(e.offsetY)?.mark;
    const who = mark && (mark.kind === "prompt" ? tr("Tú") : "Claude");
    canvas.title = mark ? `${who}: ${mark.text}` : "";
  });

  term.onScroll(draw);
  term.onWriteParsed(draw);
  term.onResize(draw);
  term.buffer.onBufferChange(draw);
  new ResizeObserver(draw).observe(canvas);

  return {
    draw,
    async load() {
      canvas.hidden = !settings.rail;
      const id = session();
      if (!settings.rail || !id) return;
      marks = await invoke<Mark[]>("session_marks", { id });
      draw();
    },
  };
}
