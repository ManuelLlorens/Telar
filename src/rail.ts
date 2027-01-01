// El mapa de la conversación, junto al terminal. Sin pantalla completa es el historial del propio
// terminal en miniatura y lleva a cada punto. En pantalla completa el historial lo guarda Claude
// Code: se dibuja desde la transcripción y, para ir a un punto, se le pasan páginas hasta verlo.
import { invoke } from "@tauri-apps/api/core";
import type { Terminal } from "@xterm/xterm";
import { tr } from "./i18n";
import { on, saving, settings } from "./settings";

interface Mark { at: string; kind: "prompt" | "question" | "reply"; text: string; length: number }

export interface Rail {
  /** Vuelve a leer la transcripción. */
  load: () => Promise<void>;
  /** Redibuja: el terminal ha cambiado de tamaño, de tema o de visibilidad. */
  draw: () => void;
}

/** Líneas del terminal o mensajes: cada uno ocupa como mucho estos píxeles. */
const ROW = 3;

const PAGE_UP = "\x1b[5~", PAGE_DOWN = "\x1b[6~";

/** Lo que queda de un texto al quitarle bordes, signos de Markdown y espacios, para reconocerlo. */
const bare = (s: string) => s.replace(/[^\p{L}\p{N}]+/gu, "").toLowerCase();

/** Con qué se reconoce un mensaje en la pantalla: el principio de su primera línea. */
const key = (mark: Mark) => bare(mark.text.split("\n").find((l) => bare(l)) ?? "").slice(0, 24);

/** La fila donde empieza, contando con que el terminal la haya partido; -1 si no está. */
function rowOf(lines: string[], start: string, from: number) {
  for (let i = from; start && i < lines.length; i++) {
    const here = bare(lines[i]);
    if (here && (here + bare(lines[i + 1] ?? "")).includes(start)) return i;
  }
  return -1;
}

