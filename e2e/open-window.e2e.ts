// A window opened for a document is told what to show by its request. This runtime loses such a request
// now and then when the machine is heavily loaded (seen with three test sessions at once): the window
// then stayed a second document list and the document did not open. The opener also leaves a note with
// the backend, and a window that got no request goes by it.
import { readFileSync } from 'node:fs'
import { expect, test } from 'acdev/test'
import { zipFiles } from '../src/backend/ooxml.ts'
import { CREATED, NEW_DOC, OPEN, clickAt, documentId, editorReady, openList, saveAndClose, savedFile } from './helpers.ts'

test('a window whose request never comes still shows the document it was opened for', async ({ acde, home }) => {
  const list = await openList(acde)
  await list.locator('#new-docx').click()
  await expect(list.locator('#status')).toHaveText(`${CREATED} ${NEW_DOC}`)
  const id = await documentId(list, NEW_DOC)
  // What the list does when a document is opened, with the request left out on purpose.
  const windowId = await list.evaluate<number>(`(async () => {
    const { window: self } = await import('acde:window')
    const { open } = await import('acde:open')
    const headers = { 'content-type': 'application/json' }
    const { note } = await fetch('/api/window-notes', { method: 'POST', headers, body: JSON.stringify({ by: self.id, id: ${JSON.stringify(id)} }) }).then((response) => response.json())
    const opened = await open('onlyoffice', null, { newWindow: true })
    await fetch('/api/window-notes/' + note.id, { method: 'PUT', headers, body: JSON.stringify({ window: opened.window }) })
    return opened.window
  })()`)
  const editor = acde.window({ id: windowId })
  await editorReady(editor)
  expect(await editor.evaluate('document.title')).toContain(NEW_DOC)
  // It is that document: what is typed in it reaches its file.
  await clickAt(editor, 640, 320)
  await editor.keyboard.insertText('没有收到请求也打开了文档')
  await saveAndClose(editor)
  const xml = zipFiles(new Uint8Array(readFileSync(savedFile(home, id, 'docx'))))!.get('word/document.xml')!.toString('utf8')
  expect(xml).toContain('没有收到请求也打开了文档')
}, { timeout: 240_000 })

test('the list stays the list when it is started again while a document is being opened', async ({ acde }) => {
  const list = await openList(acde)
  await list.locator('#new-docx').click()
  await expect(list.locator('#status')).toHaveText(`${CREATED} ${NEW_DOC}`)
  // The note the list leaves names another window: it is not the list's to take, however young it is.
  const id = await documentId(list, NEW_DOC)
  const taken = await list.evaluate(`(async () => {
    const { window: self } = await import('acde:window')
    const headers = { 'content-type': 'application/json' }
    const { note } = await fetch('/api/window-notes', { method: 'POST', headers, body: JSON.stringify({ by: self.id, id: ${JSON.stringify(id)} }) }).then((response) => response.json())
    const forSelf = await fetch('/api/window-notes/for/' + self.id).then((response) => response.json())
    return { forSelf, id: note.id }
  })()`)
  expect(taken.forSelf).toEqual({ document: null })
  await list.evaluate(`fetch('/api/window-notes/' + ${JSON.stringify(taken.id)}, { method: 'DELETE' })`)
}, { timeout: 240_000 })
