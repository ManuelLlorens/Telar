// Actualizaciones desde las releases de GitHub, firmadas: el plugin rechaza lo que no lo esté.
import { relaunch } from "@tauri-apps/plugin-process";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { tr } from "./i18n";

const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

interface Deps {
  toast: (msg: unknown) => void;
  announce: (body: string) => void;
  /** Avisa de lo que se va a detener; falso si se cancela. */
  confirm: () => Promise<boolean>;
}

let deps: Deps;
let found: Update | null = null;
let installing = false;

function offer(update: Update) {
  if (found?.version !== update.version) deps.announce(tr("Hay una versión nueva de Telar: {version}.", { version: update.version }));
  found = update;
  const button = get("update");
  button.lastChild!.textContent = tr("Actualizar a {version}", { version: update.version });
  button.title = update.body ?? "";
  button.hidden = false;
}

/** `asked`: la has pedido tú, así que también se dice que no hay nada o que ha fallado. */
export async function checkUpdate(asked = false) {
  // La versión de desarrollo no se actualiza.
  if (import.meta.env.DEV) {
    if (asked) get("s-update-note").textContent = tr("Esto solo se puede cambiar en la app instalada.");
    return;
  }
  const note = get("s-update-note");
  if (asked) note.textContent = tr("Buscando…");
  try {
    const update = await check();
    if (update) offer(update);
    if (asked) note.textContent = update ? tr("Hay una versión nueva de Telar: {version}.", { version: update.version }) : tr("Tienes la última versión.");
  } catch (e) {
    if (asked) note.textContent = String(e);
  }
}

async function install() {
  if (!found || installing) return;
  installing = true;
  const button = get<HTMLButtonElement>("update");
  const label = button.lastChild!;
  const text = label.textContent;
  button.disabled = true;
  try {
    label.textContent = tr("Descargando…");
    await found.download();
    if (await deps.confirm()) {
      // En Windows el instalador cierra Telar y lo vuelve a abrir.
      await found.install();
      await relaunch();
    }
  } catch (e) {
    deps.toast(e);
  }
  label.textContent = text;
  button.disabled = false;
  installing = false;
}

export function initUpdate(d: Deps) {
  deps = d;
  get("update").onclick = () => void install();
  get("s-update-check").onclick = () => void checkUpdate(true);
}
