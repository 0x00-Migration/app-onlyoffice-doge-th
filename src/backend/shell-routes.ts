// The shell's HTTP API, as a handler mounted on the document service's Express application under /api.
// The runtime brings the pages' same-origin requests here over the app's private socket.
import { execFileSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import path from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import * as store from './store.ts'
import { answerEditorSave, documentIsOpen, keyToOpen, pollEditorSave, releaseDocument, saveReportSequence } from './sessions.ts'
import { textOfFile } from './ooxml.ts'
import { internalCallbackUrl, internalFileUrl } from './urls.ts'
import { convertTextImport, saveOpenDocument, textImportConversionReady } from './docservice.ts'
import { dropWindowNote, nameWindow, noteWindow, takeWindowNote } from './window-notes.ts'
import { bringChartData, chartDataState, chartOwnerGone, closeChartData, leaveChartData, ownerGoneChartData, takeChartData, touchChartData } from './chart-data.ts'
import { detectTextEncoding } from './textimport.ts'
import { langOf, t } from './messages.ts'

const MAX_BODY_BYTES = 200 * 1024 * 1024

// The language of the system, as a code the editors have a translation for. This runtime's pages all
// report English as navigator.language, whatever the system's language is, and the editors would come up
// in English on a system in another language; so the backend asks the system itself.
let systemLanguageCode: string | null = null

// The window that edits the data of a chart is opened for "chart:<id>": not a document of the store, but a
// spreadsheet window all the same (chart-data.ts).
function chartDocument(id: string, req: IncomingMessage): { id: string; kind: string; title: string } | null {
  if (!/^chart:[0-9a-f-]{36}$/.test(id)) return null
  let systemIsChinese = false
  try {
    systemIsChinese = /^zh/i.test(systemLanguage())
  } catch {
    // The system does not say: English.
  }
  return { id, kind: 'xlsx', title: t(langOf(req.headers['accept-language'], systemIsChinese), 'chart-data-title') }
}

// The data of a chart as its editor gives it: an object, never a bare value.
function isChartData(data: unknown): boolean {
  return typeof data === 'object' && data !== null
}

function languageOf(language: string, region: string): string {
  if (language === 'zh') return ['TW', 'HK', 'MO'].includes(region) ? 'zh-TW' : 'zh'
  return region === '' ? language : `${language}-${region}`
}

function systemLanguage(): string {
  if (systemLanguageCode) return systemLanguageCode
  let guess = ''
  const fromEnvironment = /^([a-z]{2,3})_([A-Z]{2})?/.exec(process.env.LC_MESSAGES || process.env.LANG || process.env.LC_ALL || '')
  if (fromEnvironment) {
    guess = languageOf(fromEnvironment[1], fromEnvironment[2] || '')
  } else if (process.platform === 'darwin') {
    // macOS keeps the user's languages apart from the shell's; the first of them is the preferred one.
    try {
      const first = /"([a-z]{2,3})(?:-[A-Za-z]{4})?(?:-([A-Z]{2}))?/.exec(
        execFileSync('defaults', ['read', '-g', 'AppleLanguages'], { encoding: 'utf8' }),
      )
      if (first) guess = languageOf(first[1], first[2] || '')
    } catch {
      // The system does not say: English.
    }
  }
  const translations = new Set(
    readdirSync(path.join(store.resourceDirectory(), 'vendor', 'onlyoffice', 'web-apps', 'apps', 'documenteditor', 'main', 'locale')).map(
      (name) => name.replace(/\.json$/, '').toLowerCase(),
    ),
  )
  const known = (code: string) => translations.has(code.toLowerCase())
  systemLanguageCode = known(guess) ? guess : known(guess.split('-')[0]) ? guess.split('-')[0] : 'en'
  return systemLanguageCode
}

const MIME_BY_EXT: Record<string, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
}

function sendJson(res: ServerResponse, body: unknown, status = 200): void {
  const text = JSON.stringify(body)
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(text), 'cache-control': 'no-store' })
  res.end(text)
}

