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
  "GitHub claro": theme("ffffff 1f2328 0969da b6d7ff", "24292f cf222e 116329 4d2d00 0969da 8250df 1b7c83 6e7781 57606a a40e26 1a7f37 633c01 218bff a475f9 3192aa 8c959f"),
  "Solarized claro": theme("fdf6e3 586e75 586e75 d9d2bf", "073642 dc322f 859900 b58900 268bd2 d33682 2aa198 93a1a1 002b36 cb4b16 859900 b58900 268bd2 6c71c4 2aa198 657b83"),
};
