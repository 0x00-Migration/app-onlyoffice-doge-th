// "下载为" in the three editors, as far as it makes images. The document service packs one image a
// page, a slide or a sheet; an archive of one image is saved as that image — a document of one page
// asked for as a JPG is a JPG, where it used to be PNG bytes under a .jpg name — and one of more is
// saved as the archive, said to hold that many. The document editor's HTML is made by the app's own
// converter. The presentation's tiles for a video and for an animation opened an export that comes to
// nothing on this runtime: they say that it is not supported instead.
import { readFileSync } from 'node:fs'
import { expect, test } from 'acdev/test'
import { zipFiles } from '../src/backend/ooxml.ts'
import { clickAt, clickElement, createAndOpen, downloadAs, fileItem, NEW_DOC, NEW_SHEET, NEW_SLIDES, openList, pause, pressKeys, toolbarIconButton, ZH_RUN } from './helpers.ts'

const kindOf = (file: string) => {
  const bytes = readFileSync(file)
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'jpeg'
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return 'png'
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return 'zip'
  if (bytes.subarray(0, 4).toString('latin1') === '%PDF') return 'pdf'
  return 'other'
}
const WATCH = `(() => {
  if (window.__picked) return
  window.__picked = []
  const picker = window.showSaveFilePicker
  window.showSaveFilePicker = (options) => { window.__picked.push(options && options.suggestedName); return picker(options) }
})()`
const MESSAGE = "document.getElementById('editor-window-message').textContent"
const WARNING = `[...document.querySelectorAll('.asc-window')].filter((e) => e.getBoundingClientRect().width > 0).map((e) => e.textContent.trim()).join(' ')`

test('文档“下载为”的图片：一页的文档得到 JPG 和 PNG 本身，两页的得到装着每页一张图的压缩包，HTML 带着正文', async ({ acde, home }) => {
  const list = await openList(acde)
  const editor = await createAndOpen(acde, list, '#new-docx', NEW_DOC)
  await clickAt(editor, 640, 300)
  await editor.keyboard.insertText(ZH_RUN ? '导出为图片和网页' : 'Exported as images and as a page')
  await pressKeys(editor, 'ctrl+s')
  await editor.evaluate(WATCH)
  const jpg = `${home}/一页.jpg`
  const png = `${home}/一页.png`
  await downloadAs(acde, editor, 'jpg', jpg)
  expect(kindOf(jpg), 'one page asked for as JPG is a JPEG').toBe('jpeg')
  await downloadAs(acde, editor, 'png', png)
  expect(kindOf(png)).toBe('png')
  expect(await editor.evaluate('window.__picked'), 'the names proposed are images').toEqual([ZH_RUN ? '新文档.jpg' : 'New document.jpg', ZH_RUN ? '新文档.png' : 'New document.png'])

  // A second page: an image a page, in one archive.
  await pressKeys(editor, 'ctrl+end ctrl+enter')
  await editor.keyboard.insertText('second page')
  await pressKeys(editor, 'ctrl+s')
  await expect.poll(() => editor.evaluate('Asc.editor.getCountPages()'), { timeout: 15_000 }).toBe(2)
  const zip = `${home}/两页.jpg`
  await downloadAs(acde, editor, 'jpg', zip)
  expect(kindOf(zip)).toBe('zip')
  const entries = [...zipFiles(new Uint8Array(readFileSync(zip))).keys()]
  // Which page's image is entered first in the archive is not fixed (it is the second one first, now and
  // then, on the Linux runtime of CI); the names are.
  expect([...entries].sort()).toEqual(['image1.jpg', 'image2.jpg'])
  expect(await editor.evaluate('window.__picked').then((names: string[]) => names[names.length - 1]), 'an archive is named as one').toBe(ZH_RUN ? '新文档.zip' : 'New document.zip')
  // The file is there a moment before the window says so: waited for, not read at once.
  await expect.poll(() => editor.evaluate(MESSAGE), { timeout: 15_000 }).toContain(ZH_RUN ? '（2 张图片）' : '(2 images)')

  const html = `${home}/网页.html`
  await downloadAs(acde, editor, 'html', html)
  expect(readFileSync(html, 'utf8')).toContain(ZH_RUN ? '导出为图片和网页' : 'Exported as images and as a page')
}, { timeout: 280_000 })

