// The import of every kind of file the list takes, with the encodings a Chinese machine produces:
// a Windows "ANSI" (GB18030) txt and csv, a UTF-8 file with a BOM, a semicolon csv, a file whose name
// has spaces, Chinese and an emoji, and an extension in upper case. The Chinese text must come out as
// Chinese in the editor, not 乱码, and without the editor asking about encodings.
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, test } from 'acdev/test'
import { zipFiles } from '../src/backend/ooxml.ts'
import { clickAt, documentId, editorReady, goToCell, openList, pause, pressKeys, readCell, savedFile } from './helpers.ts'

// The import opens an editor of its own once the file is in the store; the window with its document is
// what the wait is about (the list's status moves from importing to opening in the same breath).
async function importAndOpen(acde: any, list: any, file: string) {
  const before = new Set((await acde.windows()).map((window: any) => window.id))
  await acde.chooseFiles([file])
  await list.locator('#import').click()
  for (let i = 0; i < 240; i++) {
    const added = (await acde.windows()).find((window: any) => !before.has(window.id))
    if (added) {
      const editor = acde.window({ id: added.id })
      await editorReady(editor)
      return editor
    }
    await pause(250)
  }
  throw new Error(`the import did not open an editor for ${file}`)
}

test('a Windows GB18030 text file imports with its Chinese characters right', async ({ acde, home }) => {
  const list = await openList(acde)
  const editor = await importAndOpen(acde, list, path.resolve('tools/fixtures/import/会议纪要.txt'))
  // No encoding question: the import knew the file's encoding, so the editor opens it as a document.
  await expect(editor.locator('.asc-window')).toHaveCount(0)
  // The imported document was made an ordinary docx of: it edits and saves as one.
  await clickAt(editor, 640, 300)
  await pressKeys(editor, 'ctrl+end')
  await editor.keyboard.insertText('追加')
  // What the editor shows is the text, not 乱码, and what was typed is in it too.
  await pressKeys(editor, 'ctrl+a')
  await expect.poll(() => editor.evaluate<string>('Asc.editor.asc_GetSelectedText()'), { timeout: 30_000 }).toContain('这是从GBK编码的文本文件导入的内容')
  expect(await editor.evaluate<string>('Asc.editor.asc_GetSelectedText()')).toContain('追加')
  // The imported document was made an ordinary docx of: it saves as one, and what was typed is in the
  // file once the save has landed.
  await pressKeys(editor, 'ctrl+s')
  const id = await documentId(list, '会议纪要.txt')
  await expect.poll(() => {
    try {
      return zipFiles(new Uint8Array(readFileSync(savedFile(home, id, 'docx'))))!.get('word/document.xml')!.toString('utf8')
    } catch {
      return ''
    }
  }, { timeout: 30_000 }).toContain('追加')
  await editor.close()
}, { timeout: 420_000 })

test('a GB18030 csv with semicolons imports as a spreadsheet with the cells in place', async ({ acde }) => {
  const list = await openList(acde)
  const editor = await importAndOpen(acde, list, path.resolve('tools/fixtures/import/水果表.csv'))
  // No encoding or delimiter question: the import knew both.
  await expect(editor.locator('.asc-window')).toHaveCount(0)
  // A1 is the first header cell, read as Chinese; A2 and A3 are the names behind the semicolons, and
  // B2 is a number, so the delimiter split the rows and columns where it should.
  await expect.poll(() => readCell(editor), { timeout: 30_000 }).toBe('姓名')
  await goToCell(editor, 'A2')
  await expect.poll(() => readCell(editor), { timeout: 30_000 }).toBe('苹果')
  await goToCell(editor, 'A3')
  await expect.poll(() => readCell(editor), { timeout: 30_000 }).toBe('香蕉')
  await goToCell(editor, 'B2')
  await expect.poll(() => readCell(editor), { timeout: 30_000 }).toBe('3')
  await editor.close()
}, { timeout: 420_000 })

test('a UTF-8 file with a BOM and a comma csv import with their text right', async ({ acde }) => {
  const list = await openList(acde)
  const editor = await importAndOpen(acde, list, path.resolve('tools/fixtures/import/带BOM文本.txt'))
  await expect(editor.locator('.asc-window')).toHaveCount(0)
  await clickAt(editor, 640, 300)
  await pressKeys(editor, 'ctrl+a')
  await expect.poll(() => editor.evaluate<string>('Asc.editor.asc_GetSelectedText()'), { timeout: 30_000 }).toContain('带BOM的UTF-8文本')
  await editor.close()
  await pause(1000)

  const sheet = await importAndOpen(acde, list, path.resolve('tools/fixtures/import/文具表.csv'))
  await expect(sheet.locator('.asc-window')).toHaveCount(0)
  await expect.poll(() => readCell(sheet), { timeout: 30_000 }).toBe('名称')
  await goToCell(sheet, 'A2')
  await expect.poll(() => readCell(sheet), { timeout: 30_000 }).toBe('钢笔')
  await goToCell(sheet, 'B2')
  await expect.poll(() => readCell(sheet), { timeout: 30_000 }).toBe('12')
  await sheet.close()
}, { timeout: 420_000 })

test('a file whose name has spaces, Chinese and an emoji imports, and so does one with an upper-case extension', async ({ acde, home }) => {
  const list = await openList(acde)
  // The upper-case extension is written by the test itself: the whole path is worth driving once, from
  // a name whose extension is not lower case.
  const upper = `${home}/大小写.DOCX`
  const source = readFileSync(path.resolve('tools/fixtures/import/导入验证.docx'))
  await (await import('node:fs/promises')).writeFile(upper, source)
  const editor = await importAndOpen(acde, list, upper)
  await clickAt(editor, 640, 300)
  await pressKeys(editor, 'ctrl+a')
  await expect.poll(() => editor.evaluate<string>('Asc.editor.asc_GetSelectedText()'), { timeout: 30_000 }).toContain('迁移验证文档')
  await editor.close()
  await pause(1000)

  const emoji = await importAndOpen(acde, list, path.resolve('tools/fixtures/import/报告 文件 📊.docx'))
  await clickAt(emoji, 640, 300)
  await pressKeys(emoji, 'ctrl+a')
  await expect.poll(() => emoji.evaluate<string>('Asc.editor.asc_GetSelectedText()'), { timeout: 30_000 }).toContain('迁移验证文档')
  await emoji.close()
}, { timeout: 420_000 })

test('exporting an untouched import from the list gives the original bytes', async ({ acde, home }) => {
  const list = await openList(acde)
  const source = path.resolve('tools/fixtures/import/导入验证.docx')
  const original = readFileSync(source)
  const editor = await importAndOpen(acde, list, source)
  await editor.close()
  await pause(1000)
  const exported = `${home}/原样导出.docx`
  await acde.chooseSaveFile(exported)
  await list.locator('button[aria-label="导出到本机 导入验证.docx"]').click()
  await expect.poll(() => existsSync(exported), { timeout: 15_000 }).toBe(true)
  expect(readFileSync(exported).equals(original)).toBe(true)
}, { timeout: 420_000 })
