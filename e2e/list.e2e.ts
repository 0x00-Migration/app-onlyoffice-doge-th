// The document list as a user meets it: create, search, rename, export, delete, keyboard focus and small windows.
import { existsSync, readFileSync } from 'node:fs'
import { expect } from 'acdev/test'
import { zipFiles } from '../src/backend/ooxml.ts'
import { createAndOpen, documentId, hitProblems, openList, pause, savedFile, zhTest } from './helpers.ts'

// The list's own words are asserted here as the Chinese page says them; the English page has its own
// file (e2e/list-en.e2e.ts). These tests run where the run's language is Chinese, as the Chinese CI
// job's LANG does; the run's language is the backend's notion (helpers.ts), not just $LANG.

const focusedId = (list: any) => list.evaluate('document.activeElement.id')

zhTest('a new document starts from the template of the system\'s language', async ({ acde, home }) => {
  const list = await openList(acde)
  // What the backend knows of the system's language; the runtime tells its pages "en" whatever it is.
  const locale = await list.evaluate<string>("fetch('/api/locale').then((response) => response.json()).then((body) => body.locale)")
  await list.locator('#new-docx').click()
  await expect(list.locator('#status')).toHaveText('已新建 新文档.docx')
  const id = await documentId(list, '新文档.docx')
  const styles = zipFiles(new Uint8Array(readFileSync(savedFile(home, id, 'docx'))))!.get('word/styles.xml')!.toString('utf8')
  // The package has a template for Chinese and its default (English) one.
  expect(styles).toContain(`<w:lang w:val="${/^zh\b/i.test(locale) ? 'zh-CN' : 'en-US'}"`)
}, { timeout: 240_000 })

