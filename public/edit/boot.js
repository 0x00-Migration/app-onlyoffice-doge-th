// Start script of an editor window.
//
// In a stock ONLYOFFICE Docs installation every editor lives in an iframe that the integration script
// (DocsAPI) creates, and DocsAPI hands the editor its configuration by posting messages into that frame.
// On this runtime frames cannot reach each other's documents, so the editor page is the window's own
// page and this script plays DocsAPI's part in the same window: when the editor announces itself it is
// given the document to open, and the editor's messages are answered.
import { window as self } from 'acde:window'
import { registerActions } from '../actions.js'
import { askForSystemLanguage, editorUrl } from '../editor-url.js'
import { documentOf, exportFile, onLaterRequests, openDocumentWindow, saveToComputer, withExtension } from '../documents.js'

const params = new URLSearchParams(location.search)
const documentId = params.get('doc')
// In a session with one window only the editor was shown in place of the document list: Back leads there.
const backToList = params.get('back') === '1'
// The language the editor is shown in (editor-url.js): Chinese on a system in Chinese, English on any
// other. What this script says to the user is in it too.
const LANG = params.get('lang') || navigator.language || 'en'
const t = (zh, en) => (/^zh/i.test(LANG) ? zh : en)

let editorConfig = null
let docPayload = null
let editorReady = false
let documentOpened = false
let documentReady = false
let openRetryTimer = null
let openRetryCount = 0
let modified = false
// A save can already be in flight when the editor clears `modified`. Keep this until this window's
// explicit save-for-close has completed; another coeditor's save report does not prove this window safe.
let dirty = false
// What the backend knows this window by as one having the document open (sessions.ts).
let holder = null
// What is done once everything typed is in the document's file (close the window, go back to the list).
let afterSave = null
let saveRequestWatchStarted = false
let toolbarWatchStarted = false
// The zoom of the presentation editor in percent, as it tells of it (watchSlides).
let zoomPercent = 100

// The document is given back before the window goes on from it: the backend forgets this window, and the
// session of the document ends with its last window — the next window to open the document waits for the
// document's final save instead of joining the session that is ending, which the editor would refuse.
function releaseDocument(settled = false) {
  if (openRetryTimer) clearTimeout(openRetryTimer)
  const token = holder
  holder = null
  if (!documentId || !token) return
  const url = `/api/documents/${encodeURIComponent(documentId)}/leave?holder=${encodeURIComponent(token)}&settled=${settled ? '1' : '0'}`
  // The page may be going away as this is sent: a beacon outlives it.
  if (typeof navigator.sendBeacon === 'function' && navigator.sendBeacon(url)) return
  fetch(url, { method: 'POST', keepalive: true }).catch(() => {})
}

function go(after) {
  return () => {
    // This path has either saved the exact generation or had nothing to save. An export already queued
    // behind that save may finish with this window gone; a crash or reload does not get this assurance.
    releaseDocument(true)
    after()
  }
}

window.addEventListener('pagehide', () => releaseDocument(false))

const message = document.createElement('p')
message.id = 'editor-window-message'
message.setAttribute('role', 'status')
message.hidden = true
message.style.cssText =
  'position:fixed;top:8px;left:50%;transform:translateX(-50%);z-index:100000;padding:10px 18px;border-radius:8px;' +
  'background:#c0392b;color:#fff;font:14px/1.5 system-ui,sans-serif;max-width:80vw'
document.body.append(message)

// What this script has to say is shown at the top of the window, in red when something went wrong.
function say(text, kind = 'error') {
  message.textContent = text
  message.hidden = !text
  message.style.background = kind === 'info' ? 'rgba(44, 62, 80, 0.94)' : '#c0392b'
}

// What went wrong, in words of this app, followed by what was caught when that says anything.
function errorText(what, caught) {
  const detail = caught instanceof Error ? caught.message : typeof caught === 'string' ? caught : ''
  if (!detail || detail === what) return what
  return /^zh/i.test(LANG) ? `${what}：${detail}` : `${what}: ${detail}`
}

function tellEditor(command, data) {
  // The editor's gateway takes the data of each command by name ("init" carries the configuration as
  // `config`, "openDocument" the document as `doc`), and only accepts messages from its own origin.
  window.postMessage(JSON.stringify({ command, data }), location.origin)
}

// The document is given to the editor once the editor has announced itself and the document is at hand.
function openInEditor() {
  if (!editorReady || !editorConfig || documentOpened) return
  documentOpened = true
  tellEditor('init', { config: editorConfig })
  tellEditor('openDocument', { doc: docPayload })
  scheduleOpenRetry()
}

// A runtime message can very occasionally be lost before the editor has installed its own listener.
// Until the document is ready the user cannot have edited it, so repeating the same init/open is safe.
// Keep trying for a while: on a slow machine the editor's scripts take a while to load, and the message
// that opens the document only lands once that has happened. Give up only after a minute and a half.
const OPEN_RETRY_LIMIT = 12
function scheduleOpenRetry() {
  if (openRetryTimer) clearTimeout(openRetryTimer)
  openRetryTimer = setTimeout(() => {
    if (documentReady) return
    if (openRetryCount >= OPEN_RETRY_LIMIT) {
      say(t('文档打开超时，请关闭窗口后重新打开。', 'The document took too long to open. Close this window and open it again.'))
      return
    }
    openRetryCount++
    tellEditor('init', { config: editorConfig })
    tellEditor('openDocument', { doc: docPayload })
    scheduleOpenRetry()
  }, 8000)
}

async function load() {
  const response = await fetch(`/api/documents/${encodeURIComponent(documentId)}/open`)
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.error || `${t('无法打开文档', 'The document could not be opened')} (HTTP ${response.status})`)
  return body
}

const COLOURS = ['#446795', '#8e44ad', '#16a085', '#c0392b', '#d35400', '#2c3e50', '#7f8c8d', '#27ae60']

