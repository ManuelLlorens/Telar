// La conversación de una sesión como página: desplazamiento al píxel, búsqueda, tus mensajes
// como índice y copia de cualquier bloque. Va encima del terminal, que sigue trabajando.
import { invoke } from "@tauri-apps/api/core";
import { LANG, tr } from "./i18n";
import { openUrl } from "@tauri-apps/plugin-opener";
import { el, iconButton, toast } from "./ui";

interface Message { mine: boolean; at: string; text: string }

export interface Reader {
  open: boolean;
  /** Abre o cierra; `remember` lo guarda para la próxima vez que se abra la sesión. */
  show: (open: boolean, remember?: boolean) => void;
  /** Añade lo que falte de la transcripción. */
  load: () => Promise<void>;
  /** Va al mensaje de una marca del mapa; falso si el lector está cerrado. */
  go: (mark: { at: string; text: string }) => boolean;
}

/** Las sesiones que se ven con el lector. */
export const readers = new Set<string>(JSON.parse(localStorage.getItem("readers") ?? "[]"));

function copyButton(text: string) {
  const b = iconButton("Copy", tr("Copiar"), () => void navigator.clipboard.writeText(text).then(() => {
    b.classList.add("done");
    setTimeout(() => b.classList.remove("done"), 1200);
  }), "ib copy");
  return b;
}

/** Extensiones con las que una palabra se toma por un archivo, y no «p. ej.» o «1.10». */
const EXT = "tsx?|jsx?|mjs|cjs|json[cl]?|rs|py|go|java|kt|cs|cpp|hpp|[ch]|rb|php|swift|md|txt|html?|s?css|toml|ya?ml|xml|sh|ps1|bat|cmd|sql|vue|svelte|lock|env|ini|cfg|conf|log|csv|svg|png|jpe?g|gif|webp|pdf|docx?|xlsx?|pptx?|zip|exe|msi|dll|deb|AppImage|sig|gradle|proto|typ|tex";

/** Código, negritas, enlaces de Markdown, direcciones y nombres de archivo (con su línea). */
const PARTS = new RegExp([
  "(`[^`\\n]+`)",
  "(\\*\\*[^*\\n]+\\*\\*)",
  "(\\[[^\\]\\n]+\\]\\([^)\\s]+\\))",
  "(https?://[^\\s<>\"'`]*[^\\s<>\"'`.,;:!?)\\]}*])",
  `(?<![\\p{L}\\p{N}_@.\\\\/-])((?:[A-Za-z]:[\\\\/]|~[\\\\/]|\\.{0,2}[\\\\/])?(?:[\\p{L}\\p{N}_@.-]+[\\\\/])*(?:[\\p{L}\\p{N}_@-]*\\.)+(?:${EXT})(?::\\d+(?:-\\d+)?)?)(?![\\p{L}\\p{N}_\\\\/-])`,
].join("|"), "u");

const URL_ONLY = /^https?:\/\/\S+$/;

/** Algo que se abre o se copia al pulsarlo. */
function pick(tag: string, text: string, value = text, isUrl = URL_ONLY.test(value)) {
  const node = el(tag, isUrl ? "link" : "pick", text);
  node.dataset[isUrl ? "url" : "copy"] = value;
  node.title = isUrl ? value : tr("Copiar");
  node.tabIndex = 0;
  node.setAttribute("role", isUrl ? "link" : "button");
  return node;
}

