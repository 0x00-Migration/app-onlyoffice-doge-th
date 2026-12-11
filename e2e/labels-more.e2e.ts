// A second layer of the Chinese interface, beyond e2e/labels.e2e.ts: the symbol dialog's Unicode range
// names (the package ships no Simplified Chinese table for them), the equation symbols' names, the
// spreadsheet's settings pane, and the presentation's export-video dialog. All are corrected by
// tools/fix-zh-labels.ts; what the editors show is asserted here. Screenshots go into the test's own
// home directory (acdev's screenshot(path) does not make the directories of its path), to be looked at
// by eye.
import { mkdirSync } from 'node:fs'
import { expect, test } from 'acdev/test'
import { clickElement, createAndOpen, openList, pause, toolbarIconButton } from './helpers.ts'

const inChinese = /^zh/i.test(process.env.LANG || '')
const zhTest = inChinese ? test : test.skip
const shot = (home: string, name: string) => {
  mkdirSync(`${home}/shots`, { recursive: true })
  return `${home}/shots/${name}.png`
}

const openWindow = `(() => [...document.querySelectorAll('.asc-window')].filter((w) => w.getBoundingClientRect().width > 0)[0] || null)()`
const paneItem = (texts: string[]) =>
  `(() => { const labels = ${JSON.stringify(texts)}; const all = [...document.querySelectorAll('#file-menu-panel *')].filter((e) => e.getBoundingClientRect().width > 0 && labels.includes(e.textContent.trim())); return all.find((e) => ![...e.children].some((c) => labels.includes(c.textContent.trim()))) || null })()`

zhTest('the document editor names equation symbols and symbol ranges in Chinese', async ({ acde, home }) => {
  const list = await openList(acde)
  const editor = await createAndOpen(acde, list, '#new-docx', '新文档.docx')

  // The names of the equation toolbar's symbols (公式 → 符号): the package says 急性 for an acute
  // accent, 测试版 (beta version) for the Greek beta, and left Chi, Delta and the rest in English.
  // The tooltip renders these values on hover; they are read from the controller as labels.e2e.ts does.
  await clickElement(editor, `[...document.querySelectorAll('#toolbar .tabs a')].filter((a) => a.getBoundingClientRect().width > 0).find((a) => a.textContent.trim() === '插入')`)
  await pause(800)
  const values = await editor.evaluate(
    `({ beta: DE.getController('Toolbar').txtSymbol_beta, acute: DE.getController('Toolbar').txtAccent_Accent, grave: DE.getController('Toolbar').txtAccent_Grave, limit: DE.getController('Toolbar').txtLimitLog_Lim, coproduct: DE.getController('Toolbar').txtLargeOperator_CoProd, differential: DE.getController('Toolbar').txtIntegral_dx, unit: DE.getController('Toolbar').txtOperator_UnitOfMeasure, chi: DE.getController('Toolbar').txtSymbol_chi, yields: DE.getController('Toolbar').txtOperator_Custom_2 })`,
  )
  expect(values).toEqual({ beta: '贝塔', acute: '尖音符', grave: '抑音符', limit: '极限', coproduct: '余积', differential: '微分x', unit: '计量单位', chi: '西', yields: 'Delta 产生' })

  // 插入 → 符号 → 更多符号: the dialog's 范围 combo lists the Unicode ranges. The package ships no
  // Simplified Chinese name table (only Russian and Traditional Chinese), so it fell back to English;
  // tools/fix-zh-labels.ts writes resources/symboltable/zh.json for it.
  await clickElement(editor, toolbarIconButton('btn-symbol'))
  await pause(800)
  await clickElement(editor, `[...document.querySelectorAll('.dropdown-menu .menu-item')].filter((e) => e.getBoundingClientRect().width > 0).find((e) => /更多符号|More symbols/i.test(e.textContent))`)
  await pause(1200)
  const range = await editor.evaluate<string>(
    `(() => { const w = ${openWindow}; if (!w) return null; const input = w.querySelector('#symbol-table-cmb-range input'); return input ? input.value : (w.querySelector('#symbol-table-cmb-range')?.textContent.trim() || null) })()`,
  )
  expect(range, 'the range combo shows a Chinese name').toMatch(/[\u4e00-\u9fff]/)
  expect(range, 'the range combo is not left in English').not.toMatch(/[A-Za-z]{3,}/)
  await editor.screenshot({ path: shot(home, 'symbol-dialog') })

  await editor.keyboard.press('escape')
  await pause(500)
}, { timeout: 240_000 })

