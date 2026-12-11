// The document editor's 比较 (compare) and 合并 (combine) buttons call the engine's local file dialog,
// which this runtime has no way to answer: clicking either only lights the button up and nothing else
// happens. Features that cannot work here must not be clickable, so the toolbar hides them; the other
// controls of the 协作 tab (track changes, comments, their accept/reject) do work and stay.
import { expect, test } from 'acdev/test'
import { clickElement, createAndOpen, openList, pause } from './helpers.ts'

test('the collaboration tab does not offer the compare and combine entries that cannot work here', async ({ acde }) => {
  const list = await openList(acde)
  const editor = await createAndOpen(acde, list, '#new-docx', '新文档.docx')
  await clickElement(editor, "document.getElementById('review')")
  await pause(600)
  const slots = await editor.evaluate(`(() => {
    const out = {}
    for (const id of ['slot-btn-compare', 'slot-btn-combine', 'id-toolbar-btn-mailrecepients']) {
      const el = document.getElementById(id)
      out[id] = Boolean(el && el.getBoundingClientRect().width > 0)
    }
    return out
  })()`)
  expect(slots['slot-btn-compare'], '比较 is still offered').toBe(false)
  expect(slots['slot-btn-combine'], '合并 is still offered').toBe(false)
  // The entries that do work stay on the tab.
  expect(slots['id-toolbar-btn-mailrecepients'], 'mail merge entry stays (it answers with a message)').toBe(true)
}, { timeout: 240_000 })
