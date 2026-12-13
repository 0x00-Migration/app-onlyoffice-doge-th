// Shared drivers for the end-to-end tests. The tests operate on real windows, real pointer events and
// real key chords; DOM evaluation is used for assertions and for finding the element to click.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, test, type Acde, type AppWindow } from 'acdev/test'

export const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

// The list page follows the system's language, as the editors do. The run's language is what the
// backend reads (shell-routes.ts systemLanguage): the environment's LC_MESSAGES/LANG/LC_ALL, and on a
// Mac, where the shell may carry none of them that name a language (LANG=C.UTF-8), the user's first
// language. The words the tests look for come from these constants: Chinese where the run is Chinese,
// otherwise the list's English.
function runIsChinese(): boolean {
  const fromEnvironment = /^([a-z]{2,3})(?:[_-]([A-Za-z]{2,4}))?/.exec(process.env.LC_MESSAGES || process.env.LANG || process.env.LC_ALL || '')
  if (fromEnvironment) return /^zh/i.test(fromEnvironment[1])
  if (process.platform === 'darwin') {
    try {
      const first = /"([a-z]{2,3})/.exec(execFileSync('defaults', ['read', '-g', 'AppleLanguages'], { encoding: 'utf8' }))
      if (first) return /^zh/i.test(first[1])
    } catch {
      // The system does not say: English.
    }
  }
  return false
}
const zhRun = runIsChinese()
/** `test`, but only where the run is Chinese; the list's Chinese-worded tests skip elsewhere. */
export const zhTest = zhRun ? test : test.skip
/** `test`, but only where the run is not Chinese (the list answers in English). */
export const enTest = zhRun ? test.skip : test
export const ZH_RUN = zhRun
export const NEW_DOC = zhRun ? '新文档.docx' : 'New document.docx'
export const NEW_SHEET = zhRun ? '新表格.xlsx' : 'New spreadsheet.xlsx'
export const NEW_SLIDES = zhRun ? '新演示文稿.pptx' : 'New presentation.pptx'
export const CREATED = zhRun ? '已新建' : 'Created'
export const LIST_FAILED = zhRun ? '加载文档列表失败' : 'Could not load the document list'
export const RETRY = zhRun ? '重试' : 'Retry'
export const TOTAL_COUNT = zhRun ? /^共 \d+ 个文档/ : /^(?:1 document|\d+ documents)$/
export const OPEN = zhRun ? '打开' : 'Open'
export const RENAME = zhRun ? '重命名' : 'Rename'
export const EXPORT_TO = zhRun ? '导出到本机' : 'Export'
export const DELETE = zhRun ? '删除' : 'Delete'
/** What the list says after it opened the window of `title`. */
export const openedInNewWindow = (title: string) => (zhRun ? `已在新窗口打开 ${title}` : `Opened ${title} in a new window`)

// A default title written into a test in the days when the list was Chinese-only maps to the name the
// backend gives the new document in the run's language; any other title is the name, in either language.
const DEFAULT_TITLES: Record<string, string> = { '新文档.docx': NEW_DOC, '新表格.xlsx': NEW_SHEET, '新演示文稿.pptx': NEW_SLIDES }

export async function openList(acde: Acde, existing?: AppWindow): Promise<AppWindow> {
  // The editor's language is the system's, which the backend reads from the environment: a run with
  // LANG=en_US.UTF-8 gets the English editors (README, "Checking the core features"). The list page
  // follows the same language, so its settled count is worded either way.
  const list = existing || (await acde.open('onlyoffice', { timeout: 90_000 }))
  await expect(list.locator('#status')).toBeVisible({ timeout: 60_000 })
  await expect.poll(() => list.locator('#status').textContent(), { timeout: 30_000 }).toMatch(/^(共 \d+ 个文档|1 document|\d+ documents)$/)
  return list
}

/** A click on the list that opens a document's window. Under load the runner now and then reports "the page went
 *  away (it reloaded or loaded another document)" for it, although the list is where it was and the window was
 *  opened: that is not failed on — the caller looks for the window, and fails when there is none. Anything else
 *  the click throws is a failure. */
export async function openingClick(list: AppWindow, selector: string): Promise<void> {
  await list.locator(selector).click().catch((error) => {
    if (!/the page went away/.test(String(error))) throw error
  })
}

