// The editors' File menu offers only what works in this app. The package's help articles are not shipped
// (390 MB, none in Chinese) and there is nowhere to send a suggested feature: upstream's own options take
// both entries out, where they used to end in a load error.
import { expect, test } from 'acdev/test'
import { clickElement, createAndOpen, openList, pause } from './helpers.ts'

const EDITORS: [string, string][] = [
  ['#new-docx', '新文档.docx'],
  ['#new-xlsx', '新表格.xlsx'],
  ['#new-pptx', '新演示文稿.pptx'],
]

const shown = (id: string) =>
  `(() => { const e = document.getElementById(${JSON.stringify(id)}); return Boolean(e && e.getBoundingClientRect().height > 0) })()`

for (const [button, title] of EDITORS) {
  test(`the File menu of ${title} offers neither the help nor "suggest a feature"`, async ({ acde }) => {
    const list = await openList(acde)
    const editor = await createAndOpen(acde, list, button, title)
    await clickElement(editor, "document.getElementById('file')")
    await expect
      // Thirty seconds: what is tested is what the menu offers, and on a loaded runner (the Linux CI) it was once not up in fifteen.
      .poll(() => editor.evaluate("document.getElementById('file-menu-panel').getBoundingClientRect().width > 0"), { timeout: 30_000 })
      .toBe(true)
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
