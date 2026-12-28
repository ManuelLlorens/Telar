// Respuestas rápidas: botones para las preguntas de Claude, sin ir al terminal.
import { invoke } from "@tauri-apps/api/core";
import { tr } from "./i18n";

export interface Question { question: string; header?: string; multiSelect?: boolean; options: { label: string; description?: string }[] }
/** `menu`: las opciones que Claude Code presenta en el terminal. `text`: acabó el turno preguntando. */
export type Ask = { kind: "menu"; questions: Question[] } | { kind: "text"; question: string };

export interface Target { key: string; paste: (text: string) => void; done: () => void; fail: (e: unknown) => void }

export const loadMenu = (id: string) => invoke<{ questions?: Question[] } | null>("question", { id });

const picks = new Map<string, Set<number>[]>();
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = "") => {
  const e = document.createElement(tag);
  e.className = cls;
  e.textContent = text;
  return e;
};

/** Teclea las respuestas como se haría en el menú, pregunta a pregunta. */
async function answerMenu(t: Target, questions: Question[], chosen: Set<number>[]) {
  const press = async (data: string) => {
    await invoke("term_write", { key: t.key, data });
    await wait(300);
  };
  for (const [i, q] of questions.entries()) {
    for (const n of [...chosen[i]].sort((a, b) => a - b)) await press(String(n + 1));
    // Con varias opciones el menú no avanza solo.
    if (q.multiSelect && questions.length > 1) await press("\x1b[C");
  }
  if (questions.length > 1) await press("1"); // la pestaña final pide confirmar
  else if (questions[0].multiSelect) {
    // Sin pestañas, «Submit» está debajo de las opciones y de la de escribir otra cosa.
    for (let n = 0; n <= questions[0].options.length; n++) await press("\x1b[B");
    await press("\r");
  }
}

async function answerText(t: Target, text: string) {
  // El Intro va aparte: junto al texto, Claude Code lo tomaría como parte de lo pegado.
  t.paste(text);
  await wait(200);
  await invoke("term_write", { key: t.key, data: "\r" });
}

/** El bloque de respuesta; `typing` añade una caja para contestar otra cosa. */
export function answerBox(t: Target, ask: Ask, typing: boolean) {
  const box = el("div", "ask");
  const send = (run: () => Promise<void>) => {
    box.querySelectorAll("button, input").forEach((e) => ((e as HTMLButtonElement).disabled = true));
    picks.delete(t.key);
    void run().then(t.done, t.fail);
  };
  const button = (label: string, run: () => void, title = "") => {
    const b = el("button", "", label);
    b.type = "button";
    b.title = title;
    b.onclick = run;
    return b;
  };

  if (ask.kind === "text") {
    const row = el("div", "choices");
    for (const word of [tr("Sí"), tr("No")]) row.append(button(word, () => send(() => answerText(t, word))));
    if (typing) {
      const form = el("form");
      const input = el("input");
      input.placeholder = tr("Otra respuesta");
      input.setAttribute("aria-label", tr("Otra respuesta"));
      form.append(input, el("button", "", tr("Enviar")));
      form.onsubmit = (e) => {
        e.preventDefault();
        if (input.value.trim()) send(() => answerText(t, input.value.trim()));
      };
      row.append(form);
    }
    box.append(el("p", "", ask.question), row);
    return box;
  }

  const { questions } = ask;
  const direct = questions.length === 1 && !questions[0].multiSelect;
  let chosen = picks.get(t.key);
  if (chosen?.length !== questions.length) picks.set(t.key, (chosen = questions.map(() => new Set())));
  const submit = button(tr("Enviar"), () => send(() => answerMenu(t, questions, chosen)));
  submit.className = "primary";
  const ready = () => (submit.disabled = chosen.some((c) => !c.size));
  questions.forEach((q, i) => {
    const row = el("div", "choices");
    row.setAttribute("role", "group");
    row.setAttribute("aria-label", q.question);
    q.options.forEach((o, n) => {
      const b = button(o.label, () => {
        if (direct) return send(() => answerMenu(t, questions, [new Set([n])]));
        const set = chosen[i];
        if (q.multiSelect) set.has(n) ? set.delete(n) : set.add(n);
        else { set.clear(); set.add(n); }
        [...row.children].forEach((c, k) => c.setAttribute("aria-pressed", String(set.has(k))));
        ready();
      }, o.description);
      if (!direct) b.setAttribute("aria-pressed", String(chosen[i].has(n)));
      row.append(b);
    });
    box.append(el("p", "", q.question), row);
  });
  if (!direct) {
    ready();
    box.append(submit);
  }
  return box;
}