/** Nunca como HTML: cada trozo se añade como texto. */
function inline(into: HTMLElement, text: string) {
  // Con un grupo por clase, `split` da el texto suelto y, tras él, los cinco grupos.
  text.split(PARTS).forEach((part, i) => {
    if (!part) return;
    const kind = i % 6;
    if (kind === 1) into.append(pick("code", part.slice(1, -1)));
    else if (kind === 2) into.append(inline(el("strong"), part.slice(2, -2)));
    else if (kind === 3) {
      const [, label, target] = /^\[(.+)\]\((.+)\)$/.exec(part)!;
      into.append(pick("span", label.replace(/`/g, ""), target));
    } else if (kind === 4 || kind === 5) into.append(pick("span", part));
    else into.append(part);
  });
  return into;
}

/** Lo justo de Markdown: bloques de código, tablas, títulos y párrafos con sus saltos. */
function markdown(into: HTMLElement, text: string) {
  const lines = text.split(/\r?\n/);
  let para: string[] = [];
  const flush = () => {
    if (para.length) into.append(inline(el("p"), para.join("\n")));
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const fence = /^\s*(```+|~~~+)/.exec(lines[i])?.[1];
    if (fence) {
      flush();
      const code: string[] = [];
      while (++i < lines.length && !lines[i].trim().startsWith(fence)) code.push(lines[i]);
      const box = el("div", "code");
      box.append(el("pre", "", code.join("\n")), copyButton(code.join("\n")));
      into.append(box);
    } else if (lines[i].startsWith("|")) {
      flush();
      const rows = [lines[i]];
      while (lines[i + 1]?.startsWith("|")) rows.push(lines[++i]);
      into.append(inline(el("pre", "table"), rows.join("\n")));
    } else if (/^#{1,6} /.test(lines[i])) {
      flush();
      into.append(inline(el("h4"), lines[i].replace(/^#+ /, "")));
    } else if (!lines[i].trim()) flush();
    else para.push(lines[i]);
  }
  flush();
}

export function attachReader(host: HTMLElement, session: () => string, back: () => void): Reader {
  const box = el("div", "reader");
  const index = el("nav");
  index.setAttribute("aria-label", tr("Tus mensajes"));
  const page = el("div", "page");
  page.tabIndex = 0;
  const query = el("input") as HTMLInputElement;
  query.type = "search";
  query.placeholder = tr("Buscar en la conversación");
  const count = el("span", "count");
  const bar = el("header");
  const main = el("div", "column");
  main.append(bar, page);
  box.append(index, main);
  box.hidden = true;
  host.append(box);

  /** Abre la dirección o copia lo pulsado, salvo que se esté seleccionando texto. */
  function use(target: EventTarget | null) {
    const node = (target as HTMLElement).closest<HTMLElement>("[data-url], [data-copy]");
    if (!node || !getSelection()!.isCollapsed) return;
    const { url, copy } = node.dataset;
    if (url) void openUrl(url).catch(toast);
    else void navigator.clipboard.writeText(copy!).then(() => toast(tr("Copiado")), toast);
  }
  page.onclick = (e) => use(e.target);
  page.onkeydown = (e) => { if (e.key === "Enter") use(e.target); };

  let shownCount = 0;
  let loadedId = "";
  let messages: { at: string; text: string; node: HTMLElement }[] = [];
  let hits: Range[] = [];
  let hit = 0;

  const highlights = () => (CSS as unknown as { highlights?: Map<string, unknown> }).highlights;

  function step(to: number) {
    if (!hits.length) return;
    hit = (to + hits.length) % hits.length;
    count.textContent = `${hit + 1}/${hits.length}`;
    highlights()?.set("reader-current", new Highlight(hits[hit]));
    const at = hits[hit].getBoundingClientRect(), view = page.getBoundingClientRect();
    page.scrollTop += at.top - view.top - view.height / 3;
  }

  function search(jump = true) {
    hits = [];
    const word = query.value.toLowerCase();
    if (word) {
      const walker = document.createTreeWalker(page, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = node.textContent!.toLowerCase();
        for (let i = text.indexOf(word); i >= 0; i = text.indexOf(word, i + word.length)) {
          const range = new Range();
          range.setStart(node, i);
          range.setEnd(node, i + word.length);
          hits.push(range);
        }
      }
    }
    highlights()?.delete("reader-current");
    highlights()?.set("reader", new Highlight(...hits));
    count.textContent = word ? `${hits.length}` : "";
    // Lo más reciente es lo que antes se busca.
    if (jump) step(hits.length - 1);
  }

  function reveal(node: HTMLElement) {
    node.scrollIntoView({ block: "start", behavior: "smooth" });
  }

  async function load() {
    if (box.hidden) return;
    const id = session();
    const all = await invoke<Message[]>("session_read", { id });
    if (id !== session()) return;
    const atEnd = page.scrollHeight - page.scrollTop - page.clientHeight < 40;
    // La transcripción solo crece; si cambia de sesión o mengua, se rehace.
    if (id !== loadedId || all.length < shownCount) {
      page.replaceChildren();
      index.replaceChildren();
      messages = [];
      shownCount = 0;
    }
    const fresh = !shownCount;
    loadedId = id;
    if (!all.length) return page.replaceChildren(el("p", "none", tr("La sesión aún no tiene conversación.")));
    if (fresh) page.replaceChildren();
    for (const m of all.slice(shownCount)) {
      const node = el("article", m.mine ? "mine" : "");
      const head = el("header");
      const when = m.at ? new Date(m.at).toLocaleString(LANG, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "";
      head.append(el("b", "", m.mine ? tr("Tú") : "Claude"), el("span", "when", when), copyButton(m.text));
      node.append(head);
      markdown(node, m.text);
      page.append(node);
      messages.push({ at: m.at, text: m.text, node });
      if (m.mine) {
        const item = el("button", "", m.text.replace(/\s+/g, " ").slice(0, 120));
        item.onclick = () => reveal(node);
        index.append(item);
      }
    }
    const added = all.length - shownCount;
    shownCount = all.length;
    if (fresh || (added && atEnd)) {
      page.scrollTop = page.scrollHeight;
      index.scrollTop = index.scrollHeight;
    }
    if (added && query.value) search(false);
  }

  const reader: Reader = {
    open: false,
    load,
    show(open, remember) {
      reader.open = open;
      box.hidden = !open;
      if (remember) {
        open ? readers.add(session()) : readers.delete(session());
        localStorage.setItem("readers", JSON.stringify([...readers]));
      }
      if (!open) return back();
      page.focus({ preventScroll: true });
      void load().catch(console.error);
    },
    go(mark) {
      if (!reader.open) return false;
      const start = mark.text.slice(0, 80);
      const found = messages.find((m) => m.at === mark.at && m.text.includes(start)) ?? messages.find((m) => m.at >= mark.at);
      if (found) reveal(found.node);
      return true;
    },
  };

  bar.append(
    query, count,
    iconButton("ChevronUp", tr("Anterior"), () => step(hit - 1)),
    iconButton("ChevronDown", tr("Siguiente"), () => step(hit + 1)),
    iconButton("X", tr("Volver al terminal (Esc)"), () => { reader.show(false, true); document.getElementById("reader")!.setAttribute("aria-pressed", "false"); }),
  );
  query.oninput = () => search();
  query.onkeydown = (e) => { if (e.key === "Enter") step(hit + (e.shiftKey ? 1 : -1)); };
  box.onkeydown = (e) => {
    if (e.key !== "Escape") return;
    e.stopPropagation();
    reader.show(false, true);
    document.getElementById("reader")!.setAttribute("aria-pressed", "false");
  };
  return reader;
}
