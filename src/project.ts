// Motor de cada proyecto y sus órdenes (`npm run`, `cargo test`…), detectadas en el lado nativo.
import { invoke } from "@tauri-apps/api/core";

export interface Order { name: string; line: string }
export interface Stack { engine: string; dir: string; path: string; commands: Order[] }

const known = new Map<string, Stack[]>();
const asking = new Set<string>();

/** Lo que se sabe ya de una carpeta; si no se sabe, se pregunta y `changed` avisa de la respuesta. */
export function stacksOf(cwd: string, changed: () => void): Stack[] {
  if (!known.has(cwd)) void scan(cwd).then((found) => { if (found.length) changed(); });
  return known.get(cwd) ?? [];
}

export async function scan(cwd: string): Promise<Stack[]> {
  if (asking.has(cwd)) return known.get(cwd) ?? [];
  asking.add(cwd);
  const found = await invoke<Stack[]>("project_commands", { path: cwd }).catch(() => []);
  known.set(cwd, found);
  asking.delete(cwd);
  return found;
}

/** Los archivos pueden haber cambiado: se vuelve a mirar la próxima vez. */
export const forgetStacks = () => known.clear();

export const engines = (stacks: Stack[]) => [...new Set(stacks.map((s) => s.engine))].join(" · ");
export const runnable = (stacks: Stack[]) => stacks.some((s) => s.commands.length);
