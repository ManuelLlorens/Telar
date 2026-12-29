// El panel «Claude»: lo que Claude Code permite configurar, para un proyecto y para todos.
import { invoke } from "@tauri-apps/api/core";
import { ask } from "@tauri-apps/plugin-dialog";
import { LANG, tr } from "./i18n";
import { endMcp, showMcp } from "./mcp";

type Scope = "user" | "project" | "local";
interface File { path: string; name: string; scope: Scope; exists: boolean }
interface Item { name: string; scope: Scope; about: string; path: string; on: boolean }
interface Permissions { scope: Scope; path: string; allow: string[]; ask: string[]; deny: string[]; mode: string | null; error: string | null }
interface Hook { scope: Scope; event: string; matcher: string; command: string }
interface Overview { docs: File[]; memory: File[]; permissions: Permissions[]; cleanup: number | null; skills: Item[]; agents: Item[]; hooks: Hook[] }
interface Plugin { id: string; scope: string; enabled: boolean; projectPath?: string }
interface Deps {
  el: (tag: string, cls?: string, text?: string) => HTMLElement;
  /** Abre una sesión en la carpeta que genera su CLAUDE.md. */
  init: (folder: string) => void;
}

const SCOPE: Record<Scope, string> = { user: tr("Todos los proyectos"), project: tr("Este proyecto"), local: tr("Este proyecto, solo para ti") };
const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
let deps: Deps;
/** Raíz del proyecto; sin ella solo sale lo común a todos. */
let project: string | undefined;
let data: Overview;
let asked = 0;
/** Lo que está abierto en cada editor, con lo leído del disco para no pisar cambios ajenos. */
const open: Record<"docs" | "memory", { file?: File; read: string }> = { docs: { read: "" }, memory: { read: "" } };

const fail = (e: unknown) => { get("k-error").textContent = String(e); };
const hint = (text: string) => deps.el("p", "hint", text);
const run = (job: Promise<unknown>) => { get("k-error").textContent = ""; void job.catch(fail); };

/** Lo escrito que aún no se ha guardado. */
const changed = (area: HTMLTextAreaElement) => area.dataset.saved !== undefined && area.value !== area.dataset.saved;
const discard = async (areas: HTMLTextAreaElement[]) => !areas.some(changed) || ask(tr("Hay cambios sin guardar. ¿Descartarlos?"), {
  title: "Claude", kind: "warning", okLabel: tr("Descartar"), cancelLabel: tr("Cancelar"),
});
function fill(area: HTMLTextAreaElement, text: string) {
  area.value = text;
  area.dataset.saved = area.value;
}

// ---------- CLAUDE.md y memoria ----------

const editor = (kind: "docs" | "memory") => get(`k-${kind}`).querySelector("textarea")!;

async function show(kind: "docs" | "memory", file: File | undefined) {
  const state = open[kind], area = editor(kind);
  if (file?.path !== state.file?.path && !(await discard([area]))) return;
  const read = file ? await invoke<string>("claude_read", { project, path: file.path }) : "";
  state.file = file;
  state.read = read;
  fill(area, read);
  for (const b of get(`k-${kind}`).querySelectorAll<HTMLElement>(".files button")) b.setAttribute("aria-current", String(b.dataset.path === file?.path));
  get(`k-${kind}`).querySelector<HTMLElement>(".editor")!.hidden = !file;
  if (!file) return;
  get(`k-${kind}`).querySelector(".path")!.textContent = file.exists ? file.path : tr("{path} (se creará al guardar)", { path: file.path });
  const forget = get(`k-${kind}`).querySelector<HTMLElement>(".forget");
  if (forget) forget.hidden = file.name === "MEMORY.md";
}

function files(kind: "docs" | "memory", list: File[], empty: string) {
  const box = get(`k-${kind}`).querySelector(".files")!;
  box.replaceChildren(...list.map((f) => {
    const b = deps.el("button", f.exists ? "" : "missing", f.name);
    if (kind === "docs") b.append(deps.el("span", "sub", SCOPE[f.scope]));
    b.dataset.path = f.path;
    b.onclick = () => run(show(kind, f));
    return b;
  }));
  if (!list.length) box.append(hint(empty));
}

