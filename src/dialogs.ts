import { invoke } from "@tauri-apps/api/core";
import { open as pickFolder } from "@tauri-apps/plugin-dialog";

const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

/** Lo que solo se elige al crear una sesión; vacío es «lo que diga Claude Code». */
export interface NewOptions { model?: string; permission?: string; worktree?: string }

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
  cwd ??= (await pickFolder({ directory: true, title: "Carpeta de la nueva sesión" })) ?? undefined;
  if (!cwd) return;
  let folder = cwd;
  const worktree = get<HTMLInputElement>("n-worktree");
  const name = get<HTMLInputElement>("n-name");
  const show = async () => {
    get("n-folder").textContent = folder;
    const repo = await invoke<boolean>("is_repo", { path: folder });
    get("n-repo").hidden = !repo;
    if (!repo) worktree.checked = false;
    name.parentElement!.hidden = !worktree.checked;
  };
  get<HTMLFormElement>("n-form").reset();
  worktree.onchange = () => void show();
  get("n-pick").onclick = async () => {
    const picked = await pickFolder({ directory: true, title: "Carpeta de la nueva sesión", defaultPath: folder });
    if (picked) { folder = picked; await show(); }
  };
  await show();
  const ok = accepted(dialog);
  get("n-create").focus();
  if (!(await ok)) return;
  const options: NewOptions = {
    model: get<HTMLSelectElement>("n-model").value,
    permission: get<HTMLSelectElement>("n-permission").value,
    worktree: worktree.checked ? name.value.trim() : undefined,
  };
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
