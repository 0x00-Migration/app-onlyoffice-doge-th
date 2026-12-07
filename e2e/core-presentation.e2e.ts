// Core feature 3: three slides (a title, text and a picture), save, reopen and play from the start.
import { readFileSync, writeFileSync } from 'node:fs'
import { expect, Png, test } from 'acdev/test'
import { zipFiles } from '../src/backend/ooxml.ts'
import { clickAt, clickElement, createAndOpen, documentId, openExisting, openList, pause, pressKeys, saveAndClose, savedFile, toolbarIconButton } from './helpers.ts'

test('a three-slide presentation reopens and plays from the beginning', async ({ acde, home }) => {
  const list = await openList(acde)
  const editor = await createAndOpen(acde, list, '#new-pptx', '新演示文稿.pptx')
  const id = await documentId(list, '新演示文稿.pptx')
  const viewer = await editor.evaluate<{ x: number; y: number; width: number; height: number }>(
    "(() => { const r = document.getElementById('id_viewer').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height } })()",
  )

  // The title placeholder of the first slide.
  const titlePoint = { x: viewer.x + viewer.width / 2, y: viewer.y + viewer.height * 0.62 }
  await clickAt(editor, titlePoint.x, titlePoint.y)
  await pause(150)
  await clickAt(editor, titlePoint.x, titlePoint.y)
  await editor.keyboard.insertText('演示标题')
  await pause(250)
  const subtitlePoint = { x: viewer.x + viewer.width / 2, y: viewer.y + viewer.height * 0.74 }
  await clickAt(editor, subtitlePoint.x, subtitlePoint.y)
  await pause(150)
  await clickAt(editor, subtitlePoint.x, subtitlePoint.y)
  await editor.keyboard.insertText('第一页的副标题')
  await pause(250)

  // A second slide with a paragraph in its title placeholder.
  await clickElement(editor, toolbarIconButton('btn-addslide'))
  await pause(350)
  const secondTitle = { x: viewer.x + viewer.width / 2, y: viewer.y + viewer.height * 0.2 }
  await clickAt(editor, secondTitle.x, secondTitle.y)
  await pause(150)
  await clickAt(editor, secondTitle.x, secondTitle.y)
  await editor.keyboard.insertText('第二页的正文')
  await pause(250)

  // A third slide with a local picture, inserted through the toolbar and the system file picker.
  await clickElement(editor, toolbarIconButton('btn-addslide'))
  await pause(350)
  let picture = { width: 96, height: 64, data: new Uint8Array(96 * 64 * 4) }
  picture = Png.fill(picture, 0, 0, 96, 64, [30, 90, 200, 255])
  picture = Png.fill(picture, 24, 8, 48, 48, [220, 40, 40, 255])
  const pictureFile = `${home}/演示插图.png`
  writeFileSync(pictureFile, Png.encode(picture))
  await acde.chooseFiles([pictureFile])
  await clickElement(editor, "document.getElementById('ins')")
  await clickElement(editor, toolbarIconButton('btn-insertimage'))
  await clickElement(editor, "[...document.querySelectorAll('.menu-item')].filter((e) => e.getBoundingClientRect().width > 0).find((e) => /来自文件|from file/i.test(e.textContent))")
  await pause(1200)

  await saveAndClose(editor)
  const files = zipFiles(new Uint8Array(readFileSync(savedFile(home, id, 'pptx'))))!
  const slideNames = [...files.keys()].filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
  expect(slideNames.length).toBe(3)
  expect(files.get('ppt/slides/slide1.xml')!.toString('utf8')).toContain('演示标题')
  expect(files.get('ppt/slides/slide1.xml')!.toString('utf8')).toContain('第一页的副标题')
  expect(files.get('ppt/slides/slide2.xml')!.toString('utf8')).toContain('第二页的正文')
  expect([...files.keys()].filter((name) => name.startsWith('ppt/media/')).length).toBeGreaterThan(0)

  const reopened = await openExisting(acde, list, '新演示文稿.pptx')
  await reopened.getByRole('button', { name: /从头开始放映|Start slideshow from beginning/ }).click()
  await expect.poll(async () => (await reopened.info()).state, { timeout: 20_000 }).toBe('fullscreen')
  await expect.poll(() => reopened.snapshot(), { timeout: 10_000 }).toMatch(/第1张，共3张|Slide 1 of 3/i)
  await pressKeys(reopened, 'right')
  await expect.poll(() => reopened.snapshot(), { timeout: 10_000 }).toMatch(/第2张，共3张|Slide 2 of 3/i)
  await pressKeys(reopened, 'right')
  await expect.poll(() => reopened.snapshot(), { timeout: 10_000 }).toMatch(/第3张，共3张|Slide 3 of 3/i)
  await pressKeys(reopened, 'left')
  await expect.poll(() => reopened.snapshot(), { timeout: 10_000 }).toMatch(/第2张，共3张|Slide 2 of 3/i)
  await reopened.keyboard.press('escape')
  await expect.poll(async () => (await reopened.info()).state, { timeout: 20_000 }).toBe('normal')
}, { timeout: 300_000 })
