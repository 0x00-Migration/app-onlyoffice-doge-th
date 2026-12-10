// A window opened for a document says so ("正在打开文档…") instead of flashing the document list:
// from the moment the window appears until its editor has the document, the list's table and toolbar
// are never on show in it.
import { expect, test } from 'acdev/test'
import { documentId, editorReady, openList, pause } from './helpers.ts'

test('a window opened for a document never shows the list', async ({ acde, home }) => {
  const list = await openList(acde)
  await list.locator('#new-docx').click()
  await expect(list.locator('#status')).toHaveText('已新建 新文档.docx')
  const id = await documentId(list, '新文档.docx')

  const before = new Set((await acde.windows()).map((window) => window.id))
  await list.locator('button[aria-label="打开 新文档.docx"]').click()

  // From the moment the new window exists, look into it as often as the runtime allows and keep what
  // its page was showing: the list may never be one of them.
  let awaitingSeen = false
  let listSeen = false
  let openingSeen = false
  let editor: any = null
  for (let i = 0; i < 400; i++) {
    const added = (await acde.windows()).find((window) => !before.has(window.id))
    if (added) {
      editor = acde.window({ id: added.id })
      break
    }
    await pause(50)
  }
  expect(Boolean(editor), 'the document did not get a window of its own').toBe(true)
  const seen: string[] = []
  for (let i = 0; i < 400; i++) {
    let state: { awaiting: boolean; list: boolean; opening: boolean; editor: boolean }
    try {
      state = await editor.evaluate(`(() => {
        const table = document.getElementById('documents')
        const opening = document.getElementById('opening')
        const editor = Boolean(window.Asc && Asc.editor)
        const listShown = Boolean(table && !table.hidden && table.getBoundingClientRect().height > 0)
        return { awaiting: document.body.classList.contains('awaiting'), list: listShown, opening: Boolean(opening && !opening.hidden), editor }
      })()`)
    } catch {
      // Between pages, or the runtime busy: look again shortly.
      await pause(50)
      continue
    }
    if (state.list) {
      listSeen = true
      seen.push('list')
      await editor.screenshot({ path: `${home}/flash-list.png` }).catch(() => {})
    } else if (state.editor) {
      seen.push('editor')
    } else if (state.opening) {
      openingSeen = true
      seen.push('opening')
    } else if (state.awaiting) {
      awaitingSeen = true
      seen.push('awaiting')
    }
    // The document is loaded and shown: the window never needed the list.
    if (seen[seen.length - 1] === 'editor' && seen.length > 1) {
      const ready = await editor.evaluate<boolean>(
        "Boolean(document.title.includes(' - ONLYOFFICE') && window.Asc && Asc.editor && typeof Asc.editor.isDocumentModified === 'function')",
      )
      if (ready) break
    }
    await pause(50)
  }
  expect(listSeen, `the list showed up in the window opened for the document (states: ${seen.slice(0, 40).join(',')})`).toBe(false)
  // The window said what it was for (or was on its way so quickly that only the awaiting state was seen):
  // at least one look at it happened before the editor took over.
  expect(openingSeen || awaitingSeen, `the placeholder was never seen (states: ${seen.slice(0, 40).join(',')})`).toBe(true)
  await editorReady(editor)
  expect(await editor.evaluate('document.title')).toContain('新文档.docx')
  // The plain list window still paints its first rows without a round trip lost: it is still the list.
  await expect(list.locator('#document-rows tr[data-id]')).toHaveCount(1)
}, { timeout: 300_000 })
