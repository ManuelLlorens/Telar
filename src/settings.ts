import { invoke } from "@tauri-apps/api/core";
import { type ITerminalOptions, type ITheme, Terminal } from "@xterm/xterm";
import { SKINS, skinSample } from "./skins";
import { THEMES } from "./themes";

const COLORS = ["background", "foreground", "cursor", "selectionBackground"] as const;
type Color = (typeof COLORS)[number];

const DEFAULTS = {
  font: "Cascadia Mono", size: 14, lineHeight: 1, letterSpacing: 0,
  ui: "" as "" | "oled", skins: false, chat: false, skin: "noir", skinSent: "noir", theme: "Telar", colors: {} as Partial<Record<Color, string>>,
  cursorStyle: "block" as "block" | "bar" | "underline", cursorBlink: true,
  scrollback: 10000, showModel: true, plan: "always" as "free" | "always" | "approve",
  shortcut: "Ctrl+Alt+T", deleteArchived: 0, closeIdle: 0, minBattery: "30" as "0" | "30" | "101", notify: true, restore: true, closeToTray: false, keepAwake: "busy" as "never" | "busy" | "open", remoteControl: false, phonePush: false, mascot: "", petQuiet: false,
};
export type Settings = typeof DEFAULTS;

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export const settings: Settings = {
  ...structuredClone(DEFAULTS),
  size: Number(localStorage.getItem("fontSize")) || DEFAULTS.size, // ajuste de versiones anteriores
  ...JSON.parse(localStorage.getItem("settings") ?? "{}"),
};
if (!THEMES[settings.theme]) settings.theme = DEFAULTS.theme;
// Antes el tema «OLED (negro)» cambiaba también la interfaz; ahora son dos ajustes.
if (!("ui" in JSON.parse(localStorage.getItem("settings") ?? "{}")) && settings.theme.startsWith("OLED")) settings.ui = "oled";

// Hasta la 0.6.16 solo existía Clawd, como casilla.
if (settings.mascot === "openpets") settings.mascot = "";
if ((settings as { clawd?: boolean }).clawd) {
  settings.mascot = "clawd";
  delete (settings as { clawd?: boolean }).clawd;
}

export function currentTheme(): ITheme {
  const t: ITheme = { ...THEMES[settings.theme], ...settings.colors };
  return { ...t, cursorAccent: t.background };
}

export function lightTerminal() {
  const hex = currentTheme().background!.slice(1);
  return [0, 2, 4].reduce((sum, i) => sum + parseInt(hex.slice(i, i + 2), 16), 0) > 382;
}

export const termOptions = (): ITerminalOptions => ({
  fontFamily: `"${settings.font.replace(/"/g, "")}", "Cascadia Mono", Consolas, monospace`,
  fontSize: settings.size,
  lineHeight: settings.lineHeight,
  letterSpacing: settings.letterSpacing,
  cursorStyle: settings.cursorStyle,
  cursorInactiveStyle: "outline",
  cursorBlink: settings.cursorBlink,
  scrollback: settings.scrollback,
  theme: currentTheme(),
});

let notify = () => {};
let preview: Terminal | undefined;

export function update(change: Partial<Settings>) {
  Object.assign(settings, change);
  settings.size = clamp(settings.size, 8, 32);
  localStorage.setItem("settings", JSON.stringify(settings));
  apply();
}

function apply() {
  const bg = currentTheme().background!;
  document.documentElement.style.setProperty("--term-bg", bg);
  document.documentElement.classList.toggle("oled", settings.ui === "oled");
  if (preview) {
    // La muestra no tiene el foco: su cursor «inactivo» es el que se ve.
    preview.options = { ...termOptions(), cursorInactiveStyle: settings.cursorStyle };
    drawPreview();
  }
  notify();
}

const SAMPLE = [
  "\x1b[1mClaude Code\x1b[0m  \x1b[2m~\\proyecto\x1b[0m", "",
  "\x1b[32m●\x1b[0m He corregido la función:", "",
  "  \x1b[31m- return a - b\x1b[0m", "  \x1b[32m+ return a + b\x1b[0m", "",
  "\x1b[30m███\x1b[31m███\x1b[32m███\x1b[33m███\x1b[34m███\x1b[35m███\x1b[36m███\x1b[37m███\x1b[0m",
  "\x1b[90m███\x1b[91m███\x1b[92m███\x1b[93m███\x1b[94m███\x1b[95m███\x1b[96m███\x1b[97m███\x1b[0m", "",
  "0Oo 1lI {}[] => != ñáü €", "", "> ",
].join("\r\n");

