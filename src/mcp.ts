import { Channel, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { ask } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { Terminal } from "@xterm/xterm";
import { tr } from "./i18n";
import { termOptions } from "./settings";

interface Server { name: string; target: string; state: "ok" | "auth" | "error" | "other"; detail: string }
interface Group { folder: string | null; servers: Server[] }
interface Deps {
  el: (tag: string, cls?: string, text?: string) => HTMLElement;
  toast: (msg: unknown) => void;
}

const WEB = "https://claude.ai/customize/connectors";
const DETAIL = { ok: tr("Conectado"), auth: tr("Falta autenticar"), error: tr("No conecta"), other: "" };
const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
let deps: Deps;
/** Carpeta del proyecto del panel: en ella se añaden los de ámbito local y de proyecto. */
let cwd: string | undefined;
let request = 0;
let login: { key: string; term: Terminal } | undefined;

async function load() {
  const mine = ++request;
  const list = get("m-list");
  list.replaceChildren(deps.el("p", "hint", tr("Comprobando los servidores… puede tardar unos segundos.")));
  try {
    const groups = await invoke<Group[]>("mcp_list", { cwd });
    if (mine !== request) return;
    // Cada grupo se gestiona desde su carpeta: de ella depende lo que ve «claude mcp».
    list.replaceChildren(...groups.filter((g) => g.servers.length).flatMap((g) => {
      const title = deps.el("h3", "", g.folder ? g.folder.split(/[\\/]/).filter(Boolean).pop() : tr("En todos los proyectos"));
      title.title = g.folder ?? "";
      return [title, ...g.servers.map((s) => row(s, g.folder ?? undefined))];
    }));
    if (!list.childElementCount) list.append(deps.el("p", "hint", tr("No hay servidores configurados.")));
  } catch (e) {
    if (mine === request) list.replaceChildren(deps.el("p", "hint", String(e)));
  }
}

function row(s: Server, folder: string | undefined) {
  const connector = s.name.startsWith("claude.ai ");
  const plugin = s.name.startsWith("plugin:");
  const origin = connector ? tr("Conector de claude.ai") : plugin ? tr("De un plugin") : "";
  const line = deps.el("div", "server");
  const info = deps.el("div", "info");
  info.append(
    deps.el("span", "", connector ? s.name.slice("claude.ai ".length) : s.name),
    deps.el("span", "sub", [DETAIL[s.state] || s.detail, origin, s.target].filter(Boolean).join(" · ")),
  );
  info.title = `${s.name}\n${s.target}\n${s.detail}`;
  line.append(deps.el("span", `dot ${s.state}`), info);
  if (s.state === "auth") {
    const b = deps.el("button", "", tr("Autenticar"));
    b.onclick = () => void authenticate(s.name, folder).catch(deps.toast);
    line.append(b);
  }
  // Los conectores se quitan en claude.ai y los de un plugin, con el plugin.
  if (!connector && !plugin) {
    const b = deps.el("button", "", tr("Quitar"));
    b.onclick = () => void remove(s.name, folder).catch(deps.toast);
    line.append(b);
  }
  return line;
}

async function remove(name: string, folder: string | undefined) {
  const ok = await ask(tr("Se quitará «{name}» de la configuración de Claude Code.", { name }), {
    title: tr("Quitar servidor MCP"), kind: "warning", okLabel: tr("Quitar"), cancelLabel: tr("Cancelar"),
  });
  if (!ok) return;
  await invoke("mcp_remove", { cwd: folder, name });
  await load();
}

function endLogin() {
  if (!login) return;
  void invoke("term_kill", { key: login.key });
  login.term.dispose();
  login = undefined;
  get("m-term").hidden = true;
}

async function authenticate(name: string, folder: string | undefined) {
  endLogin();
  const key = crypto.randomUUID();
  const term = new Terminal({ ...termOptions(), fontSize: 12 });
  const fit = new FitAddon();
  term.loadAddon(fit);
  term.loadAddon(new WebLinksAddon((_, uri) => void openUrl(uri).catch(deps.toast)));
  const box = get("m-term");
  box.hidden = false;
  term.open(box);
  fit.fit();
  term.onData((data) => void invoke("term_write", { key, data }).catch(deps.toast));
  term.attachCustomKeyEventHandler((e) => !(e.ctrlKey && e.key.toLowerCase() === "v"));
  login = { key, term };
  const output = new Channel<ArrayBuffer>();
  output.onmessage = (d) => { if (login?.key === key) term.write(new Uint8Array(d)); };
  try {
    await invoke("mcp_login", { key, name, cwd: folder, cols: term.cols, rows: term.rows, output });
    term.focus();
  } catch (e) {
    endLogin();
    throw e;
  }
}

/** Separa por espacios respetando las comillas; las barras de las rutas no escapan nada. */
const words = (s: string) => [...s.matchAll(/(?:"[^"]*"|[^\s"])+/g)].map((m) => m[0].replace(/"/g, ""));

function transportChanged() {
  const stdio = get<HTMLSelectElement>("m-transport").value === "stdio";
  get("m-target-label").textContent = stdio ? tr("Comando") : "URL";
  get("m-extra-label").textContent = stdio ? tr("Variables") : tr("Cabeceras");
  get<HTMLInputElement>("m-target").placeholder = stdio ? (navigator.userAgent.includes("Windows") ? "cmd /c " : "") + tr("npx -y nombre-del-paquete") : tr("https://ejemplo.com/mcp");
  get<HTMLTextAreaElement>("m-extra").placeholder = stdio ? tr("CLAVE=valor (una por línea)") : tr("Authorization: Bearer … (una por línea)");
}

async function add(form: HTMLFormElement) {
  const value = (id: string) => get<HTMLInputElement>(id).value.trim();
  const transport = value("m-transport");
  const button = form.querySelector("button")!;
  button.disabled = true;
  try {
    await invoke("mcp_add", {
      cwd,
      server: {
        name: value("m-name"), transport, scope: value("m-scope"),
        target: transport === "stdio" ? words(value("m-target")) : [value("m-target")],
        extra: value("m-extra").split("\n").map((l) => l.trim()).filter(Boolean),
      },
    });
    form.reset();
    transportChanged();
    form.closest("details")!.open = false;
    await load();
  } finally {
    button.disabled = false;
  }
}

export function initMcp(d: Deps) {
  deps = d;
  const form = get<HTMLFormElement>("m-form");
  // El aviso flotante queda detrás de un diálogo modal: los errores se muestran dentro.
  deps = { ...d, toast: (msg) => { get("m-folder").textContent = String(msg); } };
  get("m-reload").onclick = () => void load();
  get("m-web").onclick = () => void openUrl(WEB).catch(deps.toast);
  get("m-transport").onchange = transportChanged;
  form.onsubmit = (e) => { e.preventDefault(); void add(form).catch(deps.toast); };
  transportChanged();
  void listen<[string, number]>("term-exit", ({ payload: [key, code] }) => {
    if (login?.key !== key) return;
    login.term.write(`\r\n\x1b[2m${code ? tr("Terminado (código {code}).", { code }) : tr("Terminado.")}\x1b[0m\r\n`);
    if (!code) void load();
  });
}

/** La pestaña MCP del panel «Claude»; «Añadir» usa la carpeta del proyecto. */
export async function showMcp(folder: string | undefined) {
  cwd = folder;
  get("m-folder").textContent = "";
  for (const o of get<HTMLSelectElement>("m-scope").options) o.disabled = !folder && o.value !== "user";
  await load();
}

export function endMcp() {
  request++;
  endLogin();
}
