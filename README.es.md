# Telar

[English](README.md) · **Español**

**[Web](https://manuelllorens.github.io/Telar/es.html)** · [Descargar](https://github.com/ManuelLlorens/Telar/releases/latest) · [Informar de un error](https://github.com/ManuelLlorens/Telar/issues)

Gestor de escritorio de sesiones de [Claude Code](https://code.claude.com): todas en el lateral, cada una en su terminal.

> **Proyecto *vibe coded* con Claude.** El código, las pruebas y la documentación los ha escrito Claude
> (con Claude Code) a partir de las indicaciones de su autor, sin una revisión del código línea a línea.
> Tenlo en cuenta antes de usarlo. Telar no es un producto de Anthropic ni está afiliado a Anthropic.

![Una sesión en Telar, con su plan y sus archivos](docs/img/es-session.png)

## Instalación

Necesitas [Claude Code](https://code.claude.com/docs/es/setup) instalado y con la sesión iniciada (`claude` en el
`PATH`) y Git. Descarga Telar desde [Versiones](https://github.com/ManuelLlorens/Telar/releases/latest):

| Sistema | Archivo | Estado |
|---|---|---|
| Windows 10/11, x64 o ARM64 | `…-setup.exe` | Probado en Windows 11 ARM64 |
| Linux, x64 | `.AppImage` o `.deb` | Experimental |
| macOS | — | Sin instaladores de momento ([compílalo tú](CONTRIBUTING.md)) |

Los instaladores **no están firmados**:

- **Windows** muestra el aviso de SmartScreen: *Más información* → *Ejecutar de todas formas*.

Telar busca versiones nuevas en GitHub y ofrece instalarlas; las actualizaciones van firmadas y se comprueban antes
de instalarse. La búsqueda se puede desactivar en *Ajustes* → *Sistema*.

## Qué hace

- **Sigue donde lo dejaste.** El terminal junto a dónde iba la sesión, su plan, enlaces, imágenes, archivos y diffs. Comenta líneas de un diff y envíaselas a Claude.
- **Todos los planes a la vez.** La lista de tareas de cada sesión activa, con su estado y su contexto, sin mirar su terminal.
- **La cronología de cada proyecto.** Cuándo trabajó cada sesión y cuándo te esperó, con qué modelo y esfuerzo, sus subagentes, órdenes en segundo plano, tokens y commits.
- **Encuentra lo que se dijo.** Busca dentro de una sesión, en tus prompts o en las respuestas de Claude. Copia un mensaje, vuelve a escribirlo o exporta toda la conversación a Markdown.
- **Prompts guardados.** Guarda los que repites y escríbelos en cualquier sesión con un clic.
- **Configura Claude sin salir.** Para todos los proyectos o para uno: CLAUDE.md, memoria, permisos, skills, plugins, hooks, subagentes y servidores MCP. Mira cuántos tokens cuesta cada plugin y crea con /init el CLAUDE.md que falte.
- **En qué se va tu consumo.** Los límites del plan siempre a la vista, un aviso al 80 % con cuándo se agotarán, cuánto del límite semanal toca hoy y los tokens por proyecto.
- **A tu gusto.** Temas claros y oscuros para la app y el terminal, ligaduras y una vista de chat opcional. Español e inglés.
- **Pensada para el teclado.** Atajos para lo que haces a menudo, incluido uno para traer Telar desde cualquier sitio.
- **Todas tus sesiones.** Se reabren al arrancar, se renombran y se agrupan por proyecto, con favoritos, archivo y limpieza. Bifurca una para probar otro camino sin tocar la original. Al crear una eliges modelo, permisos, esfuerzo y worktree.
- **El estado de un vistazo.** Trabajando o esperándote, contexto ocupado, modo de permisos y rama de Git, con avisos e icono en la bandeja.
- **Responde sin escribir.** Contesta las preguntas de Claude con un botón, haz una pregunta rápida (/btw), envía ya un mensaje en cola, restaura o cambia el esfuerzo. Compacta o limpia desde el indicador de contexto.
- **Continuar al renovarse el límite.** Si el límite de uso corta una sesión, prográmala para que siga sola cuando se renueve.
- **Terminales y comandos.** Un terminal del sistema en la carpeta de cualquier proyecto, sus comandos en un botón con su progreso y sus servidores de desarrollo.
- **Desde el móvil.** Control remoto para seguir una sesión y aprobar permisos, y el equipo no se suspende mientras haya trabajo.
- **Se actualiza sola.** Actualizaciones firmadas que pueden reabrir las sesiones que estaban trabajando y muestran qué ha cambiado.

## Capturas

### Todos los planes a la vez

La lista de tareas de cada sesión activa, con su estado y su contexto, sin mirar su terminal.

![Todos los planes a la vez](docs/img/es-plans.png)

### La cronología de cada proyecto

Cuándo trabajó cada sesión y cuándo te esperó, con qué modelo y esfuerzo, sus subagentes, órdenes en segundo plano, tokens y commits.

![La cronología de cada proyecto](docs/img/es-timeline.png)

### Encuentra lo que se dijo

Busca dentro de una sesión, en tus prompts o en las respuestas de Claude. Copia un mensaje, vuelve a escribirlo o exporta toda la conversación a Markdown.

![Encuentra lo que se dijo](docs/img/es-search.png)

### Prompts guardados

Guarda los que repites y escríbelos en cualquier sesión con un clic.

![Prompts guardados](docs/img/es-prompts.png)

### Configura Claude sin salir

Para todos los proyectos o para uno: CLAUDE.md, memoria, permisos, skills, plugins, hooks, subagentes y servidores MCP. Mira cuántos tokens cuesta cada plugin y crea con /init el CLAUDE.md que falte.

![Configura Claude sin salir](docs/img/es-config.png)

### En qué se va tu consumo

Los límites del plan siempre a la vista, un aviso al 80 % con cuándo se agotarán, cuánto del límite semanal toca hoy y los tokens por proyecto.

![En qué se va tu consumo](docs/img/es-usage.png)

### A tu gusto

Temas claros y oscuros para la app y el terminal, ligaduras y una vista de chat opcional. Español e inglés.

![A tu gusto](docs/img/es-settings.png)

### Pensada para el teclado

Atajos para lo que haces a menudo, incluido uno para traer Telar desde cualquier sitio.

![Pensada para el teclado](docs/img/es-home.png)

## Privacidad

Telar lee lo que Claude Code guarda en tu equipo (`~/.claude`) y no lo envía a ningún sitio. No lee tus
credenciales. Sus únicas conexiones son:

- la búsqueda de versiones nuevas en GitHub;
- una prueba de conexión a `api.anthropic.com` (sin enviar datos) para avisarte si te quedas sin Internet;
- los mods opcionales de terceros (mascotas, `claude-skins`), que se descargan de sus repositorios de GitHub, en un
  commit fijo y revisado, solo si los eliges. Se ejecutan dentro de Claude Code con tus permisos.

Las sesiones son Claude Code, con su propio uso de la red y sus condiciones.

## Compilar

Requisitos: Node 22+, Rust (estable) y los [requisitos de Tauri](https://tauri.app/start/prerequisites/) de tu sistema.

```sh
npm install
npm run tauri dev      # desarrollo
npm run prueba         # desarrollo, sin cerrar el Telar instalado
npm run tauri build    # instaladores en src-tauri/target/release/bundle
```

Telar lee los archivos de Claude Code en `~/.claude`, un formato interno que puede cambiar entre versiones.
Ver [CONTRIBUTING.md](CONTRIBUTING.md).

## Licencia

[MIT](LICENSE). Software de terceros: [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). «Claude» y «Claude Code»
son marcas de Anthropic.