/** Lo mismo que dibuja el mod telar-chat, con sus colores. */
function chatSample(light: boolean) {
  const [mine, theirs, ink, name] = light
    ? ["217;253;211", "233;237;239", "17;27;33", "2;126;181"]
    : ["0;92;75", "32;44;51", "233;237;239", "83;189;235"];
  const bubble = (bg: string, fg: string, text: string) => `\x1b[48;2;${bg}m\x1b[38;2;${fg}m  ${text.padEnd(26)}\x1b[0m`;
  return [
    "", "        " + bubble(mine, ink, "¿Arreglas la suma?"), "",
    bubble(theirs, name, "Claude"), bubble(theirs, ink, "Hecho. ¿Paso las pruebas?"), "",
    "\x1b[2m  Read 1 file\x1b[0m", "", "> ",
  ].join("\r\n");
}

/** Se enseña la conversación como se verá, sobre el fondo del terminal. */
function drawPreview() {
  if (!preview) return;
  const light = lightTerminal();
  preview.reset();
  preview.write(settings.chat ? chatSample(light) : settings.skins && SKINS.includes(settings.skin) ? skinSample(settings.skin, light) : SAMPLE);
}

/** Las que usan un modelo, con cargo a tu cuota. Las demás solo dibujan. */
const MASCOT_COST: Record<string, string> = {
  "clawd-buddy": "Gasta tokens solo si hablas con Clawd (/clawd chat): cada respuesta envía a un modelo (haiku, salvo que lo cambies) parte de tu conversación.",
  "clawd-pet": "Gasta tokens al pedir ideas (/clawd ideas). Por defecto también las pide solo tras las respuestas: Telar lo desactiva la primera vez; /clawd ideas on lo reactiva.",
};
const mascotCost = (m: string) => MASCOT_COST[m] ?? (m ? "No gasta tokens: solo dibuja." : "");

/** Rellena los controles con los valores actuales. */
function fill() {
  const t = currentTheme();
  get("skin-row").hidden = !settings.skins;
  get<HTMLSelectElement>("s-conv").value = settings.chat ? "chat" : settings.skins ? "skins" : "";
  for (const k of ["ui", "skin", "font", "theme", "cursorStyle", "keepAwake", "plan", "minBattery", "shortcut"] as const) get<HTMLSelectElement>(`s-${k}`).value = settings[k];
  for (const k of ["size", "lineHeight", "letterSpacing", "scrollback", "deleteArchived", "closeIdle"] as const) get<HTMLInputElement>(`s-${k}`).value = String(settings[k]);
  for (const k of ["cursorBlink", "showModel", "notify", "restore", "closeToTray", "remoteControl", "phonePush"] as const) get<HTMLInputElement>(`s-${k}`).checked = settings[k];
  get<HTMLSelectElement>("s-mascot").value = settings.mascot;
  get("s-mascot-note").textContent = mascotCost(settings.mascot);
  for (const k of COLORS) get<HTMLInputElement>(`s-${k}`).value = t[k]!;
}

function options(id: string, values: string[]) {
  get(id).replaceChildren(...values.map((v) => new Option(v, v)));
}

function showTab(tab: HTMLElement) {
  for (const t of get("s-tabs").children as HTMLCollectionOf<HTMLElement>) {
    const on = t === tab;
    t.setAttribute("aria-selected", String(on));
    t.tabIndex = on ? 0 : -1;
    get(t.getAttribute("aria-controls")!).hidden = !on;
  }
}

