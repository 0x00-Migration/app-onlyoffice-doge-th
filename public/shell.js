// Document list (the "shell"): create, import, open in an editor window, rename, export, delete.
//
// Every document is edited in a window of its own, so the list stays at hand and one document can be
// open in two windows at once. A window of this app starts as this page: a window opened for a request
// (see documents.js) goes on from here to what was asked for.
//
// The page is in the system's language, the same one the editors are (editor-url.js): the markup above
// carries no words at all, so the first paint is already in the right language — the language is asked
// for with a short wait, and the runtime's answer stands in for it if it does not come.
import { window as self } from 'acde:window'
import { registerActions } from './actions.js'
import { askForSystemLanguage, editorUrl, language } from './editor-url.js'
import { api, createDocument, documentOf, fileNameOf, importFile, openDocumentWindow, request, saveToComputer } from './documents.js'

// The editors are shown in the system's language (editor-url.js); it is asked for now, so that it is
// known by the time a document is opened.
const askingForLanguage = askForSystemLanguage()

// How long a window waits for the request it may have been opened for, and for the rest of a burst of
// requests (files opened together from the file manager).
const REQUEST_WAIT_MS = 300
// How long the system's language is waited for before the runtime's answer stands in for it.
const LANGUAGE_WAIT_MS = 500
// Both clicks of a double click are one request; the second comes within this time of the first.
const DOUBLE_CLICK_MS = 400
// How long typing in the search must have paused before its result is read out.
const SEARCH_NOTE_MS = 300
// How long after the list went up a window still goes on to the document it was opened for, when the
// request that says so comes only now.
const LATE_REQUEST_MS = 5000

