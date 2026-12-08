// Paging moves the active cell by a page, and a drag selects the range the pointer went over. The
// engine's own geometry says where a cell is on screen, and what is selected is asserted back from it.
import { expect, test } from 'acdev/test'
import { clickAt, createAndOpen, goToCell, openList, pause, pressKeys } from './helpers.ts'

const activeRange = "String(Asc.editor.asc_getActiveRangeStr()).replace(/\\$/g, '')"
const CELL_GEO = `(() => {
  const sdk = document.getElementById('editor_sdk').getBoundingClientRect()
  const c = Asc.editor.asc_getActiveCellCoord()
  return { x: sdk.x + c.asc_getX(), y: sdk.y + c.asc_getY(), w: c.asc_getWidth(), h: c.asc_getHeight() }
})()`

async function cellCenter(editor: any, cell: string): Promise<{ x: number; y: number }> {
  await goToCell(editor, cell)
  const geo = await editor.evaluate<{ x: number; y: number; w: number; h: number }>(CELL_GEO)
  return { x: geo.x + geo.w / 2, y: geo.y + geo.h / 2 }
}

test('paging and dragging keep the spreadsheet\'s active range where the user put it', async ({ acde }) => {
  const list = await openList(acde)
  const editor = await createAndOpen(acde, list, '#new-xlsx', '新表格.xlsx')
  await goToCell(editor, 'A1')
  await pressKeys(editor, 'pagedown')
  await pause(400)
  expect(await editor.evaluate(activeRange)).toBe('A29')
  await pressKeys(editor, 'pagedown pagedown')
  await pause(400)
  expect(await editor.evaluate(activeRange)).toBe('A85')
  await pressKeys(editor, 'pageup pageup pageup')
  await pause(400)
  expect(await editor.evaluate(activeRange)).toBe('A1')

  // A drag from the middle of one cell to the middle of another selects that rectangle.
  const from = await cellCenter(editor, 'F6')
  const to = await cellCenter(editor, 'I11')
  await editor.mouse.move(Math.round(from.x), Math.round(from.y))
  await editor.mouse.down()
  await editor.mouse.move(Math.round(to.x), Math.round(to.y))
  await editor.mouse.up()
  await pause(500)
  expect(await editor.evaluate(activeRange)).toBe('F6:I11')
  const single = await cellCenter(editor, 'B3')
  await clickAt(editor, single.x, single.y)
  await pause(400)
  expect(await editor.evaluate(activeRange)).toBe('B3')
}, { timeout: 240_000 })
