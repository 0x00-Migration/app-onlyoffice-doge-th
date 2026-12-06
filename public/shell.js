// Document list (the "shell"): create, import, open in an editor window, rename, export, delete.
import { open } from 'acde:open'
import { window as self } from 'acde:window'
import { editorUrl } from './editor-url.js'

const KIND_LABEL = { docx: '文档', xlsx: '表格', pptx: '演示文稿' }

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

async function api(path, options) {
  const response = await fetch(path, options)
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.error || `请求失败（HTTP ${response.status}）`)
  return body
}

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

async function createDocument(kind) {
  say(`正在新建${KIND_LABEL[kind]}…`)
  try {
    const { document } = await api('/api/documents', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind, locale: navigator.language }),
    })
    await refresh()
    say(`已新建 ${document.title}`)
    return document
  } catch (error) {
    say(`新建失败：${error.message}`)
    return null
  }
}

async function importFile(file) {
  say(`正在导入 ${file.name}…`)
  try {
    const { document } = await api(`/api/documents/import?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file })
    await refresh()
    say(`已导入 ${document.title}`)
    return document
  } catch (error) {
    say(`导入 ${file.name} 失败：${error.message}`)
    return null
  }
}

async function openDocument(doc) {
  say(`正在打开 ${doc.title}…`)
  try {
    await open('onlyoffice', { kind: 'edit-document', id: doc.id, editor: doc.kind }, { parent: self.id })
  } catch (error) {
    say(`打开 ${doc.title} 失败：${error.message}`)
  }
}

async function exportDocument(doc) {
  say(`正在导出 ${doc.title}…`)
  try {
    const response = await fetch(`/api/documents/${encodeURIComponent(doc.id)}/file`)
    if (!response.ok) throw new Error(`读取文件失败（HTTP ${response.status}）`)
    const bytes = await response.blob()
    const handle = await window.showSaveFilePicker({ suggestedName: doc.title })
    const writable = await handle.createWritable()
    await writable.write(bytes)
    await writable.close()
    say(`已导出 ${doc.title}`)
  } catch (error) {
    say(error.name === 'AbortError' ? '已取消导出' : `导出 ${doc.title} 失败：${error.message}`)
  }
}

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

document.querySelector('#new-docx').addEventListener('click', () => createDocument('docx'))
document.querySelector('#new-xlsx').addEventListener('click', () => createDocument('xlsx'))
document.querySelector('#new-pptx').addEventListener('click', () => createDocument('pptx'))
document.querySelector('#import').addEventListener('click', () => importInput.click())
importInput.addEventListener('change', async () => {
  for (const file of importInput.files) {
    const doc = await importFile(file)
    if (doc) await openDocument(doc)
  }
  importInput.value = ''
})
search.addEventListener('input', render)

// Another window of this app asks this one to show something. A document opens in an editor page;
// a file from the file manager is imported first and then opened.
self.on('request', async (request) => {
  if (request.kind === 'edit-document' && typeof request.id === 'string') {
    location.href = editorUrl(request.id, request.editor)
  } else if (request.kind === 'open-file' && request.handle && request.handle.kind === 'file') {
    const file = await request.handle.getFile()
    const doc = await importFile(file)
    if (doc) location.href = editorUrl(doc.id, doc.kind)
  }
})

async function main() {
  try {
    await refresh()
    say(`共 ${documents.length} 个文档`)
  } catch (error) {
    say(`加载文档列表失败：${error.message}`)
  }
}

main()