// Every window is one editor of its own, so that two windows on one document show as two people. An
// editor is known from the number of its window alone: so each window can tell the editors about the
// others, and all of them agree on who is who.
function editorOfWindow(number) {
  let hash = 0
  for (const digit of String(number)) hash = (hash * 31 + digit.charCodeAt(0)) >>> 0
  // The editors ask about the picture of an editor who has none; a picture made here spares them that.
  const picture =
    `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40">` +
    `<rect width="40" height="40" rx="20" fill="${COLOURS[hash % COLOURS.length]}"/>` +
    `<text x="20" y="27" font-family="sans-serif" font-size="20" font-weight="600" fill="#fff" text-anchor="middle">${10 + (hash % 90)}</text>` +
    `</svg>`
  return {
    id: `window-${number}`,
    name: `${t('编辑者', 'Editor')} ${10 + (hash % 90)}`,
    image: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(picture)}`,
  }
}

function configuration({ document: meta, editor }) {
  return {
    config: {
      lang: params.get('lang') || navigator.language || 'en',
      mode: 'edit',
      callbackUrl: editor.callbackUrl,
      canCoAuthoring: true,
      // The editor asks before it does anything that only the app around it can do.
      canRequestClose: true,
      canRequestSaveAs: false,
      canRequestHistory: false,
      canRequestHistoryClose: false,
      canRequestRestore: false,
      canRequestEditRights: false,
      canRequestRename: false,
      canRequestUsers: false,
      canRequestCreateNew: false,
      canRequestInsertImage: false,
      canRequestMailMergeRecipients: false,
      canRequestCompareFile: false,
      canRequestSharingSettings: false,
      canBackToFolder: false,
      canMakeActionLink: false,
      user: editorOfWindow(self.id),
      customization: {
        about: true,
        feedback: false,
        // The package's help articles are not shipped: they are 390 MB and have no Chinese. The entry
        // would only end in a load error, so the editor does not offer it. There is nowhere to send a
        // suggested feature to either.
        help: false,
        suggestFeature: false,
        // The Save button and Ctrl+S write the document to its file right away.
        forcesave: true,
        goback: { requestClose: true },
        close: { visible: true },
        comments: true,
        zoom: 100,
      },
    },
    doc: {
      fileType: editor.fileType,
      key: editor.key,
      title: editor.title,
      url: editor.url,
      permissions: {
        changeHistory: false,
        chat: false,
        comment: true,
        copy: true,
        download: true,
        edit: true,
        fillForms: true,
        modifyContentControl: true,
        modifyFilter: true,
        // Printing has the editor open a PDF of the document in another frame of the page, which this
        // runtime keeps from it; "下载为 → PDF" makes the same file.
        print: false,
        review: true,
      },
    },
    holder: editor.holder,
  }
}

// A file the document service made (a PDF or a copy to download) is saved where the user chooses.
async function saveDownload(url, suggestedName) {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${t('读取导出的文件失败', 'The exported file could not be read')} (HTTP ${response.status})`)
  const saved = await saveToComputer(new Uint8Array(await response.arrayBuffer()), suggestedName)
  say(saved ? t(`已导出 ${saved}`, `Exported ${saved}`) : t('已取消导出', 'Export cancelled'), 'info')
}

// The editor's "Download as" (its File menu) has the engine make the file and then save it the way a
// browser is made to: a hidden frame is sent to the file's address. This runtime has no download from
// a frame — nothing would arrive — so the engine's one function for it is replaced, and the file is
// saved where the user chooses instead.
//
// Three tiles of the "下载为" panel do not survive that path here. JPG and PNG are rasterised by the
// engine from a canvas this runtime sometimes leaves unpainted, so the engine then keeps silent and no
// file ever arrives (and when one does, it is proposed as "文档.bin", a name without an extension of
// the chosen format, since the engine hands over an address that has none in it). HTML never comes
// back at all. All three the app's own converter makes from the document's file, so the click on such
// a tile is taken over and the copy is made the way the document list makes its exports.
const SERVICE_MADE_FORMATS = ['jpg', 'png', 'html']
let pickedDownloadFormat = null

function watchPickedDownloadFormat() {
  // The tiles watched here are the document editor's; the other editors' downloads (the
  // presentation's JPG/PNG among them) stay with the engine.
  if (!location.pathname.includes('/documenteditor/')) return
  document.addEventListener(
    'click',
    (event) => {
      if (!(event.target instanceof Element)) return
      const tile = event.target.closest('#panel-saveas .format-item')
      if (!tile) return
      const icon = tile.querySelector('[class*="svg-format-"]')
      const match = icon ? /svg-format-([a-z0-9]+)/i.exec(icon.className) : null
      pickedDownloadFormat = match ? match[1].toLowerCase() : null
      if (pickedDownloadFormat && SERVICE_MADE_FORMATS.includes(pickedDownloadFormat)) {
        event.preventDefault()
        event.stopImmediatePropagation()
        void saveServiceCopy(pickedDownloadFormat)
      }
    },
    true,
  )
}

// A copy of the document in one of the formats the engine cannot reliably make here (documents.js).
async function saveServiceCopy(format) {
  try {
    // Upstream's own tile handler closes the file menu before it goes; the taken-over click must too,
    // or the panel stays over the page and every later menu click lands on it.
    const app = window.DE || window.PE || window.SSE
    const left = app && typeof app.getController === 'function' ? app.getController('LeftMenu') : null
    const fileMenu = left && left.leftMenu && typeof left.leftMenu.getMenu === 'function' ? left.leftMenu.getMenu('file') : null
    if (fileMenu && typeof fileMenu.hide === 'function') fileMenu.hide()
    say(t('正在导出…', 'Exporting…'), 'info')
    const bytes = await exportFile(documentId, docPayload.fileType || 'docx', format)
    const saved = await saveToComputer(bytes, withExtension(docPayload.title, format))
    say(saved ? t(`已导出 ${saved}`, `Exported ${saved}`) : t('已取消导出', 'Export cancelled'), 'info')
  } catch (error) {
    say(errorText(t('导出失败', 'Export failed'), error))
  }
}

