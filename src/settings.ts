import { invoke } from "@tauri-apps/api/core";
import { LANG, type LangChoice, tr } from "./i18n";
import { WebglAddon } from "@xterm/addon-webgl";
import { type ITerminalOptions, type ITheme, Terminal } from "@xterm/xterm";
import { SKINS, skinSample } from "./skins";
import { enabled, type Feature, FEATURES, IDS, type Profile } from "./features";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { APP_THEMES, THEMES } from "./themes";

const COLORS = ["background", "foreground", "cursor", "selectionBackground"] as const;
type Color = (typeof COLORS)[number];

const DEFAULTS = {
  lang: "auto" as LangChoice, shellProgram: "", autoUpdate: true, font: "Cascadia Mono", size: 14, ligatures: true, lineHeight: 1, letterSpacing: 0,
  mode: "fixed" as "fixed" | "system", ui: "", uiLight: "light", uiDark: "", themeLight: "Telar claro", themeDark: "Telar", border: "auto" as "auto" | "always" | "never", skins: false, chat: false, skin: "noir", skinSent: "noir", theme: "Telar", colors: {} as Record<string, Partial<Record<Color, string>>>,
  cursorStyle: "block" as "block" | "bar" | "underline", cursorBlink: true,
  scrollback: 10000, showModel: true, rail: true, plan: "always" as "free" | "always" | "approve",
  shortcut: "Ctrl+Alt+T", deleteArchived: 0, closeIdle: 0, minBattery: "30" as "0" | "30" | "101", saver: "auto" as "auto" | "on" | "off", notify: true, restore: true, closeToTray: false, keepAwake: "busy" as "never" | "busy" | "open", remoteControl: false, phonePush: false, mascot: "", petQuiet: false,
  profile: "full" as Profile, features: {} as Partial<Record<Feature, boolean>>,
};
export type Settings = typeof DEFAULTS;

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export const settings: Settings = {
  ...structuredClone(DEFAULTS),
  size: Number(localStorage.getItem("fontSize")) || DEFAULTS.size, // ajuste de versiones anteriores
  ...JSON.parse(localStorage.getItem("settings") ?? "{}"),
};
for (const k of ["theme", "themeLight", "themeDark"] as const) if (!THEMES[settings[k]]) settings[k] = DEFAULTS[k];
for (const k of ["ui", "uiLight", "uiDark"] as const) if (!APP_THEMES[settings[k]]) settings[k] = DEFAULTS[k];
// Hasta la 0.6.20 los colores retocados eran los del único tema elegido.
if (Object.values(settings.colors).some((v) => typeof v === "string")) settings.colors = { [settings.theme]: settings.colors as Partial<Record<Color, string>> };
// Antes el tema «OLED (negro)» cambiaba también la interfaz; ahora son dos ajustes.
if (!("ui" in JSON.parse(localStorage.getItem("settings") ?? "{}")) && settings.theme.startsWith("OLED")) settings.ui = "oled";

// Hasta la 0.6.16 solo existía Clawd, como casilla.
if (settings.mascot === "openpets") settings.mascot = "";
if ((settings as { clawd?: boolean }).clawd) {
  settings.mascot = "clawd";
  delete (settings as { clawd?: boolean }).clawd;
}

/** Si una función está activa en el perfil elegido. */
export const on = (id: Feature) => enabled(settings.profile, settings.features, id);

const systemLight = matchMedia("(prefers-color-scheme: light)");
/** Con «Seguir a Windows», el juego de temas que toca ahora. */
const slot = () => (systemLight.matches ? "Light" : "Dark");
const appTheme = () => APP_THEMES[settings.mode === "system" ? settings[`ui${slot()}`] : settings.ui];
const themeName = () => (settings.mode === "system" ? settings[`theme${slot()}`] : settings.theme);

export function currentTheme(name = themeName()): ITheme {
  const t: ITheme = { ...THEMES[name], ...settings.colors[name] };
  return { ...t, cursorAccent: t.background };
}

function isLight(background: string) {
  const hex = background.slice(1);
  return [0, 2, 4].reduce((sum, i) => sum + parseInt(hex.slice(i, i + 2), 16), 0) > 382;
}

export const lightTerminal = () => isLight(currentTheme().background!);

