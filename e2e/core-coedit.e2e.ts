// Core feature 5: two windows on one document really share the editing session.
import { readFileSync } from 'node:fs'
import { expect, test } from 'acdev/test'
import { zipFiles } from '../src/backend/ooxml.ts'
import { clickAt, createAndOpen, documentId, openExisting, openList, pause, pressKeys, saveAndClose, savedFile, selectedText } from './helpers.ts'

test('two windows on one document show each other and keep both edits', async ({ acde, home }) => {
  const list = await openList(acde)
  const first = await createAndOpen(acde, list, '#new-docx', '新文档.docx')
  const id = await documentId(list, '新文档.docx')
  await clickAt(first, 640, 300)
  await first.keyboard.type('第一个窗口的修改')
  const second = await openExisting(acde, list, '新文档.docx')
  await second.focus()
  await clickAt(second, 640, 300)
  await second.keyboard.type('；第二个窗口也能改')
  await pause(1500)

  // Read the other window's document, not just its title or a status message.
  await first.focus()
  await clickAt(first, 640, 300)
  await pressKeys(first, 'ctrl+a')
  const seen = await selectedText(first)
  expect(seen).toContain('第一个窗口的修改')
  expect(seen).toContain('第二个窗口也能改')
  const coeditors = await first.evaluate("document.querySelectorAll('#header .user, [class*=coauth], [class*=user-image]').length")
  expect(coeditors).toBeGreaterThan(0)

  await saveAndClose(second)
  await saveAndClose(first)
  const files = zipFiles(new Uint8Array(readFileSync(savedFile(home, id, 'docx'))))!
  const xml = files.get('word/document.xml')!.toString('utf8')
  expect(xml).toContain('第一个窗口的修改')
  expect(xml).toContain('第二个窗口也能改')
}, { timeout: 300_000 })