export async function createAndOpen(acde: Acde, list: AppWindow, button: string, title: string): Promise<AppWindow> {
  const wanted = DEFAULT_TITLES[title] ?? title
  const before = new Set((await acde.windows()).map((window) => window.id))
  await list.locator(button).click()
  await expect(list.locator('#status')).toHaveText(`${CREATED} ${wanted}`)
  // This click opens the document's window (openingClick); the loop below finds that window, and fails when there is none.
  await openingClick(list, `#document-rows button[aria-label="${OPEN} ${wanted}"]`)
  for (let i = 0; i < 100; i++) {
    const added = (await acde.windows()).find((window) => !before.has(window.id))
    if (added) {
      const editor = acde.window({ id: added.id })
      await editorReady(editor)
      return editor
    }
    await pause(250)
  }
  throw new Error('the document did not get a window of its own')
}

/** What the window went through on the way to its document, for the message of an editor that did not become ready. */
const OPENING = `JSON.stringify({
  timeline: (window.__bootTimeline || []).slice(-40),
  title: document.title,
  said: document.getElementById('editor-window-message') ? document.getElementById('editor-window-message').textContent : null,
  windows: [...document.querySelectorAll('.asc-window')].filter((w) => w.getBoundingClientRect().width > 0).map((w) => (w.querySelector('.title')?.textContent || '').trim()),
  masks: [...document.querySelectorAll('.asc-loadmask')].filter((m) => m.getBoundingClientRect().width > 0).map((m) => (m.textContent || '').trim().slice(0, 60)),
})`
/** The story of an opening that the start script began again because the editor stayed at its loading picture (boot.js). */
const OPENING_BEFORE = 'window.__bootBeforeRestart ? JSON.stringify(window.__bootBeforeRestart.slice(-60)) : null'

/**
 * The story of an opening as the run's log can keep it: a line for each step. One long line is cut by
 * the runner at about three hundred characters, which is before the steps that tell of a stall.
 */
function sayTheOpening(story: string | null): void {
  let steps: unknown = null
  try {
    steps = story ? JSON.parse(story) : null
  } catch {
    // Said as it is below.
  }
  if (!Array.isArray(steps)) {
    console.log(`[opening] begun again after it stayed at the loading picture; what went before: ${String(story).slice(0, 240)}`)
    return
  }
  console.log(`[opening] begun again after it stayed at the loading picture: what went before, ${steps.length} steps, oldest first`)
  for (const step of steps) console.log(`[opening]   ${String(step)}`)
}

/** Wait until the editor has loaded its document, not merely until its page has loaded. */
export async function editorReady(editor: AppWindow): Promise<void> {
  try {
    await expect
      .poll(
        async () => {
          try {
            return await editor.evaluate<boolean>(
              "Boolean(document.title.includes(' - ONLYOFFICE') && window.Asc && Asc.editor && typeof Asc.editor.isDocumentModified === 'function' && Asc.editor.asc_GetSelectedText !== undefined && document.getElementById('editor-window-message') && ![...document.querySelectorAll('.asc-loadmask')].some((mask) => mask.getBoundingClientRect().width > 0))",
            )
          } catch {
            // The window starts as the list and navigates to the editor; an evaluation can meet it in between.
            return false
          }
        },
        { timeout: 90_000 },
      )
      .toBe(true)
  } catch (error) {
    let seen = ''
    try {
      seen = await editor.evaluate<string>(OPENING)
    } catch {
      // The page is not there to ask.
    }
    throw new Error(`${String(error).split('\n').slice(0, 4).join(' ')} What the window went through: ${seen}`)
  }
  // Said in the run's log: the opening was one that had to be begun again.
  const before = await editor.evaluate<string | null>(OPENING_BEFORE).catch(() => null)
  if (before) sayTheOpening(before)
  // Said in the run's log too: requests that ended without the editor being told of them, which the start
  // script told it of, and requests it had to ask for again (boot.js).
  const mended = await editor
    .evaluate<string | null>("JSON.stringify([(window.__bootTimeline || []).filter((line) => /it is told now/.test(line)).length, (window.__bootTimeline || []).filter((line) => /it is asked again/.test(line)).length])")
    .catch(() => null)
  if (mended && mended !== '[0,0]') console.log(`[opening] requests the start script told the editor of, and asked for again: ${mended}`)
  await pause(800)
}

// How long a window may take to take the size a test asks of it. The driver waits five seconds, which on a
// loaded runner (the Linux CI) was now and then not enough — the window did come to its size — and the speed
// of that is the runtime's, not what these tests test.
export const RESIZED = { timeout: 30_000 }

