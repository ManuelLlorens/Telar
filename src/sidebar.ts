// La barra lateral: proyectos, sesiones, favoritos y archivo.
import { Session, Live, Tab, sessions, live, loaded, tabs, current, shown, expanded, unfolded, plans, groupRank, hits, searching, toState, LABEL, openTab, openShell, runMenu, select, hide, closeTab, newSession, fork, rename, render, refresh } from "./main";
import { $, norm, folder, WORKTREE, root, groupKey, ago, modelName, toast, el, icon, iconButton, copyBranch } from "./ui";
import { isBusy, running, contextOf, modes, commandCount, sessionCount, asking } from "./board";
import { invoke } from "@tauri-apps/api/core";
import { ask } from "@tauri-apps/plugin-dialog";
import { tr } from "./i18n";
import { runnable, stacksOf } from "./project";
import { progress } from "./panel";
import { openClaude } from "./claude";
import { delivery, isCoordinator, toggleCoordinator } from "./team";
import { openTimeline } from "./timeline";
import { on, settings } from "./settings";

export const PER_GROUP = 5;
export const archived = new Set<string>(JSON.parse(localStorage.getItem("archived") ?? "[]"));
export let showArchived = false;
/** Cuándo se archivó cada una; las anteriores a esta función empiezan a contar ahora. */
export const archivedAt: Record<string, number> = JSON.parse(localStorage.getItem("archivedAt") ?? "{}");
for (const id of archived) archivedAt[id] ??= Date.now();
localStorage.setItem("archivedAt", JSON.stringify(archivedAt));

/** Al abrir una sesión desde el archivo, se saca de él. */
export function leaveArchive(id: string) {
  if (!showArchived) return;
  showArchived = false;
  setArchived(id, false);
}

export function leaveArchiveView() {
  showArchived = false;
}

/** Sin la función de archivo, las archivadas vuelven a la lista. */
const isHidden = (id: string) => on("archive") && archived.has(id);

export function toggleArchived() {
  showArchived = !showArchived;
  $("list").scrollTop = 0;
  render();
}

// ---------- lateral ----------

export const openFolder = (path: string) => void invoke("open_folder", { path }).catch(toast);

export function setArchived(ids: string | string[], on: boolean) {
  for (const id of [ids].flat()) {
    if (on) {
      archived.add(id);
      archivedAt[id] ??= Date.now();
    } else {
      archived.delete(id);
      delete archivedAt[id];
    }
  }
  localStorage.setItem("archived", JSON.stringify([...archived]));
  localStorage.setItem("archivedAt", JSON.stringify(archivedAt));
  if (!archived.size) showArchived = false;
  render();
}

export const AGES: [string, number][] = [[tr("1 semana"), 7], [tr("2 semanas"), 14], [tr("1 mes"), 30], [tr("3 meses"), 90]];

/** Sin archivar, sin terminal abierto y sin actividad en ese número de días. */
export const olderThan = (days: number) => sessions.filter((s) =>
  s.modified < Date.now() - days * 86400000 && !archived.has(s.id)
  && !tabs.some((t) => t.id === s.id) && !live.some((l) => l.sessionId === s.id)).map((s) => s.id);

export function fillCleanMenu() {
  const menu = $("clean-menu");
  menu.replaceChildren(el("p", "", tr("Archivar las que llevan sin usarse más de")), ...AGES.map(([label, days]) => {
    const n = olderThan(days).length;
    const b = el("button", "", label) as HTMLButtonElement;
    b.append(el("span", "", sessionCount(n)));
    b.disabled = !n;
    b.onclick = () => {
      const ids = olderThan(days);
      menu.hidePopover();
      setArchived(ids, true);
      toast(ids.length === 1 ? tr("1 sesión archivada.") : tr("{n} sesiones archivadas.", { n: ids.length }), () => setArchived(ids, false));
    };
    return b;
  }));
  const r = $("clean").getBoundingClientRect();
  menu.style.inset = `${r.bottom + 4}px auto auto ${Math.max(8, r.left - 80)}px`;
}

