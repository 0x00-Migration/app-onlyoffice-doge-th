// A UI walk through the three editors: every toolbar tab, a context menu, dialogs and the presentation's
// design panel and slide show. The assertions are about where a click lands, not only about a screenshot.
import { readFileSync } from 'node:fs'
import { expect, test } from 'acdev/test'
import { clickAt, clickElement, createAndOpen, documentId, fileItem, hitProblems, openList, pause, savedFile } from './helpers.ts'
import { placeholderFraction, placeholderPoint, slideRect } from './slide-geometry.ts'

async function everyTab(editor: any, ignore = ''): Promise<void> {
  const ids = await editor.evaluate(`[...document.querySelectorAll('#toolbar .tabs a')].filter((a) => a.getBoundingClientRect().width > 0).map((a) => a.id)`)
  for (const id of ids) {
    await clickElement(editor, `document.getElementById(${JSON.stringify(id)})`)
    await expect
      .poll(
        () => editor.evaluate("[...document.querySelectorAll('.asc-loadmask')].filter((mask) => mask.getBoundingClientRect().width > 0).length"),
        { timeout: 15_000 },
      )
      .toBe(0)
    await pause(500)
    const root = id === 'file' ? "document.querySelector('#file-menu-panel')" : "document.querySelector('#toolbar')"
    expect(await hitProblems(editor, root, ignore), `toolbar tab ${id}`).toEqual([])
  }
}

async function contextMenu(editor: any): Promise<void> {
  const viewer = await editor.evaluate("(() => { const e = document.getElementById('id_viewer') || document.getElementById('ws-canvas') || [...document.querySelectorAll('canvas')].find((c) => c.getBoundingClientRect().width > 100); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()")
  await editor.mouse.move(viewer.x, viewer.y)
  await editor.mouse.down({ button: 'right' })
  await pause(100)
  await editor.mouse.up({ button: 'right' })
  await pause(600)
  const menu = "[...document.querySelectorAll('.dropdown-menu')].filter((e) => e.getBoundingClientRect().width > 0).at(-1)"
  expect(await editor.evaluate(`Boolean(${menu})`)).toBe(true)
  expect(await hitProblems(editor, menu), 'context menu').toEqual([])
  await editor.keyboard.press('escape')
  await pause(300)
}

test('the document editor responds to the pointer across tabs, dialogs and the settings page', async ({ acde }) => {
  const list = await openList(acde)
  const editor = await createAndOpen(acde, list, '#new-docx', '新文档.docx')
  await everyTab(editor)
  await contextMenu(editor)

  // A real Insert > Table > custom table dialog, then its OK button.
  await clickElement(editor, "document.getElementById('ins')")
  await clickElement(editor, "document.querySelector('#tlbtn-inserttable button')")
  await clickElement(editor, "[...document.querySelectorAll('.menu-item')].filter((e) => e.getBoundingClientRect().width > 0).find((e) => ['插入自定义表格', 'Insert custom table'].includes(e.textContent.trim()))")
  await pause(700)
  expect(await hitProblems(editor, "[...document.querySelectorAll('.asc-window')].find((w) => w.getBoundingClientRect().width > 0)"), 'table dialog').toEqual([])
  await clickElement(editor, "[...document.querySelectorAll('.asc-window')].find((w) => w.getBoundingClientRect().width > 0).querySelector('.footer button[result=ok]')")
  await pause(500)
  expect(await editor.evaluate('Asc.editor.asc_IsTable()')).toBe(true)

  // The settings page is a full page, not a modal: its checkboxes and Apply button are included here.
  await clickElement(editor, "document.getElementById('file')")
  await pause(500)
  await clickElement(editor, fileItem('高级设置', 'Advanced Settings'))
  await pause(800)
  expect(await hitProblems(editor, "document.querySelector('#panel-settings')"), 'settings page').toEqual([])
  await clickElement(editor, fileItem('返回', 'Back'))
  await pause(500)

  // About carries the modification notice required by ONLYOFFICE's additional licence terms.
  await clickElement(editor, "document.getElementById('left-btn-about')")
  await pause(500)
  expect(await editor.evaluate("document.getElementById('app-notice')?.textContent")).toMatch(/为 Dopame OS 修改的版本|Modified version for Dopame OS/)
  expect(await hitProblems(editor, "document.querySelector('#left-menu')"), 'about').toEqual([])
}, { timeout: 240_000 })

