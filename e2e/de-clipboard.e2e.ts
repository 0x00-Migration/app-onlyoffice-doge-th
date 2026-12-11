// Copy, cut and paste in the document editor with real key chords and through the context menu. The
// engine rides on the page's own copy and paste events (document.execCommand), which this runtime
// does not perform: the chords were dead (an empty system clipboard, Ctrl+V landing nothing) and the
// context menu's entries brought up upstream's warning dialog. The bridge in boot.js takes over the
// engine's Copy, Cut and Paste: the engine's own buffer serves a paste inside the editor, and the
// selected text is carried across the system clipboard.
import { readFileSync } from 'node:fs'
import { expect, test } from 'acdev/test'
import { zipFiles } from '../src/backend/ooxml.ts'
import { clickAt, caret, clickElement, createAndOpen, documentId, openList, pause, pressKeys, savedFile, selectedText } from './helpers.ts'

const clipText = (editor: any) =>
  editor.evaluate(`(async () => { try { return await navigator.clipboard.readText() } catch (e) { return 'ERR:' + (e && e.name) } })()`)
const allText = async (editor: any) => {
  await pressKeys(editor, 'ctrl+a')
  await pause(200)
  return selectedText(editor)
}
const count = (text: string, word: string) => (text.split(word).length - 1)