function takeOverDownloads() {
  const engine = window.AscCommon
  if (!engine) return
  const saveInstead = (url) => {
    // ".../output.docx/<title>.docx": the format is the extension of the file the service made. A file
    // the engine made itself has no such extension; the format the user picked is used instead.
    const extension = new URL(url, location.href).pathname.match(/\.([a-z0-9]+)\/?$/i)
    const name = withExtension(docPayload.title, extension ? extension[1] : pickedDownloadFormat || 'bin')
    saveDownload(url, name).catch((error) => say(errorText(t('导出失败', 'Export failed'), error)))
  }
  // The engine defines that function in a script it loads later (sdk-all.js), by plain assignment.
  // So it is not replaced here — it is made a property that reads as this app's function whatever is
  // assigned to it later; the engine's own assignment is answered by doing nothing.
  Object.defineProperty(engine, 'getFile', {
    configurable: true,
    get: () => saveInstead,
    set: () => {},
  })
}

// Upstream's Close/Back confirmation calls asc_undoAllChanges before requestClose, which would throw
// away the very edit this application is about to save. Those are the only calls here, so make that
// confirmation start our save instead. Cancel still leaves the editor open, as upstream intends.
function protectUnsavedClose() {
  const api = window.Asc && window.Asc.editor
  if (!api || api.__unsavedCloseProtected || typeof api.asc_undoAllChanges !== 'function') return
  api.asc_undoAllChanges = () => saveNow()
  api.__unsavedCloseProtected = true
}

// The document editor's 比较 and 合并 buttons ask the engine to open a local file dialog, which this
// runtime has no way to answer: a click on either only lights the button up, and nothing else happens.
// Their mail-merge neighbour is answered with a message instead, but these two would stay silent dead
// buttons, so the toolbar does not offer them here at all (review/track changes on the same tab work).
function hideUnavailableComparison() {
  for (const id of ['slot-btn-compare', 'slot-btn-combine']) {
    for (const slot of document.querySelectorAll(`#${id}`)) slot.style.display = 'none'
  }
}

// The document and presentation editors copy, cut and paste through this bridge. Their engines ride
// on the page's own copy and paste events (document.execCommand), which this runtime does not perform:
// a chord copy filled only the engine's own buffer, every paste landed nothing, and a copy or a paste
// from the context menu or the toolbar, whose call into the engine answers false, brought up upstream's
// warning dialog. The bridge takes over the engines' three entry points, which is where the chords,
// the context menu and the toolbar all arrive. A copy or a cut is left to the engine (its own buffer
// keeps the formatting of a paste inside the editor) and the selected text is put on the system
// clipboard; a paste of what this editor copied last goes through the engine's own paste, other text
// is handed to the engine as one of its pastes (asc_PasteHtmlAsText, which pastes first and throws
// only in a later callback path, hence the catch). Each answers true: upstream takes a falsy answer for
// "the page cannot do it" and shows its warning dialog.
let clipboardBridgeCopied = ''

const paragraphsOf = (text) =>
  text
    .split(/\r\n|\r|\n/)
    .filter((row) => row !== '')
    .map((row) => '<p>' + row + '</p>')
    .join('')

function bridgeEditorClipboard(api) {
  if (!api || api.__clipboardBridged || typeof api.Paste !== 'function') return
  api.__clipboardBridged = true
  const own = { copy: api.Copy, cut: api.Cut, paste: api.Paste }
  const selected = () => (typeof api.asc_GetSelectedText === 'function' ? api.asc_GetSelectedText() || '' : '')
  const copied = (text) => {
    clipboardBridgeCopied = text
    if (typeof ClipboardItem === 'function' && navigator.clipboard.write) {
      const data = { 'text/plain': new Blob([text], { type: 'text/plain' }) }
      data['text/html'] = new Blob([paragraphsOf(text)], { type: 'text/html' })
      navigator.clipboard.write([new ClipboardItem(data)]).catch(() => navigator.clipboard.writeText(text).catch(() => {}))
    } else {
      navigator.clipboard.writeText(text).catch(() => {})
    }
  }
  api.Copy = function (...args) {
    const text = selected()
    own.copy.apply(api, args)
    if (text) copied(text)
    return true
  }
  api.Cut = function (...args) {
    const text = selected()
    own.cut.apply(api, args)
    if (text) copied(text)
    return true
  }
  api.Paste = function (...args) {
    navigator.clipboard
      .readText()
      .then((text) => {
        if (!text || text === clipboardBridgeCopied) {
          own.paste.apply(api, args)
          return
        }
        try {
          api.asc_PasteHtmlAsText(paragraphsOf(text), text, () => {})
        } catch {
          // The paste has landed; only a follow-up callback path of the engine throws here.
        }
      })
      .catch(() => own.paste.apply(api, args))
    return true
  }
}

function bridgeEditorChords() {
  window.addEventListener(
    'keydown',
    (event) => {
      if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return
      const key = (event.key || '').toLowerCase()
      if (key !== 'c' && key !== 'v' && key !== 'x') return
      const api = window.Asc && window.Asc.editor
      if (!api || !api.__clipboardBridged) return
      // A field of the page (a dialog's, the find panel's) keeps the ordinary meaning of the chords.
      const active = document.activeElement
      if (active && active.id !== 'area_id' && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable)) return
      event.preventDefault()
      event.stopImmediatePropagation()
      if (key === 'v') api.Paste()
      else if (key === 'c') api.Copy()
      else api.Cut()
    },
    true,
  )
}

// Entry points kept apart by name: the same file also carries the other editors' takeovers.
function fixDocumentClipboard() {
  bridgeEditorClipboard(window.Asc && window.Asc.editor)
  bridgeEditorChords()
}

function fixPresentationClipboard() {
  bridgeEditorClipboard(window.Asc && window.Asc.editor)
  bridgeEditorChords()
}

// From the moment the document is open, this runtime draws some of the icons that were on screen before
// that (those of the menu on the left) as black squares. Taking the picture from every icon for a moment
// and giving it back has them drawn properly; icons that appear later are drawn properly from the start.
function redrawIcons() {
  const icons = [...document.querySelectorAll('.icon.toolbar__icon')]
  for (const icon of icons) icon.style.backgroundImage = 'none'
  setTimeout(() => {
    for (const icon of icons) icon.style.backgroundImage = ''
  }, 80)
  setTimeout(compactToolbarText, 250)
}

