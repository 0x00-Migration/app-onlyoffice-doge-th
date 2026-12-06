// The shell's HTTP API, as a handler mounted on the document service's Express application under /api.
// The runtime brings the pages' same-origin requests here over the app's private socket.
import type { IncomingMessage, ServerResponse } from 'node:http'
import * as store from './store.ts'
import { keyToOpen, releaseDocument } from './sessions.ts'
import { textOfFile } from './ooxml.ts'
import { internalCallbackUrl, internalFileUrl } from './urls.ts'

const MAX_BODY_BYTES = 200 * 1024 * 1024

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

function sendError(res: ServerResponse, status: number, message: string): void {
  sendJson(res, { error: message }, status)
}

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += (chunk as Buffer).length
    if (size > MAX_BODY_BYTES) throw new store.StoreError(413, '请求内容太大')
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
    throw new store.StoreError(400, '请求内容不是合法的 JSON')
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

/** Everything under /api: the document store. `req.url` is the path below /api. */
export function createShell() {
  return async function shell(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const [rawPath, rawQuery = ''] = (req.url || '/').split('?')
    const pathname = decodeURIComponent(rawPath)
    const query = new URLSearchParams(rawQuery)
    const method = req.method || 'GET'

    if (pathname === '/health') return sendJson(res, { ok: true, documentService: documentServiceReady })
    if (!pathname.startsWith('/documents')) return sendError(res, 404, '没有这个接口')

    try {
      if (pathname === '/documents') {
        if (method === 'GET') return sendJson(res, { documents: await store.list() })
        if (method === 'POST') return sendJson(res, { document: await store.create(await readJson(req)) }, 201)
        return sendError(res, 405, '不支持的请求方法')
      }
      if (pathname === '/documents/import') {
        if (method !== 'POST') return sendError(res, 405, '不支持的请求方法')
        return sendJson(res, { document: await store.importFile(query.get('name'), new Uint8Array(await readBody(req))) }, 201)
      }

      const segments = pathname.slice('/documents/'.length).split('/')
      const id = segments[0] || ''
      const action = segments[1] || ''

      if (action === 'file' && method === 'GET') {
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
        releaseDocument(id, query.get('holder'))
        return sendJson(res, { ok: true })
      }
      if (action === '' && method === 'PUT') return sendJson(res, { document: await store.rename(id, (await readJson(req)).title) })
      if (action === '' && method === 'DELETE') {
        await store.remove(id)
        return sendJson(res, { ok: true })
      }
      return sendError(res, 404, '没有这个接口')
    } catch (error) {
      const status = error instanceof store.StoreError ? error.status : 500
      if (status === 500) console.error('[store]', error)
      return sendError(res, status, status === 500 ? '服务器内部错误' : (error as Error).message)
    }
  }
}
