// Paging moves the active cell by a page, and a drag selects the range the pointer went over. The
// engine's own geometry says where a cell is on screen, and what is selected is asserted back from it.
// After the view was scrolled and brought back, the header's letters are those of open again: this runtime
// kept part of the old view in the canvas (see watchGridScrolls in boot.js).
import { expect, test } from 'acdev/test'
import { clickAt, createAndOpen, goToCell, openList, pause, pressKeys, readCell } from './helpers.ts'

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

/** The column letters of the sheet as the engine's own canvas has them: for every pixel column of the header,
 * which of its first sixteen pixel rows carry writing. It is read from the page, not from a screenshot: asking
 * the window for a picture makes this runtime draw what it had left pending, which hides what is tested. */
const COLUMN_LETTERS = `(() => {
  const canvas = document.getElementById('ws-canvas')
  const height = Math.round(20 * canvas.width / canvas.getBoundingClientRect().width)
  const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, height).data
  let out = ''
  for (let x = 0; x < canvas.width; x++) {
    let bits = 0
    for (let y = 0; y < 16; y++) {
      const at = (y * canvas.width + x) * 4
      if (data[at] + data[at + 1] + data[at + 2] < 600) bits |= 1 << y
    }
    out += bits.toString(16).padStart(4, '0')
  }
  return out
})()`

/** The letters of the header are those of open once the sheet has been made whole again: the start script
 *  repaints the sheet a moment after the view has come back (watchGridScrolls in boot.js), and what the
 *  engine draws last can hold part of the old view until then. Waited for; if they are not those of open in
 *  the end, what the watch did is said. */
async function theLettersSettle(editor: any, atOpen: string, why: string): Promise<void> {
  try {
    await expect.poll(async () => (await editor.evaluate<string>(COLUMN_LETTERS)) === atOpen, { timeout: 8000 }).toBe(true)
  } catch (error) {
    const trail = await editor.evaluate<string>('JSON.stringify(window.__gridRepaints || [])').catch(() => '[]')
    throw new Error(`${why}. What the watch of the grid did, oldest first: ${trail}`)
  }
}

test('视图滚动又回来之后，列号行和打开时一模一样', async ({ acde }) => {
  const list = await openList(acde)
  const editor = await createAndOpen(acde, list, '#new-xlsx', '新表格.xlsx')
  // The letters above the columns of a sheet that was just made: A to R, with the first column marked.
  await clickAt(editor, 640, 300)
  await goToCell(editor, 'A1')
  await pause(800)
  const atOpen = await editor.evaluate<string>(COLUMN_LETTERS)
  expect(atOpen.length, 'the header of the sheet was read').toBeGreaterThan(1000)

  // Typed past the edge of the view: the view follows.
  for (let row = 1; row <= 60; row++) {
    await editor.keyboard.insertText(`row ${row}`)
    await pressKeys(editor, 'enter')
  }
  await goToCell(editor, 'D1')
  for (let column = 1; column <= 30; column++) {
    await editor.keyboard.insertText(`col ${column}`)
    await pressKeys(editor, 'tab')
  }
  // Back at the top left, a moment after: the letters are those of open again. (The last columns in view
  // kept the letters and the contents of the columns that were in view before the return.)
  await pause(1000)
  await goToCell(editor, 'A1')
  await editor.focus()
  await pressKeys(editor, 'ctrl+home')
  await theLettersSettle(editor, atOpen, '回到左上角后，列号行和打开时一样')

  // What was typed is in its own cell.
  await goToCell(editor, 'A60')
  expect(await readCell(editor)).toBe('row 60')
  await goToCell(editor, 'AG1')
  expect(await readCell(editor)).toBe('col 30')

  // Away by the name box and back: the same.
  await goToCell(editor, 'A1')
  await editor.focus()
  await pressKeys(editor, 'ctrl+home')
  await theLettersSettle(editor, atOpen, '名称框往返之后，列号行和打开时一样')
}, { timeout: 240_000 })
