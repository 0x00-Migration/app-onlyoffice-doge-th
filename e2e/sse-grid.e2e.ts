// A click on the grid has to land on the cell whose painted rectangle is under the pointer. The
// rectangle comes from the editor's own geometry (asc_getActiveCellCoord + the canvas position), so
// this guards the engine's hit testing against offsets at different rows, columns and zooms.
import { expect, test } from 'acdev/test'
import { clickAt, createAndOpen, goToCell, openList, pause, pressKeys, physicalKeys } from './helpers.ts'

const CELL_GEO = `(() => {
  const sdk = document.getElementById('editor_sdk').getBoundingClientRect()
  const c = Asc.editor.asc_getActiveCellCoord()
  return { x: sdk.x + c.asc_getX(), y: sdk.y + c.asc_getY(), w: c.asc_getWidth(), h: c.asc_getHeight() }
})()`
const ACTIVE_CELL = `String(Asc.editor.asc_getActiveRangeStr()).replace(/\\$/g, '').split(':')[0]`

async function clickCenter(editor: any, cell: string) {
  await goToCell(editor, cell)
  const geo = await editor.evaluate<{ x: number; y: number; w: number; h: number }>(CELL_GEO)
  await clickAt(editor, geo.x + geo.w / 2, geo.y + geo.h / 2)
  return editor.evaluate(ACTIVE_CELL)
}

test('grid clicks land on the intended cell at 100% and 75% zoom', async ({ acde }) => {
  const list = await openList(acde)
  const editor = await createAndOpen(acde, list, '#new-xlsx', '新表格.xlsx')
  for (const cell of ['B2', 'C5', 'E8', 'D12', 'AA30']) {
    expect(await clickCenter(editor, cell), `click at the centre of ${cell}`).toBe(cell)
  }
  // a click 2px inside the corner selects the same cell
  await goToCell(editor, 'D12')
  const geo = await editor.evaluate<{ x: number; y: number; w: number; h: number }>(CELL_GEO)
  await clickAt(editor, geo.x + 2, geo.y + 2)
  expect(await editor.evaluate(ACTIVE_CELL)).toBe('D12')

  await editor.evaluate(`Asc.editor.asc_setZoom(0.75); 'ok'`)
  await pause(500)
  for (const cell of ['E8', 'AA30', 'C5']) {
    expect(await clickCenter(editor, cell), `click at the centre of ${cell} at 75%`).toBe(cell)
  }
  await editor.evaluate(`Asc.editor.asc_setZoom(1); 'ok'`)
}, { timeout: 240_000 })
