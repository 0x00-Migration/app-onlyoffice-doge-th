// The File menu of an editor is shown only once the app pack is in: code.js, the last of the editors' own
// code — one and a half to three megabytes of dialogs and settings — asked for only when the editor is up. Until it
// has come, a click on File did nothing at all in the editors' code: both the toolbar's tab handler and the
// left menu return without a word (LaunchController.isScriptLoaded). On a quick machine that is a moment
// after the document opens; on a
// slow or a busy one it is seconds, and this runtime now and then answers no request at all, when it is ten
// seconds and more: on the Linux CI a click was dead for ten and for thirty seconds, four times, each time in
// a spreadsheet's window, with the document open and nothing to say why. A click made before the pack is in
// is kept now: the window says that the menu is being loaded, and the menu is opened by itself when the
// scripts are (public/edit/boot.js). Here the pack's file is held back for a while after the editor is up.
import { expect, test } from 'acdev/test'
import { clickElement, editorReady, openedInListWindowOnce, ZH_RUN } from './helpers.ts'

// The first asking for the app pack is answered eighteen seconds late; the start script asks again ten
// seconds after the first asking (public/edit/modules.js), and that one is answered at once.
const HELD = `(() => {
  window.__again = new URLSearchParams(location.search).get('again') === '1'
  let held = false
  const originalFetch = window.fetch
  window.fetch = function (input, init) {
    const url = typeof input === 'string' ? input : (input && input.url)
    if (!held && typeof url === 'string' && /\\/main\\/code\\.js$/.test(url)) {
      held = true
      window.__heldPack = url
      return new Promise((resolve, reject) => setTimeout(() => originalFetch.call(this, input, init).then(resolve, reject), 18000))
    }
    return originalFetch.apply(this, arguments)
  }
})()`

// What the window says, in the language of the run.
const STILL_LOADING = ZH_RUN ? '正在准备“文件”菜单，请稍候。' : 'The File menu is still being loaded. One moment.'
const said = "(() => { const said = document.getElementById('editor-window-message'); return said && !said.hidden ? said.textContent : null })()"
const menuUp = "(() => { const panel = document.getElementById('file-menu-panel'); return Boolean(panel && panel.getBoundingClientRect().width > 0) })()"
const shown = (id: string) => `(() => { const e = document.getElementById(${JSON.stringify(id)}); return Boolean(e && e.getBoundingClientRect().height > 0) })()`
// This part of the window's story, without the time of each line.
const STORY = "JSON.stringify((window.__bootTimeline || []).filter((line) => /app pack/.test(line)).map((line) => line.replace(/^\\d+ /, '')))"

for (const kind of ['docx', 'xlsx', 'pptx'] as const) {
  test(`a ${kind} on which File is clicked before the app pack is in says so, and opens the menu when it is`, async ({ acde, app }) => {
    const began = Date.now()
    const editor = await openedInListWindowOnce(acde, app, kind, HELD)
    await editorReady(editor)
    expect(await editor.evaluate<string>('String(window.__heldPack)'), 'the app pack was asked for, and held').toContain('/main/code.js')
    expect(await editor.evaluate('JSON.stringify(window.__again)'), 'the opening was not begun again').toBe('false')
    await editor.focus()
    await clickElement(editor, "document.getElementById('file')")
    // The click is not lost: said at once, and the menu is not up yet.
    await expect.poll(() => editor.evaluate<string | null>(said).catch(() => null), { timeout: 5000 }).toBe(STILL_LOADING)
    expect(await editor.evaluate<boolean>(menuUp), 'the menu is not up before its scripts are').toBe(false)
    // Nothing more is clicked: the menu comes by itself when the pack is in, and the window says no more.
    await expect.poll(() => editor.evaluate<boolean>(menuUp).catch(() => false), { timeout: 45000 }).toBe(true)
    console.log(`[file-menu-early] ${kind}: the menu came by itself ${Date.now() - began} ms after the window was asked for; ${await editor.evaluate<string>(STORY)}`)
    expect(await editor.evaluate<string | null>(said), 'the window says no more').toBeNull()
    // It is the menu: what is used in this app is in it.
    expect(await editor.evaluate<boolean>(shown('fm-btn-settings'))).toBe(true)
    // Said of once in the window's story, and done once.
    const story = JSON.parse(await editor.evaluate<string>(STORY)) as string[]
    expect(story.filter((line) => /before the app pack was in/.test(line)), 'the click kept, said of once').toEqual([
      'File was clicked before the app pack was in: the window says so, and the click is made again when it is',
    ])
    expect(story.filter((line) => /is done as it was asked$/.test(line)).length, 'done once').toBe(1)
  }, { timeout: 240_000 })
}
