import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { tr } from "./i18n";
import { iconButton } from "./ui";

interface Task { id: string; text: string; status: string }
interface Touched { path: string; created: boolean; edits: number; exists: boolean }
interface Image { offset: number; index: number; label: string }
export interface Detail { tasks: Task[]; appPlan: boolean; planDoc: string | null; files: Touched[]; images: Image[]; background: Background[]; links: string[] }
export interface Background { id: string; label: string; at: string; output?: string | null; progress?: number | null; foreground?: boolean }
/** Dónde iba la sesión y qué tiene en marcha por detrás. */
export interface Context { id: string; recap?: string | null; last?: string | null; running: Background[] }

interface Deps {
  el: (tag: string, cls?: string, text?: string) => HTMLElement;
  iconButton: (name: "FolderOpen" | "FileDiff", label: string, onclick: () => void) => HTMLElement;
  toast: (msg: unknown) => void;
  /** Escribe en el terminal de la sesión; falso si ahora no se puede. */
  send: (id: string, text: string) => boolean;
}

const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const thumbs = new Map<string, Promise<string>>();
let deps: Deps;
let sig = "";
let images: Image[] = [];
let session = "";
let viewing = -1;
let viewUrl = "";

const bytes = (id: string, i: Image) =>
  invoke<ArrayBuffer>("session_image", { id, offset: i.offset, index: i.index });

/** Miniatura reducida: las capturas originales ocupan demasiada memoria para tenerlas todas. */
function thumb(id: string, i: Image) {
  const key = `${id}:${i.offset}:${i.index}`;
  let t = thumbs.get(key);
  if (!t) {
    t = bytes(id, i).then(async (b) => {
      const bmp = await createImageBitmap(new Blob([b]), { resizeWidth: 320, resizeQuality: "medium" });
      const c = document.createElement("canvas");
      [c.width, c.height] = [bmp.width, bmp.height];
      c.getContext("2d")!.drawImage(bmp, 0, 0);
      bmp.close();
      return c.toDataURL("image/webp", 0.8);
    });
    thumbs.set(key, t);
    t.catch(() => thumbs.delete(key));
  }
  return t;
}

const lazy = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    lazy.unobserve(e.target);
    const img = e.target as HTMLImageElement;
    const i = images[Number(img.dataset.i)];
    if (i) thumb(session, i).then((src) => (img.src = src), () => img.parentElement?.classList.add("bad"));
  }
}, { rootMargin: "200px" });

async function view(n: number) {
  const i = images[n];
  if (!i) return;
  viewing = n;
  try {
    const url = URL.createObjectURL(new Blob([await bytes(session, i)]));
    if (viewing !== n) return URL.revokeObjectURL(url);
    URL.revokeObjectURL(viewUrl);
    viewUrl = url;
    get<HTMLImageElement>("v-img").src = url;
    get("v-label").textContent = `${i.label} · ${tr("{n} de {total}", { n: images.length - n, total: images.length })}`;
    if (!get<HTMLDialogElement>("viewer").open) get<HTMLDialogElement>("viewer").showModal();
  } catch (e) {
    deps.toast(e);
  }
}

function section(title: string, count: string, ...body: HTMLElement[]) {
  const s = deps.el("section");
  const h = deps.el("h3", "", title);
  h.append(deps.el("span", "", count));
  s.append(h, ...body);
  return s;
}

// La app de escritorio deja el último paso «en curso» y lo da por hecho al acabar el turno.
const statusOf = (d: Detail, busy: boolean, t: Task) => {
  if (d.appPlan && !busy && t.status === "in_progress") return "completed";
  // Claude no siempre marca lo que empieza: trabajando y sin ninguna en curso, es la primera pendiente.
  if (busy && t.status === "pending" && !d.tasks.some((x) => x.status === "in_progress") && d.tasks.find((x) => x.status === "pending") === t) return "in_progress";
  return t.status;
};

/** Tareas hechas y totales; nada si la sesión no lleva lista. */
export function progress(d: Detail | undefined, busy: boolean) {
  if (!d?.tasks.length) return undefined;
  return { done: d.tasks.filter((t) => statusOf(d, busy, t) === "completed").length, total: d.tasks.length };
}

export const loadDetail = (id: string) => invoke<Detail | null>("session_detail", { id });

export function planSection(d: Detail, busy: boolean) {
  const status = (t: Task) => statusOf(d, busy, t);
  const list = deps.el("ul", "plan");
  for (const t of d.tasks) {
    const li = deps.el("li", status(t), t.text);
    li.setAttribute("aria-label", `${t.text} (${tr({ completed: "hecha", in_progress: "en curso" }[status(t)] ?? "pendiente")})`);
    list.append(li);
  }
  const body: HTMLElement[] = d.tasks.length ? [list] : [];
  if (d.planDoc) {
    const b = deps.el("button", "link", tr("Ver el plan completo"));
    b.onclick = () => {
      get("p-text").textContent = d.planDoc;
      get<HTMLDialogElement>("plan-doc").showModal();
    };
    body.push(b);
  }
  if (!body.length) body.push(deps.el("p", "hint", tr("Aparecerá cuando Claude organice el trabajo en tareas.")));
  const count = progress(d, busy);
  return section(tr("Plan"), count ? tr("{n} de {total}", { n: count.done, total: count.total }) : "", ...body);
}

