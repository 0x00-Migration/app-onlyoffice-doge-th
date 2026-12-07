// The document list as a user meets it: create, search, rename, export, delete, keyboard focus and small windows.
import { existsSync } from 'node:fs'
import { expect, test } from 'acdev/test'
import { createAndOpen, documentId, hitProblems, openList, pause } from './helpers.ts'

test('the list handles search, rename, export, delete, focus and long names', async ({ acde, home }) => {
  const list = await openList(acde)
  await list.locator('#new-docx').click()
  await list.locator('#new-xlsx').click()
  await list.locator('#new-pptx').click()
  await expect(list.locator('#document-rows tr[data-id]')).toHaveCount(3)
  expect(await hitProblems(list)).toEqual([])

  await list.locator('#search').fill('没有这个文档')
  await expect(list.locator('#no-results')).toBeVisible()
  await expect(list.locator('#documents')).toBeHidden()
  await expect(list.locator('#status')).toHaveText('筛选出 0 个，共 3 个文档')
  await list.locator('#search').clear()
  await expect(list.locator('#document-rows tr[data-id]')).toHaveCount(3)

  await list.locator('button[aria-label="重命名 新文档.docx"]').click()
  await expect(list.locator('#rename-dialog')).toBeVisible()
  await list.locator('#rename-input').fill('改名后的文档.docx')
  await list.locator('#rename-input').press('enter')
  await expect(list.locator('#status')).toHaveText('文件名已改为 改名后的文档.docx')
  await expect(list.locator('td.name').filter({ hasText: '改名后的文档.docx' })).toHaveCount(1)
  const focused = await list.evaluate<string>("document.activeElement && document.activeElement.getAttribute('aria-label')")
  expect(focused).toBe('重命名 改名后的文档.docx')
  const outline = await list.evaluate<string>("getComputedStyle(document.activeElement).outlineWidth")
  expect(outline).toBe('2px')

  const exported = `${home}/导出测试.docx`
  await acde.chooseSaveFile(exported)
  await list.locator('button[aria-label="导出到本机 改名后的文档.docx"]').click()
  await expect.poll(() => existsSync(exported), { timeout: 10_000 }).toBe(true)

  await list.locator('button[aria-label="删除 新表格.xlsx"]').click()
  await list.locator('#delete-confirm').click()
  await expect(list.locator('#status')).toHaveText('已删除 新表格.xlsx')
  await expect(list.locator('#document-rows tr[data-id]')).toHaveCount(2)
  const afterDelete = await list.evaluate<string>("document.activeElement && document.activeElement.getAttribute('aria-label')")
  expect(afterDelete?.startsWith('打开 ')).toBe(true)

  // Cancelling a dialog leaves the document and its row's keyboard focus alone.
  await list.locator('button[aria-label="删除 新演示文稿.pptx"]').click()
  await list.locator('#delete-cancel').click()
  await expect(list.locator('#delete-dialog')).toBeHidden()
  await expect(list.locator('td.name').filter({ hasText: '新演示文稿.pptx' })).toHaveCount(1)

  // Invalid and colliding names stay in the dialog with a visible error instead of silently doing nothing.
  await list.locator('button[aria-label="重命名 新演示文稿.pptx"]').click()
  await list.locator('#rename-input').fill('a/b.docx')
  await list.locator('#rename-input').press('enter')
  await expect(list.locator('#status')).toContainText('不能包含')
  await expect(list.locator('#rename-dialog')).toBeVisible()
  await list.locator('#rename-cancel').click()
  await list.locator('button[aria-label="重命名 新演示文稿.pptx"]').click()
  await list.locator('#rename-input').fill('改名后的文档.docx')
  await list.locator('#rename-input').press('enter')
  await expect(list.locator('#status')).toContainText('已经有同名文档')
  await expect(list.locator('#rename-dialog')).toBeVisible()
  await list.locator('#rename-cancel').click()

  const longName = `${'很长的文件名'.repeat(8)}-${'x'.repeat(80)}.docx`
  const created = await acde.action('onlyoffice', 'create-document', { kind: 'docx', title: longName })
  expect(created).toMatchObject({ ok: true })
  await expect
    .poll(
      () => list.evaluate<boolean>(`[...document.querySelectorAll('td.name')].some((cell) => cell.textContent === ${JSON.stringify(longName)})`),
      { timeout: 10_000 },
    )
    .toBe(true)
  // The narrow-window case is in responsive.e2e.ts: a standalone session can resize its only window.
}, { timeout: 240_000 })

test('a document that is open cannot be deleted until its editor is closed', async ({ acde }) => {
  const list = await openList(acde)
  const editor = await createAndOpen(acde, list, '#new-docx', '新文档.docx')
  await list.locator('button[aria-label="删除 新文档.docx"]').click()
  await list.locator('#delete-confirm').click()
  await expect(list.locator('#status')).toContainText('正在编辑')
  await expect(list.locator('#delete-dialog')).toBeVisible()
  await expect(list.locator('td.name').filter({ hasText: '新文档.docx' })).toHaveCount(1)
  await list.locator('#delete-cancel').click()
  await editor.close()
  await pause(1000)
  await list.locator('button[aria-label="删除 新文档.docx"]').click()
  await list.locator('#delete-confirm').click()
  await expect(list.locator('#status')).toHaveText('已删除 新文档.docx')
  await expect(list.locator('#document-rows tr[data-id]')).toHaveCount(0)
}, { timeout: 240_000 })

test('an exact file name wins over another document with the same stem', async ({ acde }) => {
  const list = await openList(acde)
  await acde.action('onlyoffice', 'create-document', { kind: 'docx', title: '报告.docx' })
  await acde.action('onlyoffice', 'create-document', { kind: 'xlsx', title: '报告.xlsx' })
  await expect(list.locator('#document-rows tr[data-id]')).toHaveCount(2)
  const answer = await acde.action('onlyoffice', 'open-document', { title: '报告.docx' })
  expect(answer).toMatchObject({ ok: true, output: { document: { title: '报告.docx', kind: 'docx' }, shown: true } })
}, { timeout: 240_000 })
