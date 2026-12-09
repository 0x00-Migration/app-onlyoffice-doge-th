// Document list (the "shell"): create, import, open in an editor window, rename, export, delete.
//
// Every document is edited in a window of its own, so the list stays at hand and one document can be
// open in two windows at once. A window of this app starts as this page: a window opened for a request
// (see documents.js) goes on from here to what was asked for.
import { window as self } from 'acde:window'
import { registerActions } from './actions.js'
import { askForSystemLanguage, editorUrl } from './editor-url.js'
import { api, createDocument, documentOf, fileNameOf, importFile, openDocumentWindow, request, saveToComputer } from './documents.js'

// The editors are shown in the system's language (editor-url.js); it is asked for now, so that it is
// known by the time a document is opened.
askForSystemLanguage()

const KIND_LABEL = { docx: '文档', xlsx: '表格', pptx: '演示文稿' }

// How long a window waits for the request it may have been opened for, and for the rest of a burst of
// requests (files opened together from the file manager).
const REQUEST_WAIT_MS = 300
// Both clicks of a double click are one request; the second comes within this time of the first.
const DOUBLE_CLICK_MS = 400
// How long typing in the search must have paused before its result is read out.
const SEARCH_NOTE_MS = 300
// How long after the list went up a window still goes on to the document it was opened for, when the
// request that says so comes only now.
const LATE_REQUEST_MS = 5000

const status = document.querySelector('#status')
const retry = document.querySelector('#retry')
const rows = document.querySelector('#document-rows')
const empty = document.querySelector('#empty')
const noResults = document.querySelector('#no-results')
const search = document.querySelector('#search')
const importInput = document.querySelector('#import-file')
const renameDialog = document.querySelector('#rename-dialog')
const renameForm = document.querySelector('#rename-form')
const renameInput = document.querySelector('#rename-input')
const renameError = document.querySelector('#rename-error')
const deleteDialog = document.querySelector('#delete-dialog')
const deleteText = document.querySelector('#delete-text')
const deleteError = document.querySelector('#delete-error')

let documents = []
let renaming = null
let deleting = null
let renameSerial = 0
let deleteSerial = 0
let renameBusy = false
let deleteBusy = false
let renameFocus = null
let deleteFocus = null
let deleteRowIndex = 0
let searchNote = null

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// State changes are written out as text, so that they can be read by anyone who cannot see the screen.
// What went wrong is marked as such, and stays so until something else happens. Anything that is said
// here is newer than a count of search results that has not been read out yet (see the search box).
function say(text) {
  clearTimeout(searchNote)
  status.textContent = text
  status.dataset.kind = 'info'
}

function complain(text) {
  clearTimeout(searchNote)
  status.textContent = text
  status.dataset.kind = 'error'
}

// A dialog says why it could not do what was asked where the user is looking, not in the status line
// behind it. The message is an alert, so that it is read out as well.
function showError(element, text) {
  element.hidden = false
  element.textContent = text
}