async function save(kind: "docs" | "memory") {
  const { file, read } = open[kind];
  if (!file) return;
  const now = await invoke<string>("claude_read", { project, path: file.path });
  if (now !== read && !(await ask(tr("El archivo ha cambiado desde que lo abriste. ¿Sustituirlo por lo que tienes en el editor?"), {
    title: "Claude", kind: "warning", okLabel: tr("Sustituir"), cancelLabel: tr("Cancelar"),
  }))) return;
  const area = editor(kind);
  // El cuadro de texto deja los saltos en LF: se respeta lo que traía el archivo.
  const content = read.includes("\r\n") ? area.value.replace(/\n/g, "\r\n") : area.value;
  await invoke("claude_write", { project, path: file.path, content });
  open[kind].read = content;
  area.dataset.saved = area.value;
  if (!file.exists) await load();
}

async function forget() {
  const file = open.memory.file;
  if (!file) return;
  if (!(await ask(tr("Se borrará «{name}» de la memoria de Claude. No se puede deshacer.", { name: file.name }), {
    title: tr("Borrar recuerdo"), kind: "warning", okLabel: tr("Borrar"), cancelLabel: tr("Cancelar"),
  }))) return;
  await invoke("claude_forget", { project, path: file.path });
  editor("memory").dataset.saved = editor("memory").value;
  open.memory = { read: "" };
  await load();
}

// ---------- permisos ----------

const RULES = ["allow", "ask", "deny"] as const;

function drawScope() {
  const p = data.permissions.find((p) => p.scope === get<HTMLSelectElement>("k-scope").value) ?? data.permissions[0];
  for (const r of RULES) fill(get<HTMLTextAreaElement>(`k-${r}`), p[r].join("\n"));
  const mode = get<HTMLSelectElement>("k-mode");
  if (p.mode && ![...mode.options].some((o) => o.value === p.mode)) mode.add(new Option(p.mode, p.mode));
  mode.value = p.mode ?? "";
  // Claude Code no hace caso de estos dos si vienen del proyecto.
  for (const o of mode.options) o.disabled = p.scope !== "user" && (o.value === "auto" || o.value === "bypassPermissions");
  get("k-path").textContent = p.error ?? p.path;
  get<HTMLButtonElement>("k-save-permissions").disabled = !!p.error;
}

async function savePermissions() {
  const rules = (r: string) => get<HTMLTextAreaElement>(`k-${r}`).value.split("\n").map((l) => l.trim()).filter(Boolean);
  await invoke("claude_permissions", {
    project, scope: get<HTMLSelectElement>("k-scope").value,
    allow: rules("allow"), ask: rules("ask"), deny: rules("deny"), mode: get<HTMLSelectElement>("k-mode").value || null,
  });
  data.permissions = (await invoke<Overview>("claude_overview", { project })).permissions.filter(mine);
  drawScope();
}

// ---------- skills, plugins, hooks y subagentes ----------

/** Una fila con casilla: activado o no. */
function toggle(name: string, about: string, on: boolean, change: (on: boolean) => Promise<unknown>, key: string) {
  const label = deps.el("label", "toggle");
  const box = deps.el("input") as HTMLInputElement;
  box.type = "checkbox";
  box.checked = on;
  box.value = key;
  box.onchange = () => {
    box.disabled = true;
    run(change(box.checked).catch((e) => { box.checked = !box.checked; throw e; }).finally(() => { box.disabled = false; }));
  };
  const info = deps.el("span", "info");
  info.append(deps.el("span", "", name), deps.el("span", "sub", about));
  label.title = about;
  label.append(box, info);
  return label;
}

async function plugins() {
  const turn = asked;
  const box = get("k-plugins");
  box.replaceChildren(hint(tr("Consultando los plugins…")));
  const same = (p?: string) => !!p && !!project && p.replace(/\\/g, "/").toLowerCase() === project.replace(/\\/g, "/").toLowerCase();
  try {
    const list = (await invoke<Plugin[]>("claude_plugins", { project })).filter((p) => !p.projectPath || same(p.projectPath));
    if (turn !== asked) return;
    box.replaceChildren(...list.map((p) => toggle(p.id.split("@")[0], `${p.id.split("@")[1] ?? ""} · ${p.scope}`, p.enabled,
      (on) => invoke("claude_plugin", { project, ids: [p.id], on }), p.id)));
    if (!list.length) return void box.append(hint(tr("No hay plugins instalados.")));
    const total = hint(tr("Calculando cuántos tokens añade cada uno…"));
    box.prepend(total);
    const costs = await invoke<Record<string, number>>("claude_plugin_costs", { project, ids: list.map((p) => p.id) });
    if (turn !== asked) return;
    const number = new Intl.NumberFormat(LANG);
    for (const input of box.querySelectorAll<HTMLInputElement>("input")) {
      const cost = costs[input.value];
      const sub = input.parentElement!.querySelector(".sub")!;
      if (cost !== undefined) sub.textContent += ` · ${tr("~{n} tokens por sesión", { n: number.format(cost) })}`;
    }
    const sum = () => {
      const on = [...box.querySelectorAll<HTMLInputElement>("input:checked")].reduce((n, b) => n + (costs[b.value] ?? 0), 0);
      total.textContent = tr("Los plugins activados añaden ~{n} tokens a cada sesión.", { n: number.format(on) });
    };
    box.onchange = sum;
    sum();
  } catch (e) {
    if (turn === asked) box.replaceChildren(hint(String(e)));
  }
}