// Upstream compacts captions when a toolbar is too wide, but a late font/layout measurement can still
// leave one button painted over another. Use the actual hit target as the test, not the language or an
// assumed text width, and reuse upstream's compactwidth layout only for the slots that need it.
function compactToolbarText() {
  const panel = document.querySelector('#toolbar .panel.active')
  if (!panel) return
  const slots = [...panel.querySelectorAll('.btn-slot.text.x-huge')]
  for (let pass = 0; pass < slots.length; pass++) {
    let repaired = false
    for (let i = slots.length - 1; i >= 0; i--) {
      const button = slots[i].querySelector('button')
      if (!button) continue
      const rect = button.getBoundingClientRect()
      if (!(rect.width > 0 && rect.height > 0) || rect.right < 0 || rect.left > innerWidth || rect.bottom < 0 || rect.top > innerHeight) continue
      const target = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
      if (target && (target === button || button.contains(target))) continue
      slots[i].classList.add('compactwidth')
      repaired = true
      break
    }
    if (!repaired) break
  }
}

function watchToolbarTabs() {
  if (toolbarWatchStarted) return
  const toolbar = document.getElementById('toolbar')
  if (!toolbar) return
  toolbarWatchStarted = true
  toolbar.addEventListener('click', (event) => {
    if (event.target instanceof Element && event.target.closest('.tabs a')) setTimeout(compactToolbarText, 250)
  })
}

// This runtime sometimes stops painting the editor's window altogether: the DOM and the saved document
// are fine, but the toolbar, the thumbnails and the slide are no longer drawn. Resizing the window by one
// pixel and back is what makes it paint again — a relayout, and no change to the document.
let repaintNudgeAt = 0
function nudgeWindowForRepaint() {
  if (Date.now() - repaintNudgeAt < 1500) return
  repaintNudgeAt = Date.now()
  const width = innerWidth
  self.setBounds({ width: width - 1 })
  setTimeout(() => self.setBounds({ width }), 60)
}

// The presentation editor draws each slide into a canvas of its own and copies that into the view. On a screen
// with two device pixels per CSS pixel that canvas is a large one (2701x1581), and this runtime stops accepting
// what is drawn on it once the page has had its fill: after some ten redraws in a row — a longer text typed into
// a placeholder — the slide is shown empty, and stays empty, since every redraw goes on ending the same way.
// Each copy into the view is looked at: an empty one has the editor draw the slide into a canvas of another size
// and back (the zoom, which is put back), and draw again by taking the last step back and forward, which leaves
// the presentation as it is.
function watchSlides() {
  const canvas = document.getElementById('id_viewer')
  const context = canvas && canvas.getContext && canvas.getContext('2d')
  const editor = window.Asc && window.Asc.editor
  if (!context || !editor || typeof editor.Undo !== 'function') return
  const copy = context.drawImage
  const probe = document.createElement('canvas')
  probe.width = 1
  probe.height = 1
  const probeContext = probe.getContext('2d')
  let busy = false
  context.drawImage = function (page, ...rest) {
    const drawn = copy.call(this, page, ...rest)
    if (!busy && page && page.width > 1000 && rest.length === 8) {
      busy = true
      setTimeout(() => {
        try {
          // The middle of the canvas is on the slide, which is never transparent.
          probeContext.clearRect(0, 0, 1, 1)
          probeContext.drawImage(page, page.width >> 1, page.height >> 1, 1, 1, 0, 0, 1, 1)
          if (probeContext.getImageData(0, 0, 1, 1).data[3] === 0) {
            // This zoom round trip reports zoom changes of its own; slide reframing keeps out of it.
            zoomCureUntil = Date.now() + 1200
            nudgeWindowForRepaint()
            editor.zoom(zoomPercent + 1)
            editor.zoom(zoomPercent)
            editor.Undo()
            editor.Redo()
          }
        } catch {
          // Nothing can be done about it here; the next slide typed is drawn properly.
        }
        busy = false
      }, 0)
    }
    return drawn
  }
}

// The spreadsheet's grid is repainted in chunks when it is scrolled, and this runtime can leave the old
// chunks on screen: the painted row numbers no longer match the rows they are on. A one-pixel resize of
// the window and back makes it paint the grid correctly again (see nudgeWindowForRepaint).
function watchGridRepaints() {
  const nudge = () => setTimeout(nudgeWindowForRepaint, 300)
  document.addEventListener(
    'wheel',
    (event) => {
      const target = event.target instanceof Element ? event.target : null
      if (target && target.closest('#editor_sdk, #ws-canvas, #ws-canvas-outer')) nudge()
    },
    true,
  )
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'PageDown' || event.key === 'PageUp') nudge()
    },
    true,
  )
  document.addEventListener(
    'pointerup',
    (event) => {
      const target = event.target instanceof Element ? event.target : null
      if (target && target.closest('#ws-v-scrollbar, #ws-h-scrollbar')) nudge()
    },
    true,
  )
}

