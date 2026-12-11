// Copy, cut and paste in the presentation editor with real key chords, across placeholders. The
// engine rides on the page's own copy and paste events (document.execCommand), which this runtime does
// not perform: the system clipboard stayed empty and Ctrl+V landed nothing. The bridge in boot.js
// takes over the engine's Copy, Cut and Paste and carries the text across the system clipboard.
// Duplicate keeps working through the engine's own slide buffer, which the bridge does not touch.
import { readFileSync } from 'node:fs'
import { expect, test } from 'acdev/test'
import { zipFiles } from '../src/backend/ooxml.ts'
import { clickAt, clickElement, createAndOpen, documentId, openList, pause, pressKeys, savedFile, selectedText } from './helpers.ts'
import { placeholderFraction, placeholderPoint, slideRect } from './slide-geometry.ts'

const clipText = (editor: any) =>
  editor.evaluate(`(async () => { try { return await navigator.clipboard.readText() } catch (e) { return 'ERR:' + (e && e.name) } })()`)

test('presentation chords ctrl+c, ctrl+v and ctrl+x move text between placeholders and reach the saved file', async ({ acde, home }) => {
  const list = await openList(acde)
  const editor = await createAndOpen(acde, list, '#new-pptx', '新演示文稿.pptx')
  const id = await documentId(list, '新演示文稿.pptx')
  const blank = new Uint8Array(readFileSync(savedFile(home, id, 'pptx')))
  const rect = await slideRect(editor)
  const titlePoint = placeholderPoint(rect, placeholderFraction(blank, 'slideLayout1.xml', 'ctrTitle'))
  const bodyFrac = placeholderFraction(blank, 'slideLayout1.xml', 'subTitle') || placeholderFraction(blank, 'slideLayout1.xml', 'body')
  const bodyPoint = placeholderPoint(rect, bodyFrac)
  const slideText = async () => {
    await editor.evaluate('Asc.editor.asc_EditSelectAll ? Asc.editor.asc_EditSelectAll() : 0')
    await pause(300)
    return selectedText(editor)
  }

  // The placeholder's line, read the way a user reaches it: the caret is put in the placeholder by a
  // click and a key, the line is selected from its end back to its start.
  const bodyLine = async () => {
    await clickAt(editor, bodyPoint.x, bodyPoint.y)
    await pause(150)
    await clickAt(editor, bodyPoint.x, bodyPoint.y)
    await pause(300)
    await pressKeys(editor, 'end')
    await pause(200)
  }
  const lineSelected = async () => {
    await pressKeys(editor, 'shift+home')
    await pause(150)
    return selectedText(editor)
  }

  // the title is typed and copied as a whole line
  await clickAt(editor, titlePoint.x, titlePoint.y)
  await pause(150)
  await clickAt(editor, titlePoint.x, titlePoint.y)
  await pause(300)
  await editor.keyboard.insertText('标题复制词')
  await pause(300)
  await pressKeys(editor, 'end shift+home')
  await pause(150)
  expect(await selectedText(editor)).toBe('标题复制词')
  await pressKeys(editor, 'ctrl+c')
  await pause(500)
  expect(await clipText(editor)).toBe('标题复制词')

  // pasted into the other placeholder, it is that placeholder's line
  await bodyLine()
  await pressKeys(editor, 'ctrl+v')
  await pause(500)
  expect(await lineSelected()).toBe('标题复制词')

  // cut out of it again: the word is on the system clipboard and the placeholder is empty
  await pressKeys(editor, 'ctrl+x')
  await pause(500)
  expect(await clipText(editor)).toBe('标题复制词')
  await pressKeys(editor, 'end')
  expect(await lineSelected()).toBe('')

  // and pasted back, twice in a row
  await pressKeys(editor, 'ctrl+v')
  await pause(500)
  await pressKeys(editor, 'ctrl+v')
  await pause(500)
  expect(await lineSelected()).toBe('标题复制词标题复制词')

  // duplicate (the engine's own slide buffer, untouched by the bridge) still works
  await clickElement(editor, "document.getElementById('id_panel_thumbnails') || document.getElementById('id-thumbnail-panel')")
  await pause(300)
  await editor.evaluate('(() => { Asc.editor.DublicateSlide(); return "dup" })()')
  await pause(1000)
  const pages = await editor.evaluate('Asc.editor.getCountPages ? Asc.editor.getCountPages() : 0')
  expect(pages).toBe(2)

  // the pasted text reaches the saved file
  await pressKeys(editor, 'ctrl+s')
  await expect.poll(() => {
    try {
      return zipFiles(new Uint8Array(readFileSync(savedFile(home, id, 'pptx'))))!.get('ppt/slides/slide1.xml')?.toString('utf8') ?? ''
    } catch {
      return ''
    }
  }, { timeout: 30_000 }).toContain('标题复制词')
}, { timeout: 300_000 })