/** El tema que se le pide a Claude Code para que sus colores casen; vacío, el suyo. */
export const claudeTheme = () => (settings.mode === "system" ? "auto" : lightTerminal() ? "light" : "");

let onBattery = false;
/** Con el ahorro de batería se consulta menos y no se anima nada. */
export const saving = () => settings.saver === "on" || (settings.saver === "auto" && onBattery);

function drawSaving() {
  document.documentElement.classList.toggle("saver", saving());
}

/** Lo avisa quien vigila la corriente; devuelve si ha cambiado algo que redibujar. */
export function setOnBattery(on: boolean) {
  if (on === onBattery) return false;
  onBattery = on;
  drawSaving();
  return true;
}

export const termOptions = (): ITerminalOptions => ({
  fontFamily: `"${settings.font.replace(/"/g, "")}", "Cascadia Mono", Consolas, Menlo, "DejaVu Sans Mono", monospace`,
  fontSize: settings.size,
  lineHeight: settings.lineHeight,
  letterSpacing: settings.letterSpacing,
  cursorStyle: settings.cursorStyle,
  cursorInactiveStyle: "outline",
  cursorBlink: settings.cursorBlink && !saving(),
  smoothScrollDuration: saving() ? 0 : 120,
  scrollback: settings.scrollback,
  theme: currentTheme(),
  // Sobre fondo claro, o si puede cambiar solo, ningún texto se queda ilegible.
  minimumContrastRatio: lightTerminal() || settings.mode === "system" ? 4.5 : 1,
});

/** Se le pasan juntos los signos seguidos, y así la fuente que tenga ligaduras las dibuja. */
export function joinLigatures(term: Terminal) {
  term.registerCharacterJoiner((text) => settings.ligatures
    ? [...text.matchAll(/[-<>=!|&+*:.?/~^]{2,4}/g)].map((m): [number, number] => [m.index, m.index + m[0].length])
    : []);
}

let notify = () => {};
let preview: Terminal | undefined;

export function update(change: Partial<Settings>) {
  Object.assign(settings, change);
  settings.size = clamp(settings.size, 8, 32);
  localStorage.setItem("settings", JSON.stringify(settings));
  apply();
}

let windowTheme: string | null | undefined;

function apply() {
  const root = document.documentElement;
  const look = appTheme();
  for (const [k, v] of Object.entries(look.vars)) root.style.setProperty(`--${k}`, v);
  root.style.colorScheme = look.light ? "light" : "dark";
  root.classList.toggle("light-look", look.light);
  const { background, foreground, green, yellow, blue } = currentTheme();
  for (const [k, v] of Object.entries({ bg: background, fg: foreground, green, yellow, blue })) root.style.setProperty(`--term-${k}`, v!);
  root.classList.toggle("oled", look === APP_THEMES.oled);
  root.classList.toggle("light", look.light);
  drawSaving();
  // Lo desactivado se oculta desde la hoja de estilos.
  for (const id of IDS) root.classList.toggle(`no-${id}`, !on(id));
  // La barra de título va a juego; siguiendo a Windows hay que soltarla o no se ve su cambio.
  const wanted = settings.mode === "system" ? null : look.light ? "light" : "dark";
  if (wanted !== windowTheme) {
    windowTheme = wanted;
    void getCurrentWindow().setTheme(wanted).catch(console.error);
  }
  // Sobre negro la ventana no se distingue de lo que tenga detrás: ahí va un filo muy oscuro.
  const black = look === APP_THEMES.oled || currentTheme().background === "#000000";
  const edged = settings.border === "always" || (settings.border === "auto" && black);
  void invoke("window_colors", { caption: look.vars.bg, text: look.vars.text, border: edged ? look.vars.line : null }).catch(console.error);
  drawPreview();
  notify();
}

const SAMPLE = [
  `\x1b[1mClaude Code\x1b[0m  \x1b[2m~\\${tr("proyecto")}\x1b[0m`, "",
  `\x1b[32m●\x1b[0m ${tr("He corregido la función:")}`, "",
  "  \x1b[31m- return a - b\x1b[0m", "  \x1b[32m+ return a + b\x1b[0m", "",
  "\x1b[30m███\x1b[31m███\x1b[32m███\x1b[33m███\x1b[34m███\x1b[35m███\x1b[36m███\x1b[37m███\x1b[0m",
  "\x1b[90m███\x1b[91m███\x1b[92m███\x1b[93m███\x1b[94m███\x1b[95m███\x1b[96m███\x1b[97m███\x1b[0m", "",
  "0Oo 1lI {}[] => != ñáü €", "", "> ",
].join("\r\n");

