// A request that ended without the editor being told of it. On a loaded Linux machine an opening now and
// then stayed at its loading picture for good although its document had arrived, or its document and all
// its fonts: the requests were done, and the editor did not go on — it waits to be told of each by a
// handler it sets on the request, and that had not run. The start script keeps count of whether the editor
// was told of each of its requests, and tells it of one that ended well without that (public/edit/
// boot.js). Here the telling of the document and of every font is done away with — the load event of each
// is not let through to the editor — and the document must still open, without the opening being begun
// again. A request that is not answered at all is startup-silent-answer.e2e.ts.
import { expect, test } from 'acdev/test'
import { clickAt, editorReady, goToCell, openedInListWindowOnce, pressKeys, readCell, selectedText } from './helpers.ts'

// Keeps the end of the document's and of the fonts' requests from the editor. An opening that the start
// script began again (it comes back with `again=1` in the address, boot.js) has them as always, so that a
// window that is not rescued is seen as one that was begun again, not as one that never ends. It runs
// before the page's own code does.
const HOOK = `(() => {
  window.__lostTellings = 0
  window.__again = new URLSearchParams(location.search).get('again') === '1'
  const open = XMLHttpRequest.prototype.open
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    // This listener comes before the editor's own, which it sets after open: what it stops is not told on.
    if (!window.__again && /\\/fonts\\/|Editor\\.bin/.test(String(url))) {
      let lost = false
      this.addEventListener('load', (event) => {
        if (lost) return
        lost = true
        window.__lostTellings++
        event.stopImmediatePropagation()
      })
    }
    return open.call(this, method, url, ...rest)
  }
})()`

/** A new document of which the editor is not told of the end of any request that matters, opened all the same. */
async function openedWithoutBeingTold(acde: any, app: any, kind: 'docx' | 'xlsx' | 'pptx'): Promise<any> {
  const list = await openedInListWindowOnce(acde, app, kind, HOOK)
  await editorReady(list)
  expect(await list.evaluate<string>('JSON.stringify(window.__again)'), 'the opening was not begun again').toBe('false')
  expect(await list.evaluate<number>('window.__lostTellings'), 'the editor was not told of its requests by their events').toBeGreaterThan(0)
  const told = await list.evaluate<string>("JSON.stringify((window.__bootTimeline || []).filter((line) => /it is told now/.test(line)).length)")
  expect(Number(told), 'the start script told the editor of them').toBeGreaterThanOrEqual(1)
  await expect(list.locator('#editor-window-message')).toBeHidden()
  // Nothing is asked of the user either: no window of the editor's is up, such as its "Error".
  expect(
    await list.evaluate<string>(
      "JSON.stringify([...document.querySelectorAll('.asc-window')].filter((w) => w.getBoundingClientRect().width > 0).map((w) => (w.querySelector('.title')?.textContent || '').trim()))",
    ),
  ).toBe('[]')
  return list
}

test('a spreadsheet is opened although the editor is not told of its requests', async ({ acde, app }) => {
  const editor = await openedWithoutBeingTold(acde, app, 'xlsx')
  // The window is the list's, of whatever size it has: the cell a click lands in is read, not assumed.
  await clickAt(editor, 400, 320)
  const cell = await editor.evaluate<string>("String(Asc.editor.asc_getActiveRangeStr()).replace(/\\$/g, '').split(':')[0]")
  await editor.keyboard.insertText('58')
  await pressKeys(editor, 'enter')
  await goToCell(editor, cell)
  expect(await readCell(editor)).toBe('58')
}, { timeout: 240_000 })

test('a document is opened although the editor is not told of its requests', async ({ acde, app }) => {
  const editor = await openedWithoutBeingTold(acde, app, 'docx')
  await clickAt(editor, 640, 300)
  await editor.keyboard.insertText('Opened without being told')
  await pressKeys(editor, 'ctrl+a')
  expect(await selectedText(editor)).toContain('Opened without being told')
}, { timeout: 240_000 })

test('a presentation is opened although the editor is not told of its requests', async ({ acde, app }) => {
  const editor = await openedWithoutBeingTold(acde, app, 'pptx')
  await clickAt(editor, 640, 400)
  await editor.keyboard.insertText('A title without being told')
  await pressKeys(editor, 'ctrl+a')
  expect(await selectedText(editor)).toContain('A title without being told')
}, { timeout: 240_000 })
