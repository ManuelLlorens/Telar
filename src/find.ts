// Buscar en lo dicho en una sesión: tus prompts y las respuestas de Claude.
import { invoke } from "@tauri-apps/api/core";
import { LANG, tr } from "./i18n";

interface Message { mine: boolean; at: string; snippet: string; text: string }
interface Deps { el: (tag: string, cls?: string, text?: string) => HTMLElement }

const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
let deps: Deps;
let session = "";
let asked = 0;
let timer = 0;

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
    const head = deps.el("summary");
    const when = m.at ? new Date(m.at).toLocaleString(LANG, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "";
    head.append(deps.el("b", m.mine ? "" : "claude", m.mine ? tr("Tú") : "Claude"), deps.el("span", "when", when), marked(m.snippet, words));
    const body = deps.el("pre");
    item.append(head, body);
    item.ontoggle = () => { if (item.open && !body.hasChildNodes()) body.append(marked(m.text, words)); };
    return item;
  }));
  list.scrollTop = 0;
}

export function openFind(id: string) {
  session = id;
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
}
