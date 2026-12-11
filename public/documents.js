// Documents: what the pages ask of the backend — the document store, and through it ONLYOFFICE's
// document service — and where a document is shown. Both pages of the app use it: the document list
// (shell.js) and an editor (edit/boot.js).
//
// A request reaches the window of this app that has been open the longest, or opens the first one; its
// list page takes it there and goes on to the document — in a window of its own, or in the same window
// when the app has one window only.
import { open } from 'acde:open'
import { window as self } from 'acde:window'
import { askForSystemLanguage, language } from './editor-url.js'

const KINDS = ['docx', 'xlsx', 'pptx']

/** A request to the app's backend. The backend not answering at all is said in so many words, not in the
 * words of a connection error. */
export async function request(path, options) {
  try {
    // The backend answers in the language of the page that asks (editor-url.js: the system's).
    return await fetch(path, { ...options, headers: { 'accept-language': language(), ...(options && options.headers) } })
  } catch {
    const error = new Error('无法连接到应用的后台')
    error.code = 'backend-unreachable'
    throw error
  }
}

/** A request to the backend's API: the answer as JSON, or an error saying what went wrong. */
export async function api(path, options) {
  const response = await request(path, options)
  const body = await response.json().catch(() => ({}))
  if (!response.ok) {
    if (body.error) throw new Error(body.error)
    const error = new Error(`请求失败（HTTP ${response.status}）`)
    error.code = 'request-failed'
    error.params = { status: String(response.status) }
    throw error
  }
  return body
}

/** Every document of the store, newest first. */
export async function listDocuments() {
  return (await api('/api/documents')).documents
}

/** A blank document of the store, from ONLYOFFICE's own template: the one for the system's language, which
 * the runtime does not tell its pages (editor-url.js asks the system itself). */
export async function createDocument(kind, title) {
  const locale = (await askForSystemLanguage()) || navigator.language
  return api('/api/documents', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ kind, title, locale }),
  })
}

/** A file from the user's computer becomes a document of the store. */
export async function importFile(file) {
  const { document } = await api(`/api/documents/import?name=${encodeURIComponent(file.name)}`, {
    method: 'POST',
    body: file,
  })
  return document
}

/** The document as plain text, read from its file. */
export async function readText(id) {
  return api(`/api/documents/${encodeURIComponent(id)}/text`)
}

/**
 * A copy of the document in another format (a pdf, or the format of an editor: docx, xlsx, pptx), made
 * by the document service — as the editors' "Download as" has it, from the document's file.
 */
export async function exportFile(id, ext, format) {
  // The converter reads the store directly inside the backend. Settle every open editor first, just as
  // the list's /file export does, or a Manager action could convert the preceding version on disk.
  await api(`/api/documents/${encodeURIComponent(id)}/save`, { method: 'POST' })
  // What the document service's conversion endpoint takes: the file to convert, by the address of this
  // app's store (see urls.ts in the backend), and the format to make.
  const made = await api('/converter', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      async: false,
      url: `app-documents://onlyoffice/${encodeURIComponent(id)}/file`,
      filetype: ext,
      outputtype: format,
      title: `export.${format}`,
      key: `${id}-${Date.now().toString(36)}`,
    }),
  })
  if (made.error) throw new Error(`文档服务不能把文档转成 ${format}（错误 ${made.error}）`)
  if (!made.fileUrl) throw new Error('文档服务没有给出转换后的文件')
  const response = await fetch(made.fileUrl)
  if (!response.ok) throw new Error(`读取导出文件失败（HTTP ${response.status}）`)
  return new Uint8Array(await response.arrayBuffer())
}

// A window opened for a request gets that request again on every page it shows. The document list is
// the first page of every window and takes it there; the editor page it goes on to leaves it alone.
// The request comes the moment a handler is registered, what is asked after that comes later.
export function onLaterRequests(handler) {
  let starting = true
  self.on('request', (request) => {
    if (!starting) handler(request)
  })
  queueMicrotask(() => {
    starting = false
  })
}

// How often a request may be handed on from one window of this app to the next. A document is shown
// by the window it reaches, or by one more that window opens for it; anything that keeps passing it on
// is a page mistaking its window's own request for a new one.
const MAX_HOPS = 2

/**
 * The document a request asks for. A request names a document of the store (what the list opens, and
 * what other apps and the assistant's actions ask for), or brings a file — from the file manager — that
 * is imported first. What names no document gives `null`.
 */
export async function documentOf(request) {
  if (!request || typeof request !== 'object') return null
  if (request.hops !== undefined && !(request.hops < MAX_HOPS)) return null
  if (request.kind === 'edit-document' && typeof request.id === 'string') {
    return { id: request.id, kind: request.editor, title: request.title || request.id, hops: request.hops || 0 }
  }
  if (request.kind === 'open-file' && request.handle && request.handle.kind === 'file') {
    return importFile(await request.handle.getFile())
  }
  return null
}

/**
 * The document in a window of its own. Rejects where this app has one window only (an app run on its
 * own, without a desktop): there the caller shows the document in its own window instead.
 *
 * The new window is told what it was opened for by its request. This runtime loses such a request now and
 * then when the machine is heavily loaded, and the window then stays the document list. So the document is
 * told a second way: a note is left with the backend, naming the window once the runtime has given its
 * number, which a window that got no request takes instead (shell.js). A note that is not taken expires.
 */
export async function openDocumentWindow(doc) {
  const note = await api('/api/window-notes', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ by: self.id, id: doc.id }),
  })
    .then((body) => body.note)
    // Without the note the request is the way, as it is anyway.
    .catch(() => null)
  const opened = await open(
    'onlyoffice',
    { kind: 'edit-document', id: doc.id, editor: doc.kind, title: doc.title, hops: (doc.hops || 0) + 1 },
    { newWindow: true },
  ).catch(async (error) => {
    // No window was opened for the document: nothing is left to take the note.
    if (note) await api(`/api/window-notes/${encodeURIComponent(note.id)}`, { method: 'DELETE' }).catch(() => {})
    throw error
  })
  if (note && typeof opened.window === 'number') {
    await api(`/api/window-notes/${encodeURIComponent(note.id)}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ window: opened.window }),
    }).catch(() => {})
  }
}

/** A title with another extension in place of the one it has: "notes.doc" and "docx" give "notes.docx". */
export function withExtension(title, extension) {
  return title.toLowerCase().endsWith(`.${extension.toLowerCase()}`) ? title : `${title.replace(/\.[^.]+$/, '')}.${extension}`
}

/**
 * The document's file name for the computer: its title as it is when that ends with the extension of
 * the file, and the title with that extension otherwise (a document imported as "notes.doc" is saved as
 * docx, and is exported as "notes.docx").
 */
export function fileNameOf(doc, extension = doc.ext) {
  return withExtension(doc.title, extension)
}

/** Saves bytes where the user chooses; gives the name of the file saved, or null when the choice was given up. */
export async function saveToComputer(bytes, suggestedName) {
  let handle
  try {
    handle = await window.showSaveFilePicker({ suggestedName })
  } catch (error) {
    if (error && error.name === 'AbortError') return null
    throw error
  }
  const writable = await handle.createWritable()
  await writable.write(bytes)
  await writable.close()
  return handle.name
}

export { KINDS }
