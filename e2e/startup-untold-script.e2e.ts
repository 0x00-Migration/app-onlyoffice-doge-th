// The editor's own scripts, and its being told that one has come. As the editor is made it loads by
// itself the whole of its engine once more (sdk-all.js, nine and a half megabytes), the font engine's
// script, the chart styles and the packing engine, and it is told that each has come by a handler it sets
// as the onload property of the script, as it is told of its requests. The document is not opened before
// the editor is told that the first has come. On the Linux CI a window that took its document and then
// did nothing for good was seen again once the engine's program was guarded (startup-stalled-program),
// and whether this is what it waited for is not known: the loading of a script was not in its story. The
// start script wraps and keeps such a handler, and passes a load on to the editor that the runtime has
// not (public/edit/boot.js). Here the runtime is kept from the handler of sdk-all.js: the script comes
// and is run, and nobody tells the editor.
import { expect, test } from 'acdev/test'
import { editorReady, openedInListWindowOnce } from './helpers.ts'

const AGAIN = "window.__again = new URLSearchParams(location.search).get('again') === '1'"

// A handler set on a script is kept from the runtime when the script is the engine's sdk-all.js. Every
// other script keeps its way. An opening begun again has every script as always.
const UNTOLD = `(() => {
  ${AGAIN}
  window.__scriptKept = 0
  const prototype = window.HTMLScriptElement && window.HTMLScriptElement.prototype
  if (!prototype) return
  let way = null
  for (let object = Object.getPrototypeOf(prototype); object && !way; object = Object.getPrototypeOf(object)) way = Object.getOwnPropertyDescriptor(object, 'onload')
  if (!way || typeof way.get !== 'function' || typeof way.set !== 'function') return
  Object.defineProperty(prototype, 'onload', {
    configurable: true,
    get () { return way.get.call(this) },
    set (handler) {
      if (!window.__again && typeof handler === 'function' && /\\/sdk-all\\.js$/.test(this.src || '')) {
        window.__scriptKept++
        return
      }
      way.set.call(this, handler)
    },
  })
})()`

// What the start script says of the editor's scripts, without the time each line was said at.
const SAID = "JSON.stringify((window.__bootTimeline || []).filter((line) => /editor's script|asked for its script/.test(line)).map((line) => line.replace(/^\\d+ /, '')))"

for (const kind of ['docx', 'pptx', 'xlsx'] as const) {
  test(`a ${kind} is opened although the editor is not told that its own engine script has come`, async ({ acde, app }) => {
    const editor = await openedInListWindowOnce(acde, app, kind, UNTOLD)
    await editorReady(editor)
    expect(await editor.evaluate<string>('JSON.stringify(window.__again)'), 'the opening was not begun again').toBe('false')
    expect(await editor.evaluate<number>('window.__scriptKept'), 'the handler of sdk-all.js was kept from the runtime').toBe(1)
    const lines = JSON.parse(await editor.evaluate<string>(SAID)) as string[]
    console.log(`[script] ${kind}: ${lines.join(' | ')}`)
    const ofTheEngine = lines.filter((line) => /sdk-all\.js/.test(line))
    expect(ofTheEngine.length, 'what the start script says of sdk-all.js').toBe(2)
    expect(ofTheEngine[0]).toBe("the editor asked for its script sdk-all.js")
    expect(ofTheEngine[1]).toMatch(/^had the editor's script sdk-all\.js after \d+ ms, but the editor was not told of it: it is told now$/)
    // The other scripts are told of by the runtime, each once, after it was asked for.
    const asked = lines.filter((line) => /^the editor asked for its script /.test(line))
    const had = lines.filter((line) => /^had the editor's script .*: the editor was told of it$/.test(line))
    console.log(`[script] ${kind}: asked ${asked.length}, told of ${had.length}`)
    expect(asked.length).toBeGreaterThanOrEqual(3)
    expect(had.length).toBe(asked.length - 1)
    await expect(editor.locator('#editor-window-message')).toBeHidden()
  }, { timeout: 240_000 })

  test(`each script the editor of a ${kind} loads by itself is told of it once when nothing is done`, async ({ acde, app }) => {
    // Nothing is done to this page: its scripts are asked for and come as they always do.
    const editor = await openedInListWindowOnce(acde, app, kind, 'window.__nothingDone = true')
    await editorReady(editor)
    const lines = JSON.parse(await editor.evaluate<string>(SAID)) as string[]
    console.log(`[script] ${kind}, as always: ${lines.join(' | ')}`)
    const asked = lines.filter((line) => /^the editor asked for its script /.test(line))
    const told = lines.filter((line) => /^had the editor's script .*: the editor was told of it$/.test(line))
    expect(asked.length, 'the engine scripts asked for').toBeGreaterThanOrEqual(3)
    expect(lines.length, 'each asked for once and come once').toBe(2 * asked.length)
    expect(told.length, 'each told of by the runtime, none by the start script').toBe(asked.length)
  }, { timeout: 240_000 })
}