function hideError(element) {
  element.hidden = true
  element.textContent = ''
}

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1048576).toFixed(1)} MB`
}

// This page is in Chinese, and so are its dates, whatever language the runtime reports for the system.
const dayTime = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })

function formatTime(ms) {
  return dayTime.format(new Date(ms))
}

function matches(doc) {
  const needle = search.value.trim().toLowerCase()
  return !needle || doc.title.toLowerCase().includes(needle)
}

// A document that was just made, brought in or renamed is what the user goes on with, so its row is
// kept in the list: a search that would hide it is cleared.
function keepInList(title) {
  if (!matches({ title })) search.value = ''
}

// Every button names its document, so that a button can be told apart from the same button on another row.
function actionButton(label, target, onClick) {
  const button = document.createElement('button')
  button.type = 'button'
  button.textContent = label
  button.setAttribute('aria-label', `${label} ${target}`)
  button.addEventListener('click', () => onClick())
  return button
}

function render() {
  rows.replaceChildren()
  const shown = documents.filter(matches)
  for (const doc of shown) {
    const row = document.createElement('tr')
    row.dataset.id = doc.id

    const name = document.createElement('td')
    name.className = 'name'
    name.textContent = doc.title

    const kind = document.createElement('td')
    kind.className = 'kind'
    kind.textContent = `${KIND_LABEL[doc.kind] || doc.kind}（${doc.ext}）`

    const size = document.createElement('td')
    size.className = 'size'
    size.textContent = formatSize(doc.size)

    const time = document.createElement('td')
    time.className = 'time'
    time.textContent = formatTime(doc.updatedMs)

    const actions = document.createElement('td')
    actions.className = 'actions'
    // The buttons go in a flex row of their own: on this runtime the hit area of an inline-level box is
    // moved by the padding of its parent (see public/edit/compat.css), and a table cell has padding.
    const buttons = document.createElement('div')
    buttons.className = 'row-actions'
    buttons.append(
      actionButton('打开', doc.title, () => openDocument(doc)),
      actionButton('重命名', doc.title, () => startRename(doc)),
      actionButton('导出到本机', doc.title, () => exportDocument(doc)),
      actionButton('删除', doc.title, () => startDelete(doc)),
    )
    actions.append(buttons)

    row.append(name, kind, size, time, actions)
    rows.append(row)
  }
  document.querySelector('#documents').hidden = shown.length === 0
  empty.hidden = documents.length !== 0
  noResults.hidden = documents.length === 0 || shown.length !== 0
}

async function refresh() {
  documents = (await api('/api/documents')).documents
  render()
  // A count must not go stale when a document is made behind the list's back (an action of the assistant,
  // a file brought in from elsewhere). Only a count is replaced; what an operation said stays.
  if (/^共 \d+ 个文档$/.test(status.textContent)) say(`共 ${documents.length} 个文档`)
  else if (/^筛选出 \d+ 个，共 \d+ 个文档$/.test(status.textContent)) {
    say(`筛选出 ${documents.filter(matches).length} 个，共 ${documents.length} 个文档`)
  }
}

let showingList = false
let listWentUpAt = 0

// The list is asked for again by the button this shows when asking failed.
async function showList() {
  showingList = true
  if (!listWentUpAt) listWentUpAt = Date.now()
  retry.hidden = true
  say('正在加载文档列表…')
  try {
    await refresh()
    say(`共 ${documents.length} 个文档`)
  } catch (error) {
    complain(`加载文档列表失败：${error.message}`)
    retry.hidden = false
  }
}

// When the last document of a kind was made: while one is being made it is Infinity.
const madeAt = new Map()

async function newDocument(kind) {
  const last = madeAt.get(kind)
  if (last !== undefined && Date.now() - last < DOUBLE_CLICK_MS) return null
  madeAt.set(kind, Infinity)
  say(`正在新建${KIND_LABEL[kind]}…`)
  let document
  try {
    ;({ document } = await createDocument(kind))
  } catch (error) {
    madeAt.set(kind, 0)
    complain(`新建失败：${error.message}`)
    return null
  }
  // The document exists even if only the list refresh failed; never report that as a failed creation.
  keepInList(document.title)
  await refresh().catch(() => {})
  say(`已新建 ${document.title}`)
  madeAt.set(kind, Date.now())
  return document
}

// A file from the "从本机导入" button.
async function importChosen(file) {
  say(`正在导入 ${file.name}…`)
  let doc
  try {
    doc = await importFile(file)
  } catch (error) {
    complain(`导入 ${file.name} 失败：${error.message}`)
    return null
  }
  keepInList(doc.title)
  await refresh().catch(() => {})
  say(`已导入 ${doc.title}`)
  return doc
}

// The document in a window of its own. Where this app has one window only — it is run on its own,
// without a desktop — the document takes the place of the list, and the editor's Back button leads here.
async function openDocument(doc) {
  say(`正在打开 ${doc.title}…`)
  try {
    await openDocumentWindow(doc)
    say(`已在新窗口打开 ${doc.title}`)
  } catch (error) {
    location.href = editorUrl(doc.id, doc.kind, { back: true })
  }
}

async function exportDocument(doc) {
  say(`正在导出 ${doc.title}…`)
  try {
    const response = await request(`/api/documents/${encodeURIComponent(doc.id)}/file`)
    if (!response.ok) {
      const body = await response.json().catch(() => ({}))
      throw new Error(body.error || `读取文件失败（HTTP ${response.status}）`)
    }
    const saved = await saveToComputer(new Uint8Array(await response.arrayBuffer()), fileNameOf(doc))
    say(saved ? `已导出 ${saved}` : '已取消导出')
  } catch (error) {
    complain(`导出 ${doc.title} 失败：${error.message}`)
  }
}

// What the assistant and other agents can ask of this app (actions.js). This window shows a document in
// place only where the app has one window; and it shows the list, which is brought up to date when an
// action changed it.
registerActions({
  showHere: (doc) => {
    location.href = editorUrl(doc.id, doc.kind, { back: true })
  },
  changed: () => {
    if (showingList) refresh().catch(() => {})
  },
})

// Rebuilding the rows must not throw the keyboard focus away: after a dialog, focus the same row's
// corresponding button, or the row that took the place of a deleted one.
function focusRow(id, action, index = 0) {
  const all = [...rows.querySelectorAll('tr[data-id]')]
  const row = id ? all.find((candidate) => candidate.dataset.id === id) : all[Math.min(index, all.length - 1)]
  const button = row && [...row.querySelectorAll('button')].find((candidate) => candidate.getAttribute('aria-label')?.startsWith(`${action} `))
  if (button) {
    button.focus()
  } else {
    document.querySelector('#new-docx').focus()
  }
}

function restoreFocus(element) {
  if (element && element.isConnected) element.focus()
  else document.querySelector('#new-docx').focus()
}

// Tab and Shift+Tab go round the controls of a dialog that is open, and never on to the page behind it.
// This runtime does not keep them in: from the last control of the dialog they reach the page, and from
// a message of the dialog (which Tab does not go to) the first control of the page.
function keepTabIn(dialog) {
  dialog.addEventListener('keydown', (event) => {
    if (event.key !== 'Tab') return
    const controls = [...dialog.querySelectorAll('button:not(:disabled), input:not(:disabled)')]
    const current = document.activeElement
    const onControl = controls.indexOf(current)
    // On a message: it stands between the controls before it and those after it.
    const before =
      onControl < 0 ? controls.filter((control) => current.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_PRECEDING).length : onControl
    event.preventDefault()
    let at = before + (event.shiftKey ? -1 : onControl < 0 ? 0 : 1)
    if (at >= controls.length) at = 0
    if (at < 0) at = controls.length - 1
    controls[at].focus()
  })
}
keepTabIn(renameDialog)
keepTabIn(deleteDialog)

function startRename(doc) {
  renameSerial++
  renaming = doc
  renameFocus = document.activeElement
  renameBusy = false
  document.querySelector('#rename-save').disabled = false
  hideError(renameError)
  renameInput.removeAttribute('aria-invalid')
  renameInput.value = doc.title
  renameDialog.showModal()
  renameInput.focus()
  renameInput.select()
}

function cancelRename() {
  renameSerial++
  renaming = null
  renameBusy = false
  document.querySelector('#rename-save').disabled = false
  hideError(renameError)
  if (renameDialog.open) renameDialog.close()
  restoreFocus(renameFocus)
}

renameDialog.addEventListener('cancel', (event) => {
  event.preventDefault()
  cancelRename()
})

// The name is being corrected: the reason the last one was refused no longer applies.
renameInput.addEventListener('input', () => {
  if (!renameError.hidden) {
    hideError(renameError)
    renameInput.removeAttribute('aria-invalid')
  }
})

renameForm.addEventListener('submit', async (event) => {
  event.preventDefault()
  const doc = renaming
  if (!doc || renameBusy) return
  const serial = ++renameSerial
  renameBusy = true
  const title = renameInput.value
  const save = document.querySelector('#rename-save')
  save.disabled = true
  try {
    const { document } = await api(`/api/documents/${encodeURIComponent(doc.id)}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title }),
    })
    // A response for a dialog that was cancelled or replaced must not close the new one.
    if (serial !== renameSerial) return
    renaming = null
    renameDialog.close()
    keepInList(document.title)
    await refresh().catch(() => {})
    say(`文件名已改为 ${document.title}`)
    focusRow(doc.id, '重命名')
  } catch (error) {
    // Said in the dialog, which stays open for another try. A name typed meanwhile is not the one refused.
    if (serial === renameSerial && renameInput.value === title) {
      renameInput.setAttribute('aria-invalid', 'true')
      showError(renameError, `重命名失败：${error.message}`)
      if (document.activeElement !== renameInput) renameInput.focus()
    }
  } finally {
    if (serial === renameSerial) {
      renameBusy = false
      save.disabled = false
    }
  }
})
document.querySelector('#rename-cancel').addEventListener('click', cancelRename)

