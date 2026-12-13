// A document whose fonts take long to arrive must still open. The editor has taken the document and is
// waiting for its fonts when the start script's retry of the open command falls due (public/edit/boot.js):
// the editor is left alone then. Its init is not made to run a second time — a second one in that moment
// made the spreadsheet editor fail with "an error has occurred while opening the file", and kept the
// document and presentation editors at their loading picture for good. It came and went with the speed
// of the machine, so the fonts are held back here for longer than the retry's wait.
// A request that is not answered for four seconds is asked again meanwhile (boot.js): these fonts are held
// back on every asking, and answer the first asking after fifteen seconds.
import { expect, test } from 'acdev/test'
import { clickAt, editorReady, goToCell, openedInListWindowOnce, pressKeys, readCell, selectedText } from './helpers.ts'

const HOLD = 15000
// Holds back what the editors fetch from their fonts folder, and keeps what the start script asked of the
// editor. It runs before the page's own code does.
const HOOK = `(() => {
  window.__again = new URLSearchParams(location.search).get('again') === '1'
  window.__slowFonts = []
  window.__openCommands = []
  const open = XMLHttpRequest.prototype.open
  const send = XMLHttpRequest.prototype.send
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.heldFont = /\\/fonts\\/[^/?#]+$/.test(String(url))
    if (this.heldFont) window.__slowFonts.push(String(url))
    return open.call(this, method, url, ...rest)
  }
  XMLHttpRequest.prototype.send = function (...args) {
    // Of the askings of one request that were held back, only the first that finds the request still open sends it.
    if (this.heldFont) return setTimeout(() => { if (this.readyState === 1) send.apply(this, args) }, ${HOLD})
    return send.apply(this, args)
  }
  const post = window.postMessage.bind(window)
  window.postMessage = function (data, ...rest) {
    try {
      const message = JSON.parse(data)
      if (message && (message.command === 'init' || message.command === 'openDocument')) window.__openCommands.push(message.command)
      if (message && message.command === 'init' && !window.__initAt) window.__initAt = performance.now()
      if (message && message.event === 'onDocumentReady') window.__readyAt = performance.now()
    } catch {}
    return post(data, ...rest)
  }
})()`

/** A new document opened with its fonts held back, in the window the list is in (openedInListWindow). */
async function openedWithHeldFonts(acde: any, app: any, kind: 'docx' | 'xlsx' | 'pptx'): Promise<any> {
  const list = await openedInListWindowOnce(acde, app, kind, HOOK)
  await editorReady(list)
  const moments = JSON.parse(
    await list.evaluate<string>('JSON.stringify({ init: window.__initAt, ready: window.__readyAt })'),
  ) as { init: number; ready: number }
  // The fonts were 15 seconds on their way: the document was ready only after the retry had fallen due
  // (8 seconds after the open was asked), so the retry's moment lies in what is read here.
  expect(moments.ready - moments.init, 'the document became ready after the retry was due').toBeGreaterThanOrEqual(8000)
  // What was asked of the editor by now is all that is asked of it.
  expect(await list.evaluate<string>('JSON.stringify(window.__openCommands)')).toBe('["init","openDocument"]')
  expect(await list.evaluate<number>('window.__slowFonts.length'), 'fonts were on their way').toBeGreaterThan(0)
  await expect(list.locator('#editor-window-message')).toBeHidden()
  // Nothing is asked of the user either: no window of the editor's is up, such as its "Error".
  expect(
    await list.evaluate<string>(
      "JSON.stringify([...document.querySelectorAll('.asc-window')].filter((w) => w.getBoundingClientRect().width > 0).map((w) => (w.querySelector('.title')?.textContent || '').trim()))",
    ),
  ).toBe('[]')
  return list
}

test('a spreadsheet whose fonts arrive late still opens, and is not asked twice to open', async ({ acde, app }) => {
  const editor = await openedWithHeldFonts(acde, app, 'xlsx')
  // The window is the list's, of whatever size it has: the cell a click lands in is read, not assumed.
  await clickAt(editor, 400, 320)
  const cell = await editor.evaluate<string>("String(Asc.editor.asc_getActiveRangeStr()).replace(/\\$/g, '').split(':')[0]")
  await editor.keyboard.insertText('74')
  await pressKeys(editor, 'enter')
  await goToCell(editor, cell)
  expect(await readCell(editor)).toBe('74')
}, { timeout: 240_000 })

test('a document whose fonts arrive late still opens, and is not asked twice to open', async ({ acde, app }) => {
  const editor = await openedWithHeldFonts(acde, app, 'docx')
  await clickAt(editor, 640, 300)
  await editor.keyboard.insertText('Opened with its fonts late')
  await pressKeys(editor, 'ctrl+a')
  expect(await selectedText(editor)).toContain('Opened with its fonts late')
}, { timeout: 240_000 })

test('a presentation whose fonts arrive late still opens, and is not asked twice to open', async ({ acde, app }) => {
  const editor = await openedWithHeldFonts(acde, app, 'pptx')
  await clickAt(editor, 640, 400)
  await editor.keyboard.insertText('A late title')
  await pressKeys(editor, 'ctrl+a')
  expect(await selectedText(editor)).toContain('A late title')
}, { timeout: 240_000 })
