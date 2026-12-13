// A request of the opening that the editor is never told of, in the two ways that do not end by themselves.
// On a loaded Linux machine an opening now and then stayed at its loading picture for good after it took
// the document. In one story of it fifteen fonts were asked at once, fourteen came back in twenty
// milliseconds, and the fifteenth never did: the request was out and nothing answered it. In others every
// request had come back and the editor was not told of one of them (startup-lost-answer.e2e.ts). The
// start script looks at the requests still out four times a second until the document is ready (public/
// edit/boot.js): one that is not answered for four seconds is asked again on the same request object,
// twice at most; one that is done without the editor having been told is told of.
import { expect, test } from 'acdev/test'
import { clickAt, editorReady, goToCell, openedInListWindowOnce, pressKeys, readCell, selectedText } from './helpers.ts'

const AGAIN = "window.__again = new URLSearchParams(location.search).get('again') === '1'"

// The first font that is asked for is not sent the first time, as the fifteenth font was not answered.
// An opening begun again has every request as always.
const UNSWERED = `(() => {
  ${AGAIN}
  window.__neverSent = 0
  const open = XMLHttpRequest.prototype.open
  const send = XMLHttpRequest.prototype.send
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.firstFont = !window.__heldFont && /\\/fonts\\/[^/?#]+$/.test(String(url))
    return open.call(this, method, url, ...rest)
  }
  XMLHttpRequest.prototype.send = function (...args) {
    this.sends = (this.sends || 0) + 1
    if (this.firstFont && this.sends === 1 && !window.__again) {
      window.__heldFont = true
      window.__neverSent++
      return
    }
    return send.apply(this, args)
  }
})()`

// No end of the document's and of the fonts' requests is passed on: no event of theirs reaches the editor.
const UNTOLD = `(() => {
  ${AGAIN}
  window.__endsKept = 0
  const open = XMLHttpRequest.prototype.open
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    // These listeners come before the editor's own, which it sets after open: what they stop is not told on.
    if (!window.__again && /\\/fonts\\/|Editor\\.bin/.test(String(url))) {
      for (const type of ['load', 'loadend', 'readystatechange']) {
        this.addEventListener(type, (event) => {
          window.__endsKept++
          event.stopImmediatePropagation()
        })
      }
    }
    return open.call(this, method, url, ...rest)
  }
})()`

test('a document is opened although the first font asked for is never answered the first time', async ({ acde, app }) => {
  const editor = await openedInListWindowOnce(acde, app, 'docx', UNSWERED)
  await editorReady(editor)
  expect(await editor.evaluate<string>('JSON.stringify(window.__again)'), 'the opening was not begun again').toBe('false')
  expect(await editor.evaluate<number>('window.__neverSent'), 'a font was asked for and not sent').toBe(1)
  // Asked again on the same request, and answered then. Not exactly once: on a slow runner the asking again
  // can be four seconds without an answer too, and be asked for again in its turn (seen on the Linux CI).
  const asked = JSON.parse(
    await editor.evaluate<string>("JSON.stringify([(window.__bootTimeline || []).filter((line) => /it is asked again/.test(line)).length, (window.__bootTimeline || []).some((line) => / had [^ ]*\\/fonts\\//.test(line))])"),
  ) as [number, boolean]
  expect(asked[0], 'asked for again').toBeGreaterThanOrEqual(1)
  expect(asked[1], 'and answered then').toBe(true)
  await expect(editor.locator('#editor-window-message')).toBeHidden()
  await clickAt(editor, 640, 300)
  await editor.keyboard.insertText('Opened although a font was not answered')
  await pressKeys(editor, 'ctrl+a')
  expect(await selectedText(editor)).toContain('Opened although a font was not answered')
}, { timeout: 240_000 })

test('a spreadsheet is opened although no end of its requests is ever passed on to the editor', async ({ acde, app }) => {
  const editor = await openedInListWindowOnce(acde, app, 'xlsx', UNTOLD)
  await editorReady(editor)
  expect(await editor.evaluate<string>('JSON.stringify(window.__again)'), 'the opening was not begun again').toBe('false')
  expect(await editor.evaluate<number>('window.__endsKept'), 'ends of requests came and were kept from the editor').toBeGreaterThan(0)
  expect(
    await editor.evaluate<number>("(window.__bootTimeline || []).filter((line) => /it is told now/.test(line)).length"),
    'the start script told the editor of them',
  ).toBeGreaterThanOrEqual(1)
  await expect(editor.locator('#editor-window-message')).toBeHidden()
  // The window is the list's, of whatever size it has: the cell a click lands in is read, not assumed.
  await clickAt(editor, 400, 320)
  const cell = await editor.evaluate<string>("String(Asc.editor.asc_getActiveRangeStr()).replace(/\\$/g, '').split(':')[0]")
  await editor.keyboard.insertText('59')
  await pressKeys(editor, 'enter')
  await goToCell(editor, cell)
  expect(await readCell(editor)).toBe('59')
}, { timeout: 240_000 })
