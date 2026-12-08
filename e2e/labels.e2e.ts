// The Chinese interface is Chinese where the package's own translation was wrong or missing (the labels
// are corrected by tools/fix-zh-labels.ts): what the editors show is asserted here. The editors are in
// the system's language, which the backend reads from the environment: these tests are about the Chinese
// interface and run where LANG says Chinese (LANG=zh_CN.UTF-8 acdev test ...), and are skipped elsewhere.
import { expect, test } from 'acdev/test'
import { clickElement, createAndOpen, hitProblems, openList, pause } from './helpers.ts'

// The caption of the toolbar button that has this icon, in the tab that is showing.
const captionOf = (variable: string) =>
  `(() => { const glyph = [...document.querySelectorAll('#toolbar .panel.active i.' + ${variable})].find((e) => e.getBoundingClientRect().width > 0); return glyph ? glyph.closest('button').textContent.trim() : null })()`
const buttonWith = (icon: string) =>
  `[...document.querySelectorAll('#toolbar .panel.active i.${icon}')].find((e) => e.getBoundingClientRect().width > 0).closest('button')`
const shownCaptions = `[...document.querySelectorAll('#toolbar .panel.active button')].filter((b) => b.getBoundingClientRect().width > 0).map((b) => b.textContent.trim())`
const shownTabs = `[...document.querySelectorAll('#toolbar .tabs a')].filter((a) => a.getBoundingClientRect().width > 0).map((a) => a.textContent.trim())`
const shownMenuItems = `[...document.querySelectorAll('.dropdown-menu .menu-item')].filter((e) => e.getBoundingClientRect().width > 0).map((e) => e.textContent.trim())`
const stillEnglish = (texts: string[]) => texts.filter((text) => /[A-Za-z]{3,}/.test(text))
const inChinese = /^zh/i.test(process.env.LANG || '')
const zhTest = inChinese ? test : test.skip
// The File tab is 文件 in Chinese and File in English.
const fileTab = `[...document.querySelectorAll('#toolbar .tabs a')].find((a) => a.id === 'file').textContent.trim()`

zhTest('the presentation names its views, its masters and the notes in Chinese', async ({ acde }) => {
  const list = await openList(acde)
  const editor = await createAndOpen(acde, list, '#new-pptx', '新演示文稿.pptx')
  expect(await editor.evaluate(fileTab)).toBe('文件')

  // The prompt over the speaker notes: 批注 is a comment; notes are 备注, as the package says elsewhere.
  expect(await editor.evaluate("PE.getController('Main').txtAddNotes")).toBe('单击此处添加备注')

  await clickElement(editor, "document.getElementById('view')")
  await pause(600)
  const views = await editor.evaluate<string[]>(
    `['btn-outline-view', 'btn-notes-page', 'btn-reading-view', 'btn-handout-master', 'btn-notes-master'].map((icon) => ${captionOf('icon')})`,
  )
  expect(views).toEqual(['大纲视图', '备注页', '阅读视图', '讲义母版', '备注母版'])

  // Each master opens a tab of its own, which was in English altogether.
  for (const [icon, tab, controls] of [
    ['btn-handout-master', '讲义母版', ['讲义方位', '每页幻灯片数', '关闭母版']],
    ['btn-notes-master', '备注母版', ['备注页方位', '关闭母版']],
  ]) {
    await clickElement(editor, buttonWith(icon))
    await pause(1200)
    expect(await editor.evaluate(shownTabs)).toContain(tab)
    const captions = await editor.evaluate<string[]>(shownCaptions)
    for (const control of controls) expect(captions, tab).toContain(control)
    expect(stillEnglish(captions), `${tab} tab in Chinese`).toEqual([])
    expect(await hitProblems(editor, "document.querySelector('#toolbar')"), tab).toEqual([])
    await clickElement(editor, buttonWith('btn-close-tab'))
    await pause(1000)
  }
  // Closing a master leaves the editor of the slides; its tab stays within reach, as upstream means it to.
  const active = await editor.evaluate<string[]>(`[...document.querySelectorAll('#toolbar .tabs a.active')].map((a) => a.textContent.trim())`)
  expect(active).not.toContain('讲义母版')
  expect(active).not.toContain('备注母版')
}, { timeout: 240_000 })

zhTest('the spreadsheet sorts — 排序 — where its translation said 分类', async ({ acde }) => {
  const list = await openList(acde)
  const editor = await createAndOpen(acde, list, '#new-xlsx', '新表格.xlsx')
  expect(await editor.evaluate(fileTab)).toBe('文件')
  await editor.mouse.move(300, 300)
  await editor.mouse.down({ button: 'right' })
  await pause(100)
  await editor.mouse.up({ button: 'right' })
  await pause(700)
  const items = await editor.evaluate<string[]>(shownMenuItems)
  expect(items).toContain('排序')
  // 分类 is a category elsewhere in the interface; sorting is not one.
  expect(items).not.toContain('分类')
  await editor.keyboard.press('escape')
}, { timeout: 240_000 })