// Errors are said in the language the page asked in (its Accept-Language; documents.js sets it), and
// in the system's language for a request without the header, as before.
function sendError(req: IncomingMessage, res: ServerResponse, status: number, error: unknown): void {
  let systemIsChinese = false
  try {
    systemIsChinese = /^zh/i.test(systemLanguage())
  } catch {
    // The system does not say: English.
  }
  const lang = langOf(req.headers['accept-language'], systemIsChinese)
  const text =
    error instanceof store.StoreError && error.code ? t(lang, error.code, error.params) : error instanceof Error ? error.message : String(error)
  sendJson(res, { error: text }, status)
}

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += (chunk as Buffer).length
    if (size > MAX_BODY_BYTES) throw new store.StoreError(413, '请求内容太大', 'body-too-large')
    chunks.push(chunk as Buffer)
  }
  return Buffer.concat(chunks)
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const text = (await readBody(req)).toString('utf8')
  if (!text.trim()) return {}
  try {
    const value = JSON.parse(text)
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  } catch {
    throw new store.StoreError(400, '请求内容不是合法的 JSON', 'body-not-json')
  }
}

function sendFile(res: ServerResponse, bytes: Uint8Array, name: string, type: string): void {
  res.writeHead(200, {
    'content-type': type,
    'content-length': bytes.byteLength,
    'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
    'cache-control': 'no-store',
  })
  res.end(Buffer.from(bytes))
}

// Without the document service the editors cannot open, which the editor page says.
export let documentServiceReady = false

export function markDocumentServiceReady(): void {
  documentServiceReady = true
}

async function settleOpenDocument(id: string): Promise<void> {
  try {
    await saveOpenDocument(id)
  } catch (error) {
    // The reason travels as its code when the app itself knows it, so that the language of the answer
    // follows the language of the page that asked.
    const message = error instanceof Error ? error.message : String(error)
    if (error instanceof store.StoreError && error.code) {
      throw new store.StoreError(503, `文档还没有保存完成：${message}`, 'save-not-settled', {
        code: error.code,
        params: error.params ? JSON.stringify(error.params) : '',
        text: '',
      })
    }
    throw new store.StoreError(503, `文档还没有保存完成：${message}`, 'save-not-settled', { code: '', params: '', text: message })
  }
}

/**
 * A plain-text import (txt, csv) becomes a document of its own kind as it is imported: the converter
 * reads it with the encoding the file was saved in (a Chinese Windows "ANSI" file is GB18030, not
 * UTF-8), so the editor opens it with the characters right, and without asking about encodings.
 * Without the document service the file is kept as it is, as imports were before.
 */
async function importConverted(name: string, bytes: Uint8Array): Promise<store.DocumentMeta> {
  let meta = await store.importFile(name, bytes)
  const ext = meta.ext
  if ((ext !== 'txt' && ext !== 'csv') || !textImportConversionReady()) return meta
  try {
    const { codePage, delimiter } = detectTextEncoding(ext, bytes)
    const converted = await convertTextImport(meta.id, ext, meta.kind, codePage, delimiter)
    if (converted && converted.byteLength > 0) meta = await store.replaceOriginal(meta.id, converted)
  } catch (error) {
    console.error('[store]', `the import of ${meta.title} stays as it is; the conversion failed:`, error)
  }
  return meta
}

