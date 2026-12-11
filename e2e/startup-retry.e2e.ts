// A lost initial postMessage must not leave the editor at Loading forever.
import { expect, test } from 'acdev/test'
import { CREATED, NEW_DOC, OPEN, editorReady, openList } from './helpers.ts'

test('a lost initial openDocument message is retried before the user can edit', async ({ acde, app }) => {
  const list = await openList(acde, app ?? undefined)
  const intercept = `(() => {
    const original = window.postMessage.bind(window)
    let dropped = false
    window.postMessage = function (data, ...args) {
      try {
        const message = JSON.parse(data)
        if (message.command === 'openDocument' && !dropped) {
          dropped = true
          sessionStorage.setItem('droppedOpenDocument', 'true')
          return
        }
      } catch {}
      return original(data, ...args)
    }
  })()`
  // In a standalone session the list navigates to the editor in this same window, so the init script
  // runs before the editor's boot code without any product test hook.
  await list.addInitScript(`(() => {
    const script = document.createElement('script')
    script.textContent = ${JSON.stringify(intercept)}
    document.documentElement.append(script)
  })()`)
  await list.locator('#new-docx').click()
  await expect(list.locator('#status')).toHaveText(`${CREATED} ${NEW_DOC}`)
  await list.locator(`button[aria-label="${OPEN} ${NEW_DOC}"]`).click()
  await editorReady(list)
  expect(await list.evaluate("sessionStorage.getItem('droppedOpenDocument') === 'true'")).toBe(true)
}, { timeout: 180_000 })
