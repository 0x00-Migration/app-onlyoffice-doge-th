// The Manager's list and read actions are exercised through acdev's real action transport.
import { expect, test } from 'acdev/test'
import { clickAt, openExisting, openList, saveAndClose } from './helpers.ts'

test('Manager can list and read a document after it was edited and saved', async ({ acde }) => {
  const list = await openList(acde)
  await acde.action('onlyoffice', 'create-document', { kind: 'docx', title: '总管读取.docx' })
  const editor = await openExisting(acde, list, '总管读取.docx')
  await clickAt(editor, 640, 300)
  await editor.keyboard.insertText('供总管读取的正文')
  await saveAndClose(editor)

  const listed = await acde.action('onlyoffice', 'list-documents', { kind: 'docx', search: '总管读取' })
  expect(listed).toMatchObject({ ok: true, output: { count: 1 } })
  expect(listed.output.documents).toHaveLength(1)
  expect(listed.output.documents[0]).toMatchObject({ title: '总管读取.docx', kind: 'docx' })
  const id = listed.output.documents[0].id

  const noMatch = await acde.action('onlyoffice', 'list-documents', { search: '不存在的文档名' })
  expect(noMatch).toMatchObject({ ok: true, output: { count: 0, documents: [] } })
  const read = await acde.action('onlyoffice', 'read-document', { id })
  expect(read).toMatchObject({ ok: true, output: { document: { id, title: '总管读取.docx' } } })
  expect(read.output.text).toContain('供总管读取的正文')
}, { timeout: 240_000 })