/** Lo mismo que dibuja el mod telar-chat, con sus colores. */
function chatSample(light: boolean) {
  const [mine, theirs, name] = light
    ? ["95;179;79", "154;167;174", "2;126;181"]
    : ["37;168;132", "83;101;111", "83;189;235"];
  const color = (fg: string, text: string) => `\x1b[38;2;${fg}m${text}\x1b[0m`;
  const bubble = (pad: string, edge: string, lines: string[]) => [
    pad + color(edge, `╭${"─".repeat(28)}╮`),
    ...lines.map((text) => pad + color(edge, "│") + ` ${text} ` + color(edge, "│")),
    pad + color(edge, `╰${"─".repeat(28)}╯`),
  ];
  return [
    ...bubble("        ", mine, [tr("¿Arreglas la suma?").padEnd(26)]), "",
    ...bubble("", theirs, [color(name, "Claude".padEnd(26)), tr("Hecho. ¿Paso las pruebas?").padEnd(26)]), "",
    "\x1b[2m  Read 1 file\x1b[0m", "> ",
  ].join("\r\n");
}

/** En «Seguir a Windows», el juego que se está eligiendo (no tiene por qué ser el de ahora). */
let editing: "Light" | "Dark" = "Dark";
const editedTheme = () => (settings.mode === "system" ? settings[`theme${editing}`] : settings.theme);

/** Se enseña la conversación como se verá, con el tema de terminal que se está eligiendo. */
function drawPreview() {
  if (!preview) return;
  const theme = currentTheme(editedTheme());
  const light = isLight(theme.background!);
  get("s-preview").style.background = theme.background!;
  preview.options = { ...termOptions(), theme, cursorInactiveStyle: settings.cursorStyle };
  preview.reset();
  preview.write(settings.chat ? chatSample(light) : settings.skins && SKINS.includes(settings.skin) ? skinSample(settings.skin, light) : SAMPLE);
}

/** Una muestra por tema: su fondo, su texto y tres de sus colores. */
function swatches(id: string, list: [value: string, name: string, bg: string, fg: string, dots: string[]][], chosen: string, pick: (value: string) => void) {
  const box = get(id);
  const focused = box.contains(document.activeElement);
  box.replaceChildren(...list.map(([value, name, bg, fg, dots]) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "swatch";
    b.setAttribute("aria-pressed", String(value === chosen));
    const sample = document.createElement("span");
    sample.style.background = bg;
    sample.style.color = fg;
    sample.append("Aa", ...dots.map((c) => Object.assign(document.createElement("i"), { style: `background:${c}` })));
    b.append(sample, tr(name));
    b.onclick = () => pick(value);
    return b;
  }));
  if (focused) box.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
}

function fillThemes() {
  const system = settings.mode === "system";
  // Siguiendo a Windows, en cada lado solo se ofrecen los temas de ese tono.
  const fits = (light: boolean) => !system || light === (editing === "Light");
  for (const b of get("s-mode").children as HTMLCollectionOf<HTMLElement>) b.setAttribute("aria-pressed", String(b.dataset.v === settings.mode));
  for (const b of get("s-slot").children as HTMLCollectionOf<HTMLElement>) b.setAttribute("aria-pressed", String(b.dataset.v === editing));
  get("s-slot").hidden = !system;
  const uiKey = system ? (`ui${editing}` as const) : "ui";
  swatches("s-ui", Object.entries(APP_THEMES).filter(([, t]) => fits(t.light))
    .map(([id, { name, vars }]) => [id, name, vars.bg, vars.text, [vars.claude, vars.work, vars.ready]]), settings[uiKey], (v) => { update({ [uiKey]: v }); fill(); });
  const themeKey = system ? (`theme${editing}` as const) : "theme";
  swatches("s-theme", Object.entries(THEMES).filter(([, t]) => fits(isLight(t.background!)))
    .sort(([, a], [, b]) => Number(isLight(a.background!)) - Number(isLight(b.background!)))
    .map(([name, t]) => [name, name, t.background!, t.foreground!, [t.red!, t.green!, t.blue!]]), settings[themeKey], (v) => { update({ [themeKey]: v }); fill(); });
}