const EDITOR_PAGE = { docx: 'documenteditor', xlsx: 'spreadsheeteditor', pptx: 'presentationeditor' } as const
const NEW_TITLE = { docx: NEW_DOC, xlsx: NEW_SHEET, pptx: NEW_SLIDES } as const
const SETTLED_COUNT = /^(共 \d+ 个文档|1 document|\d+ documents)$/
const STATUS_TEXT = "(() => { const status = document.getElementById('status'); return status ? status.textContent : null })()"

/** The document `id` opened in the window the list is in, the way a session with one window opens it (shell.js):
 *  the editor takes the place of the list, and its Back button leads here. The editor is not waited for. */
async function openedHere(list: AppWindow, kind: keyof typeof EDITOR_PAGE, id: string): Promise<void> {
  await list
    .evaluate(`(async () => {
      const locale = await fetch('/api/locale').then((response) => response.json()).then((body) => (body && typeof body.locale === 'string' ? body.locale : null)).catch(() => null)
      const params = new URLSearchParams({ doc: ${JSON.stringify(id)}, frameEditorId: 'editor', parentOrigin: location.origin, lang: locale || navigator.language || 'en', back: '1' })
      location.href = '/web-apps/apps/${EDITOR_PAGE[kind]}/main/index.html?' + params
    })()`)
    .catch(() => {})
}

/**
 * A new document in the window the list is in, for a test that gives the editor's page an init script.
 * The script is given to the list's window before anything else, so the document has to open there: a
 * session with one window shows the editor in it when the user opens the document. On the desktop the
 * editor would get a window of its own, which does not exist while an init script can be given — so there
 * too the list goes to the editor's page the way a session with one window does (editor-url.js, with the
 * Back button leading to the list). The editor is not waited for.
 */
export async function openedInListWindow(
  acde: Acde,
  app: AppWindow | undefined,
  kind: keyof typeof EDITOR_PAGE,
  initScript: string,
  // A window that is already the list and already has the script: the script is not given to it twice.
  existing?: AppWindow,
): Promise<AppWindow> {
  const list = await openList(acde, existing || app)
  if (!existing) await list.addInitScript(initScript)
  await list.locator(`#new-${kind}`).click()
  await expect(list.locator('#status')).toHaveText(`${CREATED} ${NEW_TITLE[kind]}`, { timeout: 30_000 })
  await openedHere(list, kind, await documentId(list, NEW_TITLE[kind]))
  return list
}

/**
 * The same, for a test that counts what its init script saw on the page the document is opened in. The
 * start script begins an opening again when the runtime does not give one of the editor's own scripts
 * (public/edit/boot.js: it happens now and then on the Linux CI, with sdk-all.js), and that is not what
 * such a test is about — what it counted was counted on the page that went. So an opening that was begun
 * again is begun afresh: the window goes back to the list and the document is opened again there, twice
 * at most, and what the test reads is of a page that was not begun again. A test whose restart is the
 * thing it tests (startup-stalled-open, startup-uncome-script, startup-open-timeout) uses
 * openedInListWindow.
 */
export async function openedInListWindowOnce(
  acde: Acde,
  app: AppWindow | undefined,
  kind: keyof typeof EDITOR_PAGE,
  initScript: string,
): Promise<AppWindow> {
  let editor = await openedInListWindow(acde, app, kind, initScript)
  for (let time = 1; ; time++) {
    await editorReady(editor)
    const again = await editor.evaluate<string>('JSON.stringify(window.__again)').catch(() => 'false')
    if (again !== 'true') return editor
    const why = await editor
      .evaluate<string | null>('window.__bootBeforeRestart ? JSON.stringify(window.__bootBeforeRestart.filter((line) => /started again$/.test(line))) : null')
      .catch(() => null)
    if (time > 2) throw new Error(`the opening was begun again three times: ${why || "(the story did not come with the page)"}`)
    console.log(`[opening] begun again for what is not this test's (${why || '(the story did not come with the page)'}): the document is opened afresh, ${time} of 2`)
    // Back to the list, in the same window; the init script stays the window's. Then the document is opened again
    // there — the same document, not another made.
    await editor.evaluate("location.href = '/'").catch(() => {})
    // The window is between its two pages for a moment, and a locator that meets the old page going throws
    // "the page went away": the list is waited for by asking the page.
    await expect.poll(() => editor.evaluate<string | null>(STATUS_TEXT).catch(() => null), { timeout: 60_000 }).toMatch(SETTLED_COUNT)
    await openedHere(editor, kind, await documentId(editor, NEW_TITLE[kind]))
  }
}

