// A script of the editor's that is asked for and never comes. As the editor is made it loads by itself
// the whole of its engine once more (sdk-all.js), the font engine's script, the chart styles and the
// themes, and the document is not opened before it is told that the first has come and before the font
// engine is running. Openings are seen on the Linux CI in which the document comes and nothing follows
// for good; whether in them a script of the editor's did not come, or came and the editor was not told
// of it, no story says yet. The window is saved by the opening being begun again forty-five seconds after
// the document was taken (startup-stalled-open.e2e.ts); the start script now begins an opening again as
// soon as a script of the editor's has been out for fifteen seconds (public/edit/boot.js), for the first
// of the two. Here fonts.js is asked for and is never given to the page.
import { expect, test } from 'acdev/test'
import { editorReady, openedInListWindow } from './helpers.ts'

const AGAIN = "window.__again = new URLSearchParams(location.search).get('again') === '1'"

// The editor's script fonts.js is never given to the page: asked for, and it never comes. An opening
// begun again has every script as always.
const NEVER = `(() => {
  ${AGAIN}
  window.__scriptHeld = 0
  const append = Node.prototype.appendChild
  Node.prototype.appendChild = function (node) {
    if (!window.__again && node && node.tagName === 'SCRIPT' && /\\/fonts\\.js$/.test(node.src || '')) {
      window.__scriptHeld++
      return node
    }
    return append.apply(this, arguments)
  }
})()`

// How long the opening may take with the script held: begun again at fifteen seconds, then a page that
// opens as always. Without this it is forty-five seconds, and then the page.
const OPENED_AGAIN_WITHIN = 42000

for (const kind of ['docx', 'pptx', 'xlsx'] as const) {
  test(`a ${kind} is opened again soon although a script of the editor's never comes`, async ({ acde, app }) => {
    const began = Date.now()
    const editor = await openedInListWindow(acde, app, kind, NEVER)
    await editorReady(editor)
    const took = Date.now() - began
    // Whether fonts.js was held is said by the opening's having been begun again at all: without the script
    // held the page opens as always, and nothing is begun again. (The count of it was on the page that
    // went, and is not this one's to read.)
    const again = await editor.evaluate<string>('JSON.stringify(window.__again)')
    // The story of the opening that was begun again, where the page that came back has it (the storage
    // of a session does not always outlast the reload on Linux).
    const before = await editor.evaluate<string | null>('window.__bootBeforeRestart ? JSON.stringify(window.__bootBeforeRestart.filter((line) => /script|started again/.test(line))) : null')
    console.log(`[uncome] ${kind}: ready ${took} ms after the window was asked for; begun again ${again}; the story says: ${before || '(the story did not come with the page)'}`)
    expect(again, 'the opening was begun again').toBe('true')
    // Begun again as soon as the script was seen to be out too long (fifteen seconds), not after the
    // forty-five of an opening that does not end.
    expect(took).toBeLessThan(OPENED_AGAIN_WITHIN)
    if (before) {
      const why = (JSON.parse(before) as string[]).map((line) => line.replace(/^\d+ /, '')).filter((line) => /the opening is started again$/.test(line))
      expect(why.length, 'the opening was begun again once, and said why').toBe(1)
      expect(why[0]).toMatch(/^the editor's script fonts\.js has not come 1[5-9] seconds after it was asked for: the opening is started again$/)
    }
    await expect(editor.locator('#editor-window-message')).toBeHidden()
  }, { timeout: 240_000 })
}