// The words of the page. The Chinese one is what the page always said; the English one is what it says
// anywhere else, as the editors do.
const WORDS = {
  zh: {
    htmlLang: 'zh-CN',
    navLabel: '新建和导入',
    newDocx: '新建文档',
    newXlsx: '新建表格',
    newPptx: '新建演示文稿',
    import: '从本机导入',
    search: '搜索文档',
    loading: '正在加载文档列表…',
    retry: '重试',
    caption: '文档列表',
    columnName: '名称',
    columnKind: '类型',
    columnSize: '大小',
    columnTime: '修改时间',
    columnActions: '操作',
    noResults: '没有匹配的文档。换个关键词试试。',
    empty: '还没有文档。点“新建文档”，或点“从本机导入”打开一个 docx / xlsx / pptx 文件。',
    licenceNote:
      '，由 Ascensio System SIA 开发，许可证为 GNU Affero General Public License v3 及其附加条款。本应用是为适配 Dopame OS 做了修改的版本（修改于 2026-12-11），不是 ONLYOFFICE 的官方发行版。',
    licence: '许可证全文',
    licenceFailed: '读取许可证失败',
    renameTitle: '重命名文档',
    renameNameLabel: '文件名',
    renameCancel: '取消',
    renameSave: '重命名',
    renameDone: (title) => `文件名已改为 ${title}`,
    renameFailed: '重命名失败',
    deleteTitle: '删除文档',
    deleteQuestion: (title) => `确定删除“${title}”吗？删除后无法恢复。`,
    deleteCancel: '不删除',
    deleteConfirm: '删除',
    deleteDone: (title) => `已删除 ${title}`,
    deleteFailed: (title) => `删除 ${title} 失败`,
    open: '打开',
    rename: '重命名',
    exportToComputer: '导出到本机',
    delete: '删除',
    opening: '正在打开文档…',
    kind: { docx: '文档', xlsx: '表格', pptx: '演示文稿' },
    kindCell: (label, ext) => `${label}（${ext}）`,
    action: { docx: '新建文档', xlsx: '新建表格', pptx: '新建演示文稿' },
    creating: (label) => `正在新建${label}…`,
    createFailed: '新建失败',
    created: (title) => `已新建 ${title}`,
    importing: (name) => `正在导入 ${name}…`,
    importFailed: (name) => `导入 ${name} 失败`,
    imported: (title) => `已导入 ${title}`,
    importFailedSummary: (imported, failed) => `已导入 ${imported} 个；导入失败：${failed}`,
    importFailedList: (failures) => `导入失败：${failures}`,
    openingDocument: (title) => `正在打开 ${title}…`,
    openedInNewWindow: (title) => `已在新窗口打开 ${title}`,
    exporting: (title) => `正在导出 ${title}…`,
    readFailed: (status) => `读取文件失败（HTTP ${status}）`,
    exported: (name) => `已导出 ${name}`,
    exportCancelled: '已取消导出',
    exportFailed: (title) => `导出 ${title} 失败`,
    count: (n) => `共 ${n} 个文档`,
    countPattern: /^共 \d+ 个文档$/,
    filtered: (shown, total) => `筛选出 ${shown} 个，共 ${total} 个文档`,
    filteredPattern: /^筛选出 \d+ 个，共 \d+ 个文档$/,
    listFailed: '加载文档列表失败',
    dateTime: new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }),
    backendUnreachable: '无法连接到应用的后台',
    requestFailed: (status) => `请求失败（HTTP ${status}）`,
  },
  en: {
    htmlLang: 'en',
    navLabel: 'New and import',
    newDocx: 'New document',
    newXlsx: 'New spreadsheet',
    newPptx: 'New presentation',
    import: 'Import from this computer',
    search: 'Search documents',
    loading: 'Loading the document list…',
    retry: 'Retry',
    caption: 'Document list',
    columnName: 'Name',
    columnKind: 'Type',
    columnSize: 'Size',
    columnTime: 'Modified',
    columnActions: 'Actions',
    noResults: 'No matching documents. Try another word.',
    empty: 'No documents yet. Click “New document”, or open a docx / xlsx / pptx file with “Import from this computer”.',
    licenceNote:
      ', developed by Ascensio System SIA, licensed under the GNU Affero General Public License v3 with additional terms. This application is a version modified for Dopame OS (modified on 2026-12-11), not an official ONLYOFFICE distribution.',
    licence: 'Full licence',
    licenceFailed: 'Could not read the licence',
    renameTitle: 'Rename document',
    renameNameLabel: 'File name',
    renameCancel: 'Cancel',
    renameSave: 'Rename',
    renameDone: (title) => `Renamed to ${title}`,
    renameFailed: 'Rename failed',
    deleteTitle: 'Delete document',
    deleteQuestion: (title) => `Delete “${title}”? This cannot be undone.`,
    deleteCancel: 'Keep',
    deleteConfirm: 'Delete',
    deleteDone: (title) => `Deleted ${title}`,
    deleteFailed: (title) => `Could not delete ${title}`,
    open: 'Open',
    rename: 'Rename',
    exportToComputer: 'Export',
    delete: 'Delete',
    opening: 'Opening the document…',
    kind: { docx: 'Document', xlsx: 'Spreadsheet', pptx: 'Presentation' },
    kindCell: (label, ext) => `${label} (${ext})`,
    action: { docx: 'document', xlsx: 'spreadsheet', pptx: 'presentation' },
    creating: (label) => `Creating a ${label}…`,
    createFailed: 'Could not create the document',
    created: (title) => `Created ${title}`,
    importing: (name) => `Importing ${name}…`,
    importFailed: (name) => `Could not import ${name}`,
    imported: (title) => `Imported ${title}`,
    importFailedSummary: (imported, failed) => `Imported ${imported}; failed: ${failed}`,
    importFailedList: (failures) => `Import failed: ${failures}`,
    openingDocument: (title) => `Opening ${title}…`,
    openedInNewWindow: (title) => `Opened ${title} in a new window`,
    exporting: (title) => `Exporting ${title}…`,
    readFailed: (status) => `Could not read the file (HTTP ${status})`,
    exported: (name) => `Exported ${name}`,
    exportCancelled: 'Export cancelled',
    exportFailed: (title) => `Could not export ${title}`,
    count: (n) => (n === 1 ? '1 document' : `${n} documents`),
    countPattern: /^(?:1 document|\d+ documents)$/,
    filtered: (shown, total) => `${shown} of ${total} documents shown`,
    filteredPattern: /^\d+ of \d+ documents shown$/,
    listFailed: 'Could not load the document list',
    dateTime: new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' }),
    backendUnreachable: 'Could not reach the app’s backend',
    requestFailed: (status) => `The request failed (HTTP ${status})`,
  },
}

let T = null // the words, of the language the page is in; nothing is painted before they are known

// An error of the backend (documents.js) may name a message instead of carrying its words: the page
// says it in its own language. Anything else is said the way it reached the page.
function wordsOfError(error) {
  if (!T) return error instanceof Error ? error.message : String(error)
  if (error && error.code === 'backend-unreachable') return T.backendUnreachable
  if (error && error.code === 'request-failed') return T.requestFailed(error.params ? error.params.status : '?')
  return error instanceof Error ? error.message : String(error)
}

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
const openingNote = document.querySelector('#opening')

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

// The page's words and its dates, before anything of it is painted: the markup carries no words, so
// the first paint is already in the language the page settles on.
let pageReady
const ready = new Promise((resolve) => {
  pageReady = resolve
})

