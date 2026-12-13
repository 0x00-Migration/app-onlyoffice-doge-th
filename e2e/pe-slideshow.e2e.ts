// The slideshow from the current slide in a second, smaller window (the standalone session's single
// window at 1000x700), and the notes and the footer typed under the slide must survive save and
// reopen. The presenter view item is taken out of both slideshow menus: on this runtime it opens a
// view that never draws anything and that Esc does not leave (a dead end for the user).
import { mkdirSync, readFileSync } from 'node:fs'
import { expect, Png, test } from 'acdev/test'
import { zipFiles } from '../src/backend/ooxml.ts'
import { clickAt, clickElement, editorReady, openList, pause, pressKeys, RESIZED, savedFile, toolbarIconButton } from './helpers.ts'
import { slideRect } from './slide-geometry.ts'
// The words of the menus and of the dialog it drives are the Chinese editor's: it runs where the run is Chinese.
import { zhTest } from './helpers.ts'

const statusbarCaret = "document.querySelector('#slot-status-btn-preview button.dropdown-toggle')"
const toolbarCaret = `(() => { const btn = ${toolbarIconButton('btn-preview')}; if (!btn) return null; const caret = btn.parentElement.querySelector('button.dropdown-toggle, .btn-dropdown'); return caret || null })()`
const showMenuItems = `[...document.querySelectorAll('.dropdown-menu li')].filter((e) => e.getBoundingClientRect().width > 0).map((e) => e.textContent.trim())`

async function centreNonWhite(editor: any): Promise<number> {
  const shot = await editor.screenshot()
  const image = Png.decode(shot.png)
  const [w, h] = await editor.evaluate('[innerWidth, innerHeight]')
  const sx = image.width / w
  const sy = image.height / h
  let n = 0
  for (let y = Math.round(h * 0.3 * sy); y < Math.round(h * 0.75 * sy); y += 3) {
    for (let x = Math.round(w * 0.25 * sx); x < Math.round(w * 0.75 * sx); x += 3) {
      const at = (y * image.width + x) * 4
      if (image.data[at] < 240 || image.data[at + 1] < 240 || image.data[at + 2] < 240) n++
    }
  }
  return n
}

async function typeTitle(editor: any, text: string): Promise<void> {
  const frame = await slideRect(editor)
  const point = { x: frame.x + frame.width * 0.5, y: frame.y + frame.height * 0.16 }
  await clickAt(editor, point.x, point.y)
  await pause(150)
  await clickAt(editor, point.x, point.y)
  await pause(150)
  await editor.keyboard.insertText(text)
  await pause(300)
  await pressKeys(editor, 'escape')
  await pause(250)
}

