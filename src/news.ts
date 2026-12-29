// Al arrancar tras una actualización, lo que ha cambiado desde la versión que había.
import en from "../CHANGELOG.md?raw";
import es from "../CHANGELOG.es.md?raw";
import { LANG } from "./i18n";

export interface Release { version: string; changes: string[] }

/** «1.10.0» va después de «1.9.0». */
const compare = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

export function releases(text: string): Release[] {
  return text.split(/^## /m).slice(1).map((part) => {
    const [version, ...lines] = part.split(/\r?\n/);
    return { version: version.trim(), changes: lines.filter((l) => l.startsWith("- ")).map((l) => l.slice(2).replace(/[`*]/g, "")) };
  }).filter((r) => /^\d+(\.\d+)+$/.test(r.version));
}

/**
 * Lo publicado después de `previous` hasta `current`. Sin `previous` (la versión de antes no
 * guardaba la suya) solo se sabe que se ha llegado a `current`.
 */
export function since(all: Release[], previous: string | null, current: string): Release[] {
  return all.filter((r) => compare(r.version, current) <= 0 && (previous ? compare(r.version, previous) > 0 : r.version === current));
}

/** `used`: Telar ya se había usado aquí; en una instalación nueva no hay novedades que contar. */
export function showNews(current: string, used: boolean) {
  const previous = localStorage.getItem("version");
  localStorage.setItem("version", current);
  if (previous === current || (!previous && !used)) return;
  const news = since(releases(LANG.startsWith("es") ? es : en), previous, current);
  if (!news.length) return;
  const dialog = document.getElementById("news") as HTMLDialogElement;
  document.getElementById("news-list")!.replaceChildren(...news.flatMap(({ version, changes }) => {
    const title = document.createElement("h3");
    title.textContent = version;
    const list = document.createElement("ul");
    list.append(...changes.map((text) => Object.assign(document.createElement("li"), { textContent: text })));
    return [title, list];
  }));
  dialog.showModal();
}