export function attachRail(
  host: HTMLElement, term: Terminal, session: () => string | undefined,
  send: (data: string) => Promise<unknown>, lost: () => void,
  /** Con el lector abierto, va él al mensaje y dice que sí. */
  read: (mark: { at: string; text: string }) => boolean,
): Rail {
  const canvas = document.createElement("canvas");
  canvas.className = "rail";
  canvas.setAttribute("aria-label", tr("Mapa de la conversación"));
  host.append(canvas);

  let marks: Mark[] = [];
  /** Dónde se dibujó cada cosa, para saber qué se ha pulsado. */
  let spots: { y: number; line?: number; mark?: Mark }[] = [];
  let pending = 0;
  /** El salto en curso: pulsar otra vez lo cambia por el nuevo. */
  let jumping = 0;

  const scrolls = () => term.buffer.active.type === "normal";

  /** Línea del historial donde está cada prompt y pregunta, buscándolas en orden. */
  function located(lines: string[]) {
    const found = new Map<number, Mark>();
    let from = 0;
    for (const mark of marks) {
      if (mark.kind === "reply") continue;
      const i = rowOf(lines, key(mark), from);
      if (i < 0) continue;
      found.set(i, mark);
      from = i + 1;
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
    /** Un trazo redondeado. */
    const bar = (x: number, y: number, w: number, h: number, fill: string, alpha: number) => {
      g.globalAlpha = alpha;
      g.fillStyle = fill;
      g.beginPath();
      g.roundRect(x, y, Math.max(2, w), h, Math.min(3, h / 2));
      g.fill();
    };
    /** Una línea de texto en miniatura: un trazo por palabra. */
    const words = (line: string, cols: number, x: number, w: number, y: number, h: number, fill: string, alpha: number) => {
      for (const word of line.matchAll(/\S+/g)) {
        if (word.index >= cols) break;
        bar(x + (word.index / cols) * w, y, (Math.min(word[0].length, cols - word.index) / cols) * w - 1, h, fill, alpha);
      }
    };
    spots = [];
    if (scrolls()) {
      const buffer = term.buffer.active;
      const lines = Array.from({ length: buffer.length }, (_, i) => buffer.getLine(i)?.translateToString(true) ?? "");
      const step = Math.min(ROW, height / Math.max(1, lines.length));
      const thick = Math.max(1, step - 1);
      const found = located(lines);
      lines.forEach((line, i) => {
        const mark = found.get(i);
        if (!mark) return words(line, term.cols, 2, width - 4, i * step, thick, text, 0.45);
        bar(0, i * step - 1, width, Math.max(5, step + 2), color[mark.kind], 0.3);
        words(line, term.cols, 2, width - 4, i * step, Math.max(3, thick), color[mark.kind], 1);
        spots.push({ y: i * step, line: i, mark });
      });
      bar(0, buffer.viewportY * step, width, Math.max(8, term.rows * step), text, 0.14);
    } else {
      // Cada mensaje, unas líneas según lo largo que sea, hechas con sus propias palabras.
      const COLS = 34;
      const blocks = marks.map((mark) => {
        const all = mark.text.split(/\s+/).filter(Boolean);
        let next = 0;
        return Array.from({ length: Math.min(6, 1 + Math.floor(mark.length / 200)) }, () => {
          let line = "";
          while (all.length && line.length < COLS) line += `${all[next++ % all.length]} `;
          // Un mensaje corto no se repite para llenar la línea.
          return mark.length < COLS ? mark.text : line;
        });
      });
      const rows = blocks.reduce((sum, b) => sum + b.length + 1, 0);
      const step = Math.min(ROW + 1, height / Math.max(1, rows));
      let y = 0;
      marks.forEach((mark, i) => {
        const x = mark.kind === "prompt" ? width * 0.3 : 2;
        blocks[i].forEach((line, n) => words(line, COLS, x, width * 0.7 - 2, y + n * step, Math.max(1, step - 1.5), color[mark.kind], mark.kind === "reply" ? 0.55 : 1));
        spots.push({ y, mark });
        y += (blocks[i].length + 1) * step;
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

  /** Lo que se ve, sin la primera fila: ahí Claude Code deja fijo el último prompt. */
  const screen = () => Array.from({ length: term.rows }, (_, i) => (i ? term.buffer.active.getLine(i)?.translateToString(true) ?? "" : ""));

  /** Espera a que Claude Code termine de redibujar. */
  const settled = () => new Promise<void>((resolve) => {
    let timer = window.setTimeout(done, 400);
    const watch = term.onWriteParsed(() => { clearTimeout(timer); timer = window.setTimeout(done, 60); });
    function done() { watch.dispose(); resolve(); }
  });

  /** En pantalla completa: pasa páginas, hacia donde diga lo que se ve, hasta dar con el mensaje. */
  async function jump(target: Mark) {
    const mine = ++jumping;
    const goal = marks.indexOf(target);
    let up = true, turned = false;
    for (let step = 0; step < 300 && mine === jumping && !scrolls(); step++) {
      const lines = screen();
      const row = rowOf(lines, key(target), 1);
      if (row >= 0) {
        // Que no quede al pie de la pantalla.
        if (row > term.rows * 0.6) await send(PAGE_DOWN);
        return;
      }
      const seen = marks.flatMap((m, i) => (rowOf(lines, key(m), 1) < 0 ? [] : [i]));
      if (seen.length && goal < Math.min(...seen)) up = true;
      else if (seen.length && goal > Math.max(...seen)) up = false;
      await send(up ? PAGE_UP : PAGE_DOWN);
      await settled();
      // Sin cambios es que se ha llegado a un extremo: se prueba hacia el otro, una vez.
      if (screen().join() !== lines.join()) continue;
      if (turned) break;
      turned = true;
      up = !up;
    }
    if (mine === jumping) lost();
  }

  function scrollTo(y: number) {
    const hit = at(y);
    if (hit?.line !== undefined) return term.scrollToLine(Math.max(0, hit.line - 1));
    const step = Math.min(ROW, canvas.clientHeight / Math.max(1, term.buffer.active.length));
    term.scrollToLine(Math.max(0, Math.round(y / step - term.rows / 2)));
  }

  canvas.onpointerdown = (e) => {
    if (e.button) return;
    const pointed = at(e.offsetY)?.mark;
    if (pointed && read(pointed)) return;
    if (!scrolls()) {
      const hit = at(e.offsetY);
      if (hit?.mark) void jump(hit.mark).catch(console.error);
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
      canvas.hidden = !settings.rail || !on("map");
      const id = session();
      if (!settings.rail || !on("map") || !id) return;
      marks = await invoke<Mark[]>("session_marks", { id });
      draw();
    },
  };
}
