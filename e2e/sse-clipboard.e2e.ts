// Copy, cut and paste in the spreadsheet with real key chords and through the context menu. The
// engine's copy and paste ride on the page's own clipboard events (document.execCommand), which this
// runtime does not perform: a copy put nothing on the system clipboard, a paste landed nothing, and
// through the context menu and the toolbar upstream's warning dialog came up instead. The bridge in
// boot.js takes over the engine's copy, cut and paste. What was copied in the sheet is pasted the
// engine's own way, so a formula stays a formula; a cut moves its cells.
import { readFileSync } from 'node:fs'
import { expect, test } from 'acdev/test'
import { zipFiles } from '../src/backend/ooxml.ts'
import { clickAt, clickElement, createAndOpen, documentId, goToCell, NEW_SHEET, openList, pause, physicalKeys, pressKeys, readCell, savedFile } from './helpers.ts'

const clipText = (editor: any) =>
  editor.evaluate(`(async () => { try { return await navigator.clipboard.readText() } catch (e) { return 'ERR:' + (e && e.name) } })()`)
const activeRange = (editor: any) => editor.evaluate<string>('Asc.editor.asc_getActiveRangeStr()')
// The editor's dialogs that are up (a warning, an error).
const dialogs = (editor: any) =>
  editor.evaluate<number>(`[...document.querySelectorAll('.asc-window')].filter((e) => e.getBoundingClientRect().width > 0).length`)
const GEO = `(() => {
  const sdk = document.getElementById('editor_sdk').getBoundingClientRect()
  const c = Asc.editor.asc_getActiveCellCoord()
  return { x: sdk.x + c.asc_getX(), y: sdk.y + c.asc_getY(), w: c.asc_getWidth(), h: c.asc_getHeight() }
})()`

async function rightClickCell(editor: any) {
  const at = await editor.evaluate<any>(GEO)
  await editor.mouse.move(Math.round(at.x + at.w / 2), Math.round(at.y + at.h / 2))
  await pause(80)
  await editor.mouse.down({ button: 'right' })
  await pause(100)
  await editor.mouse.up({ button: 'right' })
  await pause(700)
}

/** The visible context-menu entry that matches `pattern`, clicked as a pointer would. */
async function choose(editor: any, pattern: string): Promise<string | null> {
  const found = await editor.evaluate<string | null>(`(() => {
    const e = [...document.querySelectorAll('.context-menu .menu-item, .dropdown-menu .menu-item')].filter((e) => e.getBoundingClientRect().width > 0 && new RegExp(${JSON.stringify(pattern)}).test(e.textContent.trim()) && !e.classList.contains('disabled'))[0]
    return e ? e.textContent.trim() : null
  })()`)
  if (found !== null) {
    await clickElement(
      editor,
      `[...document.querySelectorAll('.context-menu .menu-item, .dropdown-menu .menu-item')].filter((e) => e.getBoundingClientRect().width > 0 && new RegExp(${JSON.stringify(pattern)}).test(e.textContent.trim()))[0]`,
    )
    await pause(600)
  }
  return found
}

// A cell's element in the saved sheet: what lies between its tags ('' for an empty cell that has a
// style; null when the sheet has no element for it at all).
function cellXml(sheet: string, cell: string): string | null {
  const match = new RegExp(`<c r="${cell}"(?: [^>]*)?>`).exec(sheet)
  if (!match) return null
  if (match[0].endsWith('/>')) return ''
  const start = match.index + match[0].length
  return sheet.slice(start, sheet.indexOf('</c>', start))
}

