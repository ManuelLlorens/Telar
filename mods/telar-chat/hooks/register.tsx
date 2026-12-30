import type { Register } from 'claude-code'

// Los colores del borde, según el fondo del terminal. El texto es el del tema.
const DARK = { mine: '#25a884', theirs: '#53656f', name: '#53bdeb', copy: '#e8b65a' }
const LIGHT = { mine: '#5fb34f', theirs: '#9aa7ae', name: '#027eb5', copy: '#9a6b00' }

const TYPED = new Set(['composer', 'bridge', 'sdk'])
// Markdown admite 10 000 caracteres; más largo se deja como lo dibuja Claude Code.
const LIMIT = 9000

// El ancho de la burbuja: el de su línea más larga, hasta el 80 % del terminal.
const widthOf = (text: string, columns: number): number => {
  const cap = Math.max(20, Math.floor(columns * 0.8))
  // Los bloques de código y las tablas necesitan todo el hueco.
  if (/^\s*(```|\|)/m.test(text)) return cap
  const longest = Math.max(...text.split('\n').map(line => line.length))
  return Math.min(cap, Math.max(longest + 4, 10))
}

// ¿Es texto corrido? Con código, tablas, títulos o listas no cabe en un chat.
const isProse = (text: string): boolean => !/^\s*(```|\||#{1,6} |[-*+] |\d+[.)] )/m.test(text)

// Qué va en burbuja: un mensaje breve entero, o solo la pregunta con la que acaba
// una respuesta. `rest` es lo que se sigue dibujando como siempre.
export const split = (text: string): { rest: string; bubble: string } => {
  const whole = text.trim()
  if (isProse(whole) && whole.length <= 280 && whole.split('\n').length <= 4) return { rest: '', bubble: whole }
  const paragraphs = whole.split(/\n\s*\n/)
  const last = (paragraphs.pop() ?? '').trim()
  const asks = /\?[*_"'»)\s]*$/.test(last) && isProse(last) && last.length <= 400
  // Si el corte cae dentro de un bloque de código, no se corta.
  const rest = paragraphs.join('\n\n')
  if (!asks || (rest.match(/^\s*```/gm)?.length ?? 0) % 2 !== 0) return { rest: whole, bubble: '' }
  return { rest, bubble: last }
}

// Los bloques de código y las tablas de una respuesta, para poder copiarlos.
export const blocks = (text: string): { kind: 'código' | 'tabla'; text: string }[] => {
  const found: { kind: 'código' | 'tabla'; text: string }[] = []
  let code: string[] | null = null
  let table: string[] = []
  for (const line of [...text.split('\n'), '']) {
    if (code !== null) {
      if (/^\s*```\s*$/.test(line)) {
        found.push({ kind: 'código', text: code.join('\n') })
        code = null
      } else code.push(line)
      continue
    }
    if (/^\s*\|/.test(line)) {
      table.push(line.trim())
      continue
    }
    // Sin la línea de guiones no es una tabla.
    if (table.length >= 2 && /^\|[\s:|-]+$/.test(table[1] ?? '')) found.push({ kind: 'tabla', text: table.join('\n') })
    table = []
    if (/^\s*```/.test(line)) code = []
  }
  return found
}

// En inglés si Telar lo está; los tipos de bloque se siguen llamando en español.
const EN: Record<string, string> = { código: 'code', tabla: 'table', copiar: 'copy', Copiado: 'Copied', 'No se ha podido copiar': 'Couldn’t copy' }
const say = (text: string, english: boolean): string => (english ? EN[text] ?? text : text)

// Solo se numeran cuando hay varios del mismo tipo.
const numbered = (all: { kind: string }[], i: number): string => {
  const same = all.filter(b => b.kind === all[i]?.kind)
  return same.length > 1 ? ` ${same.indexOf(all[i]!) + 1}` : ''
}

export const register: Register = on => {
  on('ui.render', { component: 'UserMessage' }, async ($, e, next) => {
    const { text, origin } = e.props
    if (e.surface !== 'terminal' || !TYPED.has(origin.kind) || text.length > LIMIT) return next(e)
    const { Box, Text } = $.ui.resolve(e)
    // Telar lo pone al abrir un terminal de fondo claro.
    const paint = (await $.env.get('TELAR_LIGHT')) === '1' ? LIGHT : DARK
    const columns = e.viewport?.columns ?? 100

    return (
      <Box flexDirection="column" alignItems="flex-end" marginTop={1} paddingRight={1}>
        <Box width={widthOf(text, columns)} borderStyle="round" borderColor={paint.mine} paddingX={1}>
          <Text>{text}</Text>
        </Box>
      </Box>
    )
  })

  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    const { text, isFirstOfReply, isSummary } = e.props
    if (e.surface !== 'terminal' || isSummary || text.length > LIMIT) return next(e)
    const { Box, Text, Markdown, Button } = $.ui.resolve(e)
    const columns = e.viewport?.columns ?? 100
    const { rest, bubble } = split(text)
    const copyable = blocks(text)
    if (bubble === '' && copyable.length === 0) return next(e)
    const paint = (await $.env.get('TELAR_LIGHT')) === '1' ? LIGHT : DARK

    // Telar lo pone al abrir un terminal con la interfaz en inglés.
    const english = (await $.env.get('TELAR_LANG')) === 'en'

    const copy = async (value: string) => {
      const { isCopied } = await $.ui.copy({ text: value, surface: e.surface })
      $.ui.toast(say(isCopied ? 'Copiado' : 'No se ha podido copiar', english))
    }

    return (
      <Box flexDirection="column">
        {rest === '' ? '' : await next({ ...e, props: { ...e.props, text: rest } })}
        {copyable.length === 0 ? (
          ''
        ) : (
          <Box gap={2} paddingLeft={2} marginTop={1}>
            {copyable.map((block, i) => (
              <Button
                key={`copy-${i}`}
                label={`⧉ ${say('copiar', english)} ${say(block.kind, english)}${numbered(copyable, i)}`}
                onPress={() => void copy(block.text)}
              >
                <Text color={paint.copy}>{`⧉ ${say('copiar', english)} ${say(block.kind, english)}${numbered(copyable, i)}`}</Text>
              </Button>
            ))}
          </Box>
        )}
        {bubble === '' ? (
          ''
        ) : (
          <Box flexDirection="column" alignItems="flex-start" marginTop={1}>
            <Box flexDirection="column" width={widthOf(bubble, columns)} borderStyle="round" borderColor={paint.theirs} paddingX={1}>
              {isFirstOfReply && rest === '' ? (
                <Text bold color={paint.name}>
                  Claude
                </Text>
              ) : (
                ''
              )}
              <Markdown text={bubble} />
            </Box>
          </Box>
        )}
      </Box>
    )
  })
}
