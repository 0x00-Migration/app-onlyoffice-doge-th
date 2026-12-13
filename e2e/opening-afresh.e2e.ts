// An opening that the start script began again for what is not the test's is begun afresh by the tests'
// helper (openedInListWindowOnce, helpers.ts). Here the editor's fonts.js is held back while the first
// fifteen seconds of the test last, as the runtime of the Linux CI now and then holds one of the
// editor's own scripts: that page is begun again at ten seconds, and what the helper gives is a page
// that was not.
import { expect, test } from 'acdev/test'
import { editorReady, goToCell, openedInListWindowOnce, pressKeys, readCell } from './helpers.ts'

// Until when the editor's script fonts.js is not given to a page that is not itself the beginning again.
const heldUntil = () => Date.now() + 15000

const HELD_A_WHILE = `(() => {
  window.__again = new URLSearchParams(location.search).get('again') === '1'
  window.__nameTrail = (window.name || '') + '>'
  window.name = window.__nameTrail
  const until = ${heldUntil()}
  const append = Node.prototype.appendChild
  Node.prototype.appendChild = function (node) {
    if (!window.__again && Date.now() < until && node && node.tagName === 'SCRIPT' && /\\/fonts\\.js$/.test(node.src || '')) return node
    return append.apply(this, arguments)
  }
})()`

test('an opening begun again for what is not the test\'s is begun afresh, and what the test reads is of that page', async ({ acde, app }) => {
  const editor = await openedInListWindowOnce(acde, app, 'xlsx', HELD_A_WHILE)
  await editorReady(editor)
  console.log(`[afresh] the page's trail of names: ${JSON.stringify(await editor.evaluate<string>('window.__nameTrail || ""'))}`)
  // The page the helper gives is one that was not begun again, and its editor is there to be used.
  expect(await editor.evaluate<string>('JSON.stringify(window.__again)'), 'the document was opened afresh on a page that was not begun again').toBe('false')
  await goToCell(editor, 'B2')
  await editor.keyboard.insertText('fresh')
  await pressKeys(editor, 'enter')
  await goToCell(editor, 'B2')
  expect(await readCell(editor)).toBe('fresh')
}, { timeout: 240_000 })