// The language the editors are in (editor-url.js): the system's, else the runtime's, else English.
// Chinese is the one language the page keeps apart; anything else it shows in English.
function wordsFor(locale) {
  return /^zh/i.test(locale) ? WORDS.zh : WORDS.en
}

function applyWords(words) {
  T = words
  document.documentElement.lang = words.htmlLang
  document.querySelector('#new-import').setAttribute('aria-label', words.navLabel)
  document.querySelector('#new-docx').textContent = words.newDocx
  document.querySelector('#new-xlsx').textContent = words.newXlsx
  document.querySelector('#new-pptx').textContent = words.newPptx
  document.querySelector('#import').textContent = words.import
  search.placeholder = words.search
  search.setAttribute('aria-label', words.search)
  status.textContent = ''
  retry.textContent = words.retry
  document.querySelector('#documents caption').textContent = words.caption
  document.querySelector('#documents th.name').textContent = words.columnName
  document.querySelector('#documents th.kind').textContent = words.columnKind
  document.querySelector('#documents th.size').textContent = words.columnSize
  document.querySelector('#documents th.time').textContent = words.columnTime
  document.querySelector('#documents th.actions').textContent = words.columnActions
  noResults.textContent = words.noResults
  empty.textContent = words.empty
  document.querySelector('#licence-note').textContent = words.licenceNote
  const licenceButton = document.querySelector('#licence')
  licenceButton.textContent = words.licence
  document.querySelector('#licence-text').setAttribute('aria-label', words.licence)
  document.querySelector('#rename-title').textContent = words.renameTitle
  document.querySelector('#rename-name-label').textContent = words.renameNameLabel
  document.querySelector('#rename-cancel').textContent = words.renameCancel
  document.querySelector('#rename-save').textContent = words.renameSave
  document.querySelector('#delete-title').textContent = words.deleteTitle
  document.querySelector('#delete-cancel').textContent = words.deleteCancel
  document.querySelector('#delete-confirm').textContent = words.deleteConfirm
  openingNote.textContent = words.opening
}

// State changes are written out as text, so that they can be read by anyone who cannot see the screen.
// What went wrong is marked as such, and stays so until something else happens. Anything that is said
// here is newer than a count of search results that has not been read out yet (see the search box).
function say(text) {
  if (!T) return
  clearTimeout(searchNote)
  status.textContent = text
  status.dataset.kind = 'info'
}