/** Everything under /api: the document store. `req.url` is the path below /api. */
export function createShell() {
  return async function shell(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const [rawPath, rawQuery = ''] = (req.url || '/').split('?')
    const pathname = decodeURIComponent(rawPath)
    const query = new URLSearchParams(rawQuery)
    const method = req.method || 'GET'

      if (pathname === '/health') return sendJson(res, { ok: true, documentService: documentServiceReady })
      // What language the editors and the list are shown in (see systemLanguage). Asked before anything
      // is opened, so it must not fail the way a broken document would.
      if (pathname === '/locale') {
        let locale = 'en'
        try {
          locale = systemLanguage()
        } catch {
          // The system does not say: English.
        }
        return sendJson(res, { locale })
      }
    if (!pathname.startsWith('/documents') && !pathname.startsWith('/window-notes') && !pathname.startsWith('/chart-data'))
      return sendError(req, res, 404, noSuchApiError())

    try {
      // What a window was opened for, for when the request that tells it does not arrive (window-notes.ts).
      if (pathname === '/window-notes' && method === 'POST') {
        const body = await readJson(req)
        if (typeof body.by !== 'number' || typeof body.id !== 'string')
          throw new store.StoreError(400, '请求里要有打开方的窗口和要打开的文档', 'note-needs-origin-and-document')
        // The data of a chart is edited in a window of its own too (chart-data.ts): that window's "document" is of no kind the store keeps.
        const meta = chartDocument(body.id, req) || (await store.stat(body.id))
        return sendJson(res, { note: noteWindow(body.by, { id: meta.id, kind: meta.kind, title: meta.title }) }, 201)
      }
      const noted = /^\/window-notes\/(note-\d+)$/.exec(pathname)
      if (noted) {
        if (method === 'DELETE') return sendJson(res, { ok: dropWindowNote(noted[1]) })
        if (method !== 'PUT') return sendError(req, res, 405, methodNotAllowedError())
        const body = await readJson(req)
        if (typeof body.window !== 'number') throw new store.StoreError(400, '请求里要有被打开的窗口', 'note-needs-window')
        return sendJson(res, { ok: nameWindow(noted[1], body.window) })
      }
      const forWindow = /^\/window-notes\/for\/(\d+)$/.exec(pathname)
      if (forWindow) {
        if (method !== 'GET') return sendError(req, res, 405, methodNotAllowedError())
        return sendJson(res, { document: takeWindowNote(Number(forWindow[1])) })
      }

      // The data of a chart on its way between the window that owns the chart and the window that edits
      // the data (chart-data.ts).
      if (pathname === '/chart-data' && method === 'POST') {
        const body = await readJson(req)
        if (!isChartData(body && body.data)) throw new store.StoreError(400, '请求里要有图表的数据', 'chart-data-needs-data')
        return sendJson(res, { id: leaveChartData(body.data, typeof body.by === 'number' ? body.by : 0, body.app === 'pe' ? 'pe' : 'de') }, 201)
      }
      const chart = /^\/chart-data\/([0-9a-f-]{36})(\/open|\/result|\/alive|\/closed|\/owner-gone)?$/.exec(pathname)
      if (chart) {
        const id = chart[1]
        const action = chart[2] || ''
        if (action === '/open' && method === 'GET') {
          const left = takeChartData(id)
          if (left === null) return sendError(req, res, 404, noSuchApiError())
          return sendJson(res, left)
        }
        if (action === '/result' && method === 'PUT') {
          const body = await readJson(req)
          if (!isChartData(body && body.data)) throw new store.StoreError(400, '请求里要有图表的数据', 'chart-data-needs-data')
          if (!bringChartData(id, body.data)) return sendError(req, res, 404, noSuchApiError())
          return sendJson(res, { ok: true })
        }
        if (action === '/alive' && method === 'POST') {
          const gone = chartOwnerGone(id)
          if (gone === null) return sendError(req, res, 404, noSuchApiError())
          touchChartData(id)
          // Said with it whether the window that owns the chart is still there: where it is not, the
          // editing window has nothing left to give what is made in it, and closes itself.
          return sendJson(res, { ok: true, owner: !gone })
        }
        // Said as the window goes away, as a beacon: nothing is read of it.
        if (action === '/closed' && method === 'POST') {
          closeChartData(id)
          return sendJson(res, { ok: true })
        }
        if (action === '/owner-gone' && method === 'POST') {
          ownerGoneChartData(id)
          return sendJson(res, { ok: true })
        }
        if (action === '' && method === 'GET') {
          const state = chartDataState(id)
          if (!state) return sendError(req, res, 404, noSuchApiError())
          return sendJson(res, state)
        }
        return sendError(req, res, 405, methodNotAllowedError())
      }

      if (pathname === '/documents') {
        if (method === 'GET') return sendJson(res, { documents: await store.list() })
        if (method === 'POST') return sendJson(res, { document: await store.create(await readJson(req)) }, 201)
        return sendError(req, res, 405, methodNotAllowedError())
      }
      if (pathname === '/documents/import') {
        if (method !== 'POST') return sendError(req, res, 405, methodNotAllowedError())
        return sendJson(res, { document: await importConverted(query.get('name') || '', new Uint8Array(await readBody(req))) }, 201)
      }

      const segments = pathname.slice('/documents/'.length).split('/')
      const id = segments[0] || ''
      const action = segments[1] || ''

      if (action === 'file' && method === 'GET') {
        // For a closed, clean document this is a no-op and needs no running converter. For an open or
        // failed session it is the guard that prevents the previous original from being exported.
        await settleOpenDocument(id)
        const { meta, bytes } = await store.readOriginal(id)
        return sendFile(res, bytes, meta.title, MIME_BY_EXT[meta.ext] || 'application/octet-stream')
      }
      if (action === 'text' && method === 'GET') {
        // The document as plain text, read from the file itself (ooxml.ts): for the assistant to read.
        const { meta, bytes } = await store.readOriginal(id)
        return sendJson(res, { document: meta, text: textOfFile(meta.ext, bytes) })
      }
      if (action === 'open' && method === 'GET') {
        // What an editor window needs to open the document, in the shape of the integration config.
        const meta = await store.stat(id)
        const opened = await keyToOpen(id)
        return sendJson(res, {
          document: meta,
          editor: {
            fileType: meta.ext,
            key: opened.key,
            // What the window gives back when it closes the document (sessions.ts).
            holder: opened.holder,
            title: meta.title,
            url: internalFileUrl(meta.id),
            callbackUrl: internalCallbackUrl(meta.id),
          },
        })
      }
      if (action === 'leave' && method === 'POST') {
        // The window that opened the document is going away.
        releaseDocument(id, query.get('holder'), query.get('settled') === '1')
        return sendJson(res, { ok: true })
      }
      if (action === 'save' && method === 'POST') {
        await store.stat(id)
        // Conversion fetches the store directly inside the backend, so callers of /converter explicitly
        // settle an open editor first. This is also the close path's proof of a completed save.
        await settleOpenDocument(id)
        return sendJson(res, { ok: true })
      }
      if (action === 'save-request') {
        // The list cannot call an editor in another window directly. Editors pick up an export's save
        // request here and answer after their local changes have reached the document service.
        if (method === 'GET') {
          const update = pollEditorSave(id, query.get('holder'))
          if (!update) throw new store.StoreError(409, '这个编辑器窗口已经关闭', 'editor-window-closed')
          return sendJson(res, update)
        }
        if (method === 'POST') {
          const body = await readJson(req)
          if (!answerEditorSave(id, body.holder, body.request, body.error)) {
            throw new store.StoreError(409, '这个保存请求已经失效', 'save-request-expired')
          }
          return sendJson(res, { ok: true })
        }
        return sendError(req, res, 405, methodNotAllowedError())
      }
      if (action === 'save-state' && method === 'GET') {
        await store.stat(id)
        // An editor that is closing waits for this number to pass the value it saw before saving.
        return sendJson(res, { sequence: saveReportSequence(id) })
      }
      if (action === '' && method === 'PUT') return sendJson(res, { document: await store.rename(id, (await readJson(req)).title) })
      if (action === '' && method === 'DELETE') {
        // Deleting an open document would strand its editor: it could keep typing but never save again.
        if (documentIsOpen(id)) throw new store.StoreError(409, '文档正在编辑或正在保存，请先关闭它的编辑器窗口，再删除', 'document-open-elsewhere')
        await store.remove(id)
        return sendJson(res, { ok: true })
      }
      return sendError(req, res, 404, noSuchApiError())
    } catch (error) {
      const status = error instanceof store.StoreError ? error.status : 500
      if (status === 500) console.error('[store]', error)
      return sendError(req, res, status, status === 500 ? new store.StoreError(500, '服务器内部错误', 'internal-error') : error)
    }
  }
}

function noSuchApiError(): store.StoreError {
  return new store.StoreError(404, '没有这个接口', 'no-such-api')
}

function methodNotAllowedError(): store.StoreError {
  return new store.StoreError(405, '不支持的请求方法', 'method-not-allowed')
}
