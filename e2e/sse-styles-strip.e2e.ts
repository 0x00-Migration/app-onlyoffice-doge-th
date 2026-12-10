// The spreadsheet toolbar's cell styles strip: its gallery menu must stay closed until the user
// opens it. On this runtime the menu was found laid out while it was closed — its tiles covered the
// toolbar, the formula bar and the sheet invisibly and took the clicks meant for what is drawn there
// (probe census: items at y=104..424, partly beyond the window edge), and at load the strip itself
// read as a stray focused field with a stray tile under it.
import { expect, test } from 'acdev/test'
import { createAndOpen, openList, pause } from './helpers.ts'

test('the cell styles strip keeps its gallery closed and nothing of it leaves the toolbar', async ({ acde }) => {
  const list = await openList(acde)
  const editor = await createAndOpen(acde, list, '#new-xlsx', '新表格.xlsx')
  await expect
    .poll(
      () => editor.evaluate("[...document.querySelectorAll('.asc-loadmask')].filter((mask) => mask.getBoundingClientRect().width > 0).length"),
      { timeout: 15_000 },
    )
    .toBe(0)
  await pause(1200)

  const state = await editor.evaluate<{
    menuVisible: boolean
    itemsOutsideToolbar: number
    stripControlsClipped: number
  }>(`(() => {
    const combo = document.querySelector('#slot-field-styles .combo-cell-styles')
    if (!combo) return { missing: true }
    const menu = combo.querySelector('.dropdown-menu')
    let menuVisible = false
    if (menu) {
      const r = menu.getBoundingClientRect()
      const s = getComputedStyle(menu)
      menuVisible = s.display !== 'none' && s.visibility !== 'hidden' && r.width > 0 && r.height > 0
    }
    const toolbar = document.querySelector('#toolbar')
    const pr = toolbar ? toolbar.getBoundingClientRect() : { left: 0, top: 0, right: innerWidth, bottom: 200 }
    let itemsOutsideToolbar = 0
    for (const item of combo.querySelectorAll('.item')) {
      const r = item.getBoundingClientRect()
      if (!(r.width > 4 && r.height > 4)) continue
      if (r.left < pr.left - 2 || r.right > pr.right + 2 || r.top < pr.top - 2 || r.bottom > pr.bottom + 2) itemsOutsideToolbar++
    }
    // the strip's own button must stay a click target the toolbar reaches
    let stripControlsClipped = 0
    for (const button of combo.querySelectorAll('button')) {
      const r = button.getBoundingClientRect()
      if (!(r.width > 1 && r.height > 1)) continue
      if (r.right > pr.right + 2 || r.left < pr.left - 2 || r.bottom > pr.bottom + 2) stripControlsClipped++
    }
    return { menuVisible, itemsOutsideToolbar, stripControlsClipped }
  })()`)
  expect(state.menuVisible, 'the gallery stays closed while the editor is idle').toBe(false)
  expect(state.itemsOutsideToolbar, 'no style tile lies outside the toolbar box').toBe(0)
  expect(state.stripControlsClipped, 'the strip keeps its button inside the toolbar').toBe(0)
}, { timeout: 240_000 })
