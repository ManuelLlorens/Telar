// Idiomas: el texto en español es la clave; `en.ts` da su traducción.
import { EN } from "./en";

export type LangChoice = "auto" | "es" | "en";

function resolve(): "es" | "en" {
  const saved = (JSON.parse(localStorage.getItem("settings") ?? "{}") as { lang?: LangChoice }).lang;
  if (saved === "es" || saved === "en") return saved;
  return /^(es|ca|gl|eu)\b/i.test(navigator.language) ? "es" : "en";
}

/** Se decide al arrancar: cambiarlo pide reiniciar Telar. */
export const LANG = resolve();

/** Traduce; `{nombre}` se sustituye por `vars.nombre`. */
export function tr(es: string, vars: Record<string, unknown> = {}) {
  const text = LANG === "en" ? EN[es] ?? es : es;
  return text.replace(/\{(\w+)\}/g, (all, k) => (k in vars ? String(vars[k]) : all));
}

/** El texto fijo de `index.html`: nodos de texto y atributos que se leen. */
export function translateDom(root: HTMLElement = document.body) {
  document.documentElement.lang = LANG;
  if (LANG === "es") return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.nodeValue!.trim();
    if (EN[text]) node.nodeValue = node.nodeValue!.replace(text, EN[text]);
  }
  for (const attribute of ["title", "placeholder", "aria-label"]) {
    for (const e of root.querySelectorAll(`[${attribute}]`)) {
      const text = EN[e.getAttribute(attribute)!];
      if (text) e.setAttribute(attribute, text);
    }
  }
}
