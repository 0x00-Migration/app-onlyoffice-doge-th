// The spreadsheet toolbar's controls must all be inside the visible toolbar area and answer real
// clicks: the Formula tab's controls were drawn below the toolbar box and half of them could not be
// clicked (the lower halves were clipped away, the centres hit the toolbar box itself).
import { expect, test } from 'acdev/test'
import { clickAt, clickElement, createAndOpen, goToCell, openList, pause, pressKeys, physicalKeys } from './helpers.ts'
import { clippedToolbarControls } from './sse-helpers.ts'

test('every spreadsheet toolbar tab keeps its enabled controls fully visible', async ({ acde }) => {
  const list = await openList(acde)
  const editor = await createAndOpen(acde, list, '#new-xlsx', '新表格.xlsx')
  const ids = await editor.evaluate(`[...document.querySelectorAll('#toolbar .tabs a')].filter((a) => a.getBoundingClientRect().width > 0).map((a) => a.id)`)
  for (const id of ids) {
    await clickElement(editor, `document.getElementById(${JSON.stringify(id)})`)
    await expect
      .poll(
        () => editor.evaluate("[...document.querySelectorAll('.asc-loadmask')].filter((mask) => mask.getBoundingClientRect().width > 0).length"),
        { timeout: 15_000 },
      )
      .toBe(0)
    await pause(400)
    expect(await clippedToolbarControls(editor), `toolbar tab ${id}`).toEqual([])
  }
}, { timeout: 240_000 })

test('the formula tab controls answer real clicks', async ({ acde }) => {
  const list = await openList(acde)
  const editor = await createAndOpen(acde, list, '#new-xlsx', '新表格.xlsx')
  await goToCell(editor, 'A1')
  await pressKeys(editor, physicalKeys('5') + ' enter')
  await clickElement(editor, `document.getElementById('formula')`)
  await pause(600)

  // the autosum split's dropdown opens its function menu, and choosing SUM in it puts the formula in the
  // cell. The split button's upper half runs the sum itself, its lower half (the caret) opens the menu,
  // so that is where the click goes; the menu's own centre is the boundary between the two.
  const toggle = `[...document.querySelectorAll('#toolbar button.dropdown-toggle')].find((b) => ['自动求和', 'autosum'].includes((b.textContent || '').trim().toLowerCase()) && b.getBoundingClientRect().height > 0 && b.getBoundingClientRect().height < 40)`
  const caretPoint = `(() => { const b = ${toggle}; const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height * 0.85 } })()`
  const sumItem = `(() => { const a = [...document.querySelectorAll('#toolbar .dropdown-menu a.menu-item')].find((a) => a.textContent.trim() === 'SUM' && a.getBoundingClientRect().width > 0); if (!a) return null; const r = a.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`
  let inserted = ''
  for (let attempt = 0; attempt < 5 && !inserted.includes('SUM(A1'); attempt++) {
    const caret = await editor.evaluate<{ x: number; y: number }>(caretPoint)
    await clickAt(editor, caret.x, caret.y)
    const point = await editor.evaluate<{ x: number; y: number } | null>(sumItem).catch(() => null)
    if (point) await clickAt(editor, point.x, point.y)
    await pause(400)
    inserted = await editor.evaluate<string>("document.getElementById('ce-cell-content').textContent")
  }
  expect(inserted).toContain('SUM(A1')
  await pressKeys(editor, 'escape')
  await pause(300)

  // show formulas is a toggle: the button gets the active state and gives it back
  const showFormulas = `[...document.querySelectorAll('#toolbar button')].find((b) => ['显示公式', 'Show Formulas'].includes((b.textContent || '').trim()))`
  await clickElement(editor, showFormulas)
  await pause(500)
  expect(await editor.evaluate(`(${showFormulas}).classList.contains('active')`)).toBe(true)
  await clickElement(editor, showFormulas)
  await pause(500)
  expect(await editor.evaluate(`(${showFormulas}).classList.contains('active')`)).toBe(false)
}, { timeout: 240_000 })
