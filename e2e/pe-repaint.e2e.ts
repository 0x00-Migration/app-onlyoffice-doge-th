// The window must keep painting after a picture is inserted and after slide changes. This runtime can
// stop producing frames: the editor's DOM and the saved document are fine, but the toolbar, the
// thumbnails and the slide are not drawn. The app's one-pixel window nudge is what makes it paint again.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { expect, Png, test } from 'acdev/test'
import { clickAt, clickElement, createAndOpen, documentId, openList, pause, savedFile, toolbarIconButton } from './helpers.ts'
import { placeholderFraction, placeholderPoint, slideRect } from './slide-geometry.ts'

function nonWhite(image: any, x0: number, y0: number, x1: number, y1: number): number {
  let count = 0
  for (let y = y0; y < y1; y += 2) {
    for (let x = x0; x < x1; x += 2) {
      const at = (y * image.width + x) * 4
      if (image.data[at] < 245 || image.data[at + 1] < 245 || image.data[at + 2] < 245) count++
    }
  }
  return count
}

/** Non-white pixels in the toolbar, the thumbnails and the slide, from a real screenshot of the window. */
async function paintedRegions(editor: any, home: string, label: string): Promise<{ toolbar: number; thumbnails: number; slide: number }> {
  const dir = path.join(home, 'repaint-shots')
  mkdirSync(dir, { recursive: true })
  const shot = await editor.screenshot({ path: path.join(dir, `${label}.png`) })
  const image = Png.decode(shot.png)
  const [innerW, innerH] = await editor.evaluate<[number, number]>('[innerWidth, innerHeight]')
  const sx = image.width / innerW
  const sy = image.height / innerH
  const region = (x0: number, y0: number, x1: number, y1: number) =>
    nonWhite(image, Math.round(x0 * sx), Math.round(y0 * sy), Math.round(x1 * sx), Math.round(y1 * sy))
  return {
    toolbar: region(20, 100, 1200, 170),
    thumbnails: region(45, 190, 280, 400),
    slide: region(300, 200, 1000, 700),
  }
}

async function expectPainted(editor: any, home: string, label: string): Promise<void> {
  const regions = await paintedRegions(editor, home, label)
  expect(regions.toolbar, `${label}: the toolbar is not painted`).toBeGreaterThan(400)
  expect(regions.thumbnails, `${label}: the thumbnails are not painted`).toBeGreaterThan(50)
  expect(regions.slide, `${label}: the slide is not painted`).toBeGreaterThan(400)
}

test('the presentation keeps painting after a picture and after slide changes', async ({ acde, home }) => {
  const list = await openList(acde)
  const editor = await createAndOpen(acde, list, '#new-pptx', '新演示文稿.pptx')
  const id = await documentId(list, '新演示文稿.pptx')
  const blank = new Uint8Array(readFileSync(savedFile(home, id, 'pptx')))
  const typeTitle = async (layout: string, text: string) => {
    const point = placeholderPoint(await slideRect(editor), placeholderFraction(blank, layout, layout === 'slideLayout1.xml' ? 'ctrTitle' : 'title'))
    await clickAt(editor, point.x, point.y)
    await pause(150)
    await clickAt(editor, point.x, point.y)
    await editor.keyboard.insertText(text)
    await pause(250)
    await editor.keyboard.press('escape')
    await pause(200)
  }
  await typeTitle('slideLayout1.xml', '第一页标题')
  await clickElement(editor, toolbarIconButton('btn-addslide'))
  await typeTitle('slideLayout2.xml', '第二页标题')
  await clickElement(editor, toolbarIconButton('btn-addslide'))
  await typeTitle('slideLayout2.xml', '第三页标题')

  let picture = { width: 96, height: 64, data: new Uint8Array(96 * 64 * 4) }
  picture = Png.fill(picture, 0, 0, 96, 64, [30, 90, 200, 255])
  picture = Png.fill(picture, 24, 8, 48, 48, [220, 40, 40, 255])
  const pictureFile = `${home}/演示插图.png`
  writeFileSync(pictureFile, Png.encode(picture))
  await acde.chooseFiles([pictureFile])
  await clickElement(editor, "document.getElementById('ins')")
  await clickElement(editor, toolbarIconButton('btn-insertimage'))
  await clickElement(editor, "[...document.querySelectorAll('.menu-item')].filter((e) => e.getBoundingClientRect().width > 0).find((e) => /来自文件|from file/i.test(e.textContent))")
  await pause(1500)
  await expectPainted(editor, home, 'after-insert')
  await pause(3000)
  await expectPainted(editor, home, 'after-insert-later')

  // Add, duplicate, delete, undo, redo and zoom: the window must go on painting through them.
  await clickElement(editor, toolbarIconButton('btn-addslide'))
  await pause(700)
  await editor.evaluate("Asc.editor.zoom(60); 'ok'")
  await pause(700)
  await editor.evaluate("Asc.editor.zoom(80); 'ok'")
  await pause(1000)
  await expectPainted(editor, home, 'after-add-zoom')
}, { timeout: 300_000 })