/** A sequence of key chords, pressed one after another (a press takes one chord). */
export async function pressKeys(window: AppWindow, keys: string): Promise<void> {
  for (const chord of keys.trim().split(/\s+/)) {
    if (chord) await window.keyboard.press(chord)
  }
}

/** Physical US-layout chords for a string, including the Shift half of shifted punctuation. */
export function physicalKeys(text: string): string {
  const shifted: Record<string, string> = {
    '!': '1', '@': '2', '#': '3', '$': '4', '%': '5', '^': '6', '&': '7', '*': '8', '(': '9', ')': '0',
    '_': '-', '+': '=', '{': '[', '}': ']', '|': '\\', ':': ';', '"': "'", '<': ',', '>': '.', '?': '/', '~': '`',
  }
  return [...text]
    .map((char) => {
      if (char === ' ') return 'space'
      if (char === '\n') return 'enter'
      if (char === '\t') return 'tab'
      if (shifted[char]) return `shift+${shifted[char]}`
      if (/^[A-Z]$/.test(char)) return `shift+${char.toLowerCase()}`
      return char
    })
    .join(' ')
}

export async function selectedText(editor: AppWindow): Promise<string> {
  return editor.evaluate<string>('Asc.editor.asc_GetSelectedText()')
}

export async function documentState(editor: AppWindow): Promise<{ modified: boolean; message: string }> {
  return editor.evaluate(
    "({ modified: Asc.editor.isDocumentModified(), message: document.getElementById('editor-window-message').textContent })",
  )
}

/** A click as a hand makes it: move, press, a short hold, release. */
export async function clickAt(window: AppWindow, x: number, y: number): Promise<void> {
  await window.mouse.move(Math.round(x), Math.round(y))
  await pause(60)
  await window.mouse.down()
  await pause(100)
  await window.mouse.up()
  await pause(250)
}

/** Click the element a JavaScript expression evaluates to, using its actual DOM box. */
export async function clickElement(window: AppWindow, expression: string): Promise<void> {
  let point: { x: number; y: number } | null = null
  for (let i = 0; i < 50; i++) {
    try {
      point = await window.evaluate<{ x: number; y: number } | null>(
        `(() => { const e = ${expression}; if (!e || e.getBoundingClientRect().width === 0) return null; const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`,
      )
    } catch {
      point = null
    }
    if (point) break
    await pause(200)
  }
  if (!point) throw new Error(`nothing to click for ${expression}`)
  await clickAt(window, point.x, point.y)
}

/** A collapsed selection's caret, in page coordinates, from the editor's own geometry. */
export async function caret(editor: AppWindow): Promise<{ x: number; y: number }> {
  return editor.evaluate<{ x: number; y: number }>(`(() => {
    const bounds = Asc.editor.asc_GetSelectionBounds()
    const viewer = document.getElementById('id_viewer').getBoundingClientRect()
    return { x: viewer.x + bounds[0][0], y: viewer.y + (bounds[2][1] + bounds[3][1]) / 2 }
  })()`)
}

export async function readCell(editor: AppWindow): Promise<string> {
  return editor.evaluate<string>('Asc.editor.asc_getCellInfo().text')
}

export async function cellInfo(editor: AppWindow): Promise<unknown> {
  return editor.evaluate('Asc.editor.asc_getCellInfo()')
}

/** Type a cell reference into the spreadsheet's name box, as a user does. */
export async function goToCell(editor: AppWindow, name: string): Promise<void> {
  await editor.focus()
  await expect(editor.locator('#ce-cell-name')).toBeVisible({ timeout: 30_000 })
  await clickElement(editor, "document.getElementById('ce-cell-name')")
  await expect
    .poll(() => editor.evaluate<string>("document.activeElement && document.activeElement.id"), { timeout: 10_000 })
    .toBe('ce-cell-name')
  await pressKeys(editor, 'ctrl+a')
  await editor.keyboard.insertText(name)
  await pressKeys(editor, 'enter')
  await expect
    .poll(
      () => editor.evaluate<string>("String(Asc.editor.asc_getActiveRangeStr()).replace(/\\$/g, '').split(':')[0]"),
      { timeout: 10_000 },
    )
    .toBe(name)
}

