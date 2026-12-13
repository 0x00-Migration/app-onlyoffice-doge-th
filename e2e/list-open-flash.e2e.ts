// A window opened for a document says so ("正在打开文档…") instead of flashing the document list:
// from the moment the window appears until its editor has the document, the list's table and toolbar
// are never on show in it.
import { expect, test } from 'acdev/test'
import { CREATED, documentId, editorReady, NEW_DOC, openList, OPEN, openingClick, pause } from './helpers.ts'

test('a window opened for a document never shows the list', async ({ acde, home }) => {
  const list = await openList(acde)
  await list.locator('#new-docx').click()
  await expect(list.locator('#status')).toHaveText(`${CREATED} ${NEW_DOC}`)
  const id = await documentId(list, '新文档.docx')

  const before = new Set((await acde.windows()).map((window) => window.id))
  await openingClick(list, `button[aria-label="${OPEN} ${NEW_DOC}"]`)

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
  // What the window said while it waited ("正在打开文档…") is not asserted: when the request is quick,
  // the window goes from the empty skeleton straight to the editor between two looks, and only the
  // absence of the list is a defect. (On the code before the placeholder, this test failed earlier in
  // the loop: the list itself was what the window showed for its first half a second.)
  console.log(`[flash] states seen: ${seen.slice(0, 20).join(',') || 'none'}; placeholder seen: ${openingSeen}, awaiting seen: ${awaitingSeen}`)
  await editorReady(editor)
  expect(await editor.evaluate('document.title')).toContain(NEW_DOC)
  // The plain list window still paints its first rows without a round trip lost: it is still the list.
  await expect(list.locator('#document-rows tr[data-id]')).toHaveCount(1)
}, { timeout: 300_000 })
