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
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, readFileSync, promises as fs, writeFileSync } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import http from 'node:http'
import crypto from 'node:crypto'
import { Readable } from 'node:stream'
import { INTERNAL_HOST, PAGE_ORIGIN, internalFileUrl, isInternalUrl, parseInternalUrl } from './urls.ts'
import { t } from './messages.ts'
import { StoreError } from './store.ts'
import * as store from './store.ts'
import { endingDocument, finishEditorSave, hasSaveReport, noteEditorOpened, noteSavedReport, openSessionKey, requestEditorSave, sessionEnded, sessionFailure } from './sessions.ts'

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

// DocService's direct force-save entry, wired when its sources are loaded. Used when the list exports a
// document that is still open in an editor, so the export is not the previous file on disk.
let forceSaveCommand: ((key: string, changeInfo: Loose) => Promise<Loose>) | null = null
let forceSaveStateCommand: ((key: string) => Promise<Loose>) | null = null
let notModifiedCode: number | null = null

// A plain-text import (txt, csv) converted to OOXML by the document service while it is imported, so
// that its editor opens a document of its own kind instead of asking about encodings (the converter
// knows the code page and the delimiter from the import). Made when the service starts; null without it.
let textImportConversion:
  | ((id: string, fileType: string, outputType: string, codePage: number | null, delimiter: number | null) => Promise<Uint8Array>)
  | null = null

export function textImportConversionReady(): boolean {
  return textImportConversion !== null
}