// The spreadsheet's Ctrl+C, Ctrl+X and Ctrl+V never carried anything on this runtime: the engine
// copies and pastes with document.execCommand("copy"/"paste"), which the page cannot perform here, so
// a copy filled only the engine's own buffer and every paste was lost outright (asc_Paste answered
// false and showed the engine's safety tip instead). All three chords are bridged from the page, where
// both halves work: after the engine has copied or cut (its own buffer, AscCommon.IG.fja, then holds
// the copied cells), their text is handed to the system clipboard; on a paste, the clipboard's text is
// handed to the engine as one of its own pastes (asc_PasteHtmlAsText), as a table of values. A cut
// copies first and then marks the engine's cut, as before; the copied cells are not emptied by the
// paste here. The cell editor keeps the engine's own handling (the chords there act on the text being
// typed).
function fixSpreadsheetClipboard() {
  const engineCopyText = (engine) => {
    const entry = engine && engine.fja && engine.fja.find((item) => Number(item.type) === 1)
    return entry ? String(entry.data) : ''
  }
  const engineCopyHtml = (engine) => {
    const entry = engine && engine.fja && engine.fja.find((item) => Number(item.type) === 2)
    return entry ? String(entry.data) : ''
  }
  const textAsTable = (text) =>
    '<table><tbody>' +
    text
      .split(/\r\n|\r|\n/)
      .filter((row) => row !== '')
      .map((row) => '<tr>' + row.split('\t').map((cell) => '<td>' + cell + '</td>').join('') + '</tr>')
      .join('') +
    '</tbody></table>'
  window.addEventListener(
    'keydown',
    (event) => {
      if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return
      const key = (event.key || '').toLowerCase()
      if (key !== 'c' && key !== 'v' && key !== 'x') return
      const api = window.Asc && window.Asc.editor
      if (!api || api.isCellEdited || typeof api.asc_PasteHtmlAsText !== 'function') return
      const active = document.activeElement
      if (active && active.id !== 'area_id' && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable)) return
      const engine = window.AscCommon && AscCommon.IG
      if (!engine) return
      event.preventDefault()
      event.stopImmediatePropagation()
      if (key === 'v') {
        navigator.clipboard
          .readText()
          .then((text) => {
            if (!text) return
            // The paste itself lands the cells; on this runtime the engine's paste path then trips
            // over its own completion slot (an uncaught TypeError that surfaces as the "使用文档时出
            // 错" dialog), so the call is guarded and the slot is cleared after it.
            try {
              api.asc_PasteHtmlAsText(textAsTable(text), text)
            } catch {
              // the cells are in; nothing else to do here
            }
            setTimeout(() => {
              try {
                if (window.AscCommonExcel && AscCommonExcel.hs && AscCommonExcel.hs.Lr) AscCommonExcel.hs.Lr.cB = null
              } catch {
                // the engine may have been replaced under us; nothing to clear then
              }
            }, 0)
          })
          .catch(() => {})
        return
      }
      api.asc_Copy()
      setTimeout(() => {
        const text = engineCopyText(engine)
        if (!text) return
        const html = engineCopyHtml(engine)
        if (typeof ClipboardItem === 'function' && navigator.clipboard.write) {
          const data = { 'text/plain': new Blob([text], { type: 'text/plain' }) }
          if (html) data['text/html'] = new Blob([html], { type: 'text/html' })
          navigator.clipboard.write([new ClipboardItem(data)]).catch(() => navigator.clipboard.writeText(text).catch(() => {}))
        } else {
          navigator.clipboard.writeText(text).catch(() => {})
        }
        if (key === 'x') api.asc_Cut()
      }, 150)
    },
    true,
  )
}

// The cell styles gallery of the spreadsheet's toolbar is found laid out open when the editor loads:
// its tiles cover the toolbar, the formula bar and the sheet, where they take the clicks meant for
// what is drawn there, until some later layout step closes it. Close it right away, the way closing
// it leaves it; the strip's own button opens it again.
function closeCellStylesGallery(attempt = 0) {
  const open = document.querySelector('#slot-field-styles .combo-cell-styles .btn-group.open')
  if (open) {
    open.classList.remove('open')
    return
  }
  if (attempt < 10) setTimeout(() => closeCellStylesGallery(attempt + 1), 500)
}

// When the current slide changes — a thumbnail pick, adding, duplicating or deleting a slide, undo or
// redo of those, a zoom — the editor draws the slide vertically centred. Once the user has zoomed in
// past the fit zoom this app asks for on open, the slide is taller than the view and the centred
// position hides the top of the slide, where the title placeholder is. After such an event the view
// is scrolled back to the top of the current slide: that is where the engine itself puts the view
// when the user wheels up within a slide, and a scroll that stays inside one slide's range cannot
// change the current slide again, so nothing here moves what the user reads.
let slideFramingWatched = false
let thumbPickedAt = 0
let zoomCureUntil = 0

function slideFramingApi() {
  const api = window.Asc && window.Asc.editor
  if (!api || typeof api.ViewScrollToY !== 'function' || typeof api.GetDocHeightPx !== 'function' || typeof api.getCountPages !== 'function') return null
  const count = api.getCountPages()
  const height = api.GetDocHeightPx()
  if (!(count > 0) || !(height > 0)) return null
  // The slides are stacked without gaps: a slide's top is its index times one slide's share of the
  // total height. The engine clamps any smaller scroll value to this top as well.
  const page = typeof api.getCurrentPage === 'function' ? Math.max(0, api.getCurrentPage()) : 0
  return { api, top: page * Math.floor(height / count) }
}

function reframeSlideSoon() {
  // The editor repaints the changed slide at its centred position first; scroll once that has happened.
  for (const delay of [250, 700]) {
    setTimeout(() => {
      if (fullScreen || Date.now() < zoomCureUntil) return
      const framed = slideFramingApi()
      // The notes and master pages draw a document of their own; their framing is their own.
      if (!framed || (typeof framed.api.asc_IsSlidePageMode === 'function' && !framed.api.asc_IsSlidePageMode())) return
      framed.api.ViewScrollToY(framed.top)
      nudgeWindowForRepaint()
    }, delay)
  }
}

function watchSlideFraming() {
  if (slideFramingWatched) return
  const api = window.Asc && window.Asc.editor
  if (!api || typeof api.asc_registerCallback !== 'function') return
  slideFramingWatched = true
  // A pick on a thumbnail changes the current slide without changing the slide count. A wheel crossing
  // between slides reports the current slide too, and there the engine's own follow-on position is the
  // wanted one: remember the picks, so the next current-slide event is known to be a user's pick.
  let thumbPanel = null
  const bindThumbPicks = (attempt = 0) => {
    thumbPanel = thumbPanel || document.getElementById('id_panel_thumbnails')
    if (!thumbPanel) {
      if (attempt < 20) setTimeout(() => bindThumbPicks(attempt + 1), 500)
      return
    }
    const picked = () => {
      thumbPickedAt = Date.now()
    }
    thumbPanel.addEventListener('pointerdown', picked, true)
    thumbPanel.addEventListener('mousedown', picked, true)
  }
  bindThumbPicks()
  api.asc_registerCallback('asc_onCountPages', () => reframeSlideSoon())
  api.asc_registerCallback('asc_onCurrentPage', () => {
    if (Date.now() - thumbPickedAt < 1500) reframeSlideSoon()
  })
  api.asc_registerCallback('asc_onZoomChange', (percent) => {
    // The editor never posts this event as a message, so the zoom that watchSlides puts back on a
    // wedged canvas would stay the configured 100 % instead of the zoom the user is at.
    if (typeof percent === 'number') zoomPercent = percent
    if (Date.now() >= zoomCureUntil) reframeSlideSoon()
  })
}

