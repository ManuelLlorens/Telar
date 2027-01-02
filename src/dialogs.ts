import { invoke } from "@tauri-apps/api/core";
import { open as pickFolder } from "@tauri-apps/plugin-dialog";
import { tr } from "./i18n";

const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

/** Lo que solo se elige al crear una sesión; vacío es «lo que diga Claude Code». */
export interface NewOptions { model?: string; permission?: string; effort?: string; worktree?: string; fullscreen?: boolean; focus?: boolean; fork?: string; init?: boolean; coordinator?: boolean }

/** Abre el diálogo y resuelve al cerrarlo: con `true` solo si se aceptó. */
function accepted(dialog: HTMLDialogElement) {
  dialog.returnValue = "";
  dialog.showModal();
  return new Promise<boolean>((done) =>
    dialog.addEventListener("close", () => done(dialog.returnValue === "ok"), { once: true }));
}

export async function askNewSession(cwd: string | undefined) {
  const dialog = get<HTMLDialogElement>("new-dialog");
  if (dialog.open) return;
  cwd ??= (await pickFolder({ directory: true, title: tr("Carpeta de la nueva sesión") })) ?? undefined;
  if (!cwd) return;
  let folder = cwd;
  const worktree = get<HTMLInputElement>("n-worktree");
  const name = get<HTMLInputElement>("n-name");
  const lead = get<HTMLInputElement>("n-lead");
  const show = async () => {
    get("n-folder").textContent = folder;
    const repo = await invoke<boolean>("is_repo", { path: folder });
    get("n-repo").hidden = !repo;
    if (!repo) worktree.checked = lead.checked = false;
    get("n-lead-row").hidden = !repo;
    name.parentElement!.hidden = !worktree.checked;
  };
  get<HTMLFormElement>("n-form").reset();
  // La coordinadora integra las ramas desde el proyecto: no trabaja en un worktree.
  worktree.onchange = () => { if (worktree.checked) lead.checked = false; void show(); };
  lead.onchange = () => { if (lead.checked) worktree.checked = false; void show(); };
  get("n-pick").onclick = async () => {
    const picked = await pickFolder({ directory: true, title: tr("Carpeta de la nueva sesión"), defaultPath: folder });
    if (picked) { folder = picked; await show(); }
  };
  const full = get<HTMLInputElement>("n-fullscreen");
  const focus = get<HTMLInputElement>("n-focus");
  // Se propone lo último que se eligió.
  const last = JSON.parse(localStorage.getItem("view") ?? "{}");
  full.checked = !!last.fullscreen;
  focus.checked = !!last.focus;
  // Focus solo funciona en pantalla completa: una casilla arrastra a la otra.
  focus.onchange = () => { if (focus.checked) full.checked = true; };
  full.onchange = () => { if (!full.checked) focus.checked = false; };
  await show();
  const ok = accepted(dialog);
  get("n-create").focus();
  if (!(await ok)) return;
  const options: NewOptions = {
    model: get<HTMLSelectElement>("n-model").value,
    permission: get<HTMLSelectElement>("n-permission").value,
    effort: get<HTMLSelectElement>("n-effort").value,
    worktree: worktree.checked ? name.value.trim() : undefined,
  };
  options.fullscreen = full.checked;
  options.focus = focus.checked;
  options.coordinator = lead.checked;
  localStorage.setItem("view", JSON.stringify({ fullscreen: full.checked, focus: focus.checked }));
  return { cwd: folder, options };
}

/** Devuelve el nombre nuevo (vacío para volver al original) o nada si se cancela. */
export async function askName(current: string) {
  const dialog = get<HTMLDialogElement>("rename-dialog");
  if (dialog.open) return;
  const input = get<HTMLInputElement>("r-name");
  input.value = current;
  const ok = accepted(dialog);
  input.select();
  return (await ok) ? input.value.trim() : undefined;
}
