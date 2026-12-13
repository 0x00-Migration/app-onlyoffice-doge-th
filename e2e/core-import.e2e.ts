// Core feature 4: import a docx and an xlsx from the computer, edit them, and download both their own
// format and a PDF through the editor's own menu. The downloaded files are checked outside the app.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, test } from 'acdev/test'
import { zipFiles } from '../src/backend/ooxml.ts'
import { clickAt, documentId, downloadAs, editorReady, goToCell, openList, openingClick, pause, pdfText, pressKeys, saveAndClose } from './helpers.ts'

async function importAndOpen(acde: any, list: any, file: string) {
  const before = new Set((await acde.windows()).map((window: any) => window.id))
  await acde.chooseFiles([file])
  // This click opens the imported document's window (openingClick); the loop below finds it.
  await openingClick(list, '#import')
  for (let i = 0; i < 120; i++) {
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

test('an imported document can be edited and downloaded as docx and PDF', async ({ acde, home }) => {
  const list = await openList(acde)
  const editor = await importAndOpen(acde, list, path.resolve('tools/fixtures/import/导入验证.docx'))
  const id = await documentId(list, '导入验证.docx')
  await clickAt(editor, 640, 300)
  await pressKeys(editor, 'ctrl+end')
  await editor.keyboard.insertText('已在导入文档中编辑')
  await pressKeys(editor, 'ctrl+s')
  await pause(800)

  const docx = `${home}/导入后.docx`
  const pdf = `${home}/导入后.pdf`
  await downloadAs(acde, editor, 'docx', docx)
  await downloadAs(acde, editor, 'pdf', pdf)
  const files = zipFiles(new Uint8Array(readFileSync(docx)))!
  expect(files.get('word/document.xml')!.toString('utf8')).toContain('已在导入文档中编辑')
  expect(pdfText(pdf)).toContain('已在导入文档中编辑')
  expect(pdfText(pdf)).toContain('迁移验证文档')
  await saveAndClose(editor)
}, { timeout: 300_000 })

test('an imported spreadsheet can be edited and downloaded as xlsx and PDF', async ({ acde, home }) => {
  const list = await openList(acde)
  const editor = await importAndOpen(acde, list, path.resolve('tools/fixtures/import/公式验证.xlsx'))
  const id = await documentId(list, '公式验证.xlsx')
  await goToCell(editor, 'B1')
  await pressKeys(editor, '4 0 enter')
  await pressKeys(editor, 'ctrl+s')
  await pause(800)

  const xlsx = `${home}/公式后.xlsx`
  const pdf = `${home}/公式后.pdf`
  await downloadAs(acde, editor, 'xlsx', xlsx)
  await downloadAs(acde, editor, 'pdf', pdf)
  const files = zipFiles(new Uint8Array(readFileSync(xlsx)))!
  const sheet = files.get('xl/worksheets/sheet1.xml')!.toString('utf8')
  expect(sheet).toMatch(/<c[^>]+r="B1"[^>]*>\s*<v>40<\/v>/)
  expect(sheet).toContain('SUM(B1:B3)')
  expect(sheet).toContain('AVERAGE(B1:B3)')
  const text = pdfText(pdf)
  expect(text).toContain('90')
  expect(text).toContain('30')
  await saveAndClose(editor)
}, { timeout: 300_000 })