function progressBar(pct: number) {
  const box = deps.el("div", "meter");
  const track = deps.el("b");
  const fill = deps.el("i");
  fill.style.width = `${pct}%`;
  track.append(fill);
  box.append(track, deps.el("span", "", `${pct} %`));
  box.title = tr("Último avance que ha escrito la orden");
  return box;
}

/** La salida de una orden en segundo plano, al día mientras la ventana esté abierta. */
export function showOutput(id: string, b: Background) {
  const dialog = get<HTMLDialogElement>("output-dialog");
  const pre = get("o-text");
  let timer = 0;
  get("o-title").textContent = b.label;
  get("o-state").textContent = "";
  pre.textContent = "";
  const read = async () => {
    try {
      const out = await invoke<{ text: string; running: boolean; progress: number | null }>("task_output", { id, task: b.id });
      // Si estabas al final, se sigue lo nuevo; si subiste a leer, no se mueve.
      const atEnd = pre.scrollHeight - pre.scrollTop - pre.clientHeight < 20;
      const text = out.text || tr("Todavía no ha escrito nada.");
      if (pre.textContent !== text) {
        pre.textContent = text;
        if (atEnd) pre.scrollTop = pre.scrollHeight;
      }
      get("o-state").textContent = [out.running ? tr("En marcha") : tr("Terminada"), out.progress != null && `${out.progress} %`].filter(Boolean).join(" · ");
    } catch (e) {
      get("o-state").textContent = String(e);
    }
    if (dialog.open) timer = window.setTimeout(read, 1000);
  };
  dialog.onclose = () => clearTimeout(timer);
  dialog.showModal();
  void read();
}

export function contextParts(c: Context) {
  const parts: HTMLElement[] = [];
  if (c.recap) parts.push(deps.el("p", "recap", c.recap));
  if (c.last) {
    const p = deps.el("p", "last", c.last);
    p.prepend(deps.el("b", "", tr("Tú: ")));
    parts.push(p);
  }
  if (c.running.length) {
    const list = deps.el("ul", "running");
    list.setAttribute("aria-label", tr("Órdenes en marcha"));
    for (const b of c.running) {
      const li = deps.el("li", "", b.output ? "" : b.label);
      if (b.output) {
        const open = deps.el("button", "link", b.label);
        open.title = tr("Ver su salida");
        open.onclick = () => showOutput(c.id, b);
        li.append(open);
      }
      if (b.progress != null) li.append(progressBar(b.progress));
      list.append(li);
    }
    parts.push(deps.el("p", "hint", tr("Órdenes en marcha:")), list);
  }
  return parts;
}

function imageSection(d: Detail) {
  const grid = deps.el("div", "thumbs");
  // Lo más reciente primero; los índices siguen siendo los de la conversación.
  for (let n = d.images.length - 1; n >= 0; n--) {
    const b = deps.el("button", "thumb");
    const img = document.createElement("img");
    img.alt = d.images[n].label;
    img.dataset.i = String(n);
    b.title = d.images[n].label;
    b.onclick = () => void view(n);
    b.append(img);
    grid.append(b);
    lazy.observe(img);
  }
  return section(tr("Imágenes"), d.images.length ? String(d.images.length) : "",
    d.images.length ? grid : deps.el("p", "hint", tr("Las que Claude lea o capture, y las que tú le envíes.")));
}

/** Las líneas del diff que se pueden comentar, con su caja si la tienen abierta. */
const notes = new Map<string, HTMLInputElement>();

function updateSend() {
  get<HTMLButtonElement>("d-send").disabled = ![...notes.values()].some((i) => i.value.trim());
}

function diffLine(text: string) {
  const kind = ({ "+": "add", "-": "del", "@": "hunk" } as Record<string, string>)[text[0]] ?? "";
  const line = deps.el("span", kind, text || " ");
  // Las cabeceras y las notas de Git no son código que comentar.
  if (kind === "hunk" || text.startsWith("\\")) return line;
  let input: HTMLInputElement | undefined;
  const toggle = () => {
    if (input) {
      input.remove();
      notes.delete(text);
      input = undefined;
    } else {
      input = document.createElement("input");
      input.placeholder = tr("Qué quieres que cambie aquí");
      input.setAttribute("aria-label", tr("Comentario sobre {line}", { line: text }));
      input.oninput = updateSend;
      line.after(input);
      notes.set(text, input);
      input.focus();
    }
    updateSend();
  };
  line.tabIndex = 0;
  line.setAttribute("role", "button");
  line.onclick = () => { if (!getSelection()?.toString()) toggle(); };
  line.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } };
  return line;
}

