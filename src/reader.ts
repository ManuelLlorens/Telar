// La conversación de una sesión como página: desplazamiento al píxel, búsqueda y copia de cualquier bloque. Va encima del terminal, que sigue trabajando.
import { invoke } from "@tauri-apps/api/core";
import { LANG, tr } from "./i18n";
import { openUrl } from "@tauri-apps/plugin-opener";
import { el, iconButton, toast } from "./ui";

interface Message { mine: boolean; at: string; text: string; images: [number, number][]; kind: "" | "tool" | "question" | "plan"; detail: string }

export interface Reader {
  open: boolean;
  /** Abre o cierra; `remember` lo guarda para la próxima vez que se abra la sesión. */
  show: (open: boolean, remember?: boolean) => void;
  /** Cómo está la sesión: «escribiendo…» o si espera una respuesta en el terminal. */
  status: (state: string) => void;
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

/** Una ruta o un nombre de archivo, con su línea si la lleva. */
const NAME = `(?:[A-Za-z]:[\\\\/]|~[\\\\/]|\\.{0,2}[\\\\/])?(?:[\\p{L}\\p{N}_@.-]+[\\\\/])*(?:[\\p{L}\\p{N}_@-]*\\.)+(?:${EXT})(?::\\d+(?:-\\d+)?)?`;
const FILE = new RegExp(`^${NAME}$`, "u");

/** Código, negritas, cursivas, tachados, enlaces de Markdown, direcciones y nombres de archivo (con su línea). */
const PARTS = new RegExp([
  "(`[^`\\n]+`)",
  "(\\*\\*[^*\\n]+\\*\\*)",
  "(~~[^~\\n]+~~)",
  "(?<![\\p{L}\\p{N}*\\\\/.])(\\*(?![\\s*./\\\\])[^*\\n]*(?<![\\s\\\\/])\\*)(?![\\p{L}\\p{N}*])",
  "(\\[[^\\]\\n]+\\]\\([^)\\s]+\\))",
  "(https?://[^\\s<>\"'`]*[^\\s<>\"'`.,;:!?)\\]}*])",
  `(?<![\\p{L}\\p{N}_@.\\\\/-])(${NAME})(?![\\p{L}\\p{N}_\\\\/-])`,
].join("|"), "u");

const URL_ONLY = /^https?:\/\/\S+$/;

/** Algo que al pulsarlo se abre (una dirección o un archivo) o se copia. */
function pick(tag: string, text: string, value = text) {
  const kind = URL_ONLY.test(value) ? "url" : FILE.test(value) ? "file" : "copy";
  const node = el(tag, kind === "copy" ? "pick" : "link", text);
  node.dataset[kind] = value;
  node.title = kind === "url" ? value : kind === "file" ? tr("Abrir {file} (clic derecho: copiar)", { file: value }) : tr("Copiar");
  node.tabIndex = 0;
  node.setAttribute("role", kind === "copy" ? "button" : "link");
  return node;
}

const PICTURE = /\.(png|jpe?g|gif|webp|svg)(:\d+)?$/i;

/** La hora si es de hoy; si no, la fecha entera. */
function when(at: string) {
  if (!at) return "";
  const date = new Date(at);
  const today = date.toDateString() === new Date().toDateString();
  return date.toLocaleString(LANG, { ...(today ? {} : { day: "numeric", month: "long", year: "numeric" }), hour: "2-digit", minute: "2-digit" });
}

/** Una imagen a tamaño completo; se cierra al pulsar. */
function zoom(src: string) {
  const dialog = el("dialog", "zoom") as HTMLDialogElement;
  const img = el("img") as HTMLImageElement;
  img.src = src;
  dialog.append(img);
  dialog.onclick = () => dialog.close();
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
}

/** Nunca como HTML: cada trozo se añade como texto. */
function inline(into: HTMLElement, text: string) {
  // Con un grupo por clase, `split` da el texto suelto y, tras él, los siete grupos.
  text.split(PARTS).forEach((part, i) => {
    if (!part) return;
    const kind = i % 8;
    if (kind === 1) into.append(pick("code", part.slice(1, -1)));
    else if (kind === 2) into.append(inline(el("strong"), part.slice(2, -2)));
    else if (kind === 3) into.append(inline(el("del"), part.slice(2, -2)));
    else if (kind === 4) into.append(inline(el("em"), part.slice(1, -1)));
    else if (kind === 5) {
      const [, label, target] = /^\[(.+)\]\((.+)\)$/.exec(part)!;
      into.append(pick("span", label.replace(/`/g, ""), target));
    } else if (kind === 6 || kind === 7) into.append(pick("span", part));
    else into.append(part);
  });
  return into;
}

const FENCE = /^(\s*)(```+|~~~+)\s*([^\s`]*)/;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const RULE = /^ {0,3}([-*_])(\s*\1){2,}\s*$/;
/** La fila de guiones bajo la cabecera de una tabla. */
const DIVIDER = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

/** Las celdas de una fila; un `|` escapado o entre comillas de código no separa. */
function cells(row: string) {
  const all = row.trim().replace(/^\|/, "").match(/(`[^`]*`|\\\||[^|])*(\||$)/g)!;
  if (all[all.length - 1] === "") all.pop();
  return all.map((c) => c.replace(/\|$/, "").replace(/\\\|/g, "|").trim());
}

function table(rows: string[]) {
  const align = cells(rows[1]).map((c) => (c.endsWith(":") ? (c.startsWith(":") ? "center" : "right") : ""));
  const node = el("table");
  [rows[0], ...rows.slice(2)].forEach((row, r) => {
    const tr = el("tr");
    cells(row).forEach((text, c) => {
      const cell = inline(el(r ? "td" : "th"), text);
      cell.style.textAlign = align[c] ?? "";
      tr.append(cell);
    });
    node.append(tr);
  });
  const scroll = el("div", "table");
  scroll.append(node);
  return scroll;
}

/**
 * Markdown sin HTML: bloques de código, tablas, títulos, listas, citas, reglas y párrafos con sus
 * saltos. Un bloque de código en Markdown se enseña ya compuesto, y se copia tal como venía.
 */
function markdown(into: HTMLElement, text: string) {
  const lines = text.split(/\r?\n/);
  let para: string[] = [];
  /** Las listas abiertas, de fuera adentro. */
  let lists: { indent: number; list: HTMLElement }[] = [];
  /** El texto del último elemento, que puede seguir en otra línea. */
  let item: HTMLElement | null = null;
  let itemText: string[] = [];
  const flush = () => {
    if (para.length) into.append(inline(el("p"), para.join("\n")));
    para = [];
    if (item) inline(item, itemText.join("\n"));
    item = null;
  };
  const end = () => { flush(); lists = []; };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const [, indent, fence, lang] = FENCE.exec(line) ?? [];
    const entry = RULE.test(line) ? null : ITEM.exec(line);
    if (fence) {
      end();
      const rendered = /^(markdown|md)$/i.test(lang);
      const code: string[] = [];
      /** Dentro de un bloque en Markdown, sus propios bloques de código no lo cierran. */
      let inner = "";
      while (++i < lines.length) {
        const [, , mark, info] = FENCE.exec(lines[i]) ?? [];
        const bare = mark && !info && lines[i].trim() === mark;
        if (inner) {
          if (bare && mark.startsWith(inner)) inner = "";
        } else if (bare && mark.startsWith(fence)) break;
        else if (rendered && mark && (info || !mark.startsWith(fence))) inner = mark;
        // La sangría del bloque no es parte del código.
        code.push(lines[i].replace(new RegExp(`^\\s{0,${indent.length}}`), ""));
      }
      const source = code.join("\n");
      const box = el("div", rendered ? "code rendered" : "code");
      if (rendered) markdown(box, source);
      else box.append(el("pre", "", source));
      box.append(copyButton(source));
      into.append(box);
    } else if (line.includes("|") && lines[i + 1]?.includes("|") && DIVIDER.test(lines[i + 1])) {
      end();
      const rows = [line, lines[++i]];
      while (lines[i + 1]?.includes("|")) rows.push(lines[++i]);
      into.append(table(rows));
    } else if (/^#{1,6} /.test(line)) {
      end();
      into.append(inline(el("h4"), line.replace(/^#+ /, "")));
    } else if (/^ {0,3}>/.test(line)) {
      end();
      const quoted = [line];
      while (/^ {0,3}>/.test(lines[i + 1] ?? "")) quoted.push(lines[++i]);
      const quote = el("blockquote");
      markdown(quote, quoted.map((q) => q.replace(/^ {0,3}> ?/, "")).join("\n"));
      into.append(quote);
    } else if (entry) {
      flush();
      const [, space, mark, rest] = entry;
      const depth = space.length;
      const tag = /\d/.test(mark) ? "ol" : "ul";
      while (lists.length && depth < lists[lists.length - 1].indent) lists.pop();
      let top = lists[lists.length - 1];
      if (!top || depth > top.indent || top.list.localName !== tag) {
        if (top && depth <= top.indent) lists.pop();
        const list = el(tag);
        if (tag === "ol") (list as HTMLOListElement).start = parseInt(mark, 10);
        (lists[lists.length - 1]?.list.lastElementChild ?? into).append(list);
        lists.push((top = { indent: depth, list }));
      }
      const li = el("li");
      const task = /^\[([ xX])\]\s+/.exec(rest);
      if (task) li.className = task[1] === " " ? "task" : "task done";
      item = el("span");
      itemText = [task ? rest.slice(task[0].length) : rest];
      li.append(item);
      top.list.append(li);
    } else if (RULE.test(line)) {
      end();
      into.append(el("hr"));
    } else if (!line.trim()) {
      flush();
      // Una lista sigue tras una línea en blanco si viene otro elemento o texto sangrado.
      const next = lines[i + 1] ?? "";
      if (!ITEM.test(next) && !/^\s/.test(next)) lists = [];
    } else if (item) itemText.push(line.trim());
    else if (lists.length && /^\s/.test(line)) {
      item = el("p");
      itemText = [line.trim()];
      lists[lists.length - 1].list.lastElementChild!.append(item);
    } else {
      lists = [];
      para.push(line);
    }
  }
  end();
}

export function attachReader(
  host: HTMLElement, session: () => string, back: () => void, cwd: string,
  /** Envía lo escrito a la sesión; falso si ahora no se puede. */
  send: (text: string) => boolean,
): Reader {
  const box = el("div", "reader");
  const page = el("div", "page");
  page.tabIndex = 0;
  const query = el("input") as HTMLInputElement;
  query.type = "search";
  query.placeholder = tr("Buscar en la conversación");
  const count = el("span", "count");
  const bar = el("header");
  const main = el("div", "column");
  const typing = el("p", "typing");
  typing.setAttribute("role", "status");
  const draft = el("textarea") as HTMLTextAreaElement;
  draft.rows = 1;
  draft.placeholder = tr("Escribe un mensaje");
  draft.setAttribute("aria-label", tr("Escribe un mensaje"));
  const composer = el("footer");
  main.append(bar, page, typing, composer);
  box.append(main);
  box.hidden = true;
  host.append(box);

  const copy = (text: string) => void navigator.clipboard.writeText(text).then(() => toast(tr("Copiado")), toast);

  /** Abre la dirección o el archivo, o copia lo pulsado, salvo que se esté seleccionando texto. */
  function use(target: EventTarget | null) {
    const node = (target as HTMLElement).closest<HTMLElement>("[data-url], [data-file], [data-copy]");
    if (!node || !getSelection()!.isCollapsed) return;
    const { url, file, copy: value } = node.dataset;
    if (url) void openUrl(url).catch(toast);
    else if (file) {
      void invoke<string>("find_file", { cwd, path: file.replace(/:\d+(-\d+)?$/, "") })
        .then((path) => invoke("open_file", { path, reveal: false }))
        .catch(toast);
    } else copy(value!);
  }
  page.onclick = (e) => use(e.target);
  page.onkeydown = (e) => { if (e.key === "Enter") use(e.target); };
  page.oncontextmenu = (e) => {
    const file = (e.target as HTMLElement).closest<HTMLElement>("[data-file]")?.dataset.file;
    if (file) copy(file);
  };

  let shownCount = 0;
  let loadedId = "";
  let messages: { at: string; text: string; node: HTMLElement; content: HTMLElement; gallery: HTMLElement; images: number; size: number }[] = [];
  let urls: string[] = [];
  /** Lo enviado desde aquí que aún no está en la transcripción. */
  let pending: HTMLElement[] = [];

  const toEnd = () => { page.scrollTop = page.scrollHeight; };
  const nearEnd = () => page.scrollHeight - page.scrollTop - page.clientHeight < 60;

  /** Las imágenes se piden al acercarse: una sesión larga puede tener cientos. */
  const waiting = new Map<Element, () => Promise<ArrayBuffer>>();
  const near = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const get = e.isIntersecting && waiting.get(e.target);
      if (!get) continue;
      near.unobserve(e.target);
      waiting.delete(e.target);
      const img = e.target as HTMLImageElement;
      get().then((bytes) => {
        // Sin el tipo, un SVG no se dibuja.
        const type = img.dataset.svg ? "image/svg+xml" : "";
        urls.push((img.src = URL.createObjectURL(new Blob([bytes], { type }))));
        const stay = nearEnd();
        img.onload = () => { if (stay) toEnd(); };
      }).catch(() => img.remove());
    }
  }, { root: page, rootMargin: "300px" });

  function picture(gallery: HTMLElement, get: () => Promise<ArrayBuffer>, svg = false) {
    const img = el("img") as HTMLImageElement;
    img.alt = tr("Imagen");
    if (svg) img.dataset.svg = "1";
    img.onclick = () => { if (img.src) zoom(img.src); };
    gallery.append(img);
    waiting.set(img, get);
    near.observe(img);
  }

  function addImages(m: { gallery: HTMLElement; images: number }, all: [number, number][], id: string) {
    for (const [offset, i] of all.slice(m.images)) picture(m.gallery, () => invoke("session_image", { id, offset, index: i }));
    m.images = all.length;
  }

  /** Lo dicho, lo hecho o lo preguntado. */
  function body(into: HTMLElement, m: Pick<Message, "text" | "kind" | "detail">) {
    into.replaceChildren();
    if (m.kind === "tool") {
      const more = el("details") as HTMLDetailsElement;
      more.append(el("summary", "", m.text), el("pre", "", m.detail));
      into.append(more);
      return;
    }
    if (!m.text) return;
    if (m.kind) into.append(el("b", "label", m.kind === "plan" ? tr("Plan") : tr("Pregunta de Claude")));
    markdown(into, m.text);
    if (m.kind && m.detail) into.append(el("p", "answer", m.detail));
    into.append(copyButton(m.text));
  }

  /**
   * Añade al bocadillo del mismo lado, o abre otro: los mensajes seguidos de uno van juntos, con
   * una sola hora debajo.
   */
  function bubble(mine: boolean, message: Pick<Message, "text" | "kind" | "detail">, time: string, alone = false) {
    const side = mine ? "mine" : "theirs";
    let group = page.lastElementChild as HTMLElement | null;
    if (alone || !group?.classList.contains(side)) {
      group = el("article", `${side} first`);
      group.append(el("div", "bubble"), el("span", "when"));
      page.append(group);
    }
    const node = el("div", `part ${message.kind}`);
    const content = el("div");
    const gallery = el("div", "gallery");
    body(content, message);
    node.append(content, gallery);
    group.firstElementChild!.append(node);
    group.lastElementChild!.textContent = time;
    return { node, content, gallery };
  }

  let hits: Range[] = [];
  let hit = 0;

  const highlights = () => (CSS as unknown as { highlights?: Map<string, unknown> }).highlights;

  function step(to: number) {
    if (!hits.length) return;
    hit = (to + hits.length) % hits.length;
    count.textContent = `${hit + 1}/${hits.length}`;
    highlights()?.set("reader-current", new Highlight(hits[hit]));
    const folded = hits[hit].startContainer.parentElement?.closest("details");
    if (folded) folded.open = true;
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
    const atEnd = nearEnd();
    // La transcripción solo crece; si cambia de sesión o mengua, se rehace.
    if (id !== loadedId || all.length < shownCount) {
      page.replaceChildren();
      urls.forEach((url) => URL.revokeObjectURL(url));
      urls = [];
      messages = [];
      pending = [];
      shownCount = 0;
    }
    const fresh = !shownCount;
    loadedId = id;
    if (!all.length) {
      if (!pending.length) page.replaceChildren(el("p", "none", tr("La sesión aún no tiene conversación.")));
      return;
    }
    if (fresh) page.replaceChildren();
    // Lo enviado ya está en la transcripción, o vuelve a ponerse al final.
    pending.forEach((p) => p.remove());
    if (all.slice(shownCount).some((m) => m.mine)) pending = [];
    // Una imagen puede llegar después que su mensaje.
    // Lo que devuelve una herramienta o tu respuesta llegan después que la petición.
    messages.forEach((m, i) => {
      addImages(m, all[i].images, id);
      if (m.size === all[i].detail.length) return;
      m.size = all[i].detail.length;
      const open = m.content.querySelector("details")?.open;
      body(m.content, all[i]);
      if (open) m.content.querySelector("details")!.open = true;
    });
    for (const m of all.slice(shownCount)) {
      const shown = { at: m.at, text: m.text, ...bubble(m.mine, m, when(m.at)), images: 0, size: m.detail.length };
      const { node, gallery } = shown;
      messages.push(shown);
      addImages(shown, m.images, id);
      if (!m.mine && !m.kind) {
        const named = new Set([...node.querySelectorAll<HTMLElement>("[data-file]")].map((n) => n.dataset.file!).filter((v) => PICTURE.test(v)).map((v) => v.replace(/:\d+$/, "")));
        for (const path of named) picture(gallery, () => invoke<ArrayBuffer>("file_image", { cwd, path }).then((b) => (b.byteLength ? b : Promise.reject())), /\.svg$/i.test(path));
      }
    }
    const added = all.length - shownCount;
    shownCount = all.length;
    page.append(...pending);
    if (fresh || (added && atEnd)) {
      toEnd();
    }
    if (added && query.value) search(false);
  }

  function submit() {
    const text = draft.value.trim();
    if (!text || !send(text)) return;
    draft.value = "";
    draft.style.height = "";
    page.querySelector(".none")?.remove();
    const { node } = bubble(true, { text, kind: "", detail: "" }, "🕓", true);
    pending.push(node.closest("article")!);
    toEnd();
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
      draft.focus({ preventScroll: true });
      void load().catch(console.error);
    },
    status(state) {
      const text = state === "busy" ? tr("Claude está escribiendo…") : state === "wait" ? tr("Claude te espera: contesta en el terminal o en la pregunta de abajo.") : state === "ended" ? tr("La sesión está cerrada.") : "";
      if (typing.textContent !== text) typing.textContent = text;
      draft.disabled = state === "ended";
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
  composer.append(draft, iconButton("Send", tr("Enviar (Intro)"), submit, "ib send"));
  draft.oninput = () => {
    draft.style.height = "";
    draft.style.height = `${draft.scrollHeight}px`;
  };
  draft.onkeydown = (e) => {
    if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
    e.preventDefault();
    submit();
  };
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
