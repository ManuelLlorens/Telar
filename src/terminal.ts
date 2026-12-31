// Los terminales de xterm: atajos, pegado y enlaces.
import { tabs, isShortcut } from "./main";
import { $, toast, el } from "./ui";
import { invoke } from "@tauri-apps/api/core";
import { readImage, readText, writeText } from "@tauri-apps/plugin-clipboard-manager";
import { openUrl } from "@tauri-apps/plugin-opener";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { Terminal } from "@xterm/xterm";
import { WINDOWS } from "./platform";
import { joinLigatures, termOptions } from "./settings";

export function makeTerm(key: string) {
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
  const body = el("div", "body");
  body.append(box);
  pane.append(head, body);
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
  return { term, fit, head, pane, body };
}

export function copy(term: Terminal) {
  void writeText(term.getSelection()).catch(toast);
  term.clearSelection();
}
