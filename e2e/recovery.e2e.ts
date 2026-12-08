// The document list could not be loaded: it says so, in words of its own, and it can be loaded again.
import { expect, test } from 'acdev/test'
import { openList } from './helpers.ts'

test('a list that could not be loaded says so and offers to try again', async ({ app, acde }) => {
  const list = await openList(acde, app!)
  // The next request for the list does not get through; the page asks as it starts again.
  await list.route('**/api/documents', { abort: true }, { times: 1 })
  await list.reload().catch(() => {})
  await expect(list.locator('#status')).toContainText('加载文档列表失败', { timeout: 30_000 })
  // Not in the words of a connection error.
  expect(await list.locator('#status').textContent()).not.toMatch(/fetch|network|Failed/i)
  await expect(list.locator('#status')).toHaveAttribute('data-kind', 'error')
  await expect(list.locator('#retry')).toBeVisible()
  expect(await list.locator('#retry').textContent()).toBe('重试')

  await list.locator('#retry').click()
  await expect(list.locator('#status')).toHaveText(/^共 \d+ 个文档/, { timeout: 30_000 })
  await expect(list.locator('#status')).toHaveAttribute('data-kind', 'info')
  await expect(list.locator('#retry')).toBeHidden()
}, { timeout: 240_000 })
