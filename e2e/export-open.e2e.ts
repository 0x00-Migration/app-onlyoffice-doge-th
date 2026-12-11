// Export from the list while the document is still open: the file must include the unsaved edit.
import { readFileSync } from 'node:fs'
import { expect, test } from 'acdev/test'
import { zipFiles } from '../src/backend/ooxml.ts'
import { clickAt, createAndOpen, EXPORT_TO, NEW_DOC, openExisting, openList, saveAndClose } from './helpers.ts'

test('exporting an open document first saves the edit that is still only in the editor', async ({ acde, home }) => {
  const list = await openList(acde)
  const editor = await createAndOpen(acde, list, '#new-docx', '新文档.docx')
  await clickAt(editor, 640, 300)
  await editor.keyboard.insertText('还没有按保存的新内容')
  const output = `${home}/打开中的导出.docx`
  await acde.chooseSaveFile(output)
  await list.locator(`button[aria-label="${EXPORT_TO} ${NEW_DOC}"]`).click()
  await expect.poll(() => {
    try {
      return zipFiles(new Uint8Array(readFileSync(output)))?.get('word/document.xml')?.toString('utf8').includes('还没有按保存的新内容') ?? false
    } catch {
      return false
    }
  }, { timeout: 45_000 }).toBe(true)

  // Exporting again without a new edit must also finish, rather than waiting for a change that never comes.
  const unchanged = `${home}/打开中的再次导出.docx`
  await acde.chooseSaveFile(unchanged)
  await list.locator(`button[aria-label="${EXPORT_TO} ${NEW_DOC}"]`).click()
  await expect.poll(() => {
    try {
      return zipFiles(new Uint8Array(readFileSync(unchanged)))?.get('word/document.xml')?.toString('utf8').includes('还没有按保存的新内容') ?? false
    } catch {
      return false
    }
  }, { timeout: 45_000 }).toBe(true)

  // Every open window is asked, not just the first: the second one has an edit known only to that editor.
  const second = await openExisting(acde, list, '新文档.docx')
  await second.focus()
  await clickAt(second, 640, 300)
  await second.keyboard.insertText('；第二个窗口的修改也没保存')
  const coedited = `${home}/双窗口打开中的导出.docx`
  await acde.chooseSaveFile(coedited)
  await list.locator(`button[aria-label="${EXPORT_TO} ${NEW_DOC}"]`).click()
  await expect.poll(() => {
    try {
      const xml = zipFiles(new Uint8Array(readFileSync(coedited)))?.get('word/document.xml')?.toString('utf8') || ''
      return xml.includes('还没有按保存的新内容') && xml.includes('第二个窗口的修改也没保存')
    } catch {
      return false
    }
  }, { timeout: 45_000 }).toBe(true)

  // The Manager action uses /converter, which reads the store in process; it must settle the editors too.
  await second.focus()
  await clickAt(second, 640, 300)
  await second.keyboard.insertText('；总管动作的修改同样没保存')
  const managed = `${home}/总管导出打开中的文档.docx`
  await acde.chooseSaveFile(managed)
  const answer = await acde.action('onlyoffice', 'export-document', { title: NEW_DOC, format: 'docx' })
  expect(answer).toMatchObject({ ok: true, output: { format: 'docx' } })
  expect(answer.output.file).not.toBeNull()
  const managedXml = zipFiles(new Uint8Array(readFileSync(managed)))!.get('word/document.xml')!.toString('utf8')
  expect(managedXml).toContain('第二个窗口的修改')
  expect(managedXml).toContain('总管动作的修改同样没保存')
  await saveAndClose(second)
  await saveAndClose(editor)
}, { timeout: 300_000 })