function startDelete(doc) {
  deleteSerial++
  deleting = doc
  deleteFocus = document.activeElement
  deleteBusy = false
  document.querySelector('#delete-confirm').disabled = false
  deleteRowIndex = Math.max(0, [...rows.querySelectorAll('tr[data-id]')].findIndex((row) => row.dataset.id === doc.id))
  deleteText.textContent = `确定删除“${doc.title}”吗？删除后无法恢复。`
  hideError(deleteError)
  deleteDialog.showModal()
}

function cancelDelete() {
  deleteSerial++
  deleting = null
  deleteBusy = false
  document.querySelector('#delete-confirm').disabled = false
  hideError(deleteError)
  if (deleteDialog.open) deleteDialog.close()
  restoreFocus(deleteFocus)
}

deleteDialog.addEventListener('cancel', (event) => {
  event.preventDefault()
  cancelDelete()
})

document.querySelector('#delete-confirm').addEventListener('click', async () => {
  const doc = deleting
  if (!doc || deleteBusy) return
  const serial = ++deleteSerial
  deleteBusy = true
  const confirm = document.querySelector('#delete-confirm')
  confirm.disabled = true
  try {
    await api(`/api/documents/${encodeURIComponent(doc.id)}`, { method: 'DELETE' })
    if (serial !== deleteSerial) return
    deleting = null
    deleteDialog.close()
    await refresh().catch(() => {})
    say(`已删除 ${doc.title}`)
    focusRow(null, '打开', deleteRowIndex)
  } catch (error) {
    if (serial === deleteSerial) {
      showError(deleteError, `删除 ${doc.title} 失败：${error.message}`)
      // The message is what is to be read and acted on now; Tab goes on to "不删除".
      deleteError.focus()
    }
  } finally {
    if (serial === deleteSerial) {
      deleteBusy = false
      confirm.disabled = false
    }
  }
})
document.querySelector('#delete-cancel').addEventListener('click', cancelDelete)
retry.addEventListener('click', () => showList())

