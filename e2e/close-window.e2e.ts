// The desktop's close request asks beforeclose; it must not bypass the editor's save-before-close path.
import { readFileSync } from 'node:fs'
import { expect, test } from 'acdev/test'
import { zipFiles } from '../src/backend/ooxml.ts'
import {
  clickAt,
  createAndOpen,
  documentId,
  EXPORT_TO,
  NEW_DOC,
  openExisting,
  openList,
  pressKeys,
  saveAndClose,
  savedFile,
  selectedText,
} from './helpers.ts'

test('the native window close waits for the unsaved edit to reach the file', async ({ acde, home }) => {
  const list = await openList(acde)
  const editor = await createAndOpen(acde, list, '#new-docx', '新文档.docx')
  const id = await documentId(list, '新文档.docx')
  await clickAt(editor, 640, 300)
  await editor.keyboard.insertText('标题栏关闭也必须保存')

  const windowId = (await editor.info()).id
  const exported = `${home}/关闭窗口的同时导出.docx`
  await acde.chooseSaveFile(exported)
  await acde.desktop.evaluate(`import('acde:windows').then(({ windows }) => windows.close(${JSON.stringify(windowId)}))`)
  // Start the export while close may still be waiting for its save. It must not read the preceding file.
  await list.locator(`button[aria-label="${EXPORT_TO} ${NEW_DOC}"]`).click()
  await editor.waitFor({ state: 'closed', timeout: 45_000 })
  await expect.poll(() => {
    try {
      return zipFiles(new Uint8Array(readFileSync(exported)))?.get('word/document.xml')?.toString('utf8').includes('标题栏关闭也必须保存') ?? false
    } catch {
      return false
    }
  }, { timeout: 45_000 }).toBe(true)
  const xml = zipFiles(new Uint8Array(readFileSync(savedFile(home, id, 'docx'))))!.get('word/document.xml')!.toString('utf8')
  expect(xml).toContain('标题栏关闭也必须保存')

  const reopened = await openExisting(acde, list, '新文档.docx')
  await clickAt(reopened, 640, 300)
  await pressKeys(reopened, 'ctrl+a')
  expect(await selectedText(reopened)).toContain('标题栏关闭也必须保存')
  await saveAndClose(reopened)
}, { timeout: 300_000 })
