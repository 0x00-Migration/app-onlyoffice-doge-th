// The font engine's program (fonts.wasm, three and a half megabytes), in the ways its taking does not
// end by itself. The editor takes it as it is made and does not open the document before the font engine
// is running; it waits without an end and asks once. On the Linux CI openings were seen to take the
// document within milliseconds and then to do nothing for good, with nothing more asked for. Whether
// this file was what they waited for is not known (its taking was not in their stories), but a window in
// which its taking stands still looks just so. The start script keeps such a taking until the document is
// ready (public/edit/boot.js): one that is not answered for four seconds, or of which nothing comes for
// as long, or that fails, is asked again, twice at most, and the editor is given the file whole — as it
// is given by the editor's own taking, which this runtime has do the same (it has no compiling of a file
// while it comes).
import { statSync } from 'node:fs'
import { expect, test } from 'acdev/test'
import { editorReady, openedInListWindowOnce } from './helpers.ts'

const AGAIN = "window.__again = new URLSearchParams(location.search).get('again') === '1'"

// What the first asking for the program is answered with; what the start script says of it, and in
// brackets what the asking ended with.
const HELD = {
  'is not answered': ['new Promise(() => {})', 'no answer to the program fonts.wasm for 4 seconds', 'AbortError'],
  'begins to come and never ends': [
    "Promise.resolve(new Response(new ReadableStream({ start (control) { control.enqueue(new Uint8Array(65536)) } }), { status: 200, headers: { 'Content-Type': 'application/wasm' } }))",
    'the program fonts.wasm stopped coming after 65536 of its bytes',
    'AbortError',
  ],
  'fails': ["Promise.reject(new TypeError('Failed to fetch'))", 'the program fonts.wasm failed', 'Failed to fetch'],
} as const

// The first asking for the program is answered as said; every one after it as always. An opening begun
// again has every asking as always. Asked with null, every asking is as always, and they are counted.
const asked = (held: string | null) => `(() => {
  ${AGAIN}
  window.__program = { held: 0, passed: 0 }
  const nativeFetch = window.fetch
  window.fetch = function (input, init) {
    const url = typeof input === 'string' ? input : input && input.url
    if (!(typeof url === 'string' && /\\/fonts\\.wasm(?:[?#]|$)/.test(url))) return nativeFetch.apply(this, arguments)
${held === null ? '' : `    if (window.__program.held === 0 && !window.__again) {
      window.__program.held++
      return ${held}
    }
`}    window.__program.passed++
    return nativeFetch.apply(this, arguments)
  }
})()`

// What the start script says of the program, without the time each line was said at.
const SAID = "JSON.stringify((window.__bootTimeline || []).filter((line) => /program fonts\\.wasm/.test(line)).map((line) => line.replace(/^\\d+ /, '')))"

const SIZE = statSync(new URL('../vendor/onlyoffice/sdkjs/common/libfont/engine/fonts.wasm', import.meta.url)).size
const taken = new RegExp(`^the program fonts\\.wasm is taken whole, ${SIZE} bytes, [0-9]+ ms after it was asked for$`)

for (const kind of ['docx', 'pptx', 'xlsx'] as const) {
  for (const [way, [held, said, ended]] of Object.entries(HELD)) {
    test(`a ${kind} is opened although the font engine's program ${way} the first time it is asked for`, async ({ acde, app }) => {
      const editor = await openedInListWindowOnce(acde, app, kind, asked(held))
      await editorReady(editor)
      expect(await editor.evaluate<string>('JSON.stringify(window.__again)'), 'the opening was not begun again').toBe('false')
      expect(await editor.evaluate<string>('JSON.stringify(window.__program)'), 'the program was asked for twice, and answered the second time').toBe('{"held":1,"passed":1}')
      const lines = JSON.parse(await editor.evaluate<string>(SAID)) as string[]
      console.log(`[program] ${kind}, ${way}: ${lines.join(' | ')}`)
      expect(lines.slice(0, 3), 'what the start script says of the program').toEqual([
        'asked for the program fonts.wasm',
        `${said} (${ended}): it is asked again`,
        'the program fonts.wasm is asked again',
      ])
      expect(lines.length).toBe(4)
      expect(lines[3], 'the program is given whole').toMatch(taken)
      await expect(editor.locator('#editor-window-message')).toBeHidden()
    }, { timeout: 240_000 })
  }

  test(`the font engine's program of a ${kind} is taken whole and once when nothing is done to it`, async ({ acde, app }) => {
    // Nothing is done to this page's asking for the program: it is only counted.
    const editor = await openedInListWindowOnce(acde, app, kind, asked(null))
    await editorReady(editor)
    expect(await editor.evaluate<string>('JSON.stringify(window.__program)'), 'the program was asked for once').toBe('{"held":0,"passed":1}')
    const lines = JSON.parse(await editor.evaluate<string>(SAID)) as string[]
    console.log(`[program] ${kind}, as always: ${lines.join(' | ')}`)
    expect(lines.length).toBe(2)
    expect(lines[0]).toBe('asked for the program fonts.wasm')
    expect(lines[1]).toMatch(taken)
    await expect(editor.locator('#editor-window-message')).toBeHidden()
  }, { timeout: 240_000 })
}
