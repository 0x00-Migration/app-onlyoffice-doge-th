// Runs ONLYOFFICE's document service (DocService) inside this backend process.
//
// Stock DocService is a program of its own: it listens on a TCP port, fetches the document to open from
// an http(s) URL and reports every save to an http(s) callback URL. Here, without touching its sources:
//   - the listener it creates becomes this backend's listener (the runtime turns it into the app's
//     private socket), and the shell's routes are mounted on its Express application;
//   - where it would call this app over HTTP — fetching the document to open, reporting a save — it is
//     pointed at the shell's internal addresses (urls.ts) and calls the document store directly instead;
//   - everything it writes goes to the app's data directory, and it reads the editors' files from the
//     vendored ONLYOFFICE package.
import { createRequire } from 'node:module'
import { existsSync, promises as fs } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import http from 'node:http'
import crypto from 'node:crypto'
import { Readable } from 'node:stream'
import { INTERNAL_HOST, PAGE_ORIGIN, isInternalUrl, parseInternalUrl } from './urls.ts'
import * as store from './store.ts'
import { sessionEnded } from './sessions.ts'

const require = createRequire(import.meta.url)

// Anything of DocService is typed loosely: its sources are plain CommonJS without type information.
type Loose = any // eslint-disable-line @typescript-eslint/no-explicit-any

export interface DocServiceOptions {
  /** Directory of the bundled backend file; `vendor/` and `node_modules/` are next to it. */
  backendRoot: string
  /** The app's data directory. */
  dataDir: string
}

export interface DocService {
  server: http.Server
  /** Directory DocService keeps converted and saved files in. */
  cacheDir: string
}

// The folder names DocService puts into its file URLs: "/cache/files/<folder>/...".
const URL_PREFIX = '/cache/files/'