// The presentation editor's presenter view (the 演讲者视图放映 item of the two slideshow menus) opens
// a view that stays empty on this runtime: neither its slide canvases nor its controls are ever
// drawn, and Esc does not leave it, so the only way out is closing the document window. The play
// buttons of the quick access toolbar and of the status bar keep their menus with the two working
// items, starting the show from the beginning and from the current slide; the presenter item is
// taken out of both menus.
function hidePresenterViewItem(attempt = 0) {
  const app = window.PE
  if (!app || typeof app.getController !== 'function') return
  const toolbar = app.getController('Toolbar')
  const statusbar = app.getController('Statusbar')
  const menus = [
    toolbar && toolbar.toolbar && toolbar.toolbar.btnPreview && toolbar.toolbar.btnPreview.menu,
    statusbar && statusbar.statusbar && statusbar.statusbar.btnPreview && statusbar.statusbar.btnPreview.menu,
  ].filter(Boolean)
  let pending = menus.length < 2
  for (const menu of menus) {
    const item = (menu.items || []).find((candidate) => candidate && candidate.value === 2)
    if (item && typeof item.setVisible === 'function') item.setVisible(false)
    else pending = true
  }
  if (pending && attempt < 40) setTimeout(() => hidePresenterViewItem(attempt + 1), 500)
}

// The show can also end without the page's fullscreen state being cleared (Esc inside the show).
// While the window is in its show mode, the editor's own preview container tells whether the show
// is still on: once it is gone, the window is given its place and size back.
function watchFullScreenExit() {
  const tick = () => {
    if (fullScreen) {
      const preview = document.getElementById('pe-preview')
      if (!preview || preview.getBoundingClientRect().width === 0) document.exitFullscreen()
    }
    setTimeout(tick, 400)
  }
  setTimeout(tick, 1000)
}

// ONLYOFFICE Docs is used here in a modified version, and its licence asks a modified version to say so
// where the user can see it, with the licence within reach: the editor's About box says it, and shows
// the licence's full text (the backend's /license.txt) on request.
const MODIFIED_ON = '2026-12-11'

function noticeInAbout(attempt = 0) {
  const app = window.DE || window.PE || window.SSE
  const menu = app && typeof app.getController === 'function' ? app.getController('LeftMenu') : null
  const about = menu && menu.leftMenu && typeof menu.leftMenu.getMenu === 'function' ? menu.leftMenu.getMenu('about') : null
  if (!about || typeof about.show !== 'function') {
    if (attempt < 20) setTimeout(() => noticeInAbout(attempt + 1), 500)
    return
  }
  const add = () => {
    const table = about.$el && about.$el.find('#id-about-licensor-info')
    if (!table || !table.length || document.getElementById('app-notice')) return
    const cell = document.createElement('td')
    cell.id = 'app-notice'
    cell.colSpan = 3
    cell.align = 'center'
    cell.className = 'padding-small'
    // One line each, and wrapped inside the box (the styles of the box do not wrap these labels).
    const put = (element, className) => {
      if (className) element.className = className
      element.style.cssText = 'display:block;white-space:normal;overflow-wrap:anywhere;text-align:center'
      cell.append(element)
      return element
    }
    const line = (className, text) => {
      const label = document.createElement('label')
      label.textContent = text
      return put(label, className)
    }
    line('asc-about-desc-name', t('为 Dopame OS 修改的版本', 'Modified version for Dopame OS'))
    line('asc-about-desc', t(
      `修改于 ${MODIFIED_ON}：本版本为适配 Dopame OS 做了修改，基于 Ascensio System SIA 开发的 ONLYOFFICE Docs 10.0.0。`,
      `Modified on ${MODIFIED_ON}: this version was modified for Dopame OS. It is based on ONLYOFFICE Docs 10.0.0 by Ascensio System SIA.`,
    ))
    line('asc-about-desc', t('许可证：GNU Affero General Public License v3 及其附加条款', 'Licence: GNU Affero General Public License v3 with additional terms'))
    const link = document.createElement('a')
    link.href = '/license.txt'
    link.textContent = t('许可证全文', 'Full licence text')
    put(link, '')
    const full = document.createElement('pre')
    full.hidden = true
    full.style.cssText =
      'display:block;max-height:40vh;overflow:auto;text-align:left;font-size:12px;user-select:text'
    cell.append(full)
    link.addEventListener('click', async (event) => {
      event.preventDefault()
      if (!full.textContent) {
        const response = await fetch('/license.txt')
        full.textContent = response.ok ? await response.text() : `${t('读取许可证失败', 'The licence could not be read')} (HTTP ${response.status})`
      }
      full.hidden = !full.hidden
    })
    const row = document.createElement('tr')
    row.append(cell)
    table[0].append(row)
  }
  const show = about.show
  about.show = function (...args) {
    const shown = show.apply(this, args)
    add()
    return shown
  }
  add()
}

function saveNow() {
  // With "forcesave" on, the editor's Save sends everything typed to the document service, which
  // writes the document's file and then reports back.
  dirty = true
  const api = window.Asc && window.Asc.editor
  if (api && typeof api.asc_Save === 'function') api.asc_Save()
}

