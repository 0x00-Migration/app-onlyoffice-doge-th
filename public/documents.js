// Documents in answer to requests: what the system or another app asks this app to show, and where it
// is shown. Both pages of the app start here — the document list (shell.js) and an editor (edit/boot.js).
//
// A request reaches the window of this app that has been open the longest, or opens the first one; its
// list page takes it there and goes on to the document — in a window of its own, or in the same window
// when the app has one window only.
import { open } from 'acde:open'
import { window as self } from 'acde:window'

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

/** A file from the user's computer becomes a document of the store. */
export async function importFile(file) {
  const response = await fetch(`/api/documents/import?name=${encodeURIComponent(file.name)}`, {
    method: 'POST',
    body: file,
  })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.error || `导入失败（HTTP ${response.status}）`)
  return body.document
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
 */
export async function openDocumentWindow(doc) {
  await open(
    'onlyoffice',
    { kind: 'edit-document', id: doc.id, editor: doc.kind, title: doc.title, hops: (doc.hops || 0) + 1 },
    { newWindow: true },
  )
}