test('spreadsheet copy, cut and paste with the chords and the context menu: a formula stays a formula, a cut moves its cells, and undo takes it back', async ({ acde, home }) => {
  const list = await openList(acde)
  const editor = await createAndOpen(acde, list, '#new-xlsx', NEW_SHEET)
  const id = await documentId(list, NEW_SHEET)
  const at = async (cell: string) => {
    await goToCell(editor, cell)
    return readCell(editor)
  }
  const put = async (cell: string, text: string) => {
    await goToCell(editor, cell)
    await pressKeys(editor, physicalKeys(text) + ' enter')
  }
  await put('A1', '101')
  await put('A2', '202')
  await put('A8', '=SUM(A1:A2)')
  expect(await at('A8')).toBe('=SUM(A1:A2)')

  // copy A1:A2, paste at C1: the cells land there and the source stays; the text is on the system
  // clipboard, for the other programs
  await goToCell(editor, 'A1')
  await pressKeys(editor, 'shift+down ctrl+c')
  await pause(500)
  expect(await clipText(editor)).toBe('101\r\n202')
  await goToCell(editor, 'C1')
  await pressKeys(editor, 'ctrl+v')
  await pause(900)
  expect(await at('C1')).toBe('101')
  expect(await at('C2')).toBe('202')
  expect(await at('A1')).toBe('101')

  // a formula copied to another column is a formula there too, its reference moved with it; pasting the
  // same copy once more moves it on
  await goToCell(editor, 'A8')
  await pressKeys(editor, 'ctrl+c')
  await pause(500)
  await goToCell(editor, 'C8')
  await pressKeys(editor, 'ctrl+v')
  await pause(900)
  expect(await at('C8'), 'a copied formula is pasted as a formula').toBe('=SUM(C1:C2)')
  await goToCell(editor, 'E8')
  await pressKeys(editor, 'ctrl+v')
  await pause(900)
  expect(await at('E8')).toBe('=SUM(E1:E2)')

  // cut A1:A2, paste at E1: the content moves. The system clipboard has what was cut, the selection is
  // what was pasted, and the formula that named the cells follows them.
  await goToCell(editor, 'A1')
  await pressKeys(editor, 'shift+down ctrl+x')
  await pause(500)
  expect(await clipText(editor)).toBe('101\r\n202')
  await goToCell(editor, 'E1')
  await pressKeys(editor, 'ctrl+v')
  await pause(900)
  expect(await activeRange(editor), 'the selection is what was pasted').toBe('E1:E2')
  expect(await at('E1')).toBe('101')
  expect(await at('E2')).toBe('202')
  expect(await at('A1'), 'the cut source A1 is emptied by the paste').toBe('')
  expect(await at('A2'), 'the cut source A2 is emptied by the paste').toBe('')
  expect(await at('A8'), 'the formula that named the cut cells names where they are now').toBe('=SUM(E1:E2)')

  // pasting the same cut again is a copy: the moved cells stay where the cut put them
  await goToCell(editor, 'G1')
  await pressKeys(editor, 'ctrl+v')
  await pause(900)
  expect(await at('G1')).toBe('101')
  expect(await at('G2')).toBe('202')
  expect(await at('E1')).toBe('101')
  expect(await at('A1')).toBe('')

  // undo takes the last paste away, and the next undo takes the whole move back; redo brings it on again
  await pressKeys(editor, 'ctrl+z')
  await pause(800)
  expect(await at('G1'), 'one undo takes the second paste away').toBe('')
  expect(await at('E1')).toBe('101')
  await pressKeys(editor, 'ctrl+z')
  await pause(800)
  expect(await at('A1'), 'the next undo brings the cut cells back').toBe('101')
  expect(await at('A2')).toBe('202')
  expect(await at('E1'), 'and takes the pasted cells away').toBe('')
  expect(await at('A8'), 'the formula names the cells where they are again').toBe('=SUM(A1:A2)')
  await pressKeys(editor, 'ctrl+y')
  await pause(800)
  expect(await at('A1')).toBe('')
  expect(await at('E1')).toBe('101')
  expect(await at('A8')).toBe('=SUM(E1:E2)')

  // a cut that is dropped with Escape pastes a copy: the source keeps its cells
  await goToCell(editor, 'E1')
  await pressKeys(editor, 'shift+down ctrl+x')
  await pause(500)
  await pressKeys(editor, 'escape')
  await pause(400)
  await goToCell(editor, 'I1')
  await pressKeys(editor, 'ctrl+v')
  await pause(900)
  expect(await at('I1')).toBe('101')
  expect(await at('E1'), 'an escaped cut keeps its source').toBe('101')
  expect(await at('E2'), 'an escaped cut keeps its source row too').toBe('202')

  // text copied in another program lands as cells, by its lines and tabs
  await editor.evaluate(`navigator.clipboard.writeText(${JSON.stringify('7\t8\n9\t10')})`)
  await goToCell(editor, 'A5')
  await pressKeys(editor, 'ctrl+v')
  await pause(700)
  expect(await at('A5')).toBe('7')
  expect(await at('B5')).toBe('8')
  expect(await at('A6')).toBe('9')
  expect(await at('B6')).toBe('10')

  // an empty cell copied and pasted over a value empties that cell
  await goToCell(editor, 'H10')
  await pressKeys(editor, 'ctrl+c')
  await pause(500)
  await goToCell(editor, 'B6')
  await pressKeys(editor, 'ctrl+v')
  await pause(900)
  expect(await at('B6'), 'an empty cell pasted over a value empties it').toBe('')

  // the context menu does what the chords do, without a dialog: a cut there moves, and a copy copies
  await goToCell(editor, 'A5')
  await pressKeys(editor, 'shift+down')
  await rightClickCell(editor)
  expect(await choose(editor, '^(剪切|Cut)$'), 'the context menu offers 剪切').not.toBeNull()
  expect(await dialogs(editor), 'a cut from the context menu raises no dialog').toBe(0)
  await goToCell(editor, 'D5')
  await rightClickCell(editor)
  expect(await choose(editor, '^(粘贴|Paste)$'), 'the context menu offers 粘贴').not.toBeNull()
  await pause(900)
  expect(await dialogs(editor), 'a paste from the context menu raises no dialog').toBe(0)
  expect(await at('D5')).toBe('7')
  expect(await at('D6')).toBe('9')
  expect(await at('A5'), 'a cut through the context menu empties its source').toBe('')
  expect(await at('A6'), 'a cut through the context menu empties its source row too').toBe('')
  await goToCell(editor, 'D5')
  await pressKeys(editor, 'shift+down')
  await rightClickCell(editor)
  expect(await choose(editor, '^(复制|Copy)$'), 'the context menu offers 复制').not.toBeNull()
  expect(await dialogs(editor)).toBe(0)
  await goToCell(editor, 'D8')
  await rightClickCell(editor)
  expect(await choose(editor, '^(粘贴|Paste)$')).not.toBeNull()
  await pause(900)
  expect(await at('D8')).toBe('7')
  expect(await at('D9')).toBe('9')
  expect(await at('D5'), 'a copy through the context menu leaves its source').toBe('7')
  expect(await dialogs(editor)).toBe(0)

  // the saved file has what the sheet shows: the values, and the formulas as formulas
  await pressKeys(editor, 'ctrl+s')
  await expect
    .poll(() => {
      try {
        return zipFiles(new Uint8Array(readFileSync(savedFile(home, id, 'xlsx'))))!.get('xl/worksheets/sheet1.xml')?.toString('utf8') ?? ''
      } catch {
        return ''
      }
    }, { timeout: 45_000 })
    .toMatch(/<c r="D9"/)
  const sheet = zipFiles(new Uint8Array(readFileSync(savedFile(home, id, 'xlsx'))))!.get('xl/worksheets/sheet1.xml')!.toString('utf8')
  const value = (cell: string) => /<v>([^<]*)<\/v>/.exec(cellXml(sheet, cell) || '')?.[1] ?? null
  expect(value('A1'), 'the emptied cell holds nothing in the file').toBeNull()
  expect(value('E1')).toBe('101')
  expect(value('E2')).toBe('202')
  expect(value('I1')).toBe('101')
  expect(value('D5')).toBe('7')
  expect(value('B6')).toBeNull()
  expect(cellXml(sheet, 'A8')).toContain('<f>SUM(E1:E2)</f>')
  expect(value('A8')).toBe('303')
  expect(cellXml(sheet, 'C8')).toContain('<f>SUM(C1:C2)</f>')
}, { timeout: 300_000 })