function onMessage(event) {
  if (event.source !== window || typeof event.data !== 'string') return
  let msg
  try {
    msg = JSON.parse(event.data)
  } catch {
    return
  }
  // Commands are what this script posts; events are what the editor posts.
  if (!msg || typeof msg.event !== 'string') return

  switch (msg.event) {
    case 'onAppReady':
      editorReady = true
      takeOverDownloads()
      openInEditor()
      break
    case 'onDocumentReady':
      documentReady = true
      if (openRetryTimer) clearTimeout(openRetryTimer)
      protectUnsavedClose()
      say('')
      redrawIcons()
      watchToolbarTabs()
      noticeInAbout()
      watchPickedDownloadFormat()
      void watchEditorSaveRequests()
      if (location.pathname.includes('/documenteditor/')) hideUnavailableComparison()
      if (location.pathname.includes('/spreadsheeteditor/')) {
        fixSpreadsheetClipboard()
        closeCellStylesGallery()
        watchGridRepaints()
      }
      if (location.pathname.includes('/presentationeditor/')) {
        // The configured zoom of 100 % is taller than these windows, and the editor then frames the
        // slide so that its top — the title placeholder — is off the view, on open and after every
        // slide change. Ask for the editor's own fit zoom instead: it shows the whole slide, and the
        // editor keeps re-fitting it when the window changes size. The editor applies the configured
        // zoom when the document has loaded, which can come after this event, so the fit is asked
        // for again shortly after — a repeated fit that changes nothing is fine.
        const fitSlides = (attempt = 0) => {
          const slideApi = window.Asc && window.Asc.editor
          if (!slideApi || typeof slideApi.zoomFitToPage !== 'function') return
          slideApi.zoomFitToPage()
          if (attempt < 2) setTimeout(() => fitSlides(attempt + 1), 700)
        }
        fitSlides()
        watchSlides()
        watchSlideFraming()
        hidePresenterViewItem()
        watchFullScreenExit()
      }
      if (location.pathname.includes('/documenteditor/')) fixDocumentClipboard()
      if (location.pathname.includes('/presentationeditor/')) fixPresentationClipboard()
      break
    case 'asc_onZoomChange':
      if (msg.data && typeof msg.data.percent === 'number') zoomPercent = msg.data.percent
      break
    case 'onDocumentStateChange':
      modified = msg.data === true
      if (modified) dirty = true
      break
    case 'onRequestClose':
      // The header's Back button, and the window menu's item to close the document.
      if (backToList) leaveThen(go(() => (location.href = '/')))
      else leaveThen(go(() => self.close()))
      break
    case 'onDownloadAs':
      // What the integrator asked for (the "downloadAs" command to the editor) comes back this way.
      saveDownload(msg.data.url, withExtension(docPayload.title, msg.data.fileType)).catch((error) =>
        say(errorText(t('导出失败', 'Export failed'), error)),
      )
      break
    case 'onRequestEditRights':
      tellEditor('applyEditRights', { allowed: false, message: t('这个应用里不能切换编辑权限', 'Editing permissions cannot be changed in this app') })
      break
    case 'onError':
      say(errorText(t('编辑器出错', 'The editor reported an error'), msg.data && (msg.data.description || msg.data.eventName || '')))
      break
    case 'onRequestUsers': {
      // The editors ask about editors by their id — the one who selected text, wrote a comment — and
      // answer with a list for mentioning people; there is no such list here, every editor is a window.
      const data = msg.data || {}
      const asked = Array.isArray(data.id) ? data.id : [data.id]
      const editors = data.c === 'info' ? asked.filter((id) => typeof id === 'string').map(editorOfId).filter(Boolean) : []
      tellEditor('setUsers', { c: data.c, users: editors })
      break
    }
    case 'onRequestHistory':
    case 'onRequestHistoryData':
    case 'onRequestHistoryClose':
    case 'onRequestRestore':
    case 'onRequestRename':
    case 'onRequestSaveAs':
    case 'onRequestCreateNew':
    case 'onRequestInsertImage':
    case 'onRequestMailMergeRecipients':
    case 'onRequestCompareFile':
    case 'onRequestSharingSettings':
      // Nothing asks for these (the flags above are off); an answer keeps the editor from waiting.
      tellEditor('showMessage', { msg: t('这个功能在这个应用里不可用', 'This feature is not available in this app') })
      break
    default:
      break
  }
}

// Everything typed goes into the document's file before the window goes on to something else.
// The editor's "not modified" event is not that proof: it can arrive before the document service has
// converted and written the file. The backend waits for the exact save generation after every editor
// has flushed, which also keeps a coeditor's unrelated report from finishing this window's close.

// The list exports and the close path save through the backend, which cannot reach into this window.
// Pick up their requests here, where Save can flush changes the document service has not received yet.
async function watchEditorSaveRequests() {
  if (saveRequestWatchStarted) return
  saveRequestWatchStarted = true
  while (holder) {
    try {
      const response = await fetch(
        `/api/documents/${encodeURIComponent(documentId)}/save-request?holder=${encodeURIComponent(holder)}`,
        { cache: 'no-store' },
      )
      if (response.ok) {
        const update = await response.json()
        if (typeof update.request === 'number') await answerEditorSaveRequest(update.request)
      }
    } catch {
      // A save has its own timeout. A temporary polling failure must not break editing or closing.
    }
    if (holder) await new Promise((resolve) => setTimeout(resolve, 400))
  }
}

async function answerEditorSaveRequest(request) {
  let error = ''
  try {
    if (editorHasChanges()) {
      saveNow()
      // This flag clears when the editor's changes have reached the document service. It is not yet
      // proof of a completed file: the backend waits for the save report before it exports the bytes.
      const deadline = Date.now() + 15000
      while (editorHasChanges() && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 100))
      if (editorHasChanges()) throw new Error(t('编辑器还没有把修改提交到文档服务', 'The editor has not handed its changes to the document service yet'))
    }
  } catch (caught) {
    error = caught instanceof Error ? caught.message : String(caught)
  }
  try {
    const response = await fetch(`/api/documents/${encodeURIComponent(documentId)}/save-request`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ holder, request, error }),
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
  } catch (caught) {
    say(errorText(t('导出前的保存没有确认成功', 'The save before the export was not confirmed'), caught))
  }
}

function editorHasChanges() {
  const api = window.Asc && window.Asc.editor
  return modified || Boolean(api && typeof api.isDocumentModified === 'function' && api.isDocumentModified())
}

async function saveForLeaving() {
  const response = await fetch(`/api/documents/${encodeURIComponent(documentId)}/save`, { method: 'POST' })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.error || `${t('保存请求失败', 'The save request failed')} (HTTP ${response.status})`)
}

