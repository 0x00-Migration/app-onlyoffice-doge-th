// Core feature 1: a document with text, a heading, bold text, a 3×3 table and a local image survives
// save, close and reopen. The table and the picture are inserted through the editor's real menus.
import { readFileSync, writeFileSync } from 'node:fs'
import { expect, test, Png } from 'acdev/test'
import { zipFiles } from '../src/backend/ooxml.ts'
import {
  clickAt,
  clickElement,
  createAndOpen,
  documentId,
  openExisting,
  openList,
  pause,
  pressKeys,
  saveAndClose,
  toolbarIconButton,
  savedFile,
  selectedText,
} from './helpers.ts'

test('a document with heading, bold text, a 3×3 table and a local image survives save and reopen', async ({ acde, home }) => {
  const list = await openList(acde)
  const editor = await createAndOpen(acde, list, '#new-docx', '新文档.docx')
  const id = await documentId(list, '新文档.docx')

  await clickAt(editor, 640, 300)
  await editor.keyboard.type('标题文字')
  await pressKeys(editor, 'home shift+end')
  await editor.evaluate("Asc.editor.put_Style('Heading 1'); 'styled'")
  await pressKeys(editor, 'end enter')
  await editor.keyboard.type('普通文字')
  await pressKeys(editor, 'enter')
  await editor.keyboard.type('加粗')
  await pressKeys(editor, 'ctrl+shift+left ctrl+b end enter')

  await clickElement(editor, "document.getElementById('ins')")
  await clickElement(editor, "document.querySelector('#tlbtn-inserttable button')")
  await clickElement(editor, "[...document.querySelectorAll('.menu-item')].filter((e) => e.getBoundingClientRect().width > 0).find((e) => ['插入自定义表格', 'Insert custom table'].includes(e.textContent.trim()))")
  await pause(600)
  const inputs = editor.locator('#window-insert-table input')
  await inputs.nth(0).fill('3')
  await inputs.nth(1).fill('3')
  await clickElement(editor, "document.querySelector('#window-insert-table .footer button[result=ok]')")
  await pause(500)
  expect(await editor.evaluate('Asc.editor.asc_IsTable()')).toBe(true)

  let picture = { width: 96, height: 64, data: new Uint8Array(96 * 64 * 4) }
  picture = Png.fill(picture, 0, 0, 96, 64, [30, 90, 200, 255])
  picture = Png.fill(picture, 24, 8, 48, 48, [220, 40, 40, 255])
  const pictureFile = `${home}/插图.png`
  writeFileSync(pictureFile, Png.encode(picture))
  await acde.chooseFiles([pictureFile])
  await clickElement(editor, "document.getElementById('ins')")
  await clickElement(editor, toolbarIconButton('btn-insertimage'))
  await clickElement(editor, "[...document.querySelectorAll('.menu-item')].filter((e) => e.getBoundingClientRect().width > 0).find((e) => /来自文件|from file/i.test(e.textContent))")
  await pause(1500)

  await saveAndClose(editor)
  const files = zipFiles(new Uint8Array(readFileSync(savedFile(home, id, 'docx'))))!
  const xml = files.get('word/document.xml')!.toString('utf8')
  expect(xml).toContain('标题文字')
  expect(xml).toContain('普通文字')
  expect(xml).toContain('加粗')
  const headingId = /<w:pStyle[^>]+w:val="([^"]+)"/.exec(xml)?.[1]
  expect(headingId).toBeTruthy()
  const styles = files.get('word/styles.xml')!.toString('utf8')
  const headingStyle = new RegExp(`<w:style[^>]+w:styleId="${headingId}"[\\s\\S]*?</w:style>`).exec(styles)?.[0] || ''
  expect(headingStyle).toMatch(/<w:name[^>]+w:val="heading 1"/i)
  expect(xml).toMatch(/<w:b\/?\s*>|<w:b\s/)
  expect((xml.match(/<w:tc>/g) || []).length).toBe(9)
  expect([...files.keys()].filter((name) => name.startsWith('word/media/')).length).toBeGreaterThan(0)

  const reopened = await openExisting(acde, list, '新文档.docx')
  await reopened.focus()
  await clickAt(reopened, 640, 300)
  await pressKeys(reopened, 'ctrl+a')
  expect(await selectedText(reopened)).toContain('标题文字')
  expect(await selectedText(reopened)).toContain('普通文字')
  expect(await selectedText(reopened)).toContain('加粗')
}, { timeout: 300_000 })
