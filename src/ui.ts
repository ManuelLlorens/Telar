// Utilidades de la interfaz: elementos, iconos, avisos y textos cortos.
import { LANG, tr } from "./i18n";
import { Check, Network, Send, BookOpen, ChevronDown, ChevronUp, Copy, Gauge, GitFork, Maximize, Minimize, Download, MessageSquare, SquareTerminal, Star, Play, Archive, ArchiveRestore, BrushCleaning, ChevronRight, ChevronsDownUp, ChevronsUpDown, Columns2, createElement, FolderOpen, FileDiff, GitBranch, ListChecks, Pencil, LayoutGrid, ListCollapse, Minus, PanelBottom, PanelRight, Plug, Plus, RotateCw, Search, Settings, Smartphone, Trash2, X, ZoomIn, ZoomOut, ChevronLeft, SlidersHorizontal, Bookmark, Clock, Power, ChartColumn, ChartGantt, Globe, History, Map as MapIcon } from "lucide";

export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
export const norm = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
export const folder = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p;
/** Los worktrees que crea Claude cuelgan del proyecto: se agrupan con él. */
export const WORKTREE = /[\\/]\.claude[\\/]worktrees[\\/]([^\\/]+)[\\/]?$/i;
export const root = (p: string) => p.replace(WORKTREE, "");
export const groupKey = (p: string) => root(p).replace(/[\\/]+$/, "").toLowerCase();

export function ago(ms: number) {
  const min = Math.floor((Date.now() - ms) / 60000);
  if (min < 1) return tr("ahora");
  if (min < 60) return `${min} min`;
  if (min < 1440) return `${Math.floor(min / 60)} h`;
  if (min < 43200) return `${Math.floor(min / 1440)} d`;
  return new Date(ms).toLocaleDateString(LANG, { month: "short", year: "2-digit" });
}

/** "claude-opus-5-6" → "Opus 5.6"; lo que no encaje se muestra tal cual. */
export function modelName(id: string | null | undefined) {
  if (!id) return "";
  const m = /claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?!\d)/.exec(id);
  return m ? `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ""}` : id;
}

export let toastTimer = 0;
export function toast(msg: unknown, undo?: () => void) {
  $("toast").textContent = String(msg);
  $("toast").classList.toggle("info", !!undo);
  if (undo) {
    const b = el("button", "", tr("Deshacer"));
    b.onclick = () => { $("toast").hidden = true; undo(); };
    $("toast").append(b);
  }
  $("toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => ($("toast").hidden = true), 7000);
}

export const copyBranch = (branch: string) =>
  void navigator.clipboard.writeText(branch).then(() => toast(tr("Rama {branch} copiada", { branch })), toast);

export function el(tag: string, cls = "", text = "") {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

export const ICONS = { Check, Network, Send, BookOpen, ChevronDown, ChevronUp, Copy, Gauge, GitFork, Maximize, Minimize, Download, MessageSquare, SquareTerminal, Star, ChartColumn, ChartGantt, Globe, History, Play, FileDiff, Archive, ArchiveRestore, BrushCleaning, ChevronRight, ChevronsDownUp, ChevronsUpDown, Columns2, FolderOpen, GitBranch, ListChecks, Pencil, LayoutGrid, ListCollapse, Minus, PanelBottom, PanelRight, Plug, Plus, RotateCw, Search, Settings, Smartphone, Trash2, X, ZoomIn, ZoomOut, ChevronLeft, SlidersHorizontal, Bookmark, Clock, Power, Map: MapIcon };
export const icon = (name: keyof typeof ICONS) => {
  const svg = createElement(ICONS[name]);
  svg.setAttribute("aria-hidden", "true");
  return svg;
};

export function iconButton(name: keyof typeof ICONS, label: string, onclick: () => void, cls = "ib") {
  const b = el("button", cls);
  b.append(icon(name));
  b.title = label;
  b.setAttribute("aria-label", label);
  b.onclick = onclick;
  return b;
}
