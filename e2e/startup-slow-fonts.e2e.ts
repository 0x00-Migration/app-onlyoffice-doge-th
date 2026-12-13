// A document whose fonts take long to arrive must still open. The editor has taken the document and is
// waiting for its fonts when the start script's retry of the open command falls due (public/edit/boot.js):
// the editor is left alone then. Its init is not made to run a second time — a second one in that moment
// made the spreadsheet editor fail with "an error has occurred while opening the file", and kept the
// document and presentation editors at their loading picture for good. It came and went with the speed
// of the machine, so the fonts are held back here for longer than the retry's wait.
import { expect, test } from 'acdev/test'
import {
  clickAt,
  CREATED,
  documentId,
  editorReady,
  goToCell,
  NEW_DOC,
  NEW_SHEET,
  NEW_SLIDES,
  OPEN,
  openList,
  pressKeys,
  readCell,
  selectedText,
} from './helpers.ts'

type Kind = 'docx' | 'xlsx' | 'pptx'
const PAGE: Record<Kind, string> = { docx: 'documenteditor', xlsx: 'spreadsheeteditor', pptx: 'presentationeditor' }
const TITLE: Record<Kind, string> = { docx: NEW_DOC, xlsx: NEW_SHEET, pptx: NEW_SLIDES }

const HOLD = 15000
// Holds back what the editors fetch from their fonts folder, and keeps what the start script asked of the
// editor. It runs before the page's own code does.
const HOOK = `(() => {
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
    if (this.heldFont) return setTimeout(() => send.apply(this, args), ${HOLD})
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

/**
 * A new document opened with its fonts held back, in the window the list is in.
 *
 * A session with one window shows the editor in the list's own window, so there the document is opened
 * the way a user opens it. On the desktop the editor gets a window of its own, which does not exist while
 * an init script can be given: there the list goes to the editor's page the way a session with one window
 * does (editor-url.js, with the Back button leading to the list).
 */
async function openedWithHeldFonts(acde: any, app: any, kind: Kind): Promise<any> {
  const list = await openList(acde, app ?? undefined)
  await list.addInitScript(HOOK)
  await list.locator(`#new-${kind}`).click()
  await expect(list.locator('#status')).toHaveText(`${CREATED} ${TITLE[kind]}`, { timeout: 30_000 })
  if (app) {
    await list.locator(`button[aria-label="${OPEN} ${TITLE[kind]}"]`).click()
  } else {
    const id = await documentId(list, TITLE[kind])
    await list
      .evaluate(`(async () => {
        const locale = await fetch('/api/locale').then((response) => response.json()).then((body) => (body && typeof body.locale === 'string' ? body.locale : null)).catch(() => null)
        const params = new URLSearchParams({ doc: ${JSON.stringify(id)}, frameEditorId: 'editor', parentOrigin: location.origin, lang: locale || navigator.language || 'en', back: '1' })
        location.href = '/web-apps/apps/${PAGE[kind]}/main/index.html?' + params
      })()`)
      .catch(() => {})
  }
  await editorReady(list)
  const moments = JSON.parse(await list.evaluate<string>('JSON.stringify({ init: window.__initAt, ready: window.__readyAt })')) as {
    init: number
    ready: number
  }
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
