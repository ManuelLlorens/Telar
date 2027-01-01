// Las funciones que se pueden activar y desactivar en Ajustes → Funcionalidad.
import { tr } from "./i18n";

export type Profile = "min" | "normal" | "full" | "custom";

/** Desde qué perfil está cada una: 0 mínimo, 1 normal, 2 solo completo. */
export const FEATURES = [
  { group: tr("Lista de sesiones"), items: [
    ["search", tr("Buscar sesiones"), 0],
    ["plans", tr("Planes de las sesiones activas"), 1],
    ["favorites", tr("Proyectos favoritos"), 1],
    ["archive", tr("Archivo y limpieza"), 1],
    ["fork", tr("Bifurcar sesiones"), 1],
  ] },
  { group: tr("Proyecto"), items: [
    ["folder", tr("Abrir la carpeta"), 0],
    ["shells", tr("Terminales del sistema"), 1],
    ["commands", tr("Comandos del proyecto"), 2],
    ["servers", tr("Servidores de desarrollo"), 2],
    ["git", tr("Estado de Git"), 1],
    ["timeline", tr("Cronología"), 2],
  ] },
  { group: tr("Sesión"), items: [
    ["context", tr("Indicador de contexto"), 0],
    ["continue", tr("Continuar tras un error"), 0],
    ["ask", tr("Responder sin escribir"), 1],
    ["queued", tr("Enviar ya el mensaje en cola"), 1],
    ["later", tr("Continuar al renovarse el límite"), 1],
    ["effort", tr("Cambiar el esfuerzo"), 1],
    ["find", tr("Buscar en la sesión"), 1],
    ["reader", tr("Lector de la conversación"), 1],
    ["prompts", tr("Prompts guardados"), 2],
    ["btw", tr("Pregunta rápida"), 2],
    ["rewind", tr("Restaurar un punto anterior"), 2],
    ["remote", tr("Control remoto"), 2],
    ["background", tr("Órdenes en segundo plano"), 1],
  ] },
  { group: tr("Vista"), items: [
    ["details", tr("Panel de detalles"), 1],
    ["split", tr("Varias sesiones a la vez"), 1],
    ["full", tr("Pantalla completa"), 1],
    ["map", tr("Mapa de la conversación"), 2],
    ["look", tr("Aspecto de la conversación"), 2],
    ["mascot", tr("Mascota"), 2],
  ] },
  { group: tr("Herramientas"), items: [
    ["notify", tr("Avisos"), 0],
    ["usage", tr("Límites de uso"), 1],
    ["claude", tr("Configurar Claude"), 1],
    ["spend", tr("Consumo por proyecto"), 2],
    ["shutdown", tr("Apagar al terminar"), 2],
    ["news", tr("Novedades al actualizar"), 1],
  ] },
] as const;

export type Feature = (typeof FEATURES)[number]["items"][number][0];

const LEVELS = new Map<Feature, number>(FEATURES.flatMap((g) => g.items.map(([id, , level]) => [id, level] as const)));
export const IDS = [...LEVELS.keys()];
const RANK = { min: 0, normal: 1, full: 2 };

export function enabled(profile: Profile, custom: Partial<Record<Feature, boolean>>, id: Feature) {
  return profile === "custom" ? custom[id] ?? true : LEVELS.get(id)! <= RANK[profile];
}
