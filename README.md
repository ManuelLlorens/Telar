# Telar

Gestor de sesiones de Claude Code: todas en el lateral, cada una en su terminal.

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