function drawLists() {
  const skills = get("k-skill-list");
  skills.replaceChildren(...data.skills.map((s) => toggle(s.name, `${SCOPE[s.scope]} · ${s.about}`, s.on,
    (on) => invoke("claude_skill", { project, names: [s.name], on }), s.name)));
  if (!data.skills.length) skills.append(hint(tr("No hay skills propias.")));

  const hooks = get("k-hook-list");
  hooks.replaceChildren(...data.hooks.map((h) => {
    const row = deps.el("div", "entry");
    row.append(deps.el("span", "", [h.event, h.matcher].filter(Boolean).join(" · ")), deps.el("code", "", h.command), deps.el("span", "sub", SCOPE[h.scope]));
    return row;
  }));
  if (!data.hooks.length) hooks.append(hint(tr("No hay hooks en tus ajustes.")));

  const agents = get("k-agent-list");
  agents.replaceChildren(...data.agents.map((a) => {
    const d = deps.el("details", "entry") as HTMLDetailsElement;
    const text = deps.el("pre");
    d.append(deps.el("summary", "", `${a.name} · ${SCOPE[a.scope]}`), deps.el("p", "sub", a.about), text);
    d.ontoggle = () => { if (d.open && !text.textContent) run(invoke<string>("claude_read", { project, path: a.path }).then((t) => { text.textContent = t; })); };
    return d;
  }));
  if (!data.agents.length) agents.append(hint(tr("No hay subagentes propios.")));
}

/** Marca o desmarca de una vez todo lo de una lista, en una sola escritura. */
async function all(list: string, on: boolean) {
  const boxes = [...get(list).querySelectorAll<HTMLInputElement>("input")];
  if (!boxes.length) return;
  const keys = boxes.map((b) => b.value);
  const buttons = get("k-skills").querySelectorAll<HTMLButtonElement>("button");
  for (const b of [...buttons, ...boxes]) b.disabled = true;
  try {
    if (list === "k-plugins") await invoke("claude_plugin", { project, ids: keys, on });
    else await invoke("claude_skill", { project, names: keys, on });
    for (const b of boxes) b.checked = on;
  } finally {
    for (const b of [...buttons, ...boxes]) b.disabled = false;
  }
}

/** Cada panel enseña lo suyo: el común, lo del usuario; el de un proyecto, lo del proyecto. */
const mine = (x: { scope: Scope }) => (x.scope === "user") === !project;

// ---------- el panel ----------

async function load() {
  const turn = ++asked;
  const found = await invoke<Overview>("claude_overview", { project });
  if (turn !== asked) return;
  data = { ...found, docs: found.docs.filter(mine), permissions: found.permissions.filter(mine), agents: found.agents.filter(mine), hooks: found.hooks.filter(mine) };
  files("docs", data.docs, "");
  if (project && !data.docs.some((f) => f.scope === "project" && f.exists)) {
    const create = deps.el("button", "create", tr("Crear con /init"));
    create.title = tr("Abre una sesión en la que Claude analiza el proyecto y escribe su CLAUDE.md");
    const folder = project;
    create.onclick = () => run(discard([...get("claude-dialog").querySelectorAll("textarea[data-saved]")] as HTMLTextAreaElement[]).then((ok) => {
      if (!ok) return;
      get<HTMLDialogElement>("claude-dialog").close();
      deps.init(folder);
    }));
    get("k-docs").querySelector(".files")!.append(create);
  }
  files("memory", data.memory, project ? tr("Claude aún no ha guardado nada de este proyecto.") : "");
  const scope = get<HTMLSelectElement>("k-scope");
  const before = scope.value;
  scope.replaceChildren(...data.permissions.map((p) => new Option(SCOPE[p.scope], p.scope)));
  scope.value = data.permissions.some((p) => p.scope === before) ? before : data.permissions[0].scope;
  drawScope();
  get<HTMLInputElement>("k-days").value = String(data.cleanup ?? 30);
  drawLists();
  void plugins();
  for (const kind of ["docs", "memory"] as const) {
    const list = kind === "docs" ? data.docs : data.memory;
    const again = list.find((f) => f.path === open[kind].file?.path);
    // Lo que se está escribiendo no se vuelve a leer.
    if (again && changed(editor(kind))) open[kind].file = again;
    else await show(kind, again ?? list.find((f) => f.exists) ?? list[0]);
  }
}

