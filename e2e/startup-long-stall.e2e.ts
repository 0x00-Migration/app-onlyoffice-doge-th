// A lost init/openDocument for a long time must not end in a stuck window: the open retry keeps going
// until the editor is ready, and no reload or navigation is needed to get there.
import { expect, test } from 'acdev/test'
import { CREATED, NEW_DOC, OPEN, editorReady, openList } from './helpers.ts'

test('an editor that misses its open message for 25 seconds still opens without a reload', async ({ acde, app }) => {
  const list = await openList(acde, app ?? undefined)
  const intercept = `(() => {
    const start = Number(localStorage.getItem('stallDropStart') || Date.now())
    localStorage.setItem('stallDropStart', String(start))
    const original = window.postMessage.bind(window)
    window.postMessage = function (data, ...args) {
      try {
        const message = JSON.parse(data)
        if ((message.command === 'init' || message.command === 'openDocument') && Date.now() - start < 25000) return
      } catch {}
      return original(data, ...args)
    }
    // Any navigation away from this page would be the recovery: with the persistent retry none is needed.
    window.addEventListener('pagehide', () => {
      if (!localStorage.getItem('stallReloaded')) localStorage.setItem('stallReloaded', 'true')
    })
  })()`
  await list.addInitScript(`(() => {
    const script = document.createElement('script')
    script.textContent = ${JSON.stringify(intercept)}
    document.documentElement.append(script)
  })()`)
  await list.locator('#new-docx').click()
  await expect(list.locator('#status')).toHaveText(`${CREATED} ${NEW_DOC}`)
  await list.locator(`button[aria-label="${OPEN} ${NEW_DOC}"]`).click()
  // The first retries are all dropped, so the document can only come up after more than two of them.
  await editorReady(list)
  // No reload or navigation happened to get there.
  expect(await list.evaluate("localStorage.getItem('stallReloaded') === null")).toBe(true)
}, { timeout: 240_000 })
