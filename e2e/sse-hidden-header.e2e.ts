// A right click on a column header right next to a hidden column — or on a row header next to a hidden
// row — opens the header's menu, and its "show" entry brings the hidden ones back. The first column and
// the first row, a group in the middle, both sides of it, and at another zoom.
import { expect, test } from 'acdev/test'
import { clickAt, createAndOpen, goToCell, openList, pause } from './helpers.ts'

const GEO = `(() => {
  const sdk = document.getElementById('editor_sdk').getBoundingClientRect()
  const c = Asc.editor.asc_getActiveCellCoord()
  return { sdkX: sdk.x, sdkY: sdk.y, x: sdk.x + c.asc_getX(), y: sdk.y + c.asc_getY(), w: c.asc_getWidth(), h: c.asc_getHeight() }
})()`
const ITEMS = `[...document.querySelectorAll('.dropdown-menu .menu-item')].filter((e) => e.getBoundingClientRect().width > 0).map((e) => e.textContent.trim())`

async function rightClick(editor: any, x: number, y: number) {
  await editor.mouse.move(Math.round(x), Math.round(y))
  await pause(80)
  await editor.mouse.down({ button: 'right' })
  await pause(100)
  await editor.mouse.up({ button: 'right' })
  await pause(700)
}
/** The visible menu entry that matches, clicked as a pointer would; null when there is no such entry. */
async function choose(editor: any, pattern: string) {
  const chosen = await editor.evaluate<string | null>(`(() => {
    const e = [...document.querySelectorAll('.dropdown-menu .menu-item')].filter((e) => e.getBoundingClientRect().width > 0 && ${pattern}.test(e.textContent) && !e.classList.contains('disabled'))[0]
    return e ? e.textContent.trim() : null
  })()`)
  if (chosen !== null) {
    const point = await editor.evaluate<{ x: number; y: number } | null>(`(() => {
      const e = [...document.querySelectorAll('.dropdown-menu .menu-item')].filter((e) => e.getBoundingClientRect().width > 0 && ${pattern}.test(e.textContent))[0]
      if (!e) return null
      const r = e.getBoundingClientRect()
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
    })()`)
    await clickAt(editor, point!.x, point!.y)
    await pause(800)
  }
  return chosen
}

test('a right click next to a hidden column or row opens the header menu and can show it again', async ({ acde }) => {
  const list = await openList(acde)
  const editor = await createAndOpen(acde, list, '#new-xlsx', '新表格.xlsx')
  const geo = async (cell: string) => {
    await goToCell(editor, cell)
    return editor.evaluate<any>(GEO)
  }
  const a1 = await geo('A1')
  const columnY = a1.y - (a1.y - a1.sdkY) / 2
  const rowX = a1.x - (a1.x - a1.sdkX) / 2
  // A hidden column's cell is nothing wide; a hidden row's cell is nothing tall.
  const columnShown = async (cell: string) => (await geo(cell)).w > 0
  const rowShown = async (cell: string) => (await geo(cell)).h > 0

  // Columns B and C are hidden through their headers' menu, one after the other.
  for (const column of ['B', 'C']) {
    const at = await geo(`${column}1`)
    await rightClick(editor, at.x + at.w / 2, columnY)
    expect(await choose(editor, '/^隐藏列|^Hide column/'), `hiding ${column}`).not.toBeNull()
  }
  expect(await columnShown('B1')).toBe(false)

  // From the right side of the group: a right click 3 px inside header D selects the hidden column C
  // and opens the menu, whose "show selected columns" brings C back.
  const d = await geo('D1')
  await rightClick(editor, d.x + 3, columnY)
  let items = await editor.evaluate<string[]>(ITEMS)
  expect(items.length).toBeGreaterThan(5)
  expect(items.join('|')).toMatch(/显示所选列|Show selected columns/)
  expect(await choose(editor, '/^显示所选列|^Show selected columns/')).not.toBeNull()
  expect(await columnShown('C1'), 'C is shown from the right side of the group').toBe(true)
  expect(await columnShown('B1')).toBe(false)

  // From the left side of the group: a right click 3 px inside the right edge of header A opens the
  // menu, which names the hidden column B as the one to show.
  const a = await geo('A1')
  await rightClick(editor, a.x + a.w - 3, columnY)
  items = await editor.evaluate<string[]>(ITEMS)
  expect(items.length).toBeGreaterThan(5)
  expect(items.join('|')).toMatch(/显示列|Show column/)
  expect(await choose(editor, '/^显示列|^Show column/')).not.toBeNull()
  expect(await columnShown('B1'), 'B is shown from the left side of the group').toBe(true)

  // The first column, hidden: the corner of the headers stands in for its left neighbour.
  await rightClick(editor, a.x + a.w / 2, columnY)
  expect(await choose(editor, '/^隐藏列|^Hide column/')).not.toBeNull()
  expect(await columnShown('A1')).toBe(false)
  const b = await geo('B1')
  await rightClick(editor, b.x + 3, columnY)
  items = await editor.evaluate<string[]>(ITEMS)
  expect(items.length).toBeGreaterThan(5)
  expect(items.join('|')).toMatch(/显示所选列|Show selected columns/)
  expect(await choose(editor, '/^显示所选列|^Show selected columns/')).not.toBeNull()
  expect(await columnShown('A1'), 'the first column is shown again').toBe(true)

  // Rows, the same way: row 2 and then the first row.
  const a2 = await geo('A2')
  await rightClick(editor, rowX, a2.y + a2.h / 2)
  expect(await choose(editor, '/^隐藏行|^Hide row/')).not.toBeNull()
  expect(await rowShown('A2')).toBe(false)
  const a3 = await geo('A3')
  await rightClick(editor, rowX, a3.y + 3)
  items = await editor.evaluate<string[]>(ITEMS)
  expect(items.length).toBeGreaterThan(5)
  expect(items.join('|')).toMatch(/显示所选行|Show selected rows/)
  expect(await choose(editor, '/^显示所选行|^Show selected rows/')).not.toBeNull()
  expect(await rowShown('A2'), 'row 2 is shown again').toBe(true)

  await rightClick(editor, rowX, a1.y + a1.h / 2)
  expect(await choose(editor, '/^隐藏行|^Hide row/')).not.toBeNull()
  expect(await rowShown('A1')).toBe(false)
  const a1again = await geo('A1')
  await rightClick(editor, rowX, a1again.y + 3)
  items = await editor.evaluate<string[]>(ITEMS)
  expect(items.join('|')).toMatch(/显示所选行|Show selected rows/)
  await editor.keyboard.press('escape')

  // At another zoom the headers' edges are the same to a right click.
  await editor.evaluate(`Asc.editor.asc_setZoom(0.75); 'ok'`)
  await pause(600)
  const zoomed = await geo('A2')
  await rightClick(editor, rowX, zoomed.y + 2)
  items = await editor.evaluate<string[]>(ITEMS)
  expect(items.length).toBeGreaterThan(5)
  expect(items.join('|')).toMatch(/显示所选行|Show selected rows/)
  expect(await choose(editor, '/^显示所选行|^Show selected rows/')).not.toBeNull()
  expect(await rowShown('A1'), 'the first row is shown again').toBe(true)
}, { timeout: 300_000 })
