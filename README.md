# Telar

Gestor de sesiones de Claude Code: todas en el lateral, cada una en su terminal.

> **Proyecto *vibe coded* con Claude.** El código, las pruebas y la documentación los ha escrito Claude
> (con Claude Code) a partir de las indicaciones de su autor, sin una revisión del código línea a línea.
> Tenlo en cuenta antes de usarlo. No es un producto de Anthropic.

- `npm install`: dependencias
- `npm run tauri dev`: desarrollo
- `cargo test` (en `src-tauri`): pruebas
- `npm run tauri build`: instalador en `src-tauri/target/release/bundle/nsis`

Además de los terminales:

- **Sesiones**: se reabren al arrancar, se pueden renombrar y buscar por lo que se dijo en ellas;
  al crearlas se eligen modelo, permisos y, en repositorios, un *worktree* propio.
- **Archivo**: opcionalmente, las sesiones archivadas van a la papelera a los x días.
- **Sin conexión**: aviso al perderla y al recuperarla, y botón para continuar lo que se cortó.
- **Dónde iba cada sesión**: resumen, último mensaje y trabajo en segundo plano (que impide el
  cierre por inactividad).
- **Respuestas rápidas**: botones para contestar las preguntas de Claude sin ir al terminal.
- **Servidores y enlaces**: pregunta al cerrar si detener los servidores; varios se agrupan en un desplegable; abre con un clic los servidores que levante cada sesión y los enlaces
  de sus respuestas.
- **Cambios**: comenta líneas del diff y envíaselas a Claude; vuelve atrás con «Restaurar».
- **Estado de cada sesión**: uso de Claude in Chrome, modo de permisos, esfuerzo y rama de Git con lo que falta por guardar
  o subir.
- **Consumo por proyecto** en 7 o 30 días.
- **Pantalla completa y vista focus** elegibles al crear una sesión.
- **Proyectos favoritos**: con la estrella van primero y se quedan aunque no tengan sesiones.
- **Barra de estado** abajo (carpeta, modelo, modos y Git), que se puede ocultar.
- **Mascota** (opcional, en Ajustes → Sesiones → Mascota), un mod de terceros en los terminales de Telar: [busy-clawd](https://github.com/samyin999/busy-clawd), [clawd-buddy](https://github.com/zhanbodev/clawd-buddy), [crab-buddy](https://github.com/pvjbuilds/crab-buddy), [clawd-pet](https://github.com/HaHa-B0t/clawd-pet) (Telar apaga sus sugerencias, que gastan cuota; `/clawd ideas on` las activa) o [busy-clawd-terminal](https://github.com/FrediFrech/busy-clawd-terminal). Se descarga al elegirlo; Clawd y el logotipo de Claude son de Anthropic.
- **Tareas en segundo plano**: marca en la lista y, al pulsarlas en Detalles o Planes, su salida al momento.
- **Pregunta rápida**: envía `/btw` al terminal desde la barra superior, también mientras Claude trabaja.
- **Temas**: el de la aplicación y el del terminal se eligen por separado, claros u oscuros; pueden seguir al tema de Windows, con uno para claro y otro para oscuro. El terminal dibuja las ligaduras de las fuentes que las tienen (Cascadia Code, Fira Code…). La conversación puede verse como un chat (mod propio, en `mods/telar-chat`): tus mensajes a la derecha, los mensajes breves y las preguntas de Claude en burbujas, y botones para copiar código y tablas. Como alternativa, [claude-skins](https://github.com/hellosverre/claude-skins).
- **Memoria**: opcionalmente, se cierran los terminales parados que no usas.
- **Contexto**: cuánto ocupa la conversación respecto a la ventana de compactación.
- **Capturas**: Ctrl+V pega la imagen del portapapeles.
- **Cambios**: el diff de cada archivo que la sesión ha editado.
- **Avisos** de Windows y estado en la bandeja cuando una sesión espera.
- **Planes** (Ctrl+Mayús+P): la lista de tareas de cada sesión activa, sin ver el terminal.
- **MCP y conectores**: alta, baja y autenticación, a través de `claude mcp`.
- **Móvil**: Control remoto (con él se aprueban los permisos desde la app de Claude)
  y aviso cuando Claude espera respuesta.
- **Ventana**: recuerda tamaño y posición, atajo global para mostrarla u ocultarla y avance
  del plan en la barra de tareas.
- **Windows**: seguir en la bandeja al cerrar, abrir al iniciar sesión (solo instalada)
  e impedir la suspensión mientras hay trabajo (con un límite de batería).

Código: `src/main.ts` (interfaz), `src-tauri/src/main.rs` (terminales),
`src-tauri/src/sessions.rs` (lectura de `~/.claude/projects` y `~/.claude/sessions`;
es un formato interno de Claude Code y puede cambiar).