/** Las que usan un modelo, con cargo a tu cuota. Las demás solo dibujan. */
const MASCOT_COST: Record<string, string> = {
  "clawd-buddy": tr("Gasta tokens solo si hablas con Clawd (/clawd chat): cada respuesta envía a un modelo (haiku, salvo que lo cambies) parte de tu conversación."),
  "clawd-pet": tr("Gasta tokens al pedir ideas (/clawd ideas). Por defecto también las pide solo tras las respuestas: Telar lo desactiva la primera vez; /clawd ideas on lo reactiva."),
};
const mascotCost = (m: string) => MASCOT_COST[m] ?? (m ? tr("No gasta tokens: solo dibuja.") : "");

/** Los ajustes de otras pestañas que no hacen nada con su función desactivada. */
const OWNED: [control: string, feature: Feature][] = [
  ["s-rail", "map"], ["s-notify", "notify"], ["s-mascot", "mascot"], ["s-conv", "look"], ["s-skin", "look"],
  ["s-remoteControl", "remote"], ["s-phonePush", "remote"], ["s-deleteArchived", "archive"],
];

function fillFeatures() {
  for (const b of get("s-profile").children as HTMLCollectionOf<HTMLElement>) b.setAttribute("aria-pressed", String(b.dataset.v === settings.profile));
  for (const id of IDS) get<HTMLInputElement>(`f-${id}`).checked = on(id);
  for (const [control, feature] of OWNED) get<HTMLInputElement>(control).disabled = !on(feature);
}

/** Tocar una sola función pasa a «Personalizado», partiendo de lo que había. */
function setFeature(id: Feature, value: boolean) {
  const current = Object.fromEntries(IDS.map((i) => [i, on(i)]));
  update({ profile: "custom", features: { ...current, [id]: value } });
  fill();
}

function setProfile(profile: Profile) {
  // La primera vez, «Personalizado» parte de lo que se estaba usando.
  const seed = profile === "custom" && !Object.keys(settings.features).length;
  update({ profile, ...(seed && { features: Object.fromEntries(IDS.map((i) => [i, on(i)])) }) });
  fill();
}

function buildFeatures() {
  get("s-features").replaceChildren(...FEATURES.map(({ group, items }) => {
    const set = document.createElement("div");
    set.className = "set";
    const rows = document.createElement("div");
    rows.append(...items.map(([id, name]) => {
      const label = document.createElement("label");
      const input = Object.assign(document.createElement("input"), { type: "checkbox", id: `f-${id}` });
      input.onchange = () => setFeature(id, input.checked);
      label.append(name, input);
      return label;
    }));
    set.append(Object.assign(document.createElement("h3"), { textContent: group }), rows);
    return set;
  }));
  for (const b of get("s-profile").children as HTMLCollectionOf<HTMLElement>) b.onclick = () => setProfile(b.dataset.v as Profile);
}