zhTest('the spreadsheet settings are in simplified Chinese throughout', async ({ acde, home }) => {
  const list = await openList(acde)
  const editor = await createAndOpen(acde, list, '#new-xlsx', '新表格.xlsx')

  await clickElement(editor, "document.getElementById('file')")
  await expect
    .poll(() => editor.evaluate("document.getElementById('file-menu-panel').getBoundingClientRect().width > 0"), { timeout: 15_000 })
    .toBe(true)
  await clickElement(editor, paneItem(['高级设置', 'Advanced Settings']))
  await pause(1200)
  await expect
    .poll(() => editor.evaluate("(() => { const e = document.querySelector('#fms-cmb-func-locale'); return Boolean(e && e.getBoundingClientRect().height > 0) })()"), { timeout: 15_000 })
    .toBe(true)

  // The strict-mode hint said 「儲存」按鈕 — corner quotes and traditional characters on screen.
  const strictTip = await editor.evaluate<string>(
    "(() => { const labels = [...document.querySelectorAll('#file-menu-panel label, #file-menu-panel div, #file-menu-panel span')].filter((e) => e.getBoundingClientRect().height > 0 && e.children.length === 0); return labels.map((e) => e.textContent.trim()).find((t) => /同步您和其他人所做的更改/.test(t)) || null })()",
  )
  expect(strictTip, 'the strict-mode hint in simplified Chinese').toBe('使用“保存”按钮同步您和其他人所做的更改')

  // The shortcuts row said "Keyboard Shortcuts / Customize": the package translates it under a class
  // name the spreadsheet's view does not carry, so the English defaults showed. fix-zh-labels adds the
  // two keys under the name the view merges. Scrolled to, not clicked: the button opens a dialog.
  await editor.evaluate("(() => { const e = document.querySelector('#fms-btn-keyboard-shortcuts'); e && e.scrollIntoView({ block: 'center' }); return Boolean(e) })()")
  await pause(600)
  const shortcutsRow = await editor.evaluate<string>(
    "(() => { const row = document.querySelector('#fms-btn-keyboard-shortcuts'); if (!row || row.getBoundingClientRect().height === 0) return null; const label = row.closest('tr')?.querySelector('label'); return label ? label.textContent.trim() + '/' + row.textContent.trim() : null })()",
  )
  expect(shortcutsRow, 'the shortcuts row in Chinese').toBe('键盘快捷键/自定义')

  // The 公式语言 combo lists the languages the function names exist in: 捷克語 was traditional.
  await clickElement(editor, "(() => { const e = document.querySelector('#fms-cmb-func-locale .dropdown-toggle'); e && e.scrollIntoView({ block: 'center' }); return e })()")
  await pause(900)
  const items = await editor.evaluate<string[]>(`[...document.querySelectorAll('#fms-cmb-func-locale .dropdown-menu li a')].filter((e) => e.getBoundingClientRect().width > 0).map((e) => e.textContent.trim())`)
  await editor.screenshot({ path: shot(home, 'sse-formula-languages') })
  expect(items, 'formula languages in simplified Chinese').toContain('捷克语')
  expect(items, 'no traditional 捷克語').not.toContain('捷克語')

  await editor.keyboard.press('escape')
  await pause(300)
}, { timeout: 240_000 })

zhTest('the presentation answers the video tile in Chinese: the export dialog, or the warning that this browser cannot make one', async ({ acde, home }) => {
  const list = await openList(acde)
  const editor = await createAndOpen(acde, list, '#new-pptx', '新演示文稿.pptx')

  // This app's File menu has no export entry of its own: the export-video dialog opens from
  // 下载为, whose VIDEO tile fires 'saveas:animated'.
  await clickElement(editor, "document.getElementById('file')")
  await expect
    .poll(() => editor.evaluate("document.getElementById('file-menu-panel').getBoundingClientRect().width > 0"), { timeout: 15_000 })
    .toBe(true)
  await clickElement(editor, paneItem(['下载为', 'Download As']))
  await pause(1000)
  await expect
    .poll(() => editor.evaluate("document.getElementById('panel-saveas').getBoundingClientRect().width > 0"), { timeout: 15_000 })
    .toBe(true)
  await clickElement(editor, "(() => { const b = document.querySelector('#panel-saveas .format-item button[format=\"video\"]'); return b || null })()")
  await pause(1500)

  // The export-video dialog was in English altogether. On a runtime whose browser cannot make a video
  // (the Linux CI runner) the tile is answered with a warning that says so, in Chinese as well.
  const dialog = await editor.evaluate<string>(`${openWindow} ? ${openWindow}.textContent : ''`)
  if (!/当前浏览器不支持此导出格式/.test(dialog)) {
    expect(dialog).toContain('格式')
    expect(dialog).toContain('视频')
    expect(dialog).toContain('分辨率')
    expect(dialog).toContain('全高清 (1080p)')
    expect(dialog).toContain('所有幻灯片')
    expect(dialog).toContain('帧率')
  }
  await editor.screenshot({ path: shot(home, 'export-video-dialog') })

  await clickElement(editor, `[...document.querySelectorAll('.asc-window .dlg-btn')].filter((b) => b.getBoundingClientRect().width > 0).find((b) => /^(取消|确定|Cancel|OK)$/.test(b.textContent.trim()))`)
  await pause(600)
}, { timeout: 240_000 })
