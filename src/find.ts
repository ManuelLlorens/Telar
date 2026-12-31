// Buscar en lo dicho en una sesión: tus prompts y las respuestas de Claude.
import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import { savePrompt } from "./prompts";
import { LANG, tr } from "./i18n";

interface Message { mine: boolean; at: string; snippet: string; text: string }
interface Deps {
  el: (tag: string, cls?: string, text?: string) => HTMLElement;
  /** Deja el texto escrito en la sesión abierta, sin enviarlo. */
  paste: (text: string) => boolean;
}

const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
let deps: Deps;
let session = "";
let title = "";
let asked = 0;
let timer = 0;
/** Mensaje por el que abrir la lista, desde el mapa de la conversación. */
let goal = "";

/** Como el lado nativo: sin mayúsculas ni acentos, carácter a carácter para no mover posiciones. */
const fold = (s: string) => Array.from(s, (c) => c.normalize("NFD")[0].toLowerCase()[0]).join("");

/** El texto con las palabras buscadas marcadas. */
function marked(text: string, words: string[]) {
  const chars = Array.from(text), folded = fold(text), out = document.createDocumentFragment();
  let from = 0;
  while (from < chars.length) {
    let at = -1, size = 0;
    for (const w of words) {
      const i = folded.indexOf(w, from);
      if (i >= 0 && (at < 0 || i < at)) [at, size] = [i, w.length];
    }
    if (at < 0) break;
    out.append(chars.slice(from, at).join(""), deps.el("mark", "", chars.slice(at, at + size).join("")));
    from = at + size;
  }
  out.append(chars.slice(from).join(""));
  return out;
}

async function search() {
  const mine = ++asked;
  const query = get<HTMLInputElement>("f-query").value;
  const found = await invoke<Message[]>("session_search", { id: session, query, who: get<HTMLSelectElement>("f-who").value })
    .catch((e) => String(e));
  if (mine !== asked) return;
  const count = get("f-count"), list = get("f-list");
  if (typeof found === "string") { count.textContent = found; return list.replaceChildren(); }
  count.textContent = !found.length ? tr("Sin resultados.") : found.length < 200 ? tr("Resultados: {n}", { n: found.length }) : tr("Los 200 más recientes: afina la búsqueda para ver otros.");
  const words = fold(query).split(/\s+/).filter(Boolean);
  list.replaceChildren(...found.map((m) => {
    const item = deps.el("details") as HTMLDetailsElement;
    item.dataset.at = m.at;
    const head = deps.el("summary");
    const when = m.at ? new Date(m.at).toLocaleString(LANG, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "";
    head.append(deps.el("b", m.mine ? "" : "claude", m.mine ? tr("Tú") : "Claude"), deps.el("span", "when", when), marked(m.snippet, words));
    const body = deps.el("pre");
    item.append(head, body);
    item.ontoggle = () => { if (item.open && !body.hasChildNodes()) { body.append(marked(m.text, words)); item.append(actions(m)); } };
    return item;
  }));
  list.scrollTop = 0;
  if (!goal) return;
  // Van del más reciente al más antiguo: el primero que no es posterior.
  const item = [...list.children as HTMLCollectionOf<HTMLDetailsElement>].find((i) => i.dataset.at! <= goal);
  goal = "";
  if (!item) return;
  item.open = true;
  item.scrollIntoView({ block: "start" });
}

function actions(m: Message) {
  const bar = deps.el("div", "actions");
  const add = (label: string, run: (b: HTMLElement) => void) => {
    const b = deps.el("button", "", label);
    b.onclick = () => run(b);
    bar.append(b);
  };
  add(tr("Copiar"), (b) => void navigator.clipboard.writeText(m.text).then(() => { b.textContent = tr("Copiado"); }));
  if (m.mine) {
    add(tr("Escribir en la sesión"), () => { if (deps.paste(m.text)) get<HTMLDialogElement>("find-dialog").close(); });
    add(tr("Guardar como prompt"), (b) => { savePrompt(m.text); b.textContent = tr("Guardado"); });
  }
  return bar;
}

async function exportAll() {
  const path = await save({ defaultPath: `${title.replace(/[\\/:*?"<>|]+/g, " ").trim().slice(0, 60) || "sesion"}.md`, filters: [{ name: "Markdown", extensions: ["md"] }] });
  if (!path) return;
  await invoke("session_export", { id: session, title, path });
  get("f-count").textContent = tr("Conversación exportada.");
}

export function openFind(id: string, name = "", at = "") {
  goal = at;
  get<HTMLSelectElement>("f-who").value = at ? "all" : get<HTMLSelectElement>("f-who").value;
  session = id;
  title = name;
  get("f-list").replaceChildren();
  get("f-count").textContent = "";
  get<HTMLInputElement>("f-query").value = "";
  get<HTMLDialogElement>("find-dialog").showModal();
  get("f-query").focus();
  void search();
}

export function initFind(d: Deps) {
  deps = d;
  get("f-query").oninput = () => { clearTimeout(timer); timer = window.setTimeout(() => void search(), 200); };
  get("f-who").onchange = () => void search();
  get("f-export").onclick = () => void exportAll().catch((e) => { get("f-count").textContent = String(e); });
}