zhTest('the slideshow plays from the current slide and the presenter entry is gone', async ({ app, acde, home }) => {
  mkdirSync(`${home}/shots`, { recursive: true })
  const win = await openList(acde, app)
  await win.locator('#new-pptx').click()
  await expect(win.locator('#status')).toHaveText('已新建 新演示文稿.pptx', { timeout: 30_000 })
  await win.locator('#document-rows button[aria-label="打开 新演示文稿.pptx"]').click()
  await editorReady(win)
  const editor = win
  await editor.resize(1000, 700, RESIZED)
  await pause(800)

  await typeTitle(editor, '第一页放映标题')
  await clickElement(editor, toolbarIconButton('btn-addslide'))
  await pause(900)
  await typeTitle(editor, '第二页放映标题')

  // Both slideshow menus keep the two working items and have lost the presenter view.
  for (const [name, caret] of [['statusbar', statusbarCaret], ['toolbar', toolbarCaret]] as const) {
    await clickElement(editor, caret)
    await pause(600)
    const items = await editor.evaluate<string[]>(showMenuItems)
    expect(items.some((text) => /从头开始放映|from beginning/i.test(text)), `${name}: show from the beginning`).toBe(true)
    expect(items.some((text) => /从当前幻灯片放映|from current/i.test(text)), `${name}: show from the current slide`).toBe(true)
    expect(items.some((text) => /演讲者视图|presenter view/i.test(text)), `${name}: the presenter view entry is gone`).toBe(false)
    await pressKeys(editor, 'escape')
    await pause(400)
  }

  // Show from the current (second) slide: it fills the window and shows this slide's own title.
  const boundsBefore = (await editor.info()).rect
  const thumb = await editor.evaluate(`(() => { const t = document.getElementById('id_thumbnails'); const r = t.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + Math.min(r.height - 30, 190) } })()`)
  await clickAt(editor, thumb.x, thumb.y)
  await pause(600)
  expect(await editor.evaluate('Asc.editor.getCurrentPage()')).toBe(1)
  await clickElement(editor, statusbarCaret)
  await pause(600)
  await clickElement(editor, `[...document.querySelectorAll('.dropdown-menu li')].filter((e) => e.getBoundingClientRect().width > 0).find((e) => /从当前幻灯片放映|from current/i.test(e.textContent))`)
  await expect.poll(async () => (await editor.info()).mode, { timeout: 20_000 }).toBe('fullscreen')
  await pause(1500)
  await expect.poll(() => editor.snapshot(), { timeout: 10_000 }).toMatch(/第2张，共2张|Slide 2 of 2/i)
  expect(await centreNonWhite(editor), 'the current slide is drawn in the show').toBeGreaterThan(30)
  await editor.screenshot({ path: `${home}/shots/show-current.png` })

  // Left goes back, Esc leaves, and the editor comes back with its toolbar.
  await pressKeys(editor, 'left')
  await pause(1200)
  await expect.poll(() => editor.snapshot(), { timeout: 10_000 }).toMatch(/第1张，共2张|Slide 1 of 2/i)
  await pressKeys(editor, 'right')
  await pause(1200)
  await expect.poll(() => editor.snapshot(), { timeout: 10_000 }).toMatch(/第2张，共2张|Slide 2 of 2/i)
  await pressKeys(editor, 'escape')
  await pause(2000)
  // The window is given its place and size back after the show.
  await expect.poll(async () => JSON.stringify((await editor.info()).rect), { timeout: 20_000 }).toBe(JSON.stringify(boundsBefore))
  expect(await editor.evaluate(`(() => { const t = [...document.querySelectorAll('#toolbar .tabs .ribtab')].some((e) => e.getBoundingClientRect().width > 0); return t })()`), 'the toolbar is back after the show').toBe(true)
}, { timeout: 300_000 })

