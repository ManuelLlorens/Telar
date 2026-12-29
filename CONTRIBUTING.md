# Contributing

Issues and pull requests are welcome, in English or Spanish.

```sh
npm install
npm run tauri dev    # or `npm run prueba`, alongside an installed Telar
```

Before sending a pull request:

```sh
npm run build                          # types and front end
npm run check:i18n                     # every UI string has a translation
cargo test                             # in src-tauri
claude plugin test mods/telar-chat     # the chat mod
```

- UI strings are written in Spanish and wrapped in `tr()`; add the English text to `src/en.ts`.
- Code comments are in Spanish.
- After changing dependencies, run `npm run notices`.
- Code: `src/main.ts` (interface), `src-tauri/src/main.rs` (terminals), `src-tauri/src/sessions.rs` (reading
  `~/.claude`).
