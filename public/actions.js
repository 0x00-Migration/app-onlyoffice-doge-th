// What the assistant and other agents can ask of this app: the actions declared in acde.config.jsonc.
// A call goes to the window of this app that has been open the longest, whatever page it shows, so both
// pages register the handlers (shell.js and edit/boot.js, each saying how a document is shown in its own
// window for the case that this app has one window only).
import { actions } from 'acde:actions'
import {
  KINDS,
  createDocument,
  exportFile,
  fileNameOf,
  listDocuments,
  openDocumentWindow,
  readText,
  saveToComputer,
} from './documents.js'

function failed(code, message) {
  return { error: { code, message } }
}

// What is told of a document: everything but when it was created.
function brief(doc) {
  return { id: doc.id, title: doc.title, kind: doc.kind, size: doc.size, modified: new Date(doc.updatedMs).toISOString() }
}

function withoutExtension(title) {
  return title.replace(/\.[^.]+$/, '')
}

// The formats the document service makes a document into; the first is the one asked for by default.
const EXPORT_FORMATS = ['pdf', 'docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'rtf', 'txt', 'csv', 'html']

/** The document an action names by `id`, or by `title` — with or without its extension. */
async function namedDocument(args) {
  const documents = await listDocuments()
  if (typeof args.id === 'string' && args.id !== '') {
    const document = documents.find((doc) => doc.id === args.id)
    return document || failed('not_found', `没有 id 是 ${args.id} 的文档`)
  }
  const title = typeof args.title === 'string' ? args.title.trim() : ''
  if (title === '') return failed('bad_request', '要用 id 或 title 指出文档')
  // A full file name is unambiguous even when another kind shares its stem ("报告.docx" vs "报告.xlsx").
  const exact = documents.filter((doc) => doc.title.toLowerCase() === title.toLowerCase())
  if (exact.length === 1) return exact[0]
  if (exact.length > 1) {
    const list = exact.map((doc) => `${doc.id}（${new Date(doc.updatedMs).toISOString()} 修改）`).join('、')
    return failed('ambiguous', `有 ${exact.length} 个文档叫“${title}”，请用 id 指出是哪一个：${list}`)
  }
  const wanted = withoutExtension(title).toLowerCase()
  const matches = documents.filter((doc) => withoutExtension(doc.title).toLowerCase() === wanted)
  if (matches.length === 1) return matches[0]
  if (matches.length > 0) {
    const list = matches.map((doc) => `${doc.id}（${new Date(doc.updatedMs).toISOString()} 修改）`).join('、')
    return failed('ambiguous', `有 ${matches.length} 个文档叫“${title}”，请用 id 指出是哪一个：${list}`)
  }
  return failed('not_found', `没有叫“${title}”的文档`)
}

/**
 * Registers a handler for every action the app declares. `showHere(doc)` shows a document in the calling
 * window; `changed()` is told when an action changed the store.
 */
export function registerActions({ showHere, changed = () => {} }) {
  actions.handle('list-documents', async (args = {}) => {
    const kind = typeof args.kind === 'string' ? args.kind : ''
    const search = typeof args.search === 'string' ? args.search.trim().toLowerCase() : ''
    if (kind !== '' && !KINDS.includes(kind)) return failed('bad_request', `kind 只能是 ${KINDS.join('、')}，不是 ${kind}`)
    const documents = (await listDocuments()).filter(
      (doc) => (kind === '' || doc.kind === kind) && (search === '' || doc.title.toLowerCase().includes(search)),
    )
    return { ok: true, output: { count: documents.length, documents: documents.map(brief) } }
  })

  actions.handle('create-document', async (args = {}) => {
    const kind = typeof args.kind === 'string' ? args.kind : ''
    if (!KINDS.includes(kind)) return failed('bad_request', `kind 要是 ${KINDS.join('、')} 之一，不是 ${kind}`)
    // A title without its extension gets it, as the files of the list have it.
    const wanted = typeof args.title === 'string' ? args.title.trim() : ''
    const title = wanted === '' ? undefined : wanted.toLowerCase().endsWith(`.${kind}`) ? wanted : `${wanted}.${kind}`
    const { document } = await createDocument(kind, title)
    changed()
    if (args.open === true) showDocument(document)
    return { ok: true, output: { document: brief(document) } }
  })

  actions.handle('open-document', async (args = {}) => {
    const document = await namedDocument(args)
    if (document.error) return document
    return { ok: true, output: { document: brief(document), shown: showDocument(document) } }
  })

  actions.handle('read-document', async (args = {}) => {
    const document = await namedDocument(args)
    if (document.error) return document
    const { text } = await readText(document.id)
    return { ok: true, output: { document: brief(document), text } }
  })

  actions.handle('export-document', async (args = {}, call = {}) => {
    const document = await namedDocument(args)
    if (document.error) return document
    const format = typeof args.format === 'string' ? args.format.toLowerCase() : 'pdf'
    if (!EXPORT_FORMATS.includes(format)) {
      return failed('bad_request', `format 只能是 ${EXPORT_FORMATS.join('、')}，不是 ${format}`)
    }
    const progress = (done, text) => {
      if (call.progress) call.progress(done, text)
    }
    progress(20, '文档服务正在转换')
    let bytes
    try {
      bytes = await exportFile(document.id, document.ext, format)
    } catch (error) {
      return failed('export_failed', error.message)
    }
    progress(80, '请选择保存位置')
    // The file goes where the user chooses; the user may give up the choice.
    const file = await saveToComputer(bytes, fileNameOf(document, format))
    return { ok: true, output: { document: brief(document), format, file } }
  })

  // A document is shown in a window of its own. Where this app has one window only, it is shown in
  // this one once the answer is on its way (the window cannot both answer and navigate at once).
  function showDocument(document) {
    openDocumentWindow(document).catch(() => setTimeout(() => showHere(document), 0))
    return true
  }
}
