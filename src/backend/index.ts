// HTTP API of the document shell, plus the routes the document service will be mounted on later.
// The runtime rewrites listen() to the app's private unix socket; pages reach it with same-origin fetch.
import { setResourceRoot } from './store.ts'
import * as store from './store.ts'
import { internalCallbackUrl, internalFileUrl } from './urls.ts'

export const PORT = Number(process.env.PORT) || 3000

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS })
}

function fail(status: number, message: string): Response {
  return json({ error: message }, status)
}

function fileResponse(bytes: Uint8Array, name: string, type: string): Response {
  return new Response(bytes, {
    headers: {
      'content-type': type,
      'content-length': String(bytes.byteLength),
      'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
      'cache-control': 'no-store',
    },
  })
}

const MIME_BY_EXT: Record<string, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
}

async function readJson(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text()
  if (!text.trim()) return {}
  try {
    const value = JSON.parse(text)
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  } catch {
    throw new store.StoreError(400, '请求内容不是合法的 JSON')
  }
}

/** Everything under /api: the shell's own document store. Returns null when the path is not ours. */
export async function handleApi(request: Request): Promise<Response | null> {
  const url = new URL(request.url)
  const pathname = url.pathname
  if (pathname === '/api/health') return json({ ok: true })
  if (!pathname.startsWith('/api/documents')) return null

  const rest = pathname.slice('/api/documents'.length)
  try {
    if (rest === '' || rest === '/') {
      if (request.method === 'GET') return json({ documents: await store.list() })
      if (request.method === 'POST') return json({ document: await store.create(await readJson(request)) }, 201)
      return fail(405, '不支持的请求方法')
    }

    if (rest === '/import') {
      if (request.method !== 'POST') return fail(405, '不支持的请求方法')
      return json(
        { document: await store.importFile(url.searchParams.get('name'), new Uint8Array(await request.arrayBuffer())) },
        201,
      )
    }

    const segments = rest.replace(/^\//, '').split('/')
    const id = decodeURIComponent(segments[0] || '')
    const action = segments[1] || ''

    if (action === 'file' && request.method === 'GET') {
      const { meta, bytes } = await store.readOriginal(id)
      return fileResponse(bytes, meta.title, MIME_BY_EXT[meta.ext] || 'application/octet-stream')
    }
    if (action === 'open' && request.method === 'GET') {
      const meta = await store.stat(id)
      return json({
        document: meta,
        editor: {
          fileType: meta.ext,
          key: await store.fileKey(id),
          title: meta.title,
          url: internalFileUrl(meta.id),
          callbackUrl: internalCallbackUrl(meta.id),
        },
      })
    }
    if (action === '' && request.method === 'PUT') {
      const body = await readJson(request)
      return json({ document: await store.rename(id, body.title) })
    }
    if (action === '' && request.method === 'DELETE') {
      await store.remove(id)
      return json({ ok: true })
    }
    return fail(404, '没有这个接口')
  } catch (error) {
    const status = error instanceof store.StoreError ? error.status : 500
    if (status === 500) console.error('[store]', error)
    return fail(status, status === 500 ? '服务器内部错误' : (error as Error).message)
  }
}

/** Called by the patched DocService: `GET app-documents://onlyoffice/<id>/file` in process. */
export async function internalReadFile(id: string): Promise<Uint8Array> {
  return (await store.readOriginal(id)).bytes
}

export async function start(): Promise<void> {
  setResourceRoot(import.meta.dir)
  await store.ensureDirs()

  const server = Bun.serve({
    port: PORT,
    idleTimeout: 255,
    async fetch(request) {
      try {
        const own = await handleApi(request)
        if (own) return own
        return fail(404, '没有这个地址')
      } catch (error) {
        console.error('[backend]', error)
        return fail(500, '服务器内部错误')
      }
    },
    error(error) {
      console.error('[backend] request failed', error)
      return fail(500, '服务器内部错误')
    },
  })

  process.on('SIGINT', () => process.exit(0))
  process.on('SIGTERM', () => process.exit(0))
  console.log(`[backend] ONLYOFFICE Docs shell listening on port ${server.port} (data dir ${process.env.ACDE_APP_DATA || process.cwd()})`)
}
