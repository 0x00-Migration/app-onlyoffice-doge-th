// On a system in Chinese a new document is made from the package's Chinese template. Its typeface
// (等线) is not among the package's fonts, so the editor and the converter both substitute one: what the
// user types must come out in the document's file and in the PDF the editor makes of it.
import { readFileSync } from 'node:fs'
import { expect, test } from 'acdev/test'
import { zipFiles } from '../src/backend/ooxml.ts'
import { clickAt, createAndOpen, documentId, downloadAs, openList, pdfText, pressKeys, savedFile } from './helpers.ts'

// It runs where LANG says Chinese (LANG=zh_CN.UTF-8 acdev test ...), which is also where the backend
// looks for the Chinese template, and is skipped elsewhere.
const zhTest = /^zh/i.test(process.env.LANG || '') ? test : test.skip
const TEXT = '中文模板里的文字和数字 365'

zhTest('a document from the Chinese template keeps its text in its file and in a PDF', async ({ acde, home }) => {
  const list = await openList(acde)
  const editor = await createAndOpen(acde, list, '#new-docx', '新文档.docx')
  const id = await documentId(list, '新文档.docx')
  await clickAt(editor, 640, 320)
  await editor.keyboard.insertText(TEXT)
  // The document's file is written when the document is saved: save first. The editor's Download as PDF
  // converts what the document service has in memory, which is not a save of the docx.
  await pressKeys(editor, 'ctrl+s')
  await expect
    .poll(
      () => {
        try {
          const xml = zipFiles(new Uint8Array(readFileSync(savedFile(home, id, 'docx'))))!.get('word/document.xml')!.toString('utf8')
          return [...xml.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map((run) => run[1]).join('').includes(TEXT)
        } catch {
          return false
        }
      },
      { timeout: 60_000 },
    )
    .toBe(true)

  // The editor's own File > Download as > PDF: the converter reads what the editor has saved.
  const output = `${home}/中文模板导出.pdf`
  await downloadAs(acde, editor, 'pdf', output)
  expect(pdfText(output)).toContain(TEXT)

  // And the file the editor saved is the Chinese document: its language and its text. (The editor keeps
  // Chinese and Latin characters in runs of their own, so the text is read run by run.)
  const files = zipFiles(new Uint8Array(readFileSync(savedFile(home, id, 'docx'))))!
  const runs = files.get('word/document.xml')!.toString('utf8')
  expect([...runs.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map((run) => run[1]).join('')).toContain(TEXT)
  expect(files.get('word/styles.xml')!.toString('utf8')).toContain('<w:lang w:val="zh-CN"')
}, { timeout: 300_000 })
