// Falla si un texto de la interfaz no tiene traducción en `src/en.ts` o sobra alguna.
import { readdirSync, readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const literal = /"(?:[^"\\\n]|\\.)*"/g;
const used = new Set();

// Todo literal del primer argumento de cada `tr(…)`.
for (const file of readdirSync(new URL("../src", import.meta.url)).filter((f) => f.endsWith(".ts") && f !== "en.ts")) {
  const code = read(`src/${file}`);
  for (const m of code.matchAll(/\btr\(/g)) {
    let depth = 0, i = m.index + 3, start = i, quote = "";
    for (; i < code.length; i++) {
      const c = code[i];
      if (quote) { if (c === "\\") i++; else if (c === quote) quote = ""; }
      else if (c === '"' || c === "`") quote = c;
      else if ("([{".includes(c)) depth++;
      else if (")]}".includes(c)) { if (!depth--) break; }
      else if (c === "," && !depth) break;
    }
    for (const s of code.slice(start, i).match(literal) ?? []) used.add(JSON.parse(s));
  }
}

// El texto fijo de la página. Nombres propios y teclas que no cambian, fuera.
const SAME = /^(Telar|Terminal|Plan|URL|HTTP|SSE|Fable|Opus|Opus Plan|Sonnet|Haiku|Cursor|Original|Español|English|Chrome|Ctrl\+[A-Za-z,+]+|Ctrl\+Alt\+T|←|→|claude-skins|busy-clawd|cleanupPeriodDays)$/;
const page = read("index.html").replace(/<!--[\s\S]*?-->|<script[\s\S]*?<\/script>/g, "").replace(/^[\s\S]*<body>/, "");
// Sin atributos, para que un «>» dentro de un `title` no parta el texto.
const texts = [...page.replace(/="[^"]*"/g, "").matchAll(/>([^<]+)</g)].map((m) => m[1])
  .concat([...page.matchAll(/\s(?:title|placeholder|aria-label)="([^"]*)"/g)].map((m) => m[1]));
for (const t of texts.map((t) => t.trim())) if (/\p{L}{2}/u.test(t) && !SAME.test(t)) used.add(t);

const known = new Set([...read("src/en.ts").matchAll(/^  ("(?:[^"\\]|\\.)*"):/gm)].map((m) => JSON.parse(m[1])));
const extra = read("scripts/i18n-dynamic.txt").split("\n").filter(Boolean);
for (const e of extra) used.add(e);
const missing = [...used].filter((k) => !known.has(k));
const unused = [...known].filter((k) => !used.has(k));
for (const k of missing) console.log(`falta:  ${JSON.stringify(k)}`);
for (const k of unused) console.log(`sobra:  ${JSON.stringify(k)}`);
console.log(`${used.size} textos, ${missing.length} sin traducir, ${unused.length} de más`);
process.exit(missing.length || unused.length ? 1 : 0);
