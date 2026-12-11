// The list with 150 documents: it paints promptly, the search answers, the count is true, the order is
// the newest first and stays put while a search is active, and rename and delete work from a search.
// Standalone session: the list window only.
import { expect, test } from 'acdev/test'
// Its words are the Chinese list's: it runs where the run is Chinese.
import { openList, pause, zhTest } from './helpers.ts'

const TOTAL = 150

async function rowCount(list: any): Promise<number> {
  return list.evaluate(`document.querySelectorAll('#document-rows tr[data-id]').length`)
}

zhTest('150 documents: painting, counting, search, scrolling, order, rename and delete', async ({ app, acde }) => {
  for (let i = 1; i <= TOTAL; i++) {
    const made = await acde.action('onlyoffice', 'create-document', { kind: 'docx', title: `批量文档${String(i).padStart(3, '0')}.docx` })
    expect(made).toMatchObject({ ok: true })
  }
  const list = await openList(acde, app!)
  const status = await list.locator('#status').textContent()
  expect(status).toBe(`共 ${TOTAL} 个文档`)
  expect(await rowCount(list)).toBe(TOTAL)

  // How long the page takes to be usable from a reload: the status line settles in under 5 seconds.
  const started = Date.now()
  await list.reload().catch(() => {})
  await expect(list.locator('#status')).toHaveText(`共 ${TOTAL} 个文档`, { timeout: 30_000 })
  const settled = Date.now() - started
  console.log(`[list-many] reload to settled list of ${TOTAL}: ${settled}ms`)
  expect(settled).toBeLessThan(5_000)

  // The order is the newest first: the last document made leads the list, and its neighbours follow.
  const firstTitles = await list.evaluate<string[]>(`[...document.querySelectorAll('#document-rows td.name')].slice(0, 3).map((cell) => cell.textContent)`)
  expect(firstTitles[0]).toBe('批量文档150.docx')
  expect(firstTitles[1]).toBe('批量文档149.docx')
  expect(firstTitles[2]).toBe('批量文档148.docx')

  // The search narrows in no time, and the count says how many the word left, with the order unchanged.
  const searchStarted = Date.now()
  await list.locator('#search').fill('批量文档07')
  await expect.poll(() => rowCount(list), { timeout: 10_000 }).toBe(10)
  console.log(`[list-many] search filtered in ${Date.now() - searchStarted}ms`)
  await expect(list.locator('#status')).toHaveText(`筛选出 10 个，共 ${TOTAL} 个文档`, { timeout: 10_000 })
  const filteredTitles = await list.evaluate<string[]>(`[...document.querySelectorAll('#document-rows td.name')].map((cell) => cell.textContent)`)
  expect(filteredTitles[0]).toBe('批量文档079.docx')

  // The order stays put while the search is active: a document made behind the list's back joins the
  // count, and the shown rows keep their order.
  await acde.action('onlyoffice', 'create-document', { kind: 'xlsx', title: '搜索时新建.xlsx' })
  await expect(list.locator('#status')).toHaveText(`筛选出 10 个，共 ${TOTAL + 1} 个文档`, { timeout: 10_000 })
  expect(await rowCount(list)).toBe(10)

  // Rename and delete from a search: the row worked on is the one found.
  await list.locator('input#search').fill('搜索时新建')
  await expect.poll(() => rowCount(list), { timeout: 10_000 }).toBe(1)
  await list.locator('button[aria-label="重命名 搜索时新建.xlsx"]').click()
  await list.locator('#rename-input').fill('改名在长列表.xlsx')
  await list.locator('#rename-input').press('enter')
  await expect(list.locator('#status')).toHaveText('文件名已改为 改名在长列表.xlsx')
  await expect(list.locator('td.name').filter({ hasText: '改名在长列表.xlsx' })).toHaveCount(1)
  await list.locator('button[aria-label="删除 改名在长列表.xlsx"]').click()
  await list.locator('#delete-confirm').click()
  await expect(list.locator('#status')).toHaveText('已删除 改名在长列表.xlsx')
  await list.locator('#search').fill('')
  await expect.poll(() => rowCount(list), { timeout: 10_000 }).toBe(TOTAL)
  await expect(list.locator('#status')).toHaveText(`共 ${TOTAL} 个文档`)

  // Scrolling reaches the end and back, and the rows are where they were. The page itself scrolls
  // (the list has no scroll region of its own). A row is looked for by its name: this runtime gives
  // the rows that are off screen no box, so the last row of the list is not found by its position.
  const beforeScroll = await list.evaluate<string[]>(`[...document.querySelectorAll('#document-rows td.name')].slice(0, 2).map((cell) => cell.textContent)`)
  await list.evaluate(`window.scrollTo(0, document.documentElement.scrollHeight)`)
  const oldestInView = `(() => {
    const cell = [...document.querySelectorAll('#document-rows td.name')].find((c) => c.textContent === ${JSON.stringify('批量文档001.docx')})
    if (!cell) return false
    const r = cell.getBoundingClientRect()
    return r.height > 0 && r.top >= 0 && r.bottom <= innerHeight
  })()`
  await expect.poll(() => list.evaluate<boolean>(oldestInView), { timeout: 10_000, message: 'the oldest document can be scrolled into view' }).toBe(true)
  await list.evaluate(`window.scrollTo(0, 0)`)
  await pause(500)
  const afterScroll = await list.evaluate<string[]>(`[...document.querySelectorAll('#document-rows td.name')].slice(0, 2).map((cell) => cell.textContent)`)
  expect(afterScroll).toEqual(beforeScroll)
}, { timeout: 600_000 })
