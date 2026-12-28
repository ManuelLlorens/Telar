import type { ITheme } from "@xterm/xterm";

const KEYS = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white"] as const;
const bright = (k: string) => `bright${k[0].toUpperCase()}${k.slice(1)}`;

/** fondo, texto, cursor, selección, 8 colores normales y 8 brillantes. */
function theme(base: string, ansi: string): ITheme {
  const [background, foreground, cursor, selectionBackground] = base.split(" ").map((c) => `#${c}`);
  const out: Record<string, string> = { background, foreground, cursor, cursorAccent: background, selectionBackground };
  ansi.split(" ").forEach((c, i) => { out[i < 8 ? KEYS[i] : bright(KEYS[i - 8])] = `#${c}`; });
  return out;
}

export interface AppTheme { name: string; light: boolean; vars: Record<string, string> }

const VARS = ["bg", "side", "hover", "active", "line", "text", "dim"] as const;
/** Sobre claro, los colores de estado van más oscuros para leerse. */
const ACCENTS = {
  dark: { work: "#8fb4e8", wait: "#e8b65a", ready: "#7fc8a9", claude: "#d97757", bad: "#ec8f84" },
  light: { work: "#2a63b8", wait: "#8a5a00", ready: "#1f7a52", claude: "#c4603f", bad: "#bd372b" },
};

/** fondo, lateral, encima, elegido, líneas, texto y texto apagado. */
function app(name: string, light: boolean, colors: string): AppTheme {
  const vars = Object.fromEntries(colors.split(" ").map((c, i) => [VARS[i], `#${c}`]));
  return { name, light, vars: { ...vars, ...ACCENTS[light ? "light" : "dark"] } };
}

export const APP_THEMES: Record<string, AppTheme> = {
  "": app("Oscuro", false, "1a1b1e 222428 2b2e33 363a41 34373d e3e4e6 9a9ea6"),
  oled: app("Negro OLED", false, "000000 000000 141416 202024 242428 e3e4e6 9a9ea6"),
  midnight: app("Medianoche", false, "0f1524 151d30 1e2942 2a3756 27324d dbe3f4 8e9ab8"),
  nord: app("Nórdico", false, "2e3440 353c4a 3f4758 4b5468 454e60 e5e9f0 a3adbf"),
  forest: app("Bosque", false, "16201b 1c2822 26352d 31443a 2e4036 dfe8e2 93a89b"),
  warm: app("Carbón cálido", false, "1f1b18 28231f 342d27 42392f 3d352d ece5dc a89d90"),
  light: app("Claro", true, "ffffff f3f4f6 e8eaee dadde3 dcdfe4 1f2328 5c636d"),
  cream: app("Crema", true, "faf6ee f2ecdf e9e1d0 ded4bd ddd3c0 3a332a 6f6555"),
  mist: app("Niebla", true, "f4f7fb e9eef6 dde5f0 ccd7e8 d2dbe9 1d2939 566480"),
  sage: app("Salvia", true, "f5f8f4 eaf0e8 dee7db ccd9c8 d3ded0 1f2b22 56685a"),
};