export async function deleteSession(s: Session) {
  const ok = await ask(tr("«{title}» se moverá a la papelera y dejará de aparecer también en Claude Code.", { title: s.title }), {
    title: tr("Borrar sesión"), kind: "warning", okLabel: tr("Borrar"), cancelLabel: tr("Cancelar"),
  });
  if (!ok) return;
  try {
    await invoke("delete_session", { id: s.id });
    setArchived(s.id, false);
  } catch (e) {
    toast(e);
  }
  await refresh();
}

/** Manda a la papelera las archivadas que cumplen el plazo sin haberse vuelto a usar. */
export async function purgeArchived() {
  if (!on("archive") || !settings.deleteArchived) return;
  const limit = Date.now() - settings.deleteArchived * 86400000;
  const running = await invoke<Live[]>("list_live");
  const due = sessions.filter((s) => archived.has(s.id) && Math.max(archivedAt[s.id], s.modified) < limit
    && !tabs.some((t) => t.id === s.id) && !running.some((l) => l.sessionId === s.id));
  const gone: string[] = [];
  for (const { id } of due) await invoke("delete_session", { id }).then(() => gone.push(id), console.error);
  if (!gone.length) return;
  setArchived(gone, false);
  toast(gone.length === 1 ? tr("1 sesión archivada se ha movido a la papelera.") : tr("{n} sesiones archivadas se han movido a la papelera.", { n: gone.length }));
  await refresh();
}

/** Proyectos con algún terminal abierto en Telar o en otra ventana. */
export const activeGroups = () => new Set([
  ...tabs.map((t) => groupKey(t.cwd)),
  ...sessions.filter((s) => live.some((l) => l.sessionId === s.id)).map((s) => groupKey(s.cwd)),
]);

/** En el archivo los proyectos salen desplegados: se recuerdan los que se pliegan. */
const archivedFolded = new Set<string>();

export function unfoldOnly(keys: Iterable<string>) {
  const open = new Set(keys);
  if (showArchived) {
    archivedFolded.clear();
    for (const s of sessions) {
      const k = groupKey(s.cwd);
      if (archived.has(s.id) && !open.has(k)) archivedFolded.add(k);
    }
  } else {
    unfolded.clear();
    for (const k of open) unfolded.add(k);
  }
  render();
}

export interface Row { k: string; sig: string; make: () => HTMLElement }

/** Favoritos primero y, después, el orden fijado al arrancar. */
export function byProject(a: string, b: string) {
  const order = (k: string) => groupRank.get(k) ?? Number.MAX_SAFE_INTEGER;
  return (on("favorites") ? Number(favorites.has(b)) - Number(favorites.has(a)) : 0) || order(a) - order(b);
}

/** Las abiertas, agrupadas por proyecto en el orden en que se ven. */
export function openGroups(list: Tab[]) {
  const groups = new Map<string, Tab[]>();
  for (const t of list) {
    const k = groupKey(t.cwd);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(t);
  }
  return [...groups].sort(([a], [b]) => byProject(a, b));
}

/** Proyectos plegados en «Abiertas»; arriba se despliegan salvo que se pliegue. */
export const folded = new Set<string>();