export function initSettings(onChange: () => void) {
  notify = onChange;
  for (const t of get("s-tabs").children as HTMLCollectionOf<HTMLElement>) t.onclick = () => showTab(t);
  get("s-tabs").onkeydown = (e) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    const all = [...get("s-tabs").children] as HTMLElement[];
    const next = all[(all.indexOf(e.target as HTMLElement) + step + all.length) % all.length];
    if (step) { showTab(next); next.focus(); }
  };
  options("s-theme", Object.keys(THEMES));
  options("s-skin", SKINS);
  options("s-font", [settings.font]);

  for (const k of ["ui", "skin", "font", "cursorStyle", "keepAwake", "plan", "minBattery", "shortcut"] as const) {
    get<HTMLSelectElement>(`s-${k}`).onchange = (e) => update({ [k]: (e.target as HTMLSelectElement).value });
  }
  get<HTMLSelectElement>("s-theme").onchange = (e) => {
    update({ theme: (e.target as HTMLSelectElement).value, colors: {} });
    fill();
  };
  for (const k of ["size", "lineHeight", "letterSpacing", "scrollback", "deleteArchived", "closeIdle"] as const) {
    const input = get<HTMLInputElement>(`s-${k}`);
    input.onchange = () => {
      const n = input.valueAsNumber;
      if (Number.isFinite(n)) update({ [k]: clamp(n, Number(input.min), Number(input.max)) });
      fill();
    };
  }
  for (const k of ["cursorBlink", "showModel", "notify", "restore", "closeToTray", "remoteControl", "phonePush"] as const) {
    get<HTMLInputElement>(`s-${k}`).onchange = (e) => update({ [k]: (e.target as HTMLInputElement).checked });
  }
  for (const k of COLORS) {
    get<HTMLInputElement>(`s-${k}`).oninput = (e) =>
      update({ colors: { ...settings.colors, [k]: (e.target as HTMLInputElement).value } });
  }
  // Al elegirla se descarga; si falla, vuelve a la que había.
  const mascot = get<HTMLSelectElement>("s-mascot");
  mascot.onchange = async () => {
    const note = get("s-mascot-note");
    const choice = mascot.value;
    if (!choice) { note.textContent = ""; return update({ mascot: "" }); }
    mascot.disabled = true;
    note.textContent = "Descargando…";
    try {
      await invoke("plugin_install", { name: choice === "clawd" ? "busy-clawd" : choice });
      update({ mascot: choice });
      note.textContent = `Listo: saldrá en los terminales que abras desde ahora. ${mascotCost(choice)}`;
    } catch (e) {
      mascot.value = settings.mascot;
      note.textContent = String(e);
    }
    mascot.disabled = false;
  };
  const conv = get<HTMLSelectElement>("s-conv");
  conv.onchange = async () => {
    const note = get("s-skins-note");
    let choice = conv.value;
    note.textContent = choice === "chat" ? "Se verá en los terminales que abras desde ahora. Los botones de copiar necesitan «Pantalla completa»." : "";
    if (choice === "skins") {
      conv.disabled = true;
      note.textContent = "Descargando…";
      try {
        await invoke("plugin_install", { name: "claude-skins" });
        note.textContent = "Listo: se verá en los terminales que abras desde ahora.";
      } catch (e) {
        choice = settings.chat ? "chat" : "";
        note.textContent = String(e);
      }
      conv.disabled = false;
    }
    update({ skins: choice === "skins", chat: choice === "chat" });
    fill();
  };
  const autostart = get<HTMLInputElement>("s-autostart");
  autostart.onchange = () => void invoke("autostart_set", { on: autostart.checked })
    .catch((e) => { autostart.checked = !autostart.checked; get("s-autostart-error").textContent = String(e); });
  get("s-reset").onclick = () => { update({ ...structuredClone(DEFAULTS), skinSent: settings.skinSent, petQuiet: settings.petQuiet }); fill(); };
  get("settings").addEventListener("close", () => { preview?.dispose(); preview = undefined; });
  apply();
}

export async function openSettings() {
  const dialog = get<HTMLDialogElement>("settings");
  if (dialog.open) return;
  fill();
  // La muestra de colores solo se dibuja bien si su pestaña está a la vista.
  showTab(get("t-look"));
  dialog.showModal();
  preview = new Terminal({ ...termOptions(), cols: 38, rows: 14, disableStdin: true, cursorInactiveStyle: settings.cursorStyle });
  preview.open(get("s-preview"));
  drawPreview();
  // xterm no dibuja el cursor hasta que recibe el foco por primera vez.
  preview.focus();
  get("s-font").focus();
  get("s-autostart-error").textContent = "";
  void invoke<boolean>("autostart_get").then((on) => (get<HTMLInputElement>("s-autostart").checked = on), console.error);
  const fonts = await invoke<string[]>("list_fonts");
  options("s-font", [...new Set([settings.font, ...fonts])].sort((a, b) => a.localeCompare(b)));
  fill();
}