zhTest('the list handles search, rename, export, delete, focus and long names', async ({ acde, home }) => {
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

  // Invalid and colliding names keep the dialog open, with the reason in it: the dialog covers the rest
  // of the page, where the status line is.
  await list.locator('button[aria-label="重命名 新演示文稿.pptx"]').click()
  await list.locator('#rename-input').fill('a/b.docx')
  await list.locator('#rename-input').press('enter')
  await expect(list.locator('#rename-error')).toContainText('不能包含')
  await expect(list.locator('#rename-input')).toHaveAttribute('aria-invalid', 'true')
  await expect(list.locator('#rename-dialog')).toBeVisible()
  expect(await focusedId(list)).toBe('rename-input')
  // Tab goes round the dialog's three controls, and no further than them.
  await list.keyboard.press('Tab')
  await expect.poll(() => focusedId(list)).toBe('rename-cancel')
  await list.keyboard.press('Tab')
  await expect.poll(() => focusedId(list)).toBe('rename-save')
  await list.keyboard.press('Tab')
  await expect.poll(() => focusedId(list)).toBe('rename-input')
  // Another name withdraws the reason for the last one, and Enter tries again.
  await list.locator('#rename-input').fill('改名后的文档.docx')
  await expect(list.locator('#rename-error')).toBeHidden()
  await expect(list.locator('#rename-input')).not.toHaveAttribute('aria-invalid', 'true')
  await list.locator('#rename-input').press('enter')
  await expect(list.locator('#rename-error')).toContainText('已经有同名文档')
  await expect(list.locator('#rename-dialog')).toBeVisible()
  await list.locator('#rename-cancel').click()
  // What was refused is not brought up again for the next document.
  await list.locator('button[aria-label="重命名 新演示文稿.pptx"]').click()
  await expect(list.locator('#rename-error')).toBeHidden()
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

zhTest('a document that is open cannot be deleted until its editor is closed', async ({ acde }) => {
  const list = await openList(acde)
  const editor = await createAndOpen(acde, list, '#new-docx', '新文档.docx')
  await list.locator('button[aria-label="删除 新文档.docx"]').click()
  await list.locator('#delete-confirm').click()
  // The reason is in the dialog, and it is what the keyboard goes on from: Tab reaches "不删除", and
  // from the dialog's last control Tab comes back to its first instead of reaching the page behind.
  await expect(list.locator('#delete-error')).toContainText('正在编辑')
  await expect(list.locator('#delete-dialog')).toBeVisible()
  await expect(list.locator('td.name').filter({ hasText: '新文档.docx' })).toHaveCount(1)
  await expect.poll(() => focusedId(list)).toBe('delete-error')
  await list.keyboard.press('Tab')
  await expect.poll(() => focusedId(list)).toBe('delete-cancel')
  await list.keyboard.press('Tab')
  await expect.poll(() => focusedId(list)).toBe('delete-confirm')
  await list.keyboard.press('Tab')
  await expect.poll(() => focusedId(list)).toBe('delete-cancel')
  await list.keyboard.press('Shift+Tab')
  await expect.poll(() => focusedId(list)).toBe('delete-confirm')
  await list.locator('#delete-cancel').click()
  await editor.close()
  await pause(1000)
  // The refusal of the last attempt is not shown again.
  await list.locator('button[aria-label="删除 新文档.docx"]').click()
  await expect(list.locator('#delete-error')).toBeHidden()
  await list.locator('#delete-confirm').click()
  await expect(list.locator('#status')).toHaveText('已删除 新文档.docx')
  await expect(list.locator('#document-rows tr[data-id]')).toHaveCount(0)
}, { timeout: 240_000 })

zhTest('a double click makes one document, and a new document is not hidden by a search', async ({ acde }) => {
  const list = await openList(acde)
  await list.locator('#new-docx').dblclick()
  await expect(list.locator('#status')).toHaveText('已新建 新文档.docx')
  // Longer than the time in which a second click is taken to be the second of a double click.
  await pause(700)
  await expect(list.locator('#document-rows tr[data-id]')).toHaveCount(1)

  // The document just made is what the user goes on with: a search it does not match is cleared.
  await list.locator('#search').fill('季度')
  await expect(list.locator('#no-results')).toBeVisible()
  await list.locator('#new-xlsx').click()
  await expect(list.locator('#status')).toHaveText('已新建 新表格.xlsx')
  await expect(list.locator('#search')).toHaveValue('')
  await expect(list.locator('#document-rows tr[data-id]')).toHaveCount(2)
  // One that matches leaves the search as it is.
  await list.locator('#search').fill('新表格')
  await expect(list.locator('#document-rows tr[data-id]')).toHaveCount(1)
  await list.locator('#new-xlsx').click()
  await expect(list.locator('#status')).toHaveText('已新建 新表格 2.xlsx')
  await expect(list.locator('#search')).toHaveValue('新表格')
  await expect(list.locator('#document-rows tr[data-id]')).toHaveCount(2)
  // A renamed document stays in view in the same way.
  await list.locator('button[aria-label="重命名 新表格 2.xlsx"]').click()
  await list.locator('#rename-input').fill('年度总结.xlsx')
  await list.locator('#rename-input').press('enter')
  await expect(list.locator('#status')).toHaveText('文件名已改为 年度总结.xlsx')
  await expect(list.locator('#search')).toHaveValue('')
  await expect(list.locator('#document-rows tr[data-id]')).toHaveCount(3)
}, { timeout: 240_000 })

zhTest('dates and failures are shown in the language of the page', async ({ acde }) => {
  const list = await openList(acde)
  await list.locator('#new-docx').click()
  await expect(list.locator('#status')).toHaveText('已新建 新文档.docx')
  // The page is Chinese; its dates are too, whatever language the runtime reports.
  await expect(list.locator('#document-rows td.time').first()).toHaveText(/^\d{4}年\d{1,2}月\d{1,2}日 \d{1,2}:\d{2}$/)
  // What went wrong is told apart from what merely happened.
  const colours = await list.evaluate(`(() => {
    const status = document.getElementById('status')
    const shown = () => getComputedStyle(status).color
    const plain = shown()
    status.dataset.kind = 'error'
    const failed = shown()
    delete status.dataset.kind
    return { plain, failed }
  })()`)
  expect(colours.plain).not.toBe(colours.failed)
}, { timeout: 240_000 })

zhTest('an exact file name wins over another document with the same stem', async ({ acde }) => {
  const list = await openList(acde)
  await acde.action('onlyoffice', 'create-document', { kind: 'docx', title: '报告.docx' })
  await acde.action('onlyoffice', 'create-document', { kind: 'xlsx', title: '报告.xlsx' })
  await expect(list.locator('#document-rows tr[data-id]')).toHaveCount(2)
  const answer = await acde.action('onlyoffice', 'open-document', { title: '报告.docx' })
  expect(answer).toMatchObject({ ok: true, output: { document: { title: '报告.docx', kind: 'docx' }, shown: true } })
}, { timeout: 240_000 })

zhTest('the count of documents stays true when one is made behind the list\'s back', async ({ acde }) => {
  const list = await openList(acde)
  await expect(list.locator('#status')).toHaveText('共 0 个文档')
  // The assistant's action makes a document: the row appears, and the count must not stay 0.
  await acde.action('onlyoffice', 'create-document', { kind: 'docx', title: '外部新建.docx' })
  await expect(list.locator('#document-rows tr[data-id]')).toHaveCount(1)
  await expect(list.locator('#status')).toHaveText('共 1 个文档')
  await acde.action('onlyoffice', 'create-document', { kind: 'xlsx', title: '外部新建表格.xlsx' })
  await expect(list.locator('#document-rows tr[data-id]')).toHaveCount(2)
  await expect(list.locator('#status')).toHaveText('共 2 个文档')
  // A filtered count stays true too, and what an operation said is not overwritten by it.
  await list.locator('#search').fill('外部新建表格')
  await expect(list.locator('#document-rows tr[data-id]')).toHaveCount(1)
  await expect(list.locator('#status')).toHaveText('筛选出 1 个，共 2 个文档')
  await acde.action('onlyoffice', 'create-document', { kind: 'docx', title: '外部再建.docx' })
  await expect(list.locator('#document-rows tr[data-id]')).toHaveCount(1)
  await expect(list.locator('#status')).toHaveText('筛选出 1 个，共 3 个文档')
}, { timeout: 240_000 })