/** Check visible interactive elements against their actual hit areas, including their edges. */
export async function hitProblems(window: AppWindow, rootExpression = 'null', ignoreSelector = ''): Promise<unknown[]> {
  return window.evaluate(`(() => {
    const root = ${rootExpression}
    const visible = (e) => {
      for (let n = e; n && n !== document.body; n = n.parentElement) {
        const s = getComputedStyle(n)
        if (s.display === 'none' || s.visibility === 'hidden' || s.opacity === '0') return false
      }
      const r = e.getBoundingClientRect()
      if (!(r.width > 1 && r.height > 1 && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight)) return false
      // A partially clipped control is not a click target in the part that is not drawn. Do not report
      // it as a hit defect while its scroll container has not brought it fully into view.
      for (let n = e.parentElement; n && n !== document.body; n = n.parentElement) {
        const s = getComputedStyle(n)
        if (s.overflow === 'visible' && s.overflowX === 'visible' && s.overflowY === 'visible') continue
        const clip = n.getBoundingClientRect()
        if (r.left < clip.left || r.right > clip.right || r.top < clip.top || r.bottom > clip.bottom) return false
      }
      return true
    }
    const selector = 'button, a[href], input, select, [role=button], [role=menuitem], [role=tab], [role=option], [role=checkbox], [role=radio], [type=checkbox], [type=radio], .menu-item, .format-item, .dlg-btn'
    const out = []
    for (const e of (root || document).querySelectorAll(selector)) {
      if (${JSON.stringify(ignoreSelector)} && e.matches(${JSON.stringify(ignoreSelector)})) continue
      // A disabled control is not expected to be a pointer target. In particular this runtime's
      // elementFromPoint skips disabled combobox arrows; that is not a defect in an enabled control.
      if (e.matches(':disabled, [aria-disabled="true"], .disabled')) continue
      if (!visible(e)) continue
      const r = e.getBoundingClientRect()
      const midX = r.x + r.width / 2, midY = r.y + r.height / 2
      const hits = (x, y) => { const t = document.elementFromPoint(x, y); return Boolean(t && (t === e || e.contains(t))) }
      if (!hits(midX, midY)) {
        const target = document.elementFromPoint(midX, midY)
        out.push({
          what: e.tagName + '.' + String(e.className).slice(0, 35), rect: [r.x, r.y, r.width, r.height], center: false,
          target: target ? target.tagName + '.' + String(target.className).slice(0, 45) : 'nothing',
          parents: (() => { const chain = []; for (let n = e.parentElement; n && chain.length < 5; n = n.parentElement) { const s = getComputedStyle(n); chain.push(n.tagName + '.' + String(n.className).slice(0, 24) + ' pad=' + s.padding + ' display=' + s.display) } return chain })(),
        })
        continue
      }
      let left = 0, top = 0
      for (let k = 1; k <= 24 && !hits(r.x + k, midY); k++) left = k
      for (let k = 1; k <= 24 && !hits(midX, r.y + k); k++) top = k
      if (left > 1 || top > 1) {
        const target = document.elementFromPoint(top > 1 ? midX : r.x + 1, top > 1 ? r.y + 1 : midY)
        out.push({
          what: e.tagName + '.' + String(e.className).slice(0, 35), rect: [r.x, r.y, r.width, r.height], center: true, left, top,
          edgeTarget: target ? target.tagName + '.' + String(target.className).slice(0, 45) : 'nothing',
          edgeParents: (() => { const chain = []; for (let n = target && target.parentElement; n && chain.length < 5; n = n.parentElement) { const s = getComputedStyle(n); chain.push(n.tagName + '.' + String(n.className).slice(0, 24) + ' pad=' + s.padding + ' display=' + s.display) } return chain })(),
        })
      }
    }
    return out
  })()`)
}

/** Assert that a file has been written by the app's document service, not just that the editor says so. */
/** The id of the row whose title is exactly `title`. */
export async function documentId(list: AppWindow, title: string): Promise<string> {
  const wanted = DEFAULT_TITLES[title] ?? title
  return list.evaluate<string>(`(() => {
    const row = [...document.querySelectorAll('#document-rows tr[data-id]')].find((row) => row.querySelector('td.name')?.textContent === ${JSON.stringify(wanted)})
    if (!row) throw new Error('no document named ' + ${JSON.stringify(wanted)})
    return row.dataset.id
  })()`)
}

export function savedFile(home: string, id: string, ext: string): string {
  // A test session's HOME and its XDG data directory are siblings of the same temporary root.
  return path.resolve(home, '..', 'data', 'acde', 'apps', 'onlyoffice', 'documents', id, `original.${ext}`)
}