async function leaveThen(after) {
  if (afterSave) return
  if (!editorHasChanges() && !dirty) {
    after()
    return
  }
  say(t('正在保存…', 'Saving…'), 'info')
  afterSave = after
  const deadline = Date.now() + 35000
  try {
    // The backend's response follows the completed save generation, not just the editor's modified flag.
    // If more was typed while that save was running, flush it too before leaving the window.
    do {
      if (Date.now() >= deadline) throw new Error(t('等待文档保存超时', 'Timed out waiting for the document to be saved'))
      await saveForLeaving()
    } while (editorHasChanges() && Date.now() < deadline)
    if (editorHasChanges()) throw new Error(t('编辑器还有没有保存的修改', 'The editor still has changes that were not saved'))
    dirty = false
    const done = afterSave
    afterSave = null
    done()
  } catch (error) {
    afterSave = null
    say(errorText(t('保存失败', 'Saving failed'), error))
  }
}

self.on('beforeclose', () => {
  leaveThen(go(() => self.close()))
  return false
})

// The document list may be closed while editors are open; the window of this app that has been open
// the longest then is an editor, and that is where what the system or another app asks this app to
// show arrives. It goes to a window of its own; where there is only one window, it takes this one's
// place once everything typed here is saved. The request this window itself was opened for is not one
// of them (see onLaterRequests).
onLaterRequests(async (request) => {
  let doc = null
  try {
    doc = await documentOf(request)
  } catch (error) {
    say(errorText(t('导入失败', 'Import failed'), error))
  }
  if (!doc) return
  try {
    await openDocumentWindow(doc)
  } catch {
    leaveThen(go(() => (location.href = editorUrl(doc.id, doc.kind, { back: backToList }))))
  }
})

// What the assistant and other agents can ask of this app (actions.js) reaches the window of this app
// that has been open the longest, which may be this one. A document asked for is shown in a window of
// its own; where the app has one window only, it takes this one's place once everything typed here is
// in the document's file.
registerActions({
  showHere: (doc) => leaveThen(go(() => (location.href = editorUrl(doc.id, doc.kind, { back: backToList })))),
})

// An editor's id is its window's number ("window-1048576"); anything else is not one of this app's.
function editorOfId(id) {
  const match = /^window-(\d{1,16})$/.exec(id)
  return match ? editorOfWindow(match[1]) : null
}

// The runtime has no Fullscreen API: a window goes full screen as a window state instead. The
// presentation's slide show asks the page for full screen, so that is answered with the window state.
// The window's place and size are remembered and put back when the show is over: the runtime does not
// always return a single window from its full-screen mode on its own.
let fullScreen = false
let fullScreenBounds = null
Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, get: () => true })
Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => (fullScreen ? document.documentElement : null) })
Element.prototype.requestFullscreen = async function () {
  fullScreen = true
  try {
    if (typeof self.getBounds === 'function') fullScreenBounds = self.getBounds()
  } catch {}
  self.requestState('fullscreen')
  document.dispatchEvent(new Event('fullscreenchange'))
}
document.exitFullscreen = async function () {
  fullScreen = false
  self.requestState('normal')
  const bounds = fullScreenBounds
  fullScreenBounds = null
  if (bounds && typeof self.setBounds === 'function') setTimeout(() => self.setBounds(bounds), 200)
  document.dispatchEvent(new Event('fullscreenchange'))
}
// The slide show leaves full screen under the old names of that function (Common.Utils.cancelFullscreen
// looks for these and none other): without them a window stays in full screen once the show is over.
for (const name of ['cancelFullScreen', 'webkitCancelFullScreen', 'mozCancelFullScreen', 'msExitFullscreen']) {
  document[name] = document.exitFullscreen
}
self.on('state', ({ state }) => {
  if (state !== 'fullscreen' && fullScreen) {
    fullScreen = false
    document.dispatchEvent(new Event('fullscreenchange'))
  }
})

async function main() {
  if (!documentId) {
    say(t('没有指定要打开的文档。', 'No document was given to open.'))
    return
  }
  console.log('[boot] start', documentId, location.href)
  window.addEventListener('pagehide', () => console.log('[boot] pagehide', location.href))
  window.addEventListener('message', onMessage)
  // The editor's own scripts (public/edit/modules.js) say so when one of them could not be had.
  window.addEventListener('editor-scripts-failed', (event) => {
    const url = String((event.detail && event.detail.url) || '')
    const file = url.replace(/^.*\/(?:web-apps|sdkjs)\//, '')
    say(t(`编辑器加载失败：没有收到 ${file}。请关闭窗口后重新打开。`, `The editor could not be loaded: ${file} was not received. Close this window and open the document again.`))
  })
  // While the editor's own scripts are coming the page shows nothing but its loading picture. Said so
  // when that takes long, and when nothing came of it: the window is not left waiting without a word.
  const loadingStuck = () => Boolean(window.__editorScripts && window.__editorScripts.failed)
  window.setTimeout(() => {
    if (!editorReady && !loadingStuck()) say(t('编辑器还在加载，请稍候…', 'The editor is still loading…'), 'info')
  }, 15000)
  window.setTimeout(() => {
    if (!editorReady && !loadingStuck()) say(t('编辑器加载超时，请关闭窗口后重新打开。', 'The editor took too long to load. Close this window and open the document again.'))
  }, 150000)
  // Where this window goes on from the document, it names the system's language (editor-url.js).
  askForSystemLanguage()
  // The editor may have posted messages while this script was still loading: the page kept them
  // (see the patch of the editors' pages in vendor/patches), and they are taken over here.
  for (const data of window.__onlyofficeEarlyEvents.splice(0)) onMessage({ source: window, data })
  window.removeEventListener('message', window.__onlyofficeEarlyListener)
  try {
    const loaded = configuration(await load())
    editorConfig = loaded.config
    docPayload = loaded.doc
    holder = loaded.holder
    openInEditor()
  } catch (error) {
    say(errorText(t('无法打开文档', 'The document could not be opened'), error))
  }
}

main()