document.querySelector('#new-docx').addEventListener('click', () => newDocument('docx'))
document.querySelector('#new-xlsx').addEventListener('click', () => newDocument('xlsx'))
document.querySelector('#new-pptx').addEventListener('click', () => newDocument('pptx'))
document.querySelector('#import').addEventListener('click', () => importInput.click())
importInput.addEventListener('change', async () => {
  const failed = []
  let imported = 0
  for (const file of importInput.files) {
    const doc = await importChosen(file)
    if (doc) {
      imported++
      await openDocument(doc)
    } else {
      failed.push(file.name)
    }
  }
  if (failed.length > 0) complain(`已导入 ${imported} 个；导入失败：${failed.join('、')}`)
  importInput.value = ''
})
// The search filters as the user types; how many documents it leaves is read out once typing pauses, not
// after every letter.
search.addEventListener('input', () => {
  render()
  clearTimeout(searchNote)
  searchNote = setTimeout(() => say(`筛选出 ${documents.filter(matches).length} 个，共 ${documents.length} 个文档`), SEARCH_NOTE_MS)
})

// The licence of ONLYOFFICE Docs, of which this app is a modified version: its full text on request.
const licenceButton = document.querySelector('#licence')
const licenceText = document.querySelector('#licence-text')
licenceButton.addEventListener('click', async () => {
  if (!licenceText.hidden) {
    licenceText.hidden = true
    licenceButton.setAttribute('aria-expanded', 'false')
    return
  }
  licenceButton.disabled = true
  try {
    if (!licenceText.textContent) {
      const response = await fetch('/license.txt')
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      licenceText.textContent = await response.text()
    }
    licenceText.hidden = false
    licenceButton.setAttribute('aria-expanded', 'true')
    licenceText.focus()
  } catch (error) {
    complain(`读取许可证失败：${error.message}`)
  } finally {
    licenceButton.disabled = false
  }
})

