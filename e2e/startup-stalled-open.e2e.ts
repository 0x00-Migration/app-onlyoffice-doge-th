// An opening that never ends is begun again. On a loaded machine this runtime now and then gives no answer
// to one of the editor's requests, and the editor waits for it for good at its loading picture (it was seen
// on the Linux CI with a spreadsheet and with a presentation). The start script begins the opening again,
// once, 45 seconds after the editor took the document (public/edit/boot.js). Here the fonts of the first
// opening are never answered, and the second opening has them as always.
// A request that was answered but whose telling did not reach the editor is another matter: the start script
// tells the editor of it itself (startup-lost-answer.e2e.ts).
import { expect, test } from 'acdev/test'
import { clickAt, editorReady, goToCell, openedInListWindow, pressKeys, readCell, selectedText } from './helpers.ts'

// Never answers the fonts of a first opening; keeps what the start script asked of the editor. The fonts of
// an opening that the start script began again (it comes back with `again=1` in the address, boot.js) are
// let through. It runs before the page's own code does.
const HOOK = `(() => {
  window.__neverAnswered = 0
  window.__again = new URLSearchParams(location.search).get('again') === '1'
  window.__openCommands = []
  const open = XMLHttpRequest.prototype.open
  const send = XMLHttpRequest.prototype.send
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.isFont = /\\/fonts\\/[^/?#]+$/.test(String(url))
    return open.call(this, method, url, ...rest)
  }
  XMLHttpRequest.prototype.send = function (...args) {
    if (this.isFont && !window.__again) {
      window.__neverAnswered++
      return
    }
    return send.apply(this, args)
  }
  const post = window.postMessage.bind(window)
  window.postMessage = function (data, ...rest) {
    try {
      const message = JSON.parse(data)
      if (message && (message.command === 'init' || message.command === 'openDocument')) window.__openCommands.push(message.command)
    } catch {}
    return post(data, ...rest)
  }
})()`

/** A new document whose first opening never ends, opened in the end; what the two openings came to. */
async function openedAfterANeverEndingOpening(acde: any, app: any, kind: 'docx' | 'xlsx' | 'pptx'): Promise<any> {
  const list = await openedInListWindow(acde, app, kind, HOOK)
  await editorReady(list)
  // The window is at its second opening: it came back with `again=1` in the address (boot.js). The story of
  // the first, which the start script keeps for it, is not counted on: what a page keeps in the local storage
  // did not outlast the way back on the Linux runner's session with one window. It is said in the run's log
  // where it is there (editorReady).
  expect(await list.evaluate<string>('JSON.stringify(window.__again)'), 'the first opening was begun again').toBe('true')
  const before = JSON.parse(await list.evaluate<string>('JSON.stringify(window.__bootBeforeRestart || null)')) as string[] | null
  if (Array.isArray(before)) expect(before.some((line) => /the opening is started again/.test(line)), 'the story says why it was begun again').toBe(true)
  expect(await list.evaluate<number>('window.__neverAnswered'), 'this opening had its fonts').toBe(0)
  expect(await list.evaluate<string>('JSON.stringify(window.__openCommands)')).toBe('["init","openDocument"]')
  await expect(list.locator('#editor-window-message')).toBeHidden()
  return list
}

test('a spreadsheet whose first opening never ends is opened by a second one', async ({ acde, app }) => {
  const editor = await openedAfterANeverEndingOpening(acde, app, 'xlsx')
  // The window is the list's, of whatever size it has: the cell a click lands in is read, not assumed.
  await clickAt(editor, 400, 320)
  const cell = await editor.evaluate<string>("String(Asc.editor.asc_getActiveRangeStr()).replace(/\\$/g, '').split(':')[0]")
  await editor.keyboard.insertText('96')
  await pressKeys(editor, 'enter')
  await goToCell(editor, cell)
  expect(await readCell(editor)).toBe('96')
}, { timeout: 240_000 })

test('a document whose first opening never ends is opened by a second one', async ({ acde, app }) => {
  const editor = await openedAfterANeverEndingOpening(acde, app, 'docx')
  await clickAt(editor, 640, 300)
  await editor.keyboard.insertText('Opened by the second opening')
  await pressKeys(editor, 'ctrl+a')
  expect(await selectedText(editor)).toContain('Opened by the second opening')
}, { timeout: 240_000 })

test('a presentation whose first opening never ends is opened by a second one', async ({ acde, app }) => {
  const editor = await openedAfterANeverEndingOpening(acde, app, 'pptx')
  await clickAt(editor, 640, 400)
  await editor.keyboard.insertText('A second opening')
  await pressKeys(editor, 'ctrl+a')
  expect(await selectedText(editor)).toContain('A second opening')
}, { timeout: 240_000 })
