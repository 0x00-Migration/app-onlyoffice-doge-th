// The editor page brings itself up through a few hundred scripts. They have to run in the order they
// are asked for, whatever order their answers arrive in, and an answer that is slow or cut off must not
// end the loading (public/edit/modules.js).
import { expect, test } from 'acdev/test'
import { CREATED, editorReady, goToCell, NEW_SHEET, openList, OPEN, pressKeys, readCell } from './helpers.ts'

const PROGRESS = 'window.__editorScripts ? ({ asked: window.__editorScripts.asked, run: window.__editorScripts.run, retried: window.__editorScripts.retried, failed: window.__editorScripts.failed }) : null'

// Interferes with the first request for one script of the editor, however the page goes about loading
// it: through the ordered loader of this app (a fetch), or through a script element as RequireJS's own
// loader does. The answer comes `ms` late, or is cut off (`fail`): once, or every time (`always`).
const interfere = (file: string, options: { ms?: number; fail?: boolean; always?: boolean }) => {
  const { ms = 0, fail = false, always = false } = options
  const pattern = file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return `(() => {
    const match = new RegExp(${JSON.stringify(pattern)})
    const first = (url) => {
      if (typeof url === 'string' && match.test(url) && (${always} || !window.__interferedScript)) {
        window.__interferedScript = url
        return true
      }
      return false
    }
    const originalFetch = window.fetch
    window.fetch = function (input, init) {
      const url = typeof input === 'string' ? input : input.url
      if (first(url)) {
        return new Promise((resolve, reject) => setTimeout(
          () => (${fail} ? reject(new TypeError('Failed to fetch')) : originalFetch.call(this, input, init).then(resolve, reject)), ${ms}))
      }
      return originalFetch.apply(this, arguments)
    }
    const source = Object.getOwnPropertyDescriptor(HTMLScriptElement.prototype, 'src')
    Object.defineProperty(HTMLScriptElement.prototype, 'src', {
      configurable: true,
      enumerable: source.enumerable,
      get() { return source.get.call(this) },
      set(url) {
        if (first(url)) {
          const node = this
          setTimeout(() => {
            if (${fail}) { node.dispatchEvent(new Event('error')); return }
            originalFetch.call(window, url)
              .then((response) => response.text())
              .then((text) => { node.textContent = text; node.dispatchEvent(new Event('load')) }, () => node.dispatchEvent(new Event('error')))
          }, ${ms})
          return
        }
        source.set.call(this, url)
      },
    })
  })()`
}

// In a standalone session the list goes on to the editor in this same window, so the script is in
// place in the editor page before any of the editor's own.
const withScript = (list: any, script: string) =>
  list.addInitScript(`(() => {
    const script = document.createElement('script')
    script.textContent = ${JSON.stringify(script)}
    document.documentElement.append(script)
  })()`)

async function newSpreadsheet(list: any) {
  await list.locator('#new-xlsx').click()
  await expect(list.locator('#status')).toHaveText(`${CREATED} ${NEW_SHEET}`)
}

test('a script that arrives late is run after the ones asked for before it', async ({ acde, app }) => {
  const list = await openList(acde, app ?? undefined)
  // Every component of the editor's interface builds on what BaseView.js defines, without naming it as
  // a dependency. Arriving after them, it used to be run after them too.
  await withScript(list, interfere('common/main/lib/component/BaseView.js', { ms: 3000 }))
  await newSpreadsheet(list)
  await list.locator(`button[aria-label="${OPEN} ${NEW_SHEET}"]`).click()
  await editorReady(list)
  expect(await list.evaluate<string | null>('window.__interferedScript || null')).toContain('BaseView.js')
  const progress = await list.evaluate<any>(PROGRESS)
  expect(progress, 'the editor came up through the ordered loader').not.toBeNull()
  expect(progress.asked).toBeGreaterThan(50)
  expect(progress.run).toBeGreaterThan(50)
  expect(progress.failed).toBeNull()
}, { timeout: 240_000 })