// What the system or another app asks this app to show: a document (edit-document), or a file from the
// file manager (open-file), which is imported first. It reaches the window of this app that has been
// open the longest — this one while the list is up, since the list is where the app starts.
//
// A window that shows nothing yet — it was opened for this very request — goes on to show what was
// asked for, unless several things were asked for at once: then it becomes the list, and each goes to
// a window of its own.
let noteRequest = () => {}
const requested = new Promise((resolve) => {
  noteRequest = resolve
})
const requests = []
let handling = false

// A window that was not told by a request what to show becomes the list. That is so for the window the
// app starts with. It is also so for a window opened for a document when the runtime lost its request:
// that window would stay a second list and the document would not open. What its opener left for it
// (documents.js) tells the two apart.
async function becomeList() {
  const left = await request(`/api/window-notes/for/${self.id}`)
    .then((response) => response.json())
    .catch(() => ({}))
  if (left.document) {
    location.href = editorUrl(left.document.id, left.document.kind)
    return
  }
  await showList()
}

self.on('request', (request) => {
  // A request that is nothing does not make this a window that goes on from the list.
  if (request && typeof request === 'object') noteRequest()
  requests.push(request)
  if (!handling) handleRequests()
})

async function handleRequests() {
  handling = true
  try {
    while (requests.length > 0) {
      const docs = []
      const failures = []
      for (;;) {
        for (const request of requests.splice(0)) {
          try {
            const doc = await documentOf(request)
            if (doc) docs.push(doc)
          } catch (error) {
            failures.push(error.message)
          }
        }
        if (requests.length > 0) continue
        // A window that shows nothing yet waits a moment for what may have been asked together.
        if (showingList || docs.length === 0) break
        await pause(REQUEST_WAIT_MS)
        if (requests.length === 0) break
      }
      if (failures.length > 0) complain(`导入失败：${failures.join('；')}`)
      // A window opened for one document shows it here: when nothing else is up in it, and also when
      // its request came late and the list went up first because of that. For this long; after it the
      // list is one the user may be using.
      if (docs.length === 1 && (!showingList || (docs[0].hops > 0 && Date.now() - listWentUpAt < LATE_REQUEST_MS))) {
        location.href = editorUrl(docs[0].id, docs[0].kind)
        return
      }
      if (!showingList) await becomeList()
      if (failures.length > 0) complain(`导入失败：${failures.join('；')}`)
      for (const doc of docs) await openDocument(doc)
    }
  } finally {
    handling = false
  }
}

async function main() {
  // A window opened for a request gets it as soon as the handler above is registered; the list is not
  // loaded in such a window.
  if (await Promise.race([requested.then(() => true), pause(REQUEST_WAIT_MS)])) return
  await becomeList()
}

main()