export function itemRow(s: Session | Tab, tab?: Tab): Row {
  const out = tab ? undefined : live.find((l) => l.sessionId === s.id);
  const state = tab?.state ?? (out && toState(out.status));
  const cut = !!tab?.failed && state === "idle";
  const asks = !cut && !!state && asking(s.id, state);
  const label = tab ? (cut ? tr("cortada") : asks ? LABEL.wait : tab.ready || tab.state === "ended" ? LABEL[tab.state] : tr("abriendo")) : out ? tr("fuera") : ago((s as Session).modified);
  const model = modelName(s.model);
  const isCurrent = !!tab && tab === current;
  const isShown = !!tab && shown.length > 1 && shown.includes(tab);
  const isArchived = isHidden(s.id);
  const count = state && state !== "ended" ? progress(plans.get(s.id), isBusy(state)) : undefined;
  const tasks = count ? `${count.done}/${count.total}` : "";
  const percentage = tab?.progress != null ? `${tab.progress} %` : "";
  const k = tab ? tab.key : s.id;
  const shell = !!tab?.shell;
  const behind = tab ? running(s.id).length : 0;
  // Sin transcripción no hay nada que bifurcar.
  const known = !tab?.shell && sessions.some((x) => x.id === s.id);
  const tree = WORKTREE.exec(s.cwd)?.[1];
  const found = hits.get(s.id);
  const leads = !tab?.shell && isCoordinator(s.cwd, s.id);
  const handed = delivery(s.id);
  const make = () => {
    const row = el("div", "item in");
    const b = el("button", "main");
    if (state) b.append(el("span", `dot ${shell && state !== "ended" ? "shell" : asks ? "wait" : state}`));
    b.append(el("span", "t", s.title));
    if (tree) {
      const tag = el("span", "tree");
      tag.append(icon("GitBranch"));
      tag.title = `Worktree ${tree}\n${tr("Clic: copiar el nombre de la rama")}`;
      tag.onclick = (e) => {
        e.stopPropagation();
        void invoke<{ branch: string } | null>("git_status", { path: s.cwd })
          .then((g) => (g ? copyBranch(g.branch) : toast(tr("No se encuentra la rama de este worktree."))), toast);
      };
      b.append(tag);
    }
    if (leads || handed) {
      const mark = el("span", "team");
      mark.append(icon(leads ? "Network" : handed === "sent" ? "Check" : "Send"));
      mark.title = leads ? tr("Coordinadora del proyecto") : handed === "sent" ? tr("Entregada a la coordinadora") : tr("Informe en cola: se entregará cuando la coordinadora esté libre");
      b.append(mark);
    }
    if (behind) {
      const mark = el("span", "behind");
      mark.append(icon("SquareTerminal"), behind > 1 ? String(behind) : "");
      mark.title = commandCount(behind);
      b.append(mark);
    }
    if (tasks) b.append(el("span", "count", tasks));
    if (percentage) b.append(el("span", "count", percentage));
    // En las abiertas importa el avance; el modelo queda en la ayuda y en la barra.
    if (!tab && model && settings.showModel) b.append(el("span", "model", model));
    if (!shell || state === "ended") b.append(el("span", `when ${cut || asks ? "wait" : tab ? tab.state : ""}`, label));
    const about = contextOf(s.id);
    const how = modes(s.id).map((m) => m.text).join(" · ");
    b.title = [s.title, s.cwd, found && `«…${found}…»`, about.recap, about.last && tr("Tú: {text}", { text: about.last.slice(0, 200) }), model && tr("Modelo: {model}", { model }), tasks && tr("Tareas: {tasks}", { tasks }), ...(plans.get(s.id)?.tasks.filter((t) => t.status === "in_progress").map((t) => tr("En marcha: {text}", { text: t.text })) ?? []), how, out && tr("Abierta en otra ventana")].filter(Boolean).join("\n");
    b.dataset.k = k;
    b.onclick = (e) => (tab ? select(tab, e.ctrlKey) : void openTab(s, true, e.ctrlKey));
    row.classList.toggle("shown", isShown);
    row.classList.toggle("unread", !!tab?.unread);
    if (isCurrent) b.setAttribute("aria-current", "true");
    const actions = el("div", "actions");
    if (isShown) actions.append(iconButton("Minus", tr("Quitar de la vista (sigue abierto)"), () => hide(tab!), "ib f-split"));
    else if (current && !isCurrent && !isArchived) {
      actions.append(iconButton("Columns2", tr("Ver al lado (Ctrl+clic)"), () => (tab ? select(tab, true) : void openTab(s, true, true)), "ib f-split"));
    }
    if (!shell) {
      actions.append(iconButton("Pencil", tr("Renombrar (F2)"), () => void rename(s.id, s.title)));
      b.onkeydown = (e) => { if (e.key === "F2") void rename(s.id, s.title); };
    }
    if (!shell && !tree) {
      const text = leads ? tr("Dejar de ser la coordinadora") : tr("Coordinadora: recibe e integra lo que hagan las sesiones en worktrees");
      actions.append(iconButton("Network", text, () => { toggleCoordinator(s.cwd, s.id); render(); }));
    }
    if (known) actions.append(iconButton("GitFork", tr("Bifurcar: seguir en una copia, sin tocar esta conversación"), () => void fork(s), "ib f-fork"));
    if (tab) {
      actions.append(iconButton("X", tr("Cerrar terminal"), () => void closeTab(tab)));
      b.onauxclick = (e) => { if (e.button === 1) void closeTab(tab); };
    } else {
      actions.append(isArchived
        ? iconButton("ArchiveRestore", tr("Sacar del archivo"), () => setArchived(s.id, false), "ib f-archive")
        : iconButton("Archive", tr("Archivar"), () => setArchived(s.id, true), "ib f-archive"));
      if (!out) actions.append(iconButton("Trash2", tr("Borrar"), () => void deleteSession(s as Session)));
    }
    row.append(b, actions);
    if (found) {
      row.classList.add("found");
      row.append(el("p", "snippet", found));
    }
    return row;
  };
  return { k, sig: JSON.stringify([s.title, s.cwd, found, model, tasks, percentage, settings.showModel, behind, state, label, !!tab?.unread, isCurrent, isShown, !!current, isArchived, known, asks, leads, handed]), make };
}

