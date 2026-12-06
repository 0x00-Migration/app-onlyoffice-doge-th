// Document list (the "shell"): create, import, open in an editor window, rename, export, delete.
//
// Every document is edited in a window of its own, so the list stays at hand and one document can be
// open in two windows at once. A window of this app starts as this page: a window opened for a request
// (see documents.js) goes on from here to what was asked for.
import { window as self } from 'acde:window'
import { registerActions } from './actions.js'
import { askForSystemLanguage, editorUrl } from './editor-url.js'
import { api, createDocument, documentOf, fileNameOf, importFile, openDocumentWindow, saveToComputer } from './documents.js'

// The editors are shown in the system's language (editor-url.js); it is asked for now, so that it is
// known by the time a document is opened.
askForSystemLanguage()

const KIND_LABEL = { docx: '文档', xlsx: '表格', pptx: '演示文稿' }

// How long a window waits for the request it may have been opened for, and for the rest of a burst of
// requests (files opened together from the file manager).
const REQUEST_WAIT_MS = 300

const status = document.querySelector('#status')
const rows = document.querySelector('#document-rows')
const empty = document.querySelector('#empty')
const search = document.querySelector('#search')
const importInput = document.querySelector('#import-file')
const renameDialog = document.querySelector('#rename-dialog')
const renameForm = document.querySelector('#rename-form')
const renameInput = document.querySelector('#rename-input')
const deleteDialog = document.querySelector('#delete-dialog')
const deleteText = document.querySelector('#delete-text')

let documents = []
let renaming = null
let deleting = null

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// State changes are written out as text, so that they can be read by anyone who cannot see the screen.
function say(text) {
  status.textContent = text
}

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1048576).toFixed(1)} MB`
}

function formatTime(ms) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ms))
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
  const needle = search.value.trim().toLowerCase()
  const shown = documents.filter((doc) => !needle || doc.title.toLowerCase().includes(needle))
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
    actions.append(
      actionButton('打开', doc.title, () => openDocument(doc)),
      actionButton('重命名', doc.title, () => startRename(doc)),
      actionButton('导出到本机', doc.title, () => exportDocument(doc)),
      actionButton('删除', doc.title, () => startDelete(doc)),
    )

    row.append(name, kind, size, time, actions)
    rows.append(row)
  }
  document.querySelector('#documents').hidden = shown.length === 0
  empty.hidden = documents.length !== 0
}

async function refresh() {
  documents = (await api('/api/documents')).documents
  render()
}

let showingList = false

async function showList() {
  showingList = true
  try {
    await refresh()
    say(`共 ${documents.length} 个文档`)
  } catch (error) {
    say(`加载文档列表失败：${error.message}`)
  }
}

async function newDocument(kind) {
  say(`正在新建${KIND_LABEL[kind]}…`)
  try {
    const { document } = await createDocument(kind)
    await refresh()
    say(`已新建 ${document.title}`)
    return document
  } catch (error) {
    say(`新建失败：${error.message}`)
    return null
  }
}

// A file from the "从本机导入" button.
async function importChosen(file) {
  say(`正在导入 ${file.name}…`)
  try {
    const doc = await importFile(file)
    await refresh()
    say(`已导入 ${doc.title}`)
    return doc
  } catch (error) {
    say(`导入 ${file.name} 失败：${error.message}`)
    return null
  }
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
    const response = await fetch(`/api/documents/${encodeURIComponent(doc.id)}/file`)
    if (!response.ok) throw new Error(`读取文件失败（HTTP ${response.status}）`)
    const saved = await saveToComputer(new Uint8Array(await response.arrayBuffer()), fileNameOf(doc))
    say(saved ? `已导出 ${saved}` : '已取消导出')
  } catch (error) {
    say(`导出 ${doc.title} 失败：${error.message}`)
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

function startRename(doc) {
  renaming = doc
  renameInput.value = doc.title
  renameDialog.showModal()
  renameInput.focus()
  renameInput.select()
}

renameForm.addEventListener('submit', async (event) => {
  event.preventDefault()
  const doc = renaming
  if (!doc) return
  try {
    const { document } = await api(`/api/documents/${encodeURIComponent(doc.id)}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: renameInput.value }),
    })
    renameDialog.close()
    await refresh()
    say(`文件名已改为 ${document.title}`)
  } catch (error) {
    say(`重命名失败：${error.message}`)
  }
})
document.querySelector('#rename-cancel').addEventListener('click', () => renameDialog.close())

function startDelete(doc) {
  deleting = doc
  deleteText.textContent = `确定删除“${doc.title}”吗？删除后无法恢复。`
  deleteDialog.showModal()
}

document.querySelector('#delete-confirm').addEventListener('click', async () => {
  const doc = deleting
  if (!doc) return
  try {
    await api(`/api/documents/${encodeURIComponent(doc.id)}`, { method: 'DELETE' })
    deleteDialog.close()
    await refresh()
    say(`已删除 ${doc.title}`)
  } catch (error) {
    say(`删除 ${doc.title} 失败：${error.message}`)
  }
})
document.querySelector('#delete-cancel').addEventListener('click', () => deleteDialog.close())

document.querySelector('#new-docx').addEventListener('click', () => newDocument('docx'))
document.querySelector('#new-xlsx').addEventListener('click', () => newDocument('xlsx'))
document.querySelector('#new-pptx').addEventListener('click', () => newDocument('pptx'))
document.querySelector('#import').addEventListener('click', () => importInput.click())
importInput.addEventListener('change', async () => {
  for (const file of importInput.files) {
    const doc = await importChosen(file)
    if (doc) await openDocument(doc)
  }
  importInput.value = ''
})
search.addEventListener('input', render)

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
    say(`读取许可证失败：${error.message}`)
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

self.on('request', (request) => {
  noteRequest()
  requests.push(request)
  if (!handling) handleRequests()
})

async function handleRequests() {
  handling = true
  try {
    while (requests.length > 0) {
      const docs = []
      let failure = ''
      for (;;) {
        for (const request of requests.splice(0)) {
          try {
            const doc = await documentOf(request)
            if (doc) docs.push(doc)
          } catch (error) {
            failure = `导入失败：${error.message}`
          }
        }
        if (requests.length > 0) continue
        // A window that shows nothing yet waits a moment for what may have been asked together.
        if (showingList || docs.length === 0) break
        await pause(REQUEST_WAIT_MS)
        if (requests.length === 0) break
      }
      if (failure) say(failure)
      if (docs.length === 1 && !showingList) {
        location.href = editorUrl(docs[0].id, docs[0].kind)
        return
      }
      if (!showingList) await showList()
      if (failure) say(failure)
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
  await showList()
}

main()
