// Prompts que se repiten: se guardan aquí y se escriben en la sesión abierta.
import { tr } from "./i18n";

interface Deps {
  el: (tag: string, cls?: string, text?: string) => HTMLElement;
  paste: (text: string) => boolean;
}

const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
let deps: Deps;
const read = (): string[] => JSON.parse(localStorage.getItem("prompts") ?? "[]");

function write(list: string[]) {
  localStorage.setItem("prompts", JSON.stringify(list));
  draw();
}

export function savePrompt(text: string) {
  const clean = text.trim();
  if (clean) write([clean, ...read().filter((p) => p !== clean)]);
}

function draw() {
  const list = read();
  get("p-list").replaceChildren(...list.map((text) => {
    const row = deps.el("div", "prompt");
    const use = deps.el("button", "", text);
    use.title = text;
    use.onclick = () => { if (deps.paste(text)) get("prompts-menu").hidePopover(); };
    const remove = deps.el("button", "ib", "×");
    remove.title = tr("Quitar");
    remove.onclick = () => write(read().filter((p) => p !== text));
    row.append(use, remove);
    return row;
  }));
  if (!list.length) get("p-list").append(deps.el("p", "", tr("Aún no has guardado ningún prompt.")));
}

export function initPrompts(d: Deps) {
  deps = d;
  get("p-form").onsubmit = (e) => {
    e.preventDefault();
    const area = get<HTMLTextAreaElement>("p-new");
    savePrompt(area.value);
    area.value = "";
  };
  draw();
}