test('the spreadsheet editor keeps its toolbar and PDF settings dialog clickable', async ({ acde }) => {
  const list = await openList(acde)
  const editor = await createAndOpen(acde, list, '#new-xlsx', '新表格.xlsx')
  await everyTab(editor)
  await contextMenu(editor)
  // File > Download as > PDF, through the real menu and its PDF settings dialog.
  await clickElement(editor, "document.getElementById('file')")
  await pause(500)
  await clickElement(editor, fileItem('下载为', 'Download As'))
  await pause(500)
  await clickElement(editor, "[...document.querySelectorAll('#panel-saveas .format-item')].find((e) => e.querySelector('.svg-format-pdf'))")
  await pause(1200)
  const pdfDialog = "[...document.querySelectorAll('.asc-window')].find((w) => w.getBoundingClientRect().width > 0)"
  expect(await editor.evaluate(`Boolean(${pdfDialog})`)).toBe(true)
  expect(await hitProblems(editor, pdfDialog), 'PDF settings dialog').toEqual([])
  await editor.keyboard.press('escape')
}, { timeout: 240_000 })

test('the presentation editor responds across tabs, design and the slide show', async ({ acde, home }) => {
  const list = await openList(acde)
  const editor = await createAndOpen(acde, list, '#new-pptx', '新演示文稿.pptx')
  // All three auto-width galleries: the arrow is both a correct hit target and a working menu button.
  for (const [tab, host] of [
    ['design', 'slot-field-styles'],
    ['transit', 'transit-field-effects'],
    ['animate', 'animation-field-effects'],
  ]) {
    if (tab === 'animate') {
      // Animation is disabled until an object is selected: give the title real content and select it.
      const blank = new Uint8Array(readFileSync(savedFile(home, await documentId(list, '新演示文稿.pptx'), 'pptx')))
      const point = placeholderPoint(await slideRect(editor), placeholderFraction(blank, 'slideLayout1.xml', 'ctrTitle'))
      await clickAt(editor, point.x, point.y)
      await clickAt(editor, point.x, point.y)
      await editor.keyboard.insertText('可选中的动画对象')
      await editor.keyboard.press('escape')
      await pause(300)
    }
    await clickElement(editor, `document.getElementById('${tab}')`)
    await pause(400)
    const geometry = await editor.evaluate(`(() => {
      const host = document.getElementById('${host}')
      const gallery = host && host.querySelector('.combo-dataview.auto-width')
      if (!host || !gallery) return null
      const outer = host.getBoundingClientRect(), inner = gallery.getBoundingClientRect()
      const box = (r) => [r.x, r.y, r.width, r.height]
      return { outer: box(outer), inner: box(inner), delta: (outer.top + outer.bottom - inner.top - inner.bottom) / 2 }
    })()`)
    expect(geometry && Math.abs(geometry.delta), `${host} centering ${JSON.stringify(geometry)}`).toBeLessThanOrEqual(1)
    const disabled = await editor.evaluate(`(() => { const b = document.querySelector('#${host} button.open-menu'); return !b || b.disabled || b.classList.contains('disabled') })()`)
    expect(disabled, `${host} expander is enabled`).toBe(false)
    await clickElement(editor, `document.querySelector('#${host} button.open-menu')`)
    await expect
      .poll(
        () => editor.evaluate("[...document.querySelectorAll('.dropdown-menu')].some((menu) => menu.getBoundingClientRect().width > 0 && menu.querySelector('.menu-picker-container'))"),
        { timeout: 10_000 },
      )
      .toBe(true)
    await editor.keyboard.press('escape')
    await pause(250)
  }
  await everyTab(editor)
  await clickElement(editor, "document.getElementById('design')")
  await contextMenu(editor)
  await pause(600)
  expect(await hitProblems(editor), 'design tab').toEqual([])
  const themes = await editor.evaluate("document.querySelectorAll('.theme-item, [class*=theme] .item, [class*=theme-item]').length")
  expect(themes).toBeGreaterThan(0)

  await editor.getByRole('button', { name: /从头开始放映|Start slideshow from beginning/ }).click()
  await expect.poll(async () => (await editor.info()).state, { timeout: 15_000 }).toBe('fullscreen')
  await editor.keyboard.press('escape')
  await expect.poll(async () => (await editor.info()).state, { timeout: 15_000 }).toBe('normal')
}, { timeout: 240_000 })
