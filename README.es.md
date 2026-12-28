# Telar

[English](README.md) · **Español**

Gestor de escritorio de sesiones de [Claude Code](https://code.claude.com): todas en el lateral, cada una en su terminal.

> **Proyecto *vibe coded* con Claude.** El código, las pruebas y la documentación los ha escrito Claude
> (con Claude Code) a partir de las indicaciones de su autor, sin una revisión del código línea a línea.
> Tenlo en cuenta antes de usarlo. Telar no es un producto de Anthropic ni está afiliado a Anthropic.

![Telar con los planes de las sesiones activas](docs/plans.png)

## Instalación

Necesitas [Claude Code](https://code.claude.com/docs/es/setup) instalado y con la sesión iniciada (`claude` en el
`PATH`) y Git. Descarga Telar desde [Versiones](https://github.com/ManuelLlorens/Telar/releases/latest):

| Sistema | Archivo | Estado |
|---|---|---|
| Windows 10/11, x64 o ARM64 | `…-setup.exe` | Probado en Windows 11 ARM64 |
| Linux, x64 | `.AppImage` o `.deb` | Experimental |
| macOS, Apple Silicon o Intel | `.dmg` | Experimental |

Los instaladores **no están firmados**:

- **Windows** muestra el aviso de SmartScreen: *Más información* → *Ejecutar de todas formas*.
- **macOS** bloquea la app la primera vez: en *Ajustes del Sistema* → *Privacidad y seguridad*, pulsa *Abrir igualmente*.

Telar busca versiones nuevas en GitHub y ofrece instalarlas; las actualizaciones van firmadas y se comprueban antes
de instalarse. La búsqueda se puede desactivar en *Ajustes* → *Sistema*.

## Qué hace

- **Sesiones**: se reabren al arrancar, se renombran y se buscan por lo que se dijo en ellas; al crearlas se eligen
  modelo, permisos y, en repositorios, un *worktree* propio. Proyectos favoritos, archivo y limpieza.
- **Planes**: la lista de tareas de cada sesión activa, sin ver el terminal.
- **Detalles**: dónde iba cada sesión, sus imágenes, archivos, enlaces y diffs; comenta líneas y envíaselas a Claude.
- **Respuestas rápidas** a las preguntas de Claude, **preguntas rápidas** con `/btw`, restaurar y control remoto desde
  el móvil.
- **Estado** de cada sesión: trabajando o esperándote, contexto ocupado, modo de permisos, rama de Git, órdenes en
  segundo plano y servidores de desarrollo, con avisos e icono en la bandeja.
- **Consumo** del plan y por proyecto.
- **Servidores MCP y conectores**, a través de `claude mcp`.
- **Aspecto**: temas claros y oscuros para la app y el terminal, que pueden seguir al sistema; vista opcional de la
  conversación como un chat. Interfaz en español e inglés.
- **Sistema**: seguir en la bandeja, abrir al iniciar sesión, no suspender mientras hay trabajo.

![Ajustes de apariencia](docs/settings.png)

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
npm run tauri build    # instaladores en src-tauri/target/release/bundle
```

Telar lee los archivos de Claude Code en `~/.claude`, un formato interno que puede cambiar entre versiones.
Ver [CONTRIBUTING.md](CONTRIBUTING.md).

## Licencia

[MIT](LICENSE). Software de terceros: [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). «Claude» y «Claude Code»
son marcas de Anthropic.
