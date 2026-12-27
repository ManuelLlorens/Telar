# Telar

Gestor de sesiones de Claude Code: todas en el lateral, cada una en su terminal.

- `npm install`: dependencias
- `npm run tauri dev`: desarrollo
- `cargo test` (en `src-tauri`): pruebas
- `npm run tauri build`: instalador en `src-tauri/target/release/bundle/nsis`

Además de los terminales:

- **Planes** (Ctrl+Mayús+P): la lista de tareas de cada sesión activa, sin ver el terminal.
- **MCP y conectores**: alta, baja y autenticación, a través de `claude mcp`.
- **Móvil**: Control remoto (con él se aprueban los permisos desde la app de Claude)
  y aviso cuando Claude espera respuesta.
- **Windows**: seguir en la bandeja al cerrar, abrir al iniciar sesión (solo instalada)
  e impedir la suspensión mientras hay trabajo.

Código: `src/main.ts` (interfaz), `src-tauri/src/main.rs` (terminales),
`src-tauri/src/sessions.rs` (lectura de `~/.claude/projects` y `~/.claude/sessions`;
es un formato interno de Claude Code y puede cambiar).