/** Rellena los controles con los valores actuales. */
function fill() {
  const t = currentTheme(editedTheme());
  fillThemes();
  fillFeatures();
  get("skin-row").hidden = !settings.skins;
  get<HTMLSelectElement>("s-conv").value = settings.chat ? "chat" : settings.skins ? "skins" : "";
  for (const k of ["lang", "border", "skin", "font", "cursorStyle", "keepAwake", "plan", "minBattery", "saver", "shortcut"] as const) get<HTMLSelectElement>(`s-${k}`).value = settings[k];
  // El idioma se aplica al arrancar.
  get("s-lang-note").hidden = settings.lang === "auto" || settings.lang === LANG;
  for (const k of ["size", "lineHeight", "letterSpacing", "scrollback", "deleteArchived", "closeIdle"] as const) get<HTMLInputElement>(`s-${k}`).value = String(settings[k]);
  for (const k of ["autoUpdate", "ligatures", "cursorBlink", "showModel", "notify", "restore", "closeToTray", "remoteControl", "phonePush", "rail"] as const) get<HTMLInputElement>(`s-${k}`).checked = settings[k];
  get<HTMLSelectElement>("s-mascot").value = settings.mascot;
  get<HTMLInputElement>("s-shellProgram").value = settings.shellProgram;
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
    const panel = get(t.getAttribute("aria-controls")!);
    panel.hidden = !on;
    // La muestra es una sola: acompaña a la pestaña que la usa.
    if (on) panel.querySelector(".preview-slot")?.append(get("s-preview"));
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
  buildFeatures();
  options("s-skin", SKINS);
  options("s-font", [settings.font]);

  for (const k of ["lang", "border", "skin", "font", "cursorStyle", "keepAwake", "plan", "minBattery", "saver", "shortcut"] as const) {
    get<HTMLSelectElement>(`s-${k}`).onchange = (e) => { update({ [k]: (e.target as HTMLSelectElement).value }); if (k === "lang") fill(); };
  }
  for (const b of get("s-mode").children as HTMLCollectionOf<HTMLElement>) b.onclick = () => {
    editing = slot();
    update({ mode: b.dataset.v as Settings["mode"] });
    fill();
  };
  for (const b of get("s-slot").children as HTMLCollectionOf<HTMLElement>) b.onclick = () => {
    editing = b.dataset.v as typeof editing;
    drawPreview();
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
  for (const k of ["autoUpdate", "ligatures", "cursorBlink", "showModel", "notify", "restore", "closeToTray", "remoteControl", "phonePush", "rail"] as const) {
    get<HTMLInputElement>(`s-${k}`).onchange = (e) => update({ [k]: (e.target as HTMLInputElement).checked });
  }
  get<HTMLInputElement>("s-shellProgram").onchange = (e) => update({ shellProgram: (e.target as HTMLInputElement).value.trim() });
  for (const k of COLORS) {
    get<HTMLInputElement>(`s-${k}`).oninput = (e) =>
      update({ colors: { ...settings.colors, [editedTheme()]: { ...settings.colors[editedTheme()], [k]: (e.target as HTMLInputElement).value } } });
  }
  get("s-colors-reset").onclick = () => { update({ colors: { ...settings.colors, [editedTheme()]: {} } }); fill(); };
  systemLight.addEventListener("change", apply);
  // Al elegirla se descarga; si falla, vuelve a la que había.
  const mascot = get<HTMLSelectElement>("s-mascot");
  mascot.onchange = async () => {
    const note = get("s-mascot-note");
    const choice = mascot.value;
    if (!choice) { note.textContent = ""; return update({ mascot: "" }); }
    mascot.disabled = true;
    note.textContent = tr("Descargando…");
    try {
      await invoke("plugin_install", { name: choice === "clawd" ? "busy-clawd" : choice });
      update({ mascot: choice });
      note.textContent = `${tr("Listo: saldrá en los terminales que abras desde ahora.")} ${mascotCost(choice)}`;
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
    note.textContent = choice === "chat" ? tr("Se verá en los terminales que abras desde ahora. Los botones de copiar necesitan «Pantalla completa».") : "";
    if (choice === "skins") {
      conv.disabled = true;
      note.textContent = tr("Descargando…");
      try {
        await invoke("plugin_install", { name: "claude-skins" });
        note.textContent = tr("Listo: se verá en los terminales que abras desde ahora.");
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
  editing = slot();
  fill();
  // La muestra de colores solo se dibuja bien si su pestaña está a la vista.
  showTab(get("t-look"));
  dialog.showModal();
  preview = new Terminal({ ...termOptions(), cols: 38, rows: 14, disableStdin: true, allowProposedApi: true, cursorInactiveStyle: settings.cursorStyle });
  preview.open(get("s-preview"));
  joinLigatures(preview);
  // Como los terminales: con el dibujo por DOM las ligaduras no salen.
  try { preview.loadAddon(new WebglAddon()); } catch { /* sin WebGL */ }
  drawPreview();
  // xterm no dibuja el cursor hasta que recibe el foco por primera vez.
  preview.focus();
  get("t-look").focus();
  get("s-autostart-error").textContent = "";
  void invoke<boolean>("autostart_get").then((on) => (get<HTMLInputElement>("s-autostart").checked = on), console.error);
  const fonts = await invoke<string[]>("list_fonts");
  options("s-font", [...new Set([settings.font, ...fonts])].sort((a, b) => a.localeCompare(b)));
  fill();
}