export async function startDocService(options: DocServiceOptions, mount: (app: Loose) => void): Promise<DocService> {
  const { backendRoot, dataDir } = options
  const vendor = path.join(backendRoot, 'vendor')
  const packageRoot = path.join(vendor, 'onlyoffice')
  const sourceRoot = path.join(vendor, 'onlyoffice-server')
  const sourcesDir = path.join(sourceRoot, 'DocService', 'sources')
  const configDir = path.join(sourceRoot, 'Common', 'config')
  const fontsDir = path.join(packageRoot, 'core-fonts')
  const serviceDir = path.join(dataDir, 'document-service')
  const cacheDir = path.join(serviceDir, 'cache')
  const filesDir = path.join(serviceDir, 'files')
  await fs.mkdir(cacheDir, { recursive: true })
  await fs.mkdir(filesDir, { recursive: true })

  const port = Number(process.env.PORT) || 3000
  const converter = await findConverter(packageRoot)

  // DocService reads its configuration with node-config: defaults from its own config folder, and
  // everything that depends on where this app is installed from NODE_CONFIG.
  process.env.NODE_ENV = 'production'
  process.env.NODE_CONFIG_DIR = configDir
  process.env.NODE_CONFIG = JSON.stringify({
    log: {
      filePath: path.join(configDir, 'log4js', 'production.json'),
      // What the document service does — a document opened, converted, saved — goes to the runtime's log.
      options: { categories: { default: { level: 'INFO' } } },
    },
    runtimeConfig: { filePath: '' },
    license: { license_file: path.join(serviceDir, 'license.lic'), packageType: 0 },
    queue: { type: 'memory' },
    storage: {
      name: 'storage-fs',
      fs: { folderPath: cacheDir },
      cacheFolderName: 'data',
      // Without this, DocService addresses the files it hands out by the host of the connection that
      // asked, which here is a name the editors cannot reach.
      externalHost: PAGE_ORIGIN,
    },
    persistentStorage: { name: 'storage-fs', fs: { folderPath: filesDir } },
    services: {
      CoAuthoring: {
        server: {
          host: '127.0.0.1',
          port,
          mode: 'production',
          // The editors' own files are served by DocService, as on a stock installation.
          static_content: Object.fromEntries(
            ['/sdkjs', '/web-apps', '/fonts'].map((url) => [url, { path: packageRoot + url, options: { maxAge: '7d' } }]),
          ),
          healthcheckfilepath: path.join(sourceRoot, 'DocService', 'public', 'healthcheck.docx'),
          newFileTemplate: path.join(packageRoot, 'document-templates', 'new'),
          documentFormatsFile: path.join(packageRoot, 'document-formats', 'onlyoffice-docs-formats.json'),
        },
        sql: { type: 'memory' },
        // Save to the store at short intervals while a document is being edited, so that a window or
        // the backend going away costs at most that much.
        autoAssembly: { enable: true, interval: '20s', step: '1m' },
        // One person on one computer: there is nothing to sign.
        token: { enable: { browser: false, request: { inbox: false, outbox: false } } },
        utils: { utils_common_fontdir: fontsDir },
      },
    },
    FileConverter: {
      converter: {
        x2tPath: converter.binary,
        fontDir: fontsDir,
        presentationThemesDir: path.join(packageRoot, 'sdkjs', 'slide', 'themes'),
        // The converter's font table names the fonts relative to the converter directory of the package
        // (see tools/vendor-onlyoffice.sh), so it is started from there — on a Mac too, where the
        // converter itself is a development one kept elsewhere.
        spawnOptions: { cwd: converter.directory },
      },
    },
    wopi: { enable: false },
  })

  const docService = await runDocService(sourcesDir, (app, inService) => {
    const utils: Loose = inService('./../../Common/sources/utils')
    const config: Loose = inService('config')
    const signingSecret = String(config.get('storage.fs.secretString'))
    patchCallsIntoThisApp(utils, cacheDir, signingSecret)

    // Files the document service makes for the editor to download — a PDF, a copy of the document —
    // come under signed URLs. A stock installation has the web server hand them out; here it is this app.
    app.get('/cache/files/*', (req: http.IncomingMessage, res: http.ServerResponse) => {
      const file = storageFile(cacheDir, signingSecret, `http://${INTERNAL_HOST}${req.url}`)
      if (!file) {
        res.writeHead(403, { 'content-type': 'text/plain' })
        res.end('forbidden')
        return
      }
      const name = decodeURIComponent((req.url || '').split('?')[0].split('/').pop() || 'file')
      res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}`)
      res.sendFile(file)
    })

    mount(app)

    // The licence of ONLYOFFICE Docs — AGPL-3.0 with the terms of Ascensio System SIA. Its additional
    // terms ask a modified version to point to the licence from its user interface, which the document
    // list and the editors' About box do.
    app.get('/license.txt', (_req: http.IncomingMessage, res: http.ServerResponse) => {
      res.sendFile(path.join(packageRoot, 'LICENSE.txt'))
    })

    // The app's own pages — the document list at "/", and the script each editor page starts with —
    // are among the backend's files; everything else under "/" is the document service's to answer.
    const express: Loose = inService('express')
    app.use(express.static(path.join(backendRoot, 'web'), { index: 'index.html' }))
  })

  console.log(`[backend] document service ready on port ${port}; converter ${converter.binary}`)
  return { server: docService.server, cacheDir }
}

/**
 * Runs DocService's entry file and hands over the two things it makes: its Express application and
 * the http.Server serving it. By the time the entry file has returned, the server is listening and
 * all of DocService's routes are on the application; so `addToApp` runs the moment the two exist,
 * before any of them, and what it registers comes first. It is given a `require` rooted in DocService's
 * sources, which yields the module instances DocService itself uses.
 */
async function runDocService(
  sourcesDir: string,
  addToApp: (app: Loose, inService: NodeJS.RequireFunction) => void,
): Promise<{ app: Loose; server: http.Server }> {
  const createServer = http.createServer
  try {
    return await new Promise<{ app: Loose; server: http.Server }>((resolve, reject) => {
      let taken = false
      ;(http as Loose).createServer = function (this: Loose, ...args: unknown[]) {
        const server = (createServer as Loose).apply(this, args) as http.Server
        // Anything else making a server of its own is left alone.
        if (taken || typeof args[0] !== 'function') return server
        taken = true
        const app = args[0] as Loose
        const guard = setTimeout(
          () => reject(new Error('DocService loaded, but its server did not start listening')),
          10_000,
        )
        server.once('error', reject)
        server.on('listening', () => {
          clearTimeout(guard)
          server.off('error', reject)
          resolve({ app, server })
        })
        addToApp(app, createRequire(path.join(sourcesDir, 'server.js')))
        return server
      }
      require(path.join(sourcesDir, 'server.js'))
    })
  } finally {
    ;(http as Loose).createServer = createServer
  }
}

interface Converter {
  binary: string
  /** Where the converter is started: its font table names the fonts relative to this directory. */
  directory: string
}

// Linux x86_64 is what the app ships for, so the converter is the one in the package. On a Mac it is
// ONLYOFFICE Desktop Editors' converter, kept outside the repository; it is only for development.
async function findConverter(packageRoot: string): Promise<Converter> {
  const directory = path.join(packageRoot, 'server', 'FileConverter', 'bin')
  const shipped = path.join(directory, 'x2t')
  if (process.platform !== 'darwin') return { binary: shipped, directory }
  const development = path.join(os.homedir(), '.onlyoffice-dopame-dev', 'macos-converter')
  const binary = path.join(development, 'x2t')
  if (!existsSync(binary)) {
    throw new Error(`no converter on this Mac: ONLYOFFICE Desktop Editors' one is expected at ${binary} (see README, local development)`)
  }
  // The converter reads its renderer configuration from its own directory. Here it names the package's
  // engine files and font table, in place of those of ONLYOFFICE Desktop Editors.
  const settings = [
    '<Settings>',
    `<file>${path.join(packageRoot, 'sdkjs', 'common', 'Native', 'native.js')}</file>`,
    `<file>${path.join(packageRoot, 'sdkjs', 'common', 'Native', 'jquery_native.js')}</file>`,
    `<allfonts>${path.join(directory, 'AllFonts.js')}</allfonts>`,
    `<file>${path.join(packageRoot, 'web-apps', 'vendor', 'xregexp', 'xregexp-all-min.js')}</file>`,
    `<sdkjs>${path.join(packageRoot, 'sdkjs')}</sdkjs>`,
    `<dictionaries>${path.join(packageRoot, 'dictionaries')}</dictionaries>`,
    '</Settings>',
    '',
  ].join('\n')
  const configFile = path.join(development, 'DoctRenderer.config')
  if (!existsSync(configFile) || (await fs.readFile(configFile, 'utf8')) !== settings) await fs.writeFile(configFile, settings)
  return { binary, directory }
}

/**
 * DocService's helpers for HTTP calls are replaced for the shell's internal addresses. Every other
 * URL goes through the original helpers, as before.
 */
function patchCallsIntoThisApp(utils: Loose, cacheDir: string, signingSecret: string): void {
  // Before a download DocService resolves the host name of the URL; the internal one has no address.
  const checkHostFilter = utils.checkHostFilter
  utils.checkHostFilter = function* (ctx: Loose, hostname: string) {
    if (hostname === INTERNAL_HOST) return 0
    return yield* checkHostFilter.apply(this, arguments)
  }

  const downloadUrlPromise = utils.downloadUrlPromise
  utils.downloadUrlPromise = async function (ctx: Loose, uri: string, options: Loose = {}) {
    if (!isInternalUrl(uri)) return downloadUrlPromise.apply(this, arguments)
    const target = parseInternalUrl(uri)
    let body: Buffer
    try {
      if (!target || target.part !== 'file') throw new store.StoreError(404, 'no such internal address')
      body = Buffer.from((await store.readOriginal(target.id)).bytes)
    } catch (error) {
      const status = error instanceof store.StoreError ? error.status : 500
      throw Object.assign(new Error(`Error response: statusCode:${status} for ${uri}`), { statusCode: status })
    }
    const response = { status: 200, statusCode: 200, headers: { 'content-length': String(body.length) }, data: null }
    if (options.returnStream) return { response, body: null, stream: Readable.from([body]), getIntegrity: () => null }
    return { response, body, stream: null, getIntegrity: () => null }
  }

  const postRequestPromise = utils.postRequestPromise
  utils.postRequestPromise = async function (ctx: Loose, uri: string, options: Loose = {}) {
    if (!isInternalUrl(uri)) return postRequestPromise.apply(this, arguments)
    const target = parseInternalUrl(uri)
    if (!target || target.part !== 'callback') {
      throw Object.assign(new Error(`Error response: statusCode:404 for ${uri}`), { statusCode: 404 })
    }
    const report = JSON.parse(String(options.data ?? '{}'))
    await reportSave(cacheDir, signingSecret, target.id, report, ctx?.logger)
    return { response: { statusCode: 200, headers: {}, body: { error: 0 } }, body: JSON.stringify({ error: 0 }) }
  }

  const httpRequest = utils.httpRequest
  utils.httpRequest = async function (ctx: Loose, method: string, uri: string) {
    if (!isInternalUrl(uri)) return httpRequest.apply(this, arguments)
    throw Object.assign(new Error(`Error response: statusCode:404 for ${uri}`), { statusCode: 404 })
  }
}

const STATUS_SAVED = 2
const STATUS_SAVE_ERROR = 3
const STATUS_CLOSED_WITHOUT_CHANGES = 4
const STATUS_FORCE_SAVED = 6
const STATUS_FORCE_SAVE_ERROR = 7

/**
 * What DocService reports about a document. A save (2) or a forced save (6) carries the saved file,
 * which becomes the document's file from now on. A save (2), a failed save (3) and "closed without
 * changes" (4) each come after the last editor has left: the editing session is over.
 */
export async function reportSave(cacheDir: string, signingSecret: string, id: string, report: Loose, logger?: Loose): Promise<void> {
  const log = (level: string, text: string) => (logger ? logger[level](text) : console[level](`[backend] ${text}`))
  log('info', `save report for ${id}: status ${report.status}` + (report.url ? ` (${report.filetype || '?'})` : ''))
  const final = report.status === STATUS_SAVED || report.status === STATUS_SAVE_ERROR || report.status === STATUS_CLOSED_WITHOUT_CHANGES
  // The session is over once this report has been dealt with: from then on the file on disk is the saved one,
  // which is what the key of the next session is made from.
  try {
    if (report.status === STATUS_SAVE_ERROR || report.status === STATUS_FORCE_SAVE_ERROR) {
      log('error', `document service could not save ${id}: ${JSON.stringify(report)}`)
      return
    }
    if (report.status !== STATUS_SAVED && report.status !== STATUS_FORCE_SAVED) return
    if (!report.url) return
    const saved = storageFile(cacheDir, signingSecret, String(report.url))
    if (!saved) {
      log('error', `saved file of ${id} is not in the document service's storage: ${report.url}`)
      return
    }
    const bytes = new Uint8Array(await fs.readFile(saved))
    const meta = await store.replaceOriginal(id, bytes)
    log('info', `${meta.title} saved (${bytes.byteLength} bytes)`)
  } finally {
    if (final) sessionEnded(id)
  }
}

/** Where a file DocService hands out under "/cache/files/..." is on disk, checked against the signature in the URL. */
export function storageFile(cacheDir: string, signingSecret: string, fileUrl: string): string | null {
  let pathname: string
  let query: URLSearchParams
  try {
    const url = new URL(fileUrl)
    pathname = url.pathname
    query = url.searchParams
  } catch {
    return null
  }
  if (!pathname.startsWith(URL_PREFIX)) return null
  const expires = Number(query.get('expires'))
  const expected = query.get('md5') || ''
  const md5 = crypto
    .createHash('md5')
    .update(expires + decodeURIComponent(pathname) + signingSecret)
    .digest('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=/g, '')
  if (md5 !== expected || !Number.isFinite(expires) || expires * 1000 < Date.now()) return null
  // "/cache/files/data/<key>/output.docx/output.docx": the file is everything but the last name.
  const storagePath = pathname.slice(URL_PREFIX.length).split('/').slice(0, -1).join('/')
  const file = path.resolve(cacheDir, storagePath)
  if (!file.startsWith(path.resolve(cacheDir) + path.sep)) return null
  return file
}