test('演示“下载为”的图片：一张幻灯片得到图片本身，三张得到压缩包；视频和动画说明不支持，不再是点了没有反应', async ({ acde, home }) => {
  const list = await openList(acde)
  const editor = await createAndOpen(acde, list, '#new-pptx', NEW_SLIDES)
  await clickAt(editor, 640, 730)
  await editor.evaluate(WATCH)
  const jpg = `${home}/一张.jpg`
  await downloadAs(acde, editor, 'jpg', jpg)
  expect(kindOf(jpg), 'one slide asked for as JPG is a JPEG').toBe('jpeg')
  expect(await editor.evaluate('window.__picked')).toEqual([ZH_RUN ? '新演示文稿.jpg' : 'New presentation.jpg'])
  const png = `${home}/一张.png`
  await downloadAs(acde, editor, 'png', png)
  expect(kindOf(png)).toBe('png')

  // Two more slides from the toolbar's own button.
  await editor.focus()
  await clickAt(editor, 640, 730)
  for (let i = 0; i < 2; i++) {
    await clickElement(editor, toolbarIconButton('btn-addslide'))
    await pause(1500)
  }
  await expect.poll(() => editor.evaluate('Asc.editor.getCountPages()'), { timeout: 20_000 }).toBe(3)
  const zip = `${home}/三张.png`
  await downloadAs(acde, editor, 'png', zip)
  const entries = [...zipFiles(new Uint8Array(readFileSync(zip))).keys()]
  // The document service makes the slides' images side by side, and which is entered first in the
  // archive is not fixed (on the CI's Linux runtime: the second, the third, then the first). The names are.
  expect([...entries].sort(), 'an image a slide').toEqual(['image1.png', 'image2.png', 'image3.png'])
  // The file is there a moment before the window says so: waited for, not read at once.
  await expect.poll(() => editor.evaluate(MESSAGE), { timeout: 15_000 }).toContain(ZH_RUN ? '（3 张图片）' : '(3 images)')

  for (const format of ['video', 'animation']) {
    await clickElement(editor, "document.getElementById('file')")
    await clickElement(editor, fileItem('下载为', 'Download As'))
    await clickElement(editor, `[...document.querySelectorAll('#panel-saveas .format-item')].find((tile) => tile.querySelector('.svg-format-${format}'))`)
    await expect.poll(() => editor.evaluate(WARNING), { timeout: 15_000 }).toContain(ZH_RUN ? '当前浏览器不支持此导出格式' : 'not supported by your browser')
    await pressKeys(editor, 'escape')
    await expect.poll(() => editor.evaluate(WARNING), { timeout: 10_000 }).toBe('')
  }
}, { timeout: 280_000 })

test('表格“下载为”的图片：一张工作表得到 JPG 和 PNG 本身', async ({ acde, home }) => {
  const list = await openList(acde)
  const editor = await createAndOpen(acde, list, '#new-xlsx', NEW_SHEET)
  await clickAt(editor, 640, 300)
  await editor.keyboard.insertText('9')
  await pressKeys(editor, 'enter')
  await editor.evaluate(WATCH)
  const jpg = `${home}/表格.jpg`
  await downloadAs(acde, editor, 'jpg', jpg)
  expect(kindOf(jpg), 'a sheet asked for as JPG is a JPEG').toBe('jpeg')
  const png = `${home}/表格.png`
  await downloadAs(acde, editor, 'png', png)
  expect(kindOf(png)).toBe('png')
  expect(await editor.evaluate('window.__picked')).toEqual([ZH_RUN ? '新表格.jpg' : 'New spreadsheet.jpg', ZH_RUN ? '新表格.png' : 'New spreadsheet.png'])
}, { timeout: 280_000 })
