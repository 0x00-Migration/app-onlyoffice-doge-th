// The list in a small standalone window: a long name wraps, and the table scrolls in its own area.
import { expect, test } from 'acdev/test'
import { hitProblems, openList } from './helpers.ts'

test('the list stays usable in a narrow window with a long file name', { size: [640, 560] }, async ({ app, acde }) => {
  const list = await openList(acde, app!)
  const longName = `${'很长的文件名'.repeat(8)}-${'x'.repeat(80)}.docx`
  const created = await acde.action('onlyoffice', 'create-document', { kind: 'docx', title: longName })
  expect(created).toMatchObject({ ok: true })
  await expect
    .poll(
      () => list.evaluate<boolean>(`[...document.querySelectorAll('td.name')].some((cell) => cell.textContent === ${JSON.stringify(longName)})`),
      { timeout: 10_000 },
    )
    .toBe(true)
  const sizes = await list.evaluate<{ bodyOverflow: boolean; nameHeight: number; mainScroll: boolean }>(`(() => {
    const cell = [...document.querySelectorAll('td.name')].find((cell) => cell.textContent === ${JSON.stringify(longName)})
    const main = document.querySelector('main')
    return { bodyOverflow: document.documentElement.scrollWidth > innerWidth, nameHeight: cell.getBoundingClientRect().height, mainScroll: main.scrollWidth > main.clientWidth }
  })()`)
  expect(sizes.bodyOverflow).toBe(false)
  expect(sizes.nameHeight).toBeGreaterThan(30)
  expect(sizes.mainScroll).toBe(true)
  expect(await hitProblems(list)).toEqual([])
}, { timeout: 240_000 })
