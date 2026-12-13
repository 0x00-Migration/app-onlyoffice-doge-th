// An opening that is begun again and still does not end. A window is begun again once when a script of
// the editor's has not come ten seconds after it was asked for (startup-uncome-script.e2e.ts), or when
// it is still at its loading picture forty-five seconds after the editor took the document
// (startup-stalled-open.e2e.ts); the page that comes back has `again=1` in its address, and is never
// begun again. On that page what would have begun the opening again is said to the user instead: that
// the document took too long to open, and to close the window and open it again — for a script that
// does not come after thirty seconds, three times what began the opening again, so that a slow machine
// is not told of a document that then opens; when a document opens, the window's message goes as it
// does whenever one does (public/edit/boot.js). Before this, such a page said nothing for ninety-six
// seconds, the retries of the open message being spent.
import { expect, test, type AppWindow } from 'acdev/test'
import { editorReady, openedInListWindow } from './helpers.ts'

const AGAIN = "window.__again = new URLSearchParams(location.search).get('again') === '1'"

// What the window says. The tests of a standalone session run in English.
const TOO_LONG = 'The document took too long to open. Close this window and open it again.'

// This page's story, of the editor's scripts and of an opening given up, without the time of each line.
const SAID = "JSON.stringify((window.__bootTimeline || []).filter((line) => /editor's script|given up/.test(line)).map((line) => line.replace(/^\\d+ /, '')))"

// The editor's script fonts.js is never given to the page, on the page that comes back as on the first.
const NEVER = `(() => {
  ${AGAIN}
  const append = Node.prototype.appendChild
  Node.prototype.appendChild = function (node) {
    if (node && node.tagName === 'SCRIPT' && /\\/fonts\\.js$/.test(node.src || '')) return node
    return append.apply(this, arguments)
  }
})()`

// The editor's script fonts.js is given to the page forty seconds after it was asked for, on every page:
// on the first page that is longer than begins the opening again, on the page that comes back longer
// than the window is told, and shorter than the document needs to be opened after all.
const LATE = `(() => {
  ${AGAIN}
  const append = Node.prototype.appendChild
  Node.prototype.appendChild = function (node) {
    if (node && node.tagName === 'SCRIPT' && /\\/fonts\\.js$/.test(node.src || '')) {
      const parent = this
      setTimeout(() => append.call(parent, node), 40000)
      return node
    }
    return append.apply(this, arguments)
  }
})()`

// How long the window may take to say it, from the window being asked for: begun again at ten seconds,
// then the thirty of a script not come on the page that comes back.
const SAID_WITHIN = 90000

// What the window says at its top: null when it says nothing, and while the window is between its pages
// (the first page is begun again, which is the loading of the next).
async function said(editor: AppWindow): Promise<string | null> {
  return editor
    .evaluate<string | null>("(() => { const said = document.getElementById('editor-window-message'); return said && !said.hidden ? said.textContent : null })()")
    .catch(() => null)
}

// What the page that came back says: given up once, for a script that did not come. The script named
// is the one that was out longest — fonts.js, which is held here; on a page where the runtime gave
// neither sdk-all.js (that happened on the Linux CI, in this very test) it is that one, asked for a
// moment before. Thirty seconds, and a tick of the watch that is late under load.
async function expectGivenUp(editor: AppWindow, kind: string) {
  expect(await editor.evaluate<string>('JSON.stringify(window.__again)'), 'the opening was begun again once').toBe('true')
  const lines = JSON.parse(await editor.evaluate<string>(SAID)) as string[]
  console.log(`[timeout] ${kind}: ${lines.join(' | ')}`)
  const givenUp = lines.filter((line) => /the opening is given up, and the user is told$/.test(line))
  expect(givenUp.length, 'the opening was given up once, and said why').toBe(1)
  expect(givenUp[0]).toMatch(/^the editor's script [A-Za-z.-]+ has not come [34]\d seconds after it was asked for, on a page that is itself the beginning again of the opening: the opening is given up, and the user is told$/)
}

for (const kind of ['docx', 'pptx', 'xlsx'] as const) {
  test(`a ${kind} window that is begun again and still does not open says so`, async ({ acde, app }) => {
    const began = Date.now()
    const editor = await openedInListWindow(acde, app, kind, NEVER)
    await expect.poll(() => said(editor), { timeout: SAID_WITHIN }).toBe(TOO_LONG)
    console.log(`[timeout] ${kind}: said ${Date.now() - began} ms after the window was asked for`)
    await expectGivenUp(editor, kind)
    // The document is still not opened: the editor's loading picture is what the window shows.
    expect(await editor.evaluate<boolean>("[...document.querySelectorAll('.asc-loadmask')].some((mask) => mask.getBoundingClientRect().width > 0)"), 'the editor is still at its loading picture').toBe(true)
  }, { timeout: 240_000 })

  test(`a ${kind} window told that its document took too long opens it all the same, and says no more`, async ({ acde, app }) => {
    const began = Date.now()
    const editor = await openedInListWindow(acde, app, kind, LATE)
    await expect.poll(() => said(editor), { timeout: SAID_WITHIN }).toBe(TOO_LONG)
    console.log(`[timeout] ${kind}, the script forty seconds late: said ${Date.now() - began} ms after the window was asked for`)
    await editorReady(editor)
    expect(await said(editor), 'the window says no more').toBeNull()
    await expectGivenUp(editor, kind)
  }, { timeout: 240_000 })
}