test('a script whose answer is cut off is asked for again', async ({ acde, app }) => {
  const list = await openList(acde, app ?? undefined)
  // The first answer for the toolbar's script is cut off. RequireJS's own loader takes that for the
  // script being gone for good, and the page never comes up.
  await withScript(list, interfere('spreadsheeteditor/main/app/controller/Toolbar.js', { fail: true }))
  await newSpreadsheet(list)
  await list.locator(`button[aria-label="${OPEN} ${NEW_SHEET}"]`).click()
  await editorReady(list)
  expect(await list.evaluate<string | null>('window.__interferedScript || null')).toContain('controller/Toolbar.js')
  const progress = await list.evaluate<any>(PROGRESS)
  expect(progress.retried.length).toBe(1)
  expect(progress.retried[0]).toContain('controller/Toolbar.js')
  expect(progress.failed).toBeNull()
}, { timeout: 240_000 })

test('a script whose answers are slow to come is asked for again while it is waited for, and finishes the loading', async ({ acde, app }) => {
  const list = await openList(acde, app ?? undefined)
  // RequireJS gives up on a module that is not there 30 seconds after loading began; the page then
  // never comes up. Every asking for the editor's toolbar is answered 36 seconds late, as on a machine
  // too busy to answer: it is waited for — the first answer to come is used — and while nothing comes
  // the script is asked for again, so that one asking that never comes costs ten seconds, not a minute.
  await withScript(list, interfere('spreadsheeteditor/main/app/controller/Toolbar.js', { ms: 36000, always: true }))
  await newSpreadsheet(list)
  await list.locator(`button[aria-label="${OPEN} ${NEW_SHEET}"]`).click()
  // Said so in the meantime, in words and not as an error.
  const notice = list.locator('#editor-window-message')
  await expect(notice).toBeVisible({ timeout: 40000 })
  expect(await notice.textContent()).toMatch(/还在加载|still loading/)
  await editorReady(list)
  await expect(notice).toBeHidden()
  expect(await list.evaluate<string | null>('window.__interferedScript || null')).toContain('Toolbar.js')
  const progress = await list.evaluate<any>(PROGRESS)
  // Asked for again every ten seconds while nothing came; none of the askings failed, and the
  // loading was not given up.
  expect(progress.retried.length, 'asked for again while nothing came').toBeGreaterThanOrEqual(2)
  expect(progress.retried.length).toBeLessThanOrEqual(3)
  for (const url of progress.retried) expect(String(url)).toContain('controller/Toolbar.js')
  expect(progress.failed).toBeNull()
  // The editor is there to be used, not merely drawn: a cell takes a value.
  await goToCell(list, 'A1')
  await list.keyboard.insertText('74')
  await pressKeys(list, 'enter')
  await goToCell(list, 'A1')
  expect(await readCell(list)).toBe('74')
}, { timeout: 300_000 })

test('a script that never comes is said so, instead of waiting for good', async ({ acde, app }) => {
  const list = await openList(acde, app ?? undefined)
  await withScript(list, interfere('spreadsheeteditor/main/app/controller/Statusbar.js', { fail: true, always: true }))
  await newSpreadsheet(list)
  await list.locator(`button[aria-label="${OPEN} ${NEW_SHEET}"]`).click()
  const notice = list.locator('#editor-window-message')
  await expect(notice).toBeVisible({ timeout: 60000 })
  expect(await notice.textContent()).toMatch(/编辑器加载失败|could not be loaded/)
  expect(await notice.textContent()).toContain('controller/Statusbar.js')
  const progress = await list.evaluate<any>(PROGRESS)
  expect(typeof progress.failed.url).toBe('string')
  expect(String(progress.failed.url)).toContain('controller/Statusbar.js')
}, { timeout: 240_000 })
