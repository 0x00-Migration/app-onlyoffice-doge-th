// A script of the editor page that is asked for and never answered. The page brings itself up through
// a few hundred scripts asked for in parallel; when this runtime answered none to one of them, the
// start script waited sixty seconds before asking again, and the window said "still loading" all that
// minute (seen on the Linux CI, on a page that had just been begun again). It asks again after ten
// seconds now, the first asking being left to come if it will: whichever answer comes first is used
// (public/edit/modules.js). Here the first asking of one script is never answered: nothing comes of
// it, and it is not cut off either.
import { expect, test } from 'acdev/test'
import { editorReady, openedInListWindowOnce } from './helpers.ts'

const PROGRESS = 'window.__editorScripts ? ({ asked: window.__editorScripts.asked, run: window.__editorScripts.run, retried: window.__editorScripts.retried, failed: window.__editorScripts.failed }) : null'

// The first asking of the editor's BaseView.js is never answered. Every later asking is as always.
const NEVER_ANSWERED = `(() => {
  window.__again = new URLSearchParams(location.search).get('again') === '1'
  let held = false
  const originalFetch = window.fetch
  window.fetch = function (input, init) {
    const url = typeof input === 'string' ? input : (input && input.url)
    if (!held && typeof url === 'string' && /\\/component\\/BaseView\\.js$/.test(url)) {
      held = true
      window.__heldScript = url
      return new Promise(() => {})
    }
    return originalFetch.apply(this, arguments)
  }
})()`

// How long the opening may take with the script held: asked again at ten seconds, then the page as
// always. Without this the asking is not made again for sixty seconds.
const OPENED_WITHIN = 45000

for (const kind of ['docx', 'pptx', 'xlsx'] as const) {
  test(`a ${kind} is opened although the first asking for one of the editor's scripts is never answered`, async ({ acde, app }) => {
    const editor = await openedInListWindowOnce(acde, app, kind, NEVER_ANSWERED)
    await editorReady(editor)
    // Counted on the page the document was opened in, from that page's start: an opening that the start
    // script began again, and the helper then began afresh, is not in it.
    const took = await editor.evaluate<number>('Math.round(performance.now())')
    const progress = await editor.evaluate<any>(PROGRESS)
    const held = await editor.evaluate<string>('String(window.__heldScript)')
    console.log(`[unanswered] ${kind}: ready ${took} ms after its page began; held ${held}; asked again ${JSON.stringify(progress.retried)}`)
    expect(held, 'the script was held').toContain('BaseView.js')
    expect(progress.failed).toBeNull()
    expect(progress.retried.filter((url: string) => /BaseView\.js$/.test(url)).length, 'asked again while nothing came').toBe(1)
    // Asked again after ten seconds, not after sixty.
    expect(took).toBeLessThan(OPENED_WITHIN)
    await expect(editor.locator('#editor-window-message')).toBeHidden()
  }, { timeout: 240_000 })
}