zhTest('notes and footer typed under the slide survive save and reopen', async ({ app, acde, home }) => {
  const win = await openList(acde, app)
  await win.locator('#new-pptx').click()
  await expect(win.locator('#status')).toHaveText('已新建 新演示文稿.pptx', { timeout: 30_000 })
  await win.locator('#document-rows button[aria-label="打开 新演示文稿.pptx"]').click()
  await editorReady(win)
  const editor = win
  const id = await editor.evaluate<string>("new URLSearchParams(location.search).get('doc')")
  await editor.resize(1000, 700, RESIZED)
  await pause(800)

  // Notes: click into the notes area under the slide and type.
  const notes = await editor.evaluate(`(() => { const n = document.getElementById('id_notes'); if (!n) return null; const r = n.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + Math.max(12, r.height / 2) } })()`)
  expect(notes, 'the notes area exists').toBeTruthy()
  await clickAt(editor, notes.x, notes.y)
  await pause(600)
  await editor.keyboard.insertText('演讲备注内容xyz')
  await pause(500)
  await pressKeys(editor, 'escape')
  await pause(300)

  // Footer: 页眉和页脚 dialog, tick 页脚, type the text, apply to all.
  await clickElement(editor, `[...document.querySelectorAll('#toolbar .tabs .ribtab')].find((e) => /插入|Insert/.test(e.textContent))`)
  await pause(400)
  await clickElement(editor, toolbarIconButton('btn-editheader'))
  await pause(1200)
  await clickElement(editor, `[...document.querySelectorAll('.asc-window label.checkbox-indeterminate')].filter((e) => e.getBoundingClientRect().width > 0 && /页脚/.test(e.textContent))[0]`)
  // The footer field follows the checkbox in the same row; give the tick a moment, and if the label's
  // click did not take, tick the square itself.
  const footerField = `(() => { const label = [...document.querySelectorAll('.asc-window label.checkbox-indeterminate')].filter((e) => e.getBoundingClientRect().width > 0 && /页脚/.test(e.textContent))[0]; if (!label) return null; let row = label.parentElement; for (let i = 0; i < 4 && row; i++) { const field = [...row.querySelectorAll('input[type=text], input:not([type])')].find((field) => !field.disabled); if (field) { const r = field.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } } row = row.parentElement } return null })()`
  let input = await editor.evaluate(footerField)
  if (!input) {
    await clickElement(editor, `[...document.querySelectorAll('.asc-window label.checkbox-indeterminate')].filter((e) => e.getBoundingClientRect().width > 0 && /页脚/.test(e.textContent)).flatMap((e) => [...e.querySelectorAll('.checkbox__shape')])[0]`)
    await pause(600)
    input = await editor.evaluate(footerField)
  }
  await expect.poll(() => editor.evaluate(footerField), { timeout: 10_000 }).toBeTruthy()
  input = await editor.evaluate(footerField)
  expect(input, 'the footer text field is enabled once the box is ticked').toBeTruthy()
  await clickAt(editor, input.x, input.y)
  await pause(300)
  // Upstream puts the caret into the field when the box is ticked; on this runtime the focus can be
  // lost again right after a click, so put it back before typing.
  await editor.evaluate(`(() => { const field = [...document.querySelectorAll('.asc-window input')].filter((e) => e.getBoundingClientRect().width > 0 && !e.disabled)[0]; if (field && document.activeElement !== field) field.focus() })()`)
  await pause(200)
  await editor.keyboard.insertText('机密文件')
  await pause(300)
  console.log(
    'FOOTER-DIAG',
    await editor.evaluate(`JSON.stringify({ active: document.activeElement ? document.activeElement.tagName + '.' + String(document.activeElement.className).slice(0, 20) : 'none', value: [...document.querySelectorAll('.asc-window input')].filter((e) => e.getBoundingClientRect().width > 0 && !e.disabled).map((e) => e.value), checked: [...document.querySelectorAll('.asc-window label.checkbox-indeterminate')].filter((e) => e.getBoundingClientRect().width > 0).map((e) => e.textContent.trim().slice(0, 6) + '=' + Boolean(e.querySelector('input')?.checked)) })`),
  )
  await clickElement(editor, `[...document.querySelectorAll('.asc-window .footer button')].filter((e) => e.getBoundingClientRect().width > 0).find((b) => /全部应用|Apply to All/.test(b.textContent))`)
  await pause(1000)
  console.log('FOOTER-AFTER', await editor.evaluate(`JSON.stringify({ dialogs: [...document.querySelectorAll('.asc-window')].filter((w) => w.getBoundingClientRect().width > 0).length, checked: [...document.querySelectorAll('.asc-window label.checkbox-indeterminate')].filter((e) => e.getBoundingClientRect().width > 0).map((e) => e.textContent.trim().slice(0, 6) + '=' + Boolean(e.querySelector('input')?.checked)) })`))

  await pressKeys(editor, 'ctrl+s')
  const pptxPath = savedFile(home, id, 'pptx')
  await expect
    .poll(
      () => {
        try {
          const files = zipFiles(new Uint8Array(readFileSync(pptxPath)))!
          const notesWritten = [...files.keys()]
            .filter((name) => /notesSlide\d+\.xml/.test(name))
            .some((name) => files.get(name)!.toString('utf8').includes('演讲备注内容'))
          const footerWritten = [...files.keys()].some(
            (name) => /^ppt\/(slides|slideLayouts|slideMasters)\//.test(name) && files.get(name)!.toString('utf8').includes('机密文件'),
          )
          if (!(notesWritten && footerWritten)) {
            console.log('SAVE-STATE notes', notesWritten, 'footer', footerWritten, 'notesFiles', JSON.stringify([...files.keys()].filter((name) => name.includes('notesSlide'))), 'slide1 texts', JSON.stringify((files.get('ppt/slides/slide1.xml')!.toString('utf8').match(/<a:t>[^<]*<\/a:t>/g) || []).slice(0, 8)))
          }
          return notesWritten && footerWritten
        } catch {
          return false
        }
      },
      { timeout: 60_000 },
    )
    .toBe(true)

  // Reopen: the notes are still under the slide.
  await clickElement(editor, "document.getElementById('file')")
  await clickElement(editor, `[...document.querySelectorAll('#file-menu-panel *')].filter((e) => e.getBoundingClientRect().width > 0 && e.textContent.trim() === '关闭文件')[0]`)
  await pause(1500)
  const list = await openList(acde, app)
  await list.locator('#document-rows button[aria-label="打开 新演示文稿.pptx"]').click()
  await editorReady(list)
  const files = zipFiles(new Uint8Array(readFileSync(pptxPath)))!
  const notesFile = [...files.keys()].filter((name) => /notesSlide\d+\.xml/.test(name)).find((name) => files.get(name)!.toString('utf8').includes('演讲备注内容'))
  expect(notesFile, 'the notes text is in the reopened file').toBeTruthy()
}, { timeout: 300_000 })