async function showDiff(id: string, path: string) {
  const lines = await invoke<string[]>("session_diff", { id, path });
  get("d-title").textContent = path.split(/[\\/]/).pop()!;
  get("d-title").title = path;
  notes.clear();
  updateSend();
  get("d-text").replaceChildren(...(lines.length ? lines.map(diffLine) : [
    deps.el("span", "", tr("Sin cambios registrados: lo que se modifica con órdenes de consola no guarda el detalle.")),
  ]));
  get("d-hint").hidden = !lines.length;
  const dialog = get<HTMLDialogElement>("diff-dialog");
  get("d-send").onclick = () => {
    const comments = [...notes].filter(([, i]) => i.value.trim()).map(([line, i]) => tr("- En «{line}»: {note}", { line: line.trim(), note: i.value.trim() }));
    if (deps.send(id, `${tr("Comentarios sobre tus cambios en {path}:", { path })}\n${comments.join("\n")}`)) dialog.close();
  };
  dialog.showModal();
}

function fileSection(d: Detail, cwd: string, id: string) {
  const open = (path: string, reveal: boolean) => void invoke("open_file", { path, reveal }).catch(deps.toast);
  const flat = (p: string) => p.replace(/\//g, "\\").toLowerCase();
  const rows = d.files.map((f) => {
    const row = deps.el("div", `file${f.exists ? "" : " gone"}`);
    const cut = Math.max(f.path.lastIndexOf("\\"), f.path.lastIndexOf("/"));
    let dir = f.path.slice(0, cut);
    if (flat(`${dir}/`).startsWith(flat(`${cwd}/`))) dir = dir.slice(cwd.length).replace(/^[\\/]/, "");
    const b = deps.el("button", "main") as HTMLButtonElement;
    b.append(deps.el("span", "t", f.path.slice(cut + 1)), deps.el("span", "dir", dir));
    b.append(deps.el("span", "kind", tr(!f.exists ? "borrado" : f.created ? "nuevo" : "editado")));
    b.title = f.path;
    b.disabled = !f.exists;
    b.onclick = () => open(f.path, false);
    row.append(b);
    if (f.edits) row.append(deps.iconButton("FileDiff", tr("Ver los cambios"), () => void showDiff(id, f.path).catch(deps.toast)));
    if (f.exists) row.append(deps.iconButton("FolderOpen", tr("Mostrar en su carpeta"), () => open(f.path, true)));
    return row;
  });
  return section(tr("Archivos"), rows.length ? String(rows.length) : "",
    ...(rows.length ? rows : [deps.el("p", "hint", tr("Los que Claude cree o edite en esta sesión."))]));
}

function linkSection(d: Detail) {
  const rows = [...d.links].reverse().map((url) => {
    const b = deps.el("button", "url", url.replace(/^https?:\/\//, "").replace(/\/$/, ""));
    b.title = url;
    b.onclick = () => void openUrl(url).catch(deps.toast);
    return b;
  });
  return section(tr("Enlaces"), rows.length ? String(rows.length) : "",
    ...(rows.length ? rows : [deps.el("p", "hint", tr("Los que Claude escriba en sus respuestas."))]));
}

export function initPanel(d: Deps) {
  deps = d;
  const viewer = get<HTMLDialogElement>("viewer");
  // La lista va de más reciente a más antigua: «siguiente» baja en el índice.
  const step = (by: number) => { if (images[viewing + by]) void view(viewing + by); };
  get("v-prev").onclick = () => step(1);
  get("v-next").onclick = () => step(-1);
  viewer.onkeydown = (e) => {
    if (e.key === "ArrowLeft") step(1);
    if (e.key === "ArrowRight") step(-1);
  };
  viewer.onclick = (e) => { if (e.target === viewer) viewer.close(); };
  viewer.onclose = () => {
    viewing = -1;
    get<HTMLImageElement>("v-img").removeAttribute("src");
    URL.revokeObjectURL(viewUrl);
  };
}

export async function refreshPanel(tab: { id: string; cwd: string; state: string } | undefined, context: (d: Detail) => Context) {
  if (get("panel").hidden || !tab) return;
  const { id, cwd } = tab;
  const busy = tab.state === "busy" || tab.state === "wait";
  const d = await invoke<Detail | null>("session_detail", { id })
    ?? { tasks: [], appPlan: false, planDoc: null, files: [], images: [], background: [], links: [] };
  const about = context(d);
  get("panel").classList.toggle("busy", tab.state === "busy");
  const next = JSON.stringify([id, busy, d, about]);
  if (next === sig) return;
  sig = next;
  const box = get("panel");
  const scroll = session === id ? box.scrollTop : 0;
  // Si ha crecido la lista, el visor sigue en la misma imagen: solo se añade al final.
  session = id;
  images = d.images;
  lazy.disconnect();
  const parts = contextParts(about);
  // Pulsa el botón de la barra: así queda igual que al ocultarlo desde allí.
  const close = iconButton("X", tr("Ocultar el panel (Ctrl+Mayús+E)"), () => get("details").click(), "ib close");
  box.replaceChildren(close, ...(parts.length ? [section(tr("Dónde iba"), "", ...parts)] : []), planSection(d, busy), linkSection(d), imageSection(d), fileSection(d, cwd, id));
  box.scrollTop = scroll;
}
