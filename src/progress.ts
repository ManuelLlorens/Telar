// Porcentaje de lo que se ejecuta en un terminal del sistema: el que anuncia el programa
// (OSC 9;4, como en Windows Terminal) o, si no anuncia nada, el que escribe.
import type { Terminal } from "@xterm/xterm";

/** El último avance escrito en una línea: «45 %», «(3/7)», «[=> ] 537/558». */
export function percent(line: string): number | null {
  const found = [...line.matchAll(/(\d+(?:\.\d+)?) ?%(?![\p{L}\d])|(?:[[(] *(\d+) *\/ *(\d+) *[\])]|\] +(\d+)\/(\d+))/gu)].at(-1);
  if (!found) return null;
  if (found[1] !== undefined) return Number(found[1]) <= 100 ? Math.floor(Number(found[1])) : null;
  const n = Number(found[2] ?? found[4]), total = Number(found[3] ?? found[5]);
  return total > 0 && n <= total ? Math.floor((n * 100) / total) : null;
}

/** Llama a `changed` con el porcentaje, o con `null` cuando no hay ninguno que enseñar. */
export function watchProgress(term: Terminal, changed: (value: number | null) => void) {
  let shown: number | null = null;
  /** La orden en curso usa la señal estándar: su texto ya no se mira. */
  let announced = false;
  let timer: number | undefined;
  const set = (value: number | null) => {
    if (value === shown) return;
    shown = value;
    changed(value);
  };
  term.parser.registerOscHandler(9, (data) => {
    const [kind, state, value] = data.split(";");
    if (kind !== "4") return false;
    announced = true;
    // 0 quita la barra; 3 es «sin porcentaje»; 2 y 4, error y pausa, a veces sin valor.
    if (state === "0" || state === "3") set(null);
    else if (value) set(Math.min(Math.max(Number(value) || 0, 0), 100));
    return true;
  });
  // Solo las últimas líneas: un porcentaje que ya ha quedado atrás no es el avance de nada.
  const read = () => {
    timer = undefined;
    if (announced) return;
    const buffer = term.buffer.active;
    const end = buffer.baseY + buffer.cursorY;
    let value: number | null = null;
    for (let y = end; y >= Math.max(end - 2, 0) && value === null; y--) value = percent(buffer.getLine(y)?.translateToString(true) ?? "");
    set(value === 100 ? null : value);
  };
  term.onWriteParsed(() => (timer ??= window.setTimeout(read, 300)));
  term.onData((data) => {
    if (!data.includes("\r") && !data.includes("\x03")) return;
    announced = false;
    set(null);
  });
}
