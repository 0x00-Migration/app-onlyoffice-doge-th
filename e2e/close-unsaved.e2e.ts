// Upstream Close and Back first ask about discarding edits. The app must save instead, even without Ctrl+S.
import { readFileSync } from 'node:fs'
import { expect, test } from 'acdev/test'
import { zipFiles } from '../src/backend/ooxml.ts'
import {
  clickAt,
  clickElement,
  createAndOpen,
  documentId,
  fileItem,
  goToCell,
  openList,
  pause,
  pressKeys,
  savedFile,
} from './helpers.ts'
import { placeholderFraction, placeholderPoint, slideRect } from './slide-geometry.ts'

async function closeWithoutSaving(editor: any): Promise<void> {
  await clickElement(editor, "document.getElementById('file')")
  await clickElement(editor, fileItem('关闭文件', 'Close File'))
  await pause(500)
  // A fast save may already have closed the window. Do not evaluate a dialog on a window that is gone.
  if (!(await editor.isOpen().catch(() => false))) return
  const ok = "[...document.querySelectorAll('.asc-window')].find((w) => w.getBoundingClientRect().width > 0)?.querySelector('.footer button[result=ok]')"
  const hasDialog = await editor.evaluate(`Boolean(${ok})`).catch(() => false)
  if (hasDialog) await clickElement(editor, ok)
  await editor.waitFor({ state: 'closed', timeout: 45_000 })
}

async function docxWithUnsavedText(acde: any, text: string) {
  const list = await openList(acde)
  const editor = await createAndOpen(acde, list, '#new-docx', '新文档.docx')
  const id = await documentId(list, '新文档.docx')
  await clickAt(editor, 640, 300)
  await editor.keyboard.insertText(text)
  return { editor, id }
}

test('File Close saves an unsaved document instead of undoing it', async ({ acde, home }) => {
  const text = '不点保存直接关闭也不能丢'
  const { editor, id } = await docxWithUnsavedText(acde, text)
  await closeWithoutSaving(editor)
  const xml = zipFiles(new Uint8Array(readFileSync(savedFile(home, id, 'docx'))))!.get('word/document.xml')!.toString('utf8')
  expect(xml).toContain(text)
}, { timeout: 240_000 })

test('File Close saves an unsaved spreadsheet cell', async ({ acde, home }) => {
  const list = await openList(acde)
  const editor = await createAndOpen(acde, list, '#new-xlsx', '新表格.xlsx')
  const id = await documentId(list, '新表格.xlsx')
  await goToCell(editor, 'A1')
  await editor.keyboard.insertText('未保存的表格内容')
  await pressKeys(editor, 'enter')
  await closeWithoutSaving(editor)
  const files = zipFiles(new Uint8Array(readFileSync(savedFile(home, id, 'xlsx'))))!
  expect(files.get('xl/sharedStrings.xml')!.toString('utf8')).toContain('未保存的表格内容')
}, { timeout: 240_000 })

test('File Close saves unsaved presentation text', async ({ acde, home }) => {
  const list = await openList(acde)
  const editor = await createAndOpen(acde, list, '#new-pptx', '新演示文稿.pptx')
  const id = await documentId(list, '新演示文稿.pptx')
  // The title placeholder of the first slide, wherever the fit zoom and the window put it.
  const blank = new Uint8Array(readFileSync(savedFile(home, id, 'pptx')))
  const point = placeholderPoint(await slideRect(editor), placeholderFraction(blank, 'slideLayout1.xml', 'ctrTitle'))
  await clickAt(editor, point.x, point.y)
  await pause(150)
  await clickAt(editor, point.x, point.y)
  await editor.keyboard.insertText('未保存的演示文字')
  await closeWithoutSaving(editor)
  const files = zipFiles(new Uint8Array(readFileSync(savedFile(home, id, 'pptx'))))!
  const title = files.get('ppt/slides/slide1.xml')!.toString('utf8').split('<p:sp>').find((shape) => shape.includes('type="ctrTitle"'))
  expect(title).toContain('未保存的演示文字')
}, { timeout: 240_000 })