function complain(text) {
  if (!T) return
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

function formatTime(ms) {
  return T.dateTime.format(new Date(ms))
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
    kind.textContent = T.kindCell(T.kind[doc.kind] || doc.kind, doc.ext)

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
      actionButton(T.open, doc.title, () => openDocument(doc)),
      actionButton(T.rename, doc.title, () => startRename(doc)),
      actionButton(T.exportToComputer, doc.title, () => exportDocument(doc)),
      actionButton(T.delete, doc.title, () => startDelete(doc)),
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
  if (T.countPattern.test(status.textContent)) say(countNote())
  else if (T.filteredPattern.test(status.textContent)) say(countNote())
}

// How many documents there are: as a selection while something is searched for, as the plain count
// once the search box is empty again (the list is then the whole of it).
function countNote() {
  return search.value ? T.filtered(documents.filter(matches).length, documents.length) : T.count(documents.length)
}

let showingList = false
let listWentUpAt = 0

// The list is asked for again by the button this shows when asking failed.
async function showList() {
  await ready
  showingList = true
  if (!listWentUpAt) listWentUpAt = Date.now()
  retry.hidden = true
  document.body.classList.remove('awaiting')
  openingNote.hidden = true
  say(T.loading)
  try {
    await refresh()
    say(T.count(documents.length))
  } catch (error) {
    complain(`${T.listFailed}：${wordsOfError(error)}`)
    retry.hidden = false
  }
}

// When the last document of a kind was made: while one is being made it is Infinity.
const madeAt = new Map()

async function newDocument(kind) {
  const last = madeAt.get(kind)
  if (last !== undefined && Date.now() - last < DOUBLE_CLICK_MS) return null
  madeAt.set(kind, Infinity)
  say(T.creating(T.action[kind]))
  let document
  try {
    ;({ document } = await createDocument(kind))
  } catch (error) {
    madeAt.set(kind, 0)
    complain(`${T.createFailed}：${wordsOfError(error)}`)
    return null
  }
  // The document exists even if only the list refresh failed; never report that as a failed creation.
  keepInList(document.title)
  await refresh().catch(() => {})
  say(T.created(document.title))
  madeAt.set(kind, Date.now())
  return document
}

// A file from the "从本机导入" button.
async function importChosen(file) {
  say(T.importing(file.name))
  let doc
  try {
    doc = await importFile(file)
  } catch (error) {
    complain(`${T.importFailed(file.name)}：${wordsOfError(error)}`)
    return null
  }
  keepInList(doc.title)
  await refresh().catch(() => {})
  say(T.imported(doc.title))
  return doc
}

// The document in a window of its own. Where this app has one window only — it is run on its own,
// without a desktop — the document takes the place of the list, and the editor's Back button leads here.
async function openDocument(doc) {
  say(T.openingDocument(doc.title))
  try {
    await openDocumentWindow(doc)
    say(T.openedInNewWindow(doc.title))
    // A document that came in through this window (a file from the file manager) was not in the list
    // yet: what was just opened is not to be missing from it.
    refresh().catch(() => {})
  } catch (error) {
    location.href = editorUrl(doc.id, doc.kind, { back: true })
  }
}

async function exportDocument(doc) {
  say(T.exporting(doc.title))
  try {
    const response = await request(`/api/documents/${encodeURIComponent(doc.id)}/file`)
    if (!response.ok) {
      const body = await response.json().catch(() => ({}))
      throw new Error(body.error || T.readFailed(response.status))
    }
    const saved = await saveToComputer(new Uint8Array(await response.arrayBuffer()), fileNameOf(doc))
    say(saved ? T.exported(saved) : T.exportCancelled)
  } catch (error) {
    complain(`${T.exportFailed(doc.title)}：${wordsOfError(error)}`)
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
    say(T.renameDone(document.title))
    focusRow(doc.id, T.rename)
  } catch (error) {
    // Said in the dialog, which stays open for another try. A name typed meanwhile is not the one refused.
    if (serial === renameSerial && renameInput.value === title) {
      renameInput.setAttribute('aria-invalid', 'true')
      showError(renameError, `${T.renameFailed}：${wordsOfError(error)}`)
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
  deleteText.textContent = T.deleteQuestion(doc.title)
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
    say(T.deleteDone(doc.title))
    focusRow(null, T.open, deleteRowIndex)
  } catch (error) {
    if (serial === deleteSerial) {
      showError(deleteError, `${T.deleteFailed(doc.title)}：${wordsOfError(error)}`)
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
  if (failed.length > 0) complain(T.importFailedSummary(imported, failed.join('、')))
  importInput.value = ''
})
// The search filters as the user types; how many documents it leaves is read out once typing pauses, not
// after every letter.
search.addEventListener('input', () => {
  if (!T) return
  render()
  clearTimeout(searchNote)
  searchNote = setTimeout(() => say(countNote()), SEARCH_NOTE_MS)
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
    complain(`${T.licenceFailed}：${wordsOfError(error)}`)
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
            failures.push(wordsOfError(error))
          }
        }
        if (requests.length > 0) continue
        // A window that shows nothing yet waits a moment for what may have been asked together.
        if (showingList || docs.length === 0) break
        await pause(REQUEST_WAIT_MS)
        if (requests.length === 0) break
      }
      if (failures.length > 0) complain(T.importFailedList(failures.join('；')))
      // A window opened for one document shows it here: when nothing else is up in it, and also when
      // its request came late and the list went up first because of that. For this long; after it the
      // list is one the user may be using.
      if (docs.length === 1 && (!showingList || (docs[0].hops > 0 && Date.now() - listWentUpAt < LATE_REQUEST_MS))) {
        location.href = editorUrl(docs[0].id, docs[0].kind)
        return
      }
      if (!showingList) await becomeList()
      if (failures.length > 0) complain(T.importFailedList(failures.join('；')))
      for (const doc of docs) await openDocument(doc)
    }
  } finally {
    handling = false
  }
}

async function main() {
  // The language is asked for while the window waits to learn whether it was opened for a request, so
  // that neither waits for the other; a document window needs no words at all to go on to its editor.
  const handled = await Promise.race([requested.then(() => true), pause(REQUEST_WAIT_MS)])
  const locale = await Promise.race([askingForLanguage.catch(() => null), pause(LANGUAGE_WAIT_MS)])
  applyWords(wordsFor(locale || language() || 'en'))
  pageReady()
  if (handled) {
    // This window was opened for something: until it is told what, it says so, rather than flashing
    // the document list. (The list itself stays hidden while the body is "awaiting".)
    openingNote.hidden = false
    return
  }
  await becomeList()
}

main()