export async function convertTextImport(
  id: string,
  fileType: string,
  outputType: string,
  codePage: number | null,
  delimiter: number | null,
): Promise<Uint8Array | null> {
  if (!textImportConversion) return null
  return textImportConversion(id, fileType, outputType, codePage, delimiter)
}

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
  const converter = findConverter(packageRoot)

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

  // Upstream starts the embedded worker without awaiting it while the HTTP listener comes up. An editor
  // that authenticates in that interval can put its open task into the memory queue before the worker has
  // subscribed, and it then waits forever with no Start Task. Start the worker BEFORE loading server.js:
  // waiting only after the listener exists is too late, because a page can already have opened an editor.
  await createRequire(path.join(sourcesDir, 'server.js'))('./embeddedConverter').start()

  const docService = await runDocService(sourcesDir, (app, inService) => {
    const utils: Loose = inService('./../../Common/sources/utils')
    const config: Loose = inService('config')
    const signingSecret = String(config.get('storage.fs.secretString'))
    patchCallsIntoThisApp(utils, cacheDir, signingSecret)

    const coServer: Loose = inService('./DocsCoServer')
    const defines: Loose = inService('../../Common/sources/commondefines')
    const operation: Loose = inService('../../Common/sources/operationContext')
    const constants: Loose = inService('../../Common/sources/constants')
    const formatChecker: Loose = inService('../../Common/sources/formatchecker')
    const storageBase: Loose = inService('../../Common/sources/storage/storage-base')
    const taskResult: Loose = inService('./taskresult')
    const co: Loose = inService('co')
    notModifiedCode = defines.c_oAscServerCommandErrors.NotModified

    // A conversion task run the way the conversion endpoint runs one, but in process: the task goes
    // through the same queue and worker, and the finished file is read from the same storage.
    textImportConversion = async (id, fileType, outputType, codePage, delimiter) => {
      const ctx = new operation.Context()
      const docId = `appimport_${id}`
      const cmd = new defines.InputCommand()
      cmd.setCommand('conv')
      cmd.setDocId(docId)
      cmd.setUrl(internalFileUrl(id))
      cmd.setFormat(fileType)
      cmd.setOutputFormat(formatChecker.getFormatFromString(outputType))
      cmd.setCodepage(codePage !== null && defines.c_oAscEncodingsMap[codePage] ? defines.c_oAscEncodingsMap[codePage] : defines.c_oAscCodePageUtf8)
      if (delimiter !== null) cmd.setDelimiter(delimiter)
      cmd.setEmbeddedFonts(false)
      const fileTo = `output.${outputType}`
      await co(function* () {
        const task = new taskResult.TaskResultData()
        task.tenant = ctx.tenant
        task.key = docId
        task.status = defines.FileStatus.WaitQueue
        task.statusInfo = Math.floor(Date.now() / 60000)
        yield taskResult.upsert(ctx, task)
        const queueData = new defines.TaskQueueData()
        queueData.setCtx(ctx)
        queueData.setCmd(cmd)
        queueData.setToFile(fileTo)
        queueData.setFromOrigin(true)
        yield* coServer.addTask(queueData, constants.QUEUE_PRIORITY_LOW)
      })
      const deadline = Date.now() + CONVERT_TIMEOUT_MS
      for (;;) {
        await new Promise((resolve) => setTimeout(resolve, 250))
        const rows: Loose[] = await taskResult.select(ctx, docId)
        const row = rows[0]
        if (row && row.status === defines.FileStatus.Ok) break
        if (row && (row.status === defines.FileStatus.Err || row.status === defines.FileStatus.ErrToReload)) {
          throw new Error(`the converter could not make ${outputType} from ${fileType} (status ${row.status_info})`)
        }
        if (Date.now() > deadline) throw new Error('the conversion of the imported file timed out')
      }
      const url = await storageBase.getSignedUrl(ctx, PAGE_ORIGIN, `${docId}/${fileTo}`, defines.c_oAscUrlTypes.Temporary)
      const file = storageFile(cacheDir, signingSecret, url)
      if (!file) throw new Error('the converted file is not in the document service\'s storage')
      const bytes = new Uint8Array(await fs.readFile(file))
      await storageBase.deletePath(ctx, docId).catch(() => {})
      await taskResult.remove(ctx, docId).catch(() => {})
      return bytes
    }
    forceSaveCommand = (key, changeInfo) => {
      const ctx = new operation.Context()
      return coServer.startForceSave(
        ctx,
        key,
        defines.c_oAscForceSaveTypes.Command,
        undefined, // opt_userdata
        undefined, // opt_formdata
        undefined, // opt_userId
        undefined, // opt_userConnectionId
        undefined, // opt_userConnectionDocId
        undefined, // opt_userIndex
        undefined, // opt_responseKey
        undefined, // opt_baseUrl
        undefined, // opt_queue
        undefined, // opt_pubsub
        undefined, // opt_conn
        undefined, // opt_initShardKey
        undefined, // opt_jsonParams
        changeInfo,
      )
    }
    forceSaveStateCommand = (key) => {
      const ctx = new operation.Context()
      return coServer.editorData.getForceSave(ctx, key)
    }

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

    // ONLYOFFICE's embedding API (DocsAPI). A document or presentation editor loads it when a chart is
    // to be edited: upstream shows the chart's data in a small spreadsheet of its own through it (here
    // that is a window of the app's own instead, chart-data.ts). The package ships it as a template that
    // Document Server's installer finishes; it is served as it is — what the template leaves open is
    // only the version in the editors' addresses, which the script does without.
    app.get('/web-apps/apps/api/documents/api.js', (_req: http.IncomingMessage, res: http.ServerResponse) => {
      res.setHeader('Content-Type', 'text/javascript; charset=utf-8')
      res.sendFile(path.join(packageRoot, 'web-apps', 'apps', 'api', 'documents', 'api.js.tpl'))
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

/** The home directory of the account the backend runs as, whatever HOME says (macOS only). */
function accountHome(): string {
  try {
    // `id -P` prints the account's line of the password file; the home directory is the field before
    // the shell.
    const fields = execFileSync('/usr/bin/id', ['-P'], { encoding: 'utf8' }).trim().split(':')
    return fields.length >= 2 ? fields[fields.length - 2] : ''
  } catch {
    return ''
  }
}

// Linux x86_64 is what the app ships for, so the converter is the one in the package. On a Mac it is
// ONLYOFFICE Desktop Editors' converter, kept outside the repository; it is only for development.
function findConverter(packageRoot: string): Converter {
  const directory = path.join(packageRoot, 'server', 'FileConverter', 'bin')
  const shipped = path.join(directory, 'x2t')
  if (process.platform !== 'darwin') return { binary: shipped, directory }
  // It is looked for in the developer's home directory: the one HOME names, and the account's own — a
  // test runs the app under a home directory of its own, where the developer's files are not.
  const relative = path.join('.onlyoffice-dopame-dev', 'macos-converter')
  const homes = [os.homedir()]
  const account = accountHome()
  if (account && !homes.includes(account)) homes.push(account)
  let development = homes[0]
  for (const home of homes) {
    development = home
    if (existsSync(path.join(home, relative, 'x2t'))) break
  }
  const binary = path.join(development, relative, 'x2t')
  if (!existsSync(binary)) {
    throw new Error(`no converter on this Mac: ONLYOFFICE Desktop Editors' one is expected at ${binary} (see README, local development)`)
  }
  // The converter reads its renderer configuration from the directory of its own binary, so the file is
  // written next to it. It names this package's engine files and font table, in place of those of
  // ONLYOFFICE Desktop Editors.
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
  // Another copy of the app started from another place — a test session runs one of its own — rewrites
  // the same file for its package, so it is written again whenever the converter is about to start.
  // Otherwise a save would fail from the moment that other copy is gone and its file still stands.
  const configFile = path.join(path.dirname(binary), 'DoctRenderer.config')
  const nameThisPackage = () => {
    let current = ''
    try {
      current = readFileSync(configFile, 'utf8')
    } catch {
      // There is no file yet, or it cannot be read: it is written.
    }
    if (current !== settings) writeFileSync(configFile, settings)
  }
  nameThisPackage()
  const childProcess = require('node:child_process') as Loose
  const spawn = childProcess.spawn
  childProcess.spawn = function (command: string, ...rest: unknown[]) {
    if (command === binary) nameThisPackage()
    return spawn.call(this, command, ...rest)
  }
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
  log(
    'info',
    `save report for ${id}: status ${report.status}` +
      (report.url ? ` (${report.filetype || '?'})` : '') +
      (report.lastsave ? ` generation ${report.lastsave}` : ''),
  )
  const final = report.status === STATUS_SAVED || report.status === STATUS_SAVE_ERROR || report.status === STATUS_CLOSED_WITHOUT_CHANGES
  let clean = report.status === STATUS_CLOSED_WITHOUT_CHANGES
  if (report.status === 1) noteEditorOpened(id)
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
    noteSavedReport(id, report)
    clean = report.status === STATUS_SAVED
    log('info', `${meta.title} saved (${bytes.byteLength} bytes, generation ${report.lastsave || 'unknown'})`)
  } finally {
    if (final) sessionEnded(id, clean)
  }
}

const SAVE_TIMEOUT_MS = 30000
const CONVERT_TIMEOUT_MS = 60000
const documentSaveQueues = new Map<string, Promise<void>>()

async function beforeDeadline<T>(work: Promise<T>, deadline: number, message: string, code?: string): Promise<T> {
  const remaining = deadline - Date.now()
  if (remaining <= 0) throw new StoreError(503, message, code)
  let timer: ReturnType<typeof setTimeout> | undefined
  const expired = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new StoreError(503, message, code)), remaining)
  })
  try {
    return await Promise.race([work, expired])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

async function settleEndingDocument(id: string, deadline: number): Promise<void> {
  const closing = endingDocument(id)
  if (!closing) return
  const clean = await beforeDeadline(closing, deadline, t('zh', 'previous-session-timeout'), 'previous-session-timeout')
  if (!clean) throw new StoreError(503, t('zh', 'previous-session-failed'), 'previous-session-failed')
}

async function saveOpenDocumentNow(id: string): Promise<void> {
  const deadline = Date.now() + SAVE_TIMEOUT_MS

  while (true) {
    const failure = sessionFailure(id)
    if (failure) throw new StoreError(503, t('zh', failure), failure)
    const request = requestEditorSave(id)
    if (!request) {
      if (!endingDocument(id)) return
      // The last window has gone but its final save has not. Never fall back to the preceding file.
      await settleEndingDocument(id, deadline)
      continue // A new editor may have opened as soon as the old session settled.
    }

    const forceSave = forceSaveCommand
    const forceState = forceSaveStateCommand
    if (!forceSave || !forceState) throw new StoreError(503, t('zh', 'service-not-started'), 'service-not-started')
    try {
      await beforeDeadline(request.done, deadline, t('zh', 'editor-flush-timeout'), 'editor-flush-timeout')
      if (request.errorCode) throw new StoreError(503, request.error, request.errorCode)
      if (request.error) throw new Error(request.error)
      const key = openSessionKey(id)
      if (!key) {
        if (request.error) throw new Error(request.error)
        await settleEndingDocument(id, deadline)
        continue // The final report contains the edits that every editor acknowledged before leaving.
      }

      // The editors have flushed their local changes by now. Supplying changeInfo also makes an unchanged
      // document produce a save generation. NotModified can otherwise mean either a completed or a running
      // conversion, so the generation below, rather than the result code alone, is the proof of completion.
      const result = await beforeDeadline(
        forceSave(key, {
          user_id: 'document-save',
          user_id_original: 'document-save',
          user_name: '应用保存',
          lang: 'zh',
          change_date: Date.now(),
        }),
        deadline,
        t('zh', 'save-request-timeout'),
        'save-request-timeout',
      )
      console.log(`[backend] force-save of the open document ${id}: code ${result.code}, in progress ${result.inProgress}`)
      if (result.code !== 0 && result.code !== notModifiedCode) {
        throw new StoreError(503, t('zh', 'service-save-failed', { code: String(result.code) }), 'service-save-failed', {
          code: String(result.code),
        })
      }

      let generation = typeof result.time === 'number' ? result.time : Number.NaN
      let state: Loose = null
      if (!Number.isFinite(generation) || result.code === notModifiedCode) {
        state = await beforeDeadline(forceState(key), deadline, t('zh', 'save-state-timeout'), 'save-state-timeout')
        if (!Number.isFinite(generation) && typeof state?.time === 'number') generation = state.time
        console.log(
          `[backend] force-save state of ${id}: started ${state?.started}, ended ${state?.ended}, generation ${state?.time}`,
        )
      }
      if (!Number.isFinite(generation)) throw new StoreError(503, t('zh', 'no-save-generation'), 'no-save-generation')

      // A coeditor's report or an older auto-save does not satisfy this wait. reportSave records the
      // generation only after its bytes have completely replaced the file in the document store.
      while (!hasSaveReport(id, key, generation)) {
        if (Date.now() >= deadline) throw new StoreError(503, t('zh', 'save-report-timeout'), 'save-report-timeout')
        await new Promise<void>((resolve) => setTimeout(resolve, 250))
      }
      return
    } finally {
      finishEditorSave(id, request)
    }
  }
}

/** Serialize saves of one document so a later export always gets a fresh flush, not an answered request. */
export function saveOpenDocument(id: string): Promise<void> {
  const previous = documentSaveQueues.get(id) ?? Promise.resolve()
  const saving = previous.catch(() => {}).then(() => saveOpenDocumentNow(id))
  documentSaveQueues.set(id, saving)
  return saving.finally(() => {
    if (documentSaveQueues.get(id) === saving) documentSaveQueues.delete(id)
  })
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
