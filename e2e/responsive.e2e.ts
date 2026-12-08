// The list in small standalone windows: a long name wraps, and every button of a row stays where it can
// be seen and clicked.
import { expect, test } from 'acdev/test'
import { hitProblems, openList } from './helpers.ts'

async function measure(list: any, longName: string) {
  return list.evaluate<{ bodyOverflow: boolean; nameHeight: number; mainScroll: boolean; described: string[]; buttons: { left: number; right: number; hit: boolean }[] }>(`(() => {
    const cell = [...document.querySelectorAll('td.name')].find((cell) => cell.textContent === ${JSON.stringify(longName)})
    const main = document.querySelector('main')
    // The three columns that only describe a document: type, size, time.
    const described = ['kind', 'size', 'time'].map((name) => getComputedStyle(document.querySelector('#documents th.' + name)).display)
    const buttons = [...cell.closest('tr').querySelectorAll('button')].map((button) => {
      const r = button.getBoundingClientRect()
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
      return { left: r.left, right: r.right, hit: Boolean(hit && button.contains(hit)) }
    })
    return { bodyOverflow: document.documentElement.scrollWidth > innerWidth, nameHeight: cell.getBoundingClientRect().height, mainScroll: main.scrollWidth > main.clientWidth, described, buttons }
  })()`)
}

test('in a narrow window the describing columns fold away and the buttons of a row stay in view', { size: [640, 560] }, async ({ app, acde }) => {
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
  const sizes = await measure(list, longName)
  expect(sizes.bodyOverflow).toBe(false)
  expect(sizes.nameHeight).toBeGreaterThan(30)
  // Nothing to scroll sideways for: the name and the four buttons fit.
  expect(sizes.described).toEqual(['none', 'none', 'none'])
  expect(sizes.mainScroll).toBe(false)
  expect(sizes.buttons).toHaveLength(4)
  for (const button of sizes.buttons) {
    expect(button.left).toBeGreaterThanOrEqual(0)
    expect(button.right).toBeLessThanOrEqual(640)
    expect(button.hit).toBe(true)
  }
  expect(await hitProblems(list)).toEqual([])
}, { timeout: 240_000 })

test('in a window wide enough the describing columns stay', { size: [1000, 640] }, async ({ app, acde }) => {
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
  const sizes = await measure(list, longName)
  expect(sizes.bodyOverflow).toBe(false)
  expect(sizes.described).toEqual(['table-cell', 'table-cell', 'table-cell'])
  expect(sizes.mainScroll).toBe(false)
  for (const button of sizes.buttons) {
    expect(button.left).toBeGreaterThanOrEqual(0)
    expect(button.right).toBeLessThanOrEqual(1000)
    expect(button.hit).toBe(true)
  }
  expect(await hitProblems(list)).toEqual([])
}, { timeout: 240_000 })
