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

- **Sesiones**: se reabren al arrancar, se renombran y se buscan por lo que se dijo en ellas (en todas, o dentro de una: en tus prompts o en las respuestas de Claude); al crearlas se eligen
  modelo, permisos y, en repositorios, un *worktree* propio. Proyectos favoritos, archivo y limpieza.
- **Terminales y cronología**: un terminal del sistema en la carpeta de cualquier proyecto, junto a tus sesiones, y
  una cronología de cuándo trabajó cada sesión del proyecto y lo que gastó.
- **Planes**: la lista de tareas de cada sesión activa, sin ver el terminal.
- **Detalles**: dónde iba cada sesión, sus imágenes, archivos, enlaces y diffs; comenta líneas y envíaselas a Claude.
- **Respuestas rápidas** a las preguntas de Claude, **preguntas rápidas** con `/btw`, restaurar y control remoto desde
  el móvil.
- **Estado** de cada sesión: trabajando o esperándote, contexto ocupado, modo de permisos, rama de Git, órdenes en
  segundo plano y servidores de desarrollo, con avisos e icono en la bandeja.
- **Consumo** del plan y por proyecto.
- **Cronología** de cada proyecto: cuándo trabajó o te esperó cada sesión, sus subagentes y órdenes en
  segundo plano, el modelo y el esfuerzo de cada momento, los tokens y los commits.
- **Configurar Claude**, para todos los proyectos o para uno: `CLAUDE.md`, memoria, permisos, skills y plugins,
  hooks, subagentes, y servidores MCP y conectores.
- **Aspecto**: temas claros y oscuros para la app y el terminal, que pueden seguir al sistema; vista opcional de la
  conversación como un chat. Interfaz en español e inglés.
- **Sistema**: seguir en la bandeja, abrir al iniciar sesión, no suspender mientras hay trabajo.

## Capturas

**Todos los planes a la vez.** La lista de tareas de cada sesión activa, sin mirar su terminal.

![Todos los planes a la vez](docs/img/es-plans.png)

**En qué se va tu consumo.** Tokens por proyecto en los últimos 7 o 30 días.

![En qué se va tu consumo](docs/img/es-usage.png)

**A tu gusto.** Temas claros y oscuros para la app y el terminal. Español e inglés.

![A tu gusto](docs/img/es-settings.png)

**Pensada para el teclado.** Atajos para lo que haces a menudo.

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