export const THEMES: Record<string, ITheme> = {
  "Telar": theme("1a1b1e e3e4e6 e3e4e6 46505f", "2b2e33 ec8f84 7fc8a9 e8b65a 8fb4e8 c9a3dc 7cc5d0 d0d2d6 6d727b f5aaa1 9fdcc0 f2cb80 b0cbf2 dcbdea a0dbe4 ffffff"),
  "OLED (negro)": theme("000000 e3e4e6 e3e4e6 33415c", "1c1c1c ec8f84 7fc8a9 e8b65a 8fb4e8 c9a3dc 7cc5d0 d0d2d6 6d727b f5aaa1 9fdcc0 f2cb80 b0cbf2 dcbdea a0dbe4 ffffff"),
  "Campbell (Windows)": theme("0c0c0c cccccc ffffff 3a4a5e", "0c0c0c c50f1f 13a10e c19c00 0037da 881798 3a96dd cccccc 767676 e74856 16c60c f9f1a5 3b78ff b4009e 61d6d6 f2f2f2"),
  "Catppuccin Mocha": theme("1e1e2e cdd6f4 f5e0dc 585b70", "45475a f38ba8 a6e3a1 f9e2af 89b4fa f5c2e7 94e2d5 bac2de 585b70 f38ba8 a6e3a1 f9e2af 89b4fa f5c2e7 94e2d5 a6adc8"),
  "Dracula": theme("282a36 f8f8f2 f8f8f2 44475a", "21222c ff5555 50fa7b f1fa8c bd93f9 ff79c6 8be9fd f8f8f2 6272a4 ff6e6e 69ff94 ffffa5 d6acff ff92df a4ffff ffffff"),
  "Gruvbox": theme("282828 ebdbb2 ebdbb2 504945", "282828 cc241d 98971a d79921 458588 b16286 689d6a a89984 928374 fb4934 b8bb26 fabd2f 83a598 d3869b 8ec07c ebdbb2"),
  "Nord": theme("2e3440 d8dee9 d8dee9 434c5e", "3b4252 bf616a a3be8c ebcb8b 81a1c1 b48ead 88c0d0 e5e9f0 4c566a bf616a a3be8c ebcb8b 81a1c1 b48ead 8fbcbb eceff4"),
  "One Dark": theme("282c34 abb2bf 528bff 3e4451", "282c34 e06c75 98c379 e5c07b 61afef c678dd 56b6c2 abb2bf 5c6370 e06c75 98c379 e5c07b 61afef c678dd 56b6c2 ffffff"),
  "Solarized oscuro": theme("002b36 93a1a1 93a1a1 0a4a59", "073642 dc322f 859900 b58900 268bd2 d33682 2aa198 eee8d5 586e75 cb4b16 859900 b58900 268bd2 6c71c4 2aa198 fdf6e3"),
  "Tokyo Night": theme("1a1b26 c0caf5 c0caf5 33467c", "15161e f7768e 9ece6a e0af68 7aa2f7 bb9af7 7dcfff a9b1d6 414868 f7768e 9ece6a e0af68 7aa2f7 bb9af7 7dcfff c0caf5"),
  "Rosé Pine": theme("191724 e0def4 e0def4 403d52", "26233a eb6f92 31748f f6c177 9ccfd8 c4a7e7 ebbcba e0def4 6e6a86 eb6f92 31748f f6c177 9ccfd8 c4a7e7 ebbcba e0def4"),
  "Everforest": theme("2d353b d3c6aa d3c6aa 475258", "475258 e67e80 a7c080 dbbc7f 7fbbb3 d699b6 83c092 d3c6aa 7a8478 e67e80 a7c080 dbbc7f 7fbbb3 d699b6 83c092 d3c6aa"),
  "Monokai": theme("272822 f8f8f2 f8f8f0 49483e", "272822 f92672 a6e22e f4bf75 66d9ef ae81ff a1efe4 f8f8f2 75715e f92672 a6e22e f4bf75 66d9ef ae81ff a1efe4 f9f8f5"),
  "GitHub claro": theme("ffffff 1f2328 0969da b6d7ff", "24292f cf222e 116329 4d2d00 0969da 8250df 1b7c83 6e7781 57606a a40e26 1a7f37 633c01 218bff a475f9 3192aa 8c959f"),
  "Telar claro": theme("ffffff 1f2328 1f2328 cfe0fb", "24292f bd372b 1f7a52 8a5a00 2a63b8 8a3fa8 0f7482 5c636d 57606a a02a20 176340 6e4800 1f4f96 722f8c 0a5f6b 3a4048"),
  "Catppuccin Latte": theme("eff1f5 4c4f69 dc8a78 bcc0cc", "5c5f77 d20f39 40a02b df8e1d 1e66f5 ea76cb 179299 acb0be 6c6f85 d20f39 40a02b df8e1d 1e66f5 ea76cb 179299 bcc0cc"),
  "One Light": theme("fafafa 383a42 526fff d4d4d8", "383a42 e45649 50a14f c18401 4078f2 a626a4 0184bc a0a1a7 4f525e e06c75 50a14f c18401 4078f2 a626a4 0184bc 696c77"),
  "Gruvbox claro": theme("fbf1c7 3c3836 3c3836 d5c4a1", "3c3836 cc241d 98971a d79921 458588 b16286 689d6a 7c6f64 928374 9d0006 79740e b57614 076678 8f3f71 427b58 504945"),
  "Rosé Pine Dawn": theme("faf4ed 575279 9893a5 dfdad9", "575279 b4637a 286983 ea9d34 56949f 907aa9 d7827e 797593 9893a5 b4637a 286983 ea9d34 56949f 907aa9 d7827e 575279"),
  "Solarized claro": theme("fdf6e3 586e75 586e75 d9d2bf", "073642 dc322f 859900 b58900 268bd2 d33682 2aa198 93a1a1 002b36 cb4b16 859900 b58900 268bd2 6c71c4 2aa198 657b83"),
};
