import type { On } from 'claude-code'
import { expect, test } from 'claude-code/testing'

const reply = (text: string) =>
  ({
    plugin: 'telar-chat',
    component: 'AssistantMessage',
    requestId: 'r',
    surface: 'terminal',
    props: { text, isFirstOfReply: true },
  }) as const

const engine = (on: On) => {
  on('env.get', () => ({ value: undefined }))
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)

    return <Text>{`engine:${(e.props as { text: string }).text}`}</Text>
  })
}

const LONG = `## Informe\n\n- uno\n- dos`

test('una respuesta larga queda como siempre y solo la pregunta va en burbuja', async ($, on) => {
  engine(on)
  const ui = await $.ui.mount(reply(`${LONG}\n\n¿Seguimos?`))
  expect((await ui.find({ type: 'Text', text: /engine:/ }))?.text).toBe(`engine:${LONG}`)
  expect(await ui.find({ type: 'Text', text: /Claude/ })).toBeUndefined()
  await ui.unmount()
})

test('un mensaje breve va entero en burbuja', async ($, on) => {
  engine(on)
  const ui = await $.ui.mount(reply('Hecho.'))
  expect(await ui.find({ type: 'Text', text: /Claude/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /engine:/ })).toBeUndefined()
  await ui.unmount()
})

test('el botón copia el bloque de código', async ($, on) => {
  engine(on)
  let copied = ''
  on('ui.copy', (_, e) => {
    copied = e.text
    return { value: { isCopied: true } }
  })
  on('ui.toast', () => ({ value: undefined }))
  const ui = await $.ui.mount(reply('Así:\n\n```sh\nnpm test\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |'))
  await ui.press({ key: 'copy-0' })
  expect(copied).toBe('npm test')
  await ui.press({ key: 'copy-1' })
  expect(copied).toBe('| a | b |\n|---|---|\n| 1 | 2 |')
  await ui.unmount()
})