/** Proyectos favoritos: clave de grupo → carpeta, para mostrarlos aunque no quede ninguna sesión. */
export const favorites = new Map<string, string>(Object.entries(JSON.parse(localStorage.getItem("favorites") ?? "{}") as Record<string, string>));

export function toggleFavorite(k: string, cwd: string) {
  if (!favorites.delete(k)) favorites.set(k, cwd);
  localStorage.setItem("favorites", JSON.stringify(Object.fromEntries(favorites)));
  render();
}

/** `empty`: todas sus sesiones están arriba, en «Abiertas»; no hay nada que desplegar. */
export function groupRow(k: string, cwd: string, isOpen: boolean, empty: boolean, above = false): Row {
  const key = `${above ? "o" : "g"}:${k}`;
  const fav = favorites.has(k);
  const found = stacksOf(cwd, render);
  const make = () => {
    const h = el("div", fav ? "group fav" : "group");
    const name = el("button", "name");
    name.append(empty ? el("i") : icon("ChevronRight"), el("span", "", folder(cwd)));
    name.title = cwd;
    name.dataset.k = key;
    if (!empty) {
      name.setAttribute("aria-expanded", String(isOpen));
      name.onclick = () => {
        const set = above ? folded : showArchived ? archivedFolded : unfolded;
        set.has(k) ? set.delete(k) : set.add(k);
        render();
      };
    }
    const play = runnable(found) && iconButton("Play", tr("Comandos de {folder}", { folder: folder(cwd) }), () => {});
    if (play) play.classList.add("f-commands");
    if (play) play.onclick = () => void runMenu(cwd, play, false);
    const term = iconButton("SquareTerminal", tr("Abrir un terminal en {folder}", { folder: cwd }), () => {});
    term.classList.add("f-shells");
    term.onclick = (e) => void openShell(cwd, e.ctrlKey);
    h.append(
      name,
      iconButton("Star", fav ? tr("Quitar de favoritos") : tr("Marcar como favorito"), () => toggleFavorite(k, cwd), "ib star f-favorites"),
      iconButton("FolderOpen", tr("Abrir la carpeta {folder}", { folder: cwd }), () => openFolder(cwd), "ib f-folder"),
      iconButton("ChartGantt", tr("Cronología de {folder}", { folder: folder(cwd) }), () => openTimeline(cwd), "ib f-timeline"),
      iconButton("SlidersHorizontal", tr("Configurar Claude en {folder}", { folder: folder(cwd) }), () => openClaude(root(cwd)), "ib f-claude"),
      ...(play ? [play] : []),
      term,
      iconButton("Plus", tr("Nueva sesión en {folder}", { folder: cwd }), () => void newSession(cwd)),
    );
    return h;
  };
  return { k: key, sig: JSON.stringify([cwd, isOpen, empty, fav, runnable(found)]), make };
}

export const drawn = new Map<string, { sig: string; node: HTMLElement }>();

