// The editors' File menu offers only what works in this app. The package's help articles are not shipped
// (390 MB, none in Chinese) and there is nowhere to send a suggested feature: upstream's own options take
// both entries out, where they used to end in a load error.
import { expect, test, type AppWindow } from 'acdev/test'
import { clickElement, createAndOpen, openList, pause } from './helpers.ts'

const EDITORS: [string, string][] = [
  ['#new-docx', '新文档.docx'],
  ['#new-xlsx', '新表格.xlsx'],
  ['#new-pptx', '新演示文稿.pptx'],
]

const shown = (id: string) =>
  `(() => { const e = document.getElementById(${JSON.stringify(id)}); return Boolean(e && e.getBoundingClientRect().height > 0) })()`

// What lies at the File tab, and whether the page has the keyboard: for a click on the tab that brought no menu.
const AT_THE_TAB = `(() => {
  const tab = document.getElementById('file')
  const panel = document.getElementById('file-menu-panel')
  const r = tab.getBoundingClientRect()
  const there = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
  const visible = (e) => { const q = e.getBoundingClientRect(); return q.width > 0 && q.height > 0 }
  return JSON.stringify({
    tab: [r.x, r.y, r.width, r.height].map(Math.round),
    there: there ? String(there.id || there.className || there.tagName).slice(0, 80) : null,
    panel: panel ? getComputedStyle(panel).display + ' ' + String(panel.className).slice(0, 60) : null,
    up: [...document.querySelectorAll('.asc-window, .asc-loadmask, .modal')].filter(visible).map((e) => String(e.className).slice(0, 40)),
    pageHasFocus: document.hasFocus(),
    active: document.activeElement ? String(document.activeElement.id || document.activeElement.className || document.activeElement.tagName).slice(0, 40) : null,
  })
})()`

/** Whether the File menu came up within fifteen seconds of the click before. */
const menuCame = (editor: AppWindow) =>
  expect.poll(() => editor.evaluate("document.getElementById('file-menu-panel').getBoundingClientRect().width > 0"), { timeout: 15_000 }).toBe(true)

for (const [button, title] of EDITORS) {
  test(`the File menu of ${title} offers neither the help nor "suggest a feature"`, async ({ acde }) => {
    const list = await openList(acde)
    const editor = await createAndOpen(acde, list, button, title)
    // Twice on the Linux CI (the spreadsheet, on a loaded runner) a click on the File tab brought no menu in
    // fifteen and in thirty seconds. What took it is not known yet; the window had just been opened. The window
    // is given the keyboard first, as it is when a person looks at it, and the click is made once more when no
    // menu comes. Should none come then either, what lay at the tab is said in the run's log.
    await editor.focus()
    let came = false
    for (let click = 1; click <= 2 && !came; click++) {
      await clickElement(editor, "document.getElementById('file')")
      came = await menuCame(editor)
        .then(() => true)
        .catch(async () => {
          console.log(`[file-menu] ${title}: no menu after click ${click}; at the tab: ${await editor.evaluate<string>(AT_THE_TAB).catch(() => '(not read)')}`)
          return false
        })
    }
    expect(came, 'the File menu came up').toBe(true)
    await pause(600)
    // The menu itself is up, with what is used in this app.
    expect(await editor.evaluate(shown('fm-btn-settings'))).toBe(true)
    expect(await editor.evaluate(shown('fm-btn-help'))).toBe(false)
    expect(await editor.evaluate(shown('fm-btn-suggest'))).toBe(false)

    // F1 is the other way to the help articles.
    await editor.keyboard.press('escape')
    await pause(500)
    expect(await editor.evaluate(shown('file-menu-panel'))).toBe(false)
    await editor.keyboard.press('f1')
    await pause(1200)
    expect(await editor.evaluate(shown('panel-help'))).toBe(false)
    expect(await editor.evaluate(shown('file-menu-panel'))).toBe(false)
    expect(await editor.evaluate("document.getElementById('editor-window-message').hidden")).toBe(true)
  }, { timeout: 240_000 })
}