function tab(id: string) {
  for (const t of get("k-tabs").children as HTMLCollectionOf<HTMLElement>) {
    const on = t.getAttribute("aria-controls") === id;
    t.setAttribute("aria-selected", String(on));
    t.tabIndex = on ? 0 : -1;
    get(t.getAttribute("aria-controls")!).hidden = !on;
  }
}

/** Sin carpeta, el panel de lo común; con ella, el de ese proyecto. */
export function openClaude(folder?: string) {
  const dialog = get<HTMLDialogElement>("claude-dialog");
  if (dialog.open) return;
  project = folder;
  for (const kind of ["docs", "memory"] as const) {
    open[kind] = { read: "" };
    fill(editor(kind), "");
    get(`k-${kind}`).querySelector<HTMLElement>(".editor")!.hidden = true;
  }
  get("k-error").textContent = "";
  get("k-title").textContent = folder
    ? tr("Claude en {folder}", { folder: folder.split(/[\\/]/).filter(Boolean).pop() ?? folder })
    : tr("Claude en todos los proyectos");
  get("k-folder").textContent = folder ? tr("{folder}. Los cambios se aplican a las sesiones que abras después.", { folder }) : tr("Lo común a todos. Los cambios se aplican a las sesiones que abras después.");
  get("k-reach").textContent = folder ? tr("Activar o desactivar aquí solo afecta a este proyecto.") : tr("Activar o desactivar aquí afecta a todos los proyectos que no digan otra cosa.");
  // La memoria es de cada proyecto y la conservación de las conversaciones, común.
  get("kt-memory").hidden = !folder;
  get("kt-chats").hidden = !!folder;
  tab("k-docs");
  dialog.showModal();
  run(load());
  run(showMcp(folder));
}

export function initClaude(d: Deps) {
  deps = d;
  const dialog = get<HTMLDialogElement>("claude-dialog");
  const close = () => run(discard([...dialog.querySelectorAll("textarea[data-saved]")] as HTMLTextAreaElement[]).then((ok) => { if (ok) dialog.close(); }));
  get("k-close").onclick = close;
  dialog.addEventListener("cancel", (e) => { e.preventDefault(); close(); });
  dialog.addEventListener("close", () => { asked++; endMcp(); });
  const shown = () => ([...get("k-tabs").children] as HTMLElement[]).filter((t) => !t.hidden);
  for (const t of get("k-tabs").children as HTMLCollectionOf<HTMLElement>) t.onclick = () => tab(t.getAttribute("aria-controls")!);
  get("k-tabs").onkeydown = (e) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    const tabs = shown();
    const next = tabs[(tabs.indexOf(e.target as HTMLElement) + step + tabs.length) % tabs.length];
    next.click();
    next.focus();
  };
  for (const b of dialog.querySelectorAll<HTMLElement>("[data-all], [data-none]")) {
    b.onclick = () => run(all((b.dataset.all ?? b.dataset.none)!, !!b.dataset.all));
  }
  for (const kind of ["docs", "memory"] as const) get(`k-${kind}`).querySelector<HTMLElement>(".save")!.onclick = () => run(save(kind));
  get("k-memory").querySelector<HTMLElement>(".forget")!.onclick = () => run(forget());
  let scope = "user";
  get("k-scope").onfocus = () => { scope = get<HTMLSelectElement>("k-scope").value; };
  get("k-scope").onchange = () => run(discard(RULES.map((r) => get<HTMLTextAreaElement>(`k-${r}`))).then((ok) => {
    if (ok) drawScope();
    else get<HTMLSelectElement>("k-scope").value = scope;
  }));
  get("k-save-permissions").onclick = () => run(savePermissions());
  get("k-days-form").onsubmit = (e) => {
    e.preventDefault();
    run(invoke("claude_cleanup", { days: Number(get<HTMLInputElement>("k-days").value) }).then(() => { get("k-saved").hidden = false; }));
  };
  get("k-days").oninput = () => { get("k-saved").hidden = true; };
}