/** Solo toca las filas que cambian: así no se pierde el foco, el desplazamiento ni la animación. */
export function reconcile(list: HTMLElement, rows: Row[]) {
  const focused = (document.activeElement as HTMLElement | null)?.dataset?.k;
  const keep = new Set(rows.map((r) => r.k));
  for (const [k, d] of drawn) if (!keep.has(k)) { d.node.remove(); drawn.delete(k); }
  rows.forEach((r, i) => {
    let d = drawn.get(r.k);
    if (d?.sig !== r.sig) {
      const node = r.make();
      d?.node.replaceWith(node);
      d = { sig: r.sig, node };
      drawn.set(r.k, d);
    }
    if (list.children[i] !== d!.node) list.insertBefore(d!.node, list.children[i] ?? null);
  });
  if (focused && (document.activeElement as HTMLElement | null)?.dataset?.k !== focused) {
    list.querySelector<HTMLElement>(`[data-k="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
  }
}

/** La lista de sesiones, con lo buscado. */
export function renderList() {
  const q = norm($<HTMLInputElement>("search").value.trim());
  const match = (s: { id: string; title: string; cwd: string }) =>
    !q || hits.has(s.id) || q.split(/\s+/).every((w) => norm(`${s.title} ${s.cwd}`).includes(w));
  $("archived").hidden = !archived.size || !on("archive");
  $("archived").setAttribute("aria-pressed", String(showArchived));

  const rows: Row[] = [];
  const text = (k: string, cls: string, t: string) => rows.push({ k, sig: t, make: () => el("p", cls, t) });

  const open = showArchived ? [] : tabs.filter(match);
  if (searching) text("h:search", "none", tr("Buscando en las conversaciones…"));
  if (open.length) text("h:open", "heading", tr("Abiertas"));
  for (const [k, list] of openGroups(open)) {
    const isOpen = !!q || !folded.has(k);
    rows.push(groupRow(k, root(list[0].cwd), isOpen, false, true));
    if (isOpen) rows.push(...list.map((t) => itemRow(t, t)));
  }
  if (showArchived) text("h:arch", "heading", tr("Archivadas"));

  const opened = new Set(tabs.map((t) => t.id));
  const groups = new Map<string, { cwd: string; items: Session[] }>();
  for (const s of sessions) {
    if (isHidden(s.id) !== showArchived || !match(s)) continue;
    const k = groupKey(s.cwd);
    if (!groups.has(k)) groups.set(k, { cwd: root(s.cwd), items: [] });
    if (!opened.has(s.id)) groups.get(k)!.items.push(s);
  }
  // Los favoritos van primero y siguen ahí sin sesiones; buscando, también por el nombre de la carpeta.
  if (!showArchived && on("favorites")) {
    for (const [k, cwd] of favorites) {
      if (!groups.has(k) && (!q || match({ id: "", title: "", cwd }))) groups.set(k, { cwd, items: [] });
    }
  }
  // Sin nada que desplegar no hay línea, salvo los favoritos que no estén ya arriba, en «Abiertas».
  const above = new Set(open.map((t) => groupKey(t.cwd)));
  const byRank = [...groups].filter(([k, g]) => g.items.length || (!showArchived && on("favorites") && favorites.has(k) && !above.has(k))).sort(([a], [b]) => byProject(a, b));
  if (open.length && byRank.length) text("h:rest", "heading", tr("Otras sesiones"));
  for (const [k, { cwd, items }] of byRank) {
    const isOpen = !!q || (showArchived ? !archivedFolded.has(k) : unfolded.has(k));
    rows.push(groupRow(k, cwd, isOpen, !items.length));
    if (!isOpen) continue;
    const all = !!q || showArchived || expanded.has(k);
    rows.push(...items.slice(0, all ? undefined : PER_GROUP).map((s) => itemRow(s)));
    const rest = items.length - PER_GROUP;
    if (!all && rest > 0) {
      rows.push({
        k: `m:${k}`, sig: String(rest), make: () => {
          const more = el("button", "more", tr("Ver {n} más", { n: rest }));
          more.onclick = () => { expanded.add(k); render(); };
          return more;
        },
      });
    }
  }
  if (!byRank.length && !open.length) {
    text("none", "none", tr(!loaded ? "Leyendo sesiones…" : q ? "Ninguna sesión coincide con la búsqueda." : "Todavía no hay sesiones. Crea la primera con «Nueva sesión»."));
  }
  reconcile($("list"), rows);
}
