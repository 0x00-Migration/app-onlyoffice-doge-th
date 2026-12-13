// The spreadsheet's name box keeps what the user is typing in it. The editors' app code writes the
// name of the selection into the box each time the engine reports it, whenever that is: also while the
// user is in the box typing where to go, and what they typed is gone — Enter then goes to the cell
// that was selected all along. It is the only thing in the editors' app code that writes in the box,
// and a window was seen once on macOS, in a run of the regressions, with the box back at "A1" after
// "A60" had been typed into it and Enter pressed. The start script keeps what is typed while the box
// has the focus, and writes the reported name in when the user leaves the box without going anywhere
// (public/edit/boot.js). Here the engine is made to report the name of the selection while the box is
// being typed in, as it does when the sheet has changed under the selection.
import { expect, test } from 'acdev/test'
import { clickElement, editorReady, goToCell, openedInListWindow, pause, pressKeys } from './helpers.ts'

const BOX = "document.getElementById('ce-cell-name').value"
const FOCUSED = 'document.activeElement && document.activeElement.id'
const activeRange = "String(Asc.editor.asc_getActiveRangeStr()).replace(/\\$/g, '')"
// The engine's own report of the selection's name, by which its updateSelectionName goes: nothing in
// the sheet changes. The engine is held by the editor's api under a name of its build; it is told by
// that report, the api having none.
const REPORT = "(() => { const engine = Object.values(Asc.editor).find((value) => value && typeof value.ptg === 'function'); if (!engine) throw new Error('the engine has no updateSelectionName here'); engine.ptg(true); return true })()"

/** The user is in the name box and types a reference, as a user does. */
async function typedInTheBox(editor: any, text: string): Promise<void> {
  await editor.focus()
  await clickElement(editor, "document.getElementById('ce-cell-name')")
  await expect.poll(() => editor.evaluate<string>(FOCUSED), { timeout: 10_000 }).toBe('ce-cell-name')
  await pressKeys(editor, 'ctrl+a')
  await editor.keyboard.insertText(text)
}

test('a reference typed in the name box is kept while the selection is reported again, and Enter goes there', async ({ acde, app }) => {
  const editor = await openedInListWindow(acde, app, 'xlsx', 'window.__nothingDone = true')
  await editorReady(editor)
  await goToCell(editor, 'C3')
  await typedInTheBox(editor, 'A60')
  expect(await editor.evaluate<string>(BOX)).toBe('A60')
  // Meanwhile the engine reports the name of the selection again.
  await editor.evaluate(REPORT)
  await pause(300)
  expect(await editor.evaluate<string>(BOX), 'what was typed is still in the name box').toBe('A60')
  expect(await editor.evaluate<string>(activeRange), 'nothing moved meanwhile').toBe('C3')
  await pressKeys(editor, 'enter')
  await expect.poll(() => editor.evaluate<string>(activeRange), { timeout: 10_000 }).toBe('A60')
  expect(await editor.evaluate<string>(BOX)).toBe('A60')
}, { timeout: 240_000 })

test('leaving the name box without going anywhere, it shows the cell that is selected', async ({ acde, app }) => {
  const editor = await openedInListWindow(acde, app, 'xlsx', 'window.__nothingDone = true')
  await editorReady(editor)
  await goToCell(editor, 'C3')
  await typedInTheBox(editor, 'not a cell')
  await editor.evaluate(REPORT)
  await pause(300)
  expect(await editor.evaluate<string>(BOX), 'what was typed is still in the name box').toBe('not a cell')
  // The user leaves the box for the sheet, without going anywhere: the box shows the selection.
  await editor.evaluate("document.getElementById('ce-cell-name').blur()")
  await pause(300)
  expect(await editor.evaluate<string>(BOX), 'the box shows the selection, not what was typed').toBe('C3')
  expect(await editor.evaluate<string>(activeRange)).toBe('C3')
}, { timeout: 240_000 })