/** Open a row that already exists, returning the new editor window. */
export async function openExisting(acde: Acde, list: AppWindow, title: string): Promise<AppWindow> {
  const before = new Set((await acde.windows()).map((window) => window.id))
  await clickElement(list, `[...document.querySelectorAll('#document-rows tr[data-id]')].find((row) => row.querySelector('td.name')?.textContent === ${JSON.stringify(DEFAULT_TITLES[title] ?? title)}).querySelector('button[aria-label^="${OPEN} "]')`)
  for (let i = 0; i < 100; i++) {
    const added = (await acde.windows()).find((window) => !before.has(window.id))
    if (added) {
      const editor = acde.window({ id: added.id })
      await editorReady(editor)
      return editor
    }
    await pause(250)
  }
  throw new Error(`no editor window for ${title}`)
}

/** Save through the editor, then close its window, which waits for the final save before going away. */
export async function saveAndClose(editor: AppWindow): Promise<void> {
  await pressKeys(editor, 'ctrl+s')
  // This is the editor's own Close command, which goes through the app's save-before-close path.
  // The test driver's window.close() is an immediate runtime close and deliberately bypasses beforeclose.
  await clickElement(editor, "document.getElementById('file')")
  await clickElement(editor, fileItem('关闭文件', 'Close File'))
  await editor.waitFor({ state: 'closed', timeout: 30_000 })
}

/** The text leaf of a File menu item, including its icon, as a clickable element. */
/** A toolbar button identified by its icon, not by a generated id that another tab can reuse. */
export function toolbarIconButton(iconClass: string): string {
  return `(() => {
    const visible = (e) => { for (let n = e; n && n !== document.body; n = n.parentElement) { const s = getComputedStyle(n); if (s.display === 'none' || s.visibility === 'hidden') return false } return e.getBoundingClientRect().width > 0 }
    const icon = [...document.querySelectorAll('#toolbar i.${iconClass}')].find(visible)
    return icon ? icon.closest('button') : null
  })()`
}

export function fileItem(...texts: string[]): string {
  const wanted = JSON.stringify(texts)
  return `(() => {
    const visible = (e) => { for (let n = e; n && n !== document.body; n = n.parentElement) { const s = getComputedStyle(n); if (s.display === 'none' || s.visibility === 'hidden') return false } return e.getBoundingClientRect().width > 0 }
    const labels = ${wanted}
    const all = [...document.querySelectorAll('#file-menu-panel *')].filter((e) => visible(e) && labels.includes(e.textContent.trim()))
    return all.find((e) => ![...e.children].some((child) => labels.includes(child.textContent.trim()))) || null
  })()`
}

/** Download the open document through the editor's File > Download As, with the save picker answered. */
export async function downloadAs(acde: Acde, editor: AppWindow, format: string, output: string): Promise<void> {
  await acde.chooseSaveFile(output)
  await clickElement(editor, "document.getElementById('file')")
  await clickElement(editor, fileItem('下载为', 'Download As'))
  await clickElement(editor, `[...document.querySelectorAll('#panel-saveas .format-item')].find((tile) => tile.querySelector('.svg-format-${format}'))`)
  // The format warning, and the spreadsheet's PDF settings, both end in the dialog's primary button.
  await pause(800)
  const primary = "(() => { const w = [...document.querySelectorAll('.asc-window')].find((w) => w.getBoundingClientRect().width > 0); if (!w) return null; return [...w.querySelectorAll('.footer button')].find((b) => b.classList.contains('primary') || /保存|下载|OK|确定|是/.test(b.textContent)) || null })()"
  for (let i = 0; i < 8 && !existsSync(output); i++) {
    const hasDialog = await editor.evaluate(`Boolean(${primary})`)
    if (hasDialog) await clickElement(editor, primary)
    await pause(700)
  }
  await expect.poll(() => existsSync(output) && readFileSync(output).byteLength > 0, { timeout: 60_000 }).toBe(true)
}

/** Read a PDF's text with pdftotext (installed in CI; the development machine has it in its tools). */
export function pdfText(file: string): string {
  const mac = path.join(process.env.HOME || '', '.zcode/preinstalled-tools/production/bin/pdftotext')
  const command = process.env.PDFTOTEXT || (existsSync(mac) ? mac : 'pdftotext')
  return execFileSync(command, [file, '-'], { encoding: 'utf8' })
}