test('document chords and context menu copy, cut and paste text and tables, and reach the saved file', async ({ acde, home }) => {
  const list = await openList(acde)
  const editor = await createAndOpen(acde, list, '#new-docx', '新文档.docx')
  const id = await documentId(list, '新文档.docx')
  await clickAt(editor, 640, 300)
  await editor.keyboard.insertText('复制这个词 结尾词')
  await pressKeys(editor, 'enter')
  await editor.keyboard.insertText('第二段落词组')
  await pause(300)

  // copy the first five characters of the first paragraph (复制这个词)
  await pressKeys(editor, 'ctrl+home')
  await pause(200)
  await pressKeys(editor, 'shift+right shift+right shift+right shift+right shift+right')
  await pause(200)
  expect(await selectedText(editor)).toBe('复制这个词')
  await pressKeys(editor, 'ctrl+c')
  await pause(500)
  expect(await clipText(editor)).toBe('复制这个词')

  // paste twice at the end of the same paragraph
  await pressKeys(editor, 'end')
  await pressKeys(editor, 'ctrl+v')
  await pause(400)
  await pressKeys(editor, 'ctrl+v')
  await pause(400)
  let text = await allText(editor)
  expect(count(text, '复制这个词')).toBe(3)

  // undo removes exactly one paste
  await pressKeys(editor, 'ctrl+z')
  await pause(400)
  text = await allText(editor)
  expect(count(text, '复制这个词')).toBe(2)

  // paste into the other paragraph
  await pressKeys(editor, 'down end')
  await pressKeys(editor, 'ctrl+v')
  await pause(400)
  text = await allText(editor)
  expect(count(text, '复制这个词')).toBe(3)

  // cut 复制这个词 out of the second paragraph and paste it at the start of the first
  await pressKeys(editor, 'end shift+left shift+left shift+left shift+left shift+left')
  await pause(200)
  expect(await selectedText(editor)).toBe('复制这个词')
  await pressKeys(editor, 'ctrl+x')
  await pause(500)
  expect(await clipText(editor)).toBe('复制这个词')
  text = await allText(editor)
  expect(count(text, '复制这个词')).toBe(2)
  await pressKeys(editor, 'ctrl+home')
  await pressKeys(editor, 'ctrl+v')
  await pause(400)
  text = await allText(editor)
  expect(count(text, '复制这个词')).toBe(3)
  expect(text.startsWith('复制这个词复制这个词')).toBe(true)

  // copy a whole line, paragraph break included, and paste it in the last paragraph
  await pressKeys(editor, 'ctrl+home shift+down')
  await pause(200)
  const lineSel = await selectedText(editor)
  expect(lineSel.includes('复制这个词')).toBe(true)
  await pressKeys(editor, 'ctrl+c')
  await pause(500)
  await pressKeys(editor, 'down down end')
  await pause(300)
  await pressKeys(editor, 'ctrl+v')
  await pause(500)
  text = await allText(editor)
  expect(count(text, '复制这个词')).toBe(6)
  expect(text).toContain('第二段落词组复制这个词复制这个词 结尾词复制这个词\r\n')

  // a table cell's text copies into another cell
  await pressKeys(editor, 'ctrl+end enter')
  await clickElement(editor, "document.getElementById('ins')")
  await clickElement(editor, "document.querySelector('#tlbtn-inserttable button')")
  await clickElement(editor, "[...document.querySelectorAll('.menu-item')].filter((e) => e.getBoundingClientRect().width > 0).find((e) => ['插入自定义表格', 'Insert custom table'].includes(e.textContent.trim()))")
  await pause(800)
  const inputs = editor.locator('#window-insert-table input')
  await inputs.nth(0).fill('2')
  await inputs.nth(1).fill('2')
  await clickElement(editor, "document.querySelector('#window-insert-table .footer button[result=ok]')")
  await pause(600)
  expect(await editor.evaluate('Asc.editor.asc_IsTable()')).toBe(true)
  await editor.keyboard.insertText('表格词')
  await pause(300)
  await pressKeys(editor, 'shift+left shift+left shift+left')
  expect((await selectedText(editor)).trim()).toBe('表格词')
  await pressKeys(editor, 'ctrl+c')
  await pause(500)
  await pressKeys(editor, 'down')
  await pause(300)
  await pressKeys(editor, 'ctrl+v')
  await pause(500)
  text = await allText(editor)
  expect(count(text, '表格词')).toBe(2)

  // the context menu's 复制 and 粘贴 do the same as the chords
  await pressKeys(editor, 'up')
  await pause(300)
  await pressKeys(editor, 'shift+left shift+left shift+left')
  const where = await caret(editor)
  await editor.mouse.move(where.x, where.y)
  await pause(80)
  await editor.mouse.down({ button: 'right' })
  await pause(100)
  await editor.mouse.up({ button: 'right' })
  await pause(700)
  const menuItem = (pattern: string) =>
    `(() => { const ms = [...document.querySelectorAll('.dropdown-menu')].filter((e) => e.getBoundingClientRect().width > 0); const m = ms[ms.length - 1]; if (!m) return null; return [...m.querySelectorAll('.menu-item')].find((i) => new RegExp(${JSON.stringify(pattern)}).test(i.textContent.trim()) && i.getBoundingClientRect().height > 0) || null })()`
  expect(await editor.evaluate(`Boolean(${menuItem('^(复制|Copy)$')})`), 'context menu has 复制').toBe(true)
  await clickElement(editor, menuItem('^(复制|Copy)$'))
  await pause(500)
  expect((await clipText(editor)).trim()).toBe('表格词')
  // paste through the context menu one cell over
  await pressKeys(editor, 'down')
  await pause(300)
  const where2 = await caret(editor)
  await editor.mouse.move(where2.x, where2.y)
  await pause(80)
  await editor.mouse.down({ button: 'right' })
  await pause(100)
  await editor.mouse.up({ button: 'right' })
  await pause(700)
  expect(await editor.evaluate(`Boolean(${menuItem('^(粘贴|Paste)$')})`), 'context menu has 粘贴').toBe(true)
  await clickElement(editor, menuItem('^(粘贴|Paste)$'))
  await pause(600)
  text = await allText(editor)
  expect(count(text, '表格词')).toBe(3)

  // the pasted text reaches the saved file
  await pressKeys(editor, 'ctrl+s')
  const savedXml = () => {
    try {
      return zipFiles(new Uint8Array(readFileSync(savedFile(home, id, 'docx'))))!.get('word/document.xml')!.toString('utf8')
    } catch {
      return ''
    }
  }
  await expect.poll(savedXml, { timeout: 30_000 }).toContain('表格词')
  const xml = savedXml()
  expect(xml).toContain('复制这个词')
  expect(xml).toContain('表格词')
  expect(xml).toContain('词组')
}, { timeout: 300_000 })
