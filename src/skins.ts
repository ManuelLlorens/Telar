/** Colores de los aspectos de claude-skins (MIT, © 2026 hellosverre), tomados de la versión que descarga Telar:
 *  solo para la muestra de Ajustes. Orden: tú, texto, apagado, leer, escribir, ejecutar, superficie, cebra, bien, error.
 *  Cada uno con su versión para fondo oscuro y para fondo claro. */
const PALETTES: Record<string, [string, string]> = {
  "noir": ["f5f5f5 ededed 8c8c8c ededed ededed ededed 151515 1c1c1c ededed f87171", "111111 151515 6b6b6b 111111 111111 111111 ededed f2f2f2 151515 c42b2b"],
  "tokyo-night": ["7aa2f7 c0caf5 737aa2 7dcfff ff9e64 e0af68 1f2335 1d2030 9ece6a f7768e", "2e7de9 3760bf 848cb5 007197 b15c00 8c6c3e d0d5e3 dfe2eb 587539 f52a65"],
  "dracula": ["bd93f9 f8f8f2 6272a4 8be9fd ffb86c f1fa8c 2b2d3a 2a2c37 50fa7b ff5555", "bd93f9 f8f8f2 6272a4 8be9fd ffb86c f1fa8c 2b2d3a 2a2c37 50fa7b ff5555"],
  "nord": ["88c0d0 e5e9f0 7b88a1 8fbcbb d08770 ebcb8b 3b4252 353b49 a3be8c bf616a", "88c0d0 e5e9f0 7b88a1 8fbcbb d08770 ebcb8b 3b4252 353b49 a3be8c bf616a"],
  "gruvbox": ["fabd2f ebdbb2 928374 83a598 fe8019 b8bb26 32302f 2f2c2a b8bb26 fb4934", "fabd2f ebdbb2 928374 83a598 fe8019 b8bb26 32302f 2f2c2a b8bb26 fb4934"],
  "catppuccin": ["cba6f7 cdd6f4 7f849c 89dceb fab387 f9e2af 252536 232334 a6e3a1 f38ba8", "8839ef 4c4f69 8c8fa1 04a5e5 fe640b df8e1d e6e9ef eceef3 40a02b d20f39"],
  "rose-pine": ["c4a7e7 e0def4 6e6a86 9ccfd8 ebbcba f6c177 26233a 1f1d2e 9ccfd8 eb6f92", "907aa9 575279 9893a5 56949f d7827e ea9d34 f2e9e1 fffaf3 56949f b4637a"],
  "everforest": ["a7c080 d3c6aa 859289 7fbbb3 e69875 dbbc7f 3d484d 343f44 a7c080 e67e80", "8da101 5c6a72 939f91 3a94c5 f57d26 dfa000 efebd4 f4f0d9 8da101 f85552"],
  "one-dark": ["61afef abb2bf 5c6370 56b6c2 d19a66 e5c07b 2c313a 262a31 98c379 e06c75", "4078f2 383a42 a0a1a7 0184bc 986801 c18401 f0f0f1 f5f5f6 50a14f e45649"],
  "solarized": ["268bd2 93a1a1 586e75 2aa198 cb4b16 b58900 073642 04313c 859900 dc322f", "268bd2 586e75 93a1a1 2aa198 cb4b16 b58900 eee8d5 f5efdc 859900 dc322f"],
  "github": ["58a6ff e6edf3 7d8590 79c0ff ffa657 d29922 161b22 11161d 3fb950 f85149", "0969da 1f2328 656d76 0969da bc4c00 9a6700 f6f8fa fafbfc 1a7f37 cf222e"],
  "kanagawa": ["7e9cd8 dcd7ba 727169 7fb4ca ffa066 e6c384 2a2a37 232330 98bb6c e46876", "4d699b 545464 8a8980 4e8ca2 cc6d00 836f4a e7dba0 ede5b4 6f894e c84053"],
  "ayu": ["e6b450 bfbdb6 626a73 95e6cb ff8f40 ffb454 131721 0f131a aad94c f07178", "ffaa33 5c6166 8a9199 4cbf99 fa8d3e f2ae49 f3f4f5 f8f9fa 86b300 e65050"],
  "night-owl": ["82aaff d6deeb 637777 7fdbca f78c6c ecc48d 0b2942 071d33 addb67 ef5350", "82aaff d6deeb 637777 7fdbca f78c6c ecc48d 0b2942 071d33 addb67 ef5350"],
  "mono": ["e0e0e0 e0e0e0 7a7a7a 9e9e9e e0e0e0 bdbdbd 262626 222222 e0e0e0 ffffff", "e0e0e0 e0e0e0 7a7a7a 9e9e9e e0e0e0 bdbdbd 262626 222222 e0e0e0 ffffff"],
  "terminal": ["a12 d a8 a6 a5 a3 a0 a0 a2 a1", "a12 d a8 a6 a5 a3 a0 a0 a2 a1"],
};

export const SKINS = Object.keys(PALETTES);

import { tr } from "./i18n";

/** Una pantalla de ejemplo con los colores del aspecto; es una aproximación, no lo dibuja el mod. */
export function skinSample(name: string, light: boolean) {
  const [user, fg, muted, read, write, run, surface, zebra, ok, err] = PALETTES[name][light ? 1 : 0].split(" ");
  const rgb = (hex: string) => [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(";");
  // «a3» es el color 3 del terminal y «d», el de su texto.
  const code = (v: string, ground: number) => (v === "d" ? `${ground + 1}` : v[0] === "a" && v.length < 4 ? `${ground};5;${v.slice(1)}` : `${ground};2;${rgb(v)}`);
  const c = (v: string, text: string) => `\x1b[${code(v, 38)}m${text}\x1b[39m`;
  const on = (v: string, text: string) => `\x1b[${code(v, 48)}m${text}\x1b[49m`;
  return [
    c(user, "╭──────────────────────────────────╮"),
    `${c(user, "│")} ${c(fg, tr("Corrige la suma").padEnd(32))} ${c(user, "│")}`,
    c(user, "╰──────────────────────────────────╯"),
    `${c(read, "● Read")}  ${c(muted, "src/suma.ts")}`,
    `${c(write, "● Edit")}  ${c(muted, "src/suma.ts")}`,
    `  ${c(err, "- return a - b")}`,
    `  ${c(ok, "+ return a + b")}`,
    `${c(run, "● Run")}   ${c(muted, "npm test")}`,
    on(surface, c(fg, `\x1b[1m ${tr("Prueba").padEnd(16)}${tr("Resultado").padEnd(17)}\x1b[22m`)),
    c(fg, ` ${tr("suma").padEnd(16)}${tr("bien").padEnd(17)}`),
    on(zebra, c(fg, ` ${tr("resta").padEnd(16)}${tr("bien").padEnd(17)}`)),
    `${c(user, "◆")} ${c(muted, tr("Hecho en 5s · 3 herramientas"))}`,
    "",
    `${c(read, "▰▰▱▱▱▱▱▱")} ${c(muted, tr("24 % contexto"))}`,
  ].join("\r\n") + "\x1b[?25l";
}
