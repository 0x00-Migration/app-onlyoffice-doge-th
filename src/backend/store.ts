// Document store. Every document is one folder in the app data directory (ACDE_APP_DATA):
//   documents/<id>/meta.json        id, title, kind, ext, timestamps
//   documents/<id>/original.<ext>   the user's file; replaced atomically whenever an editor saves
//   documents/<id>/latest.bin       the last Editor.bin an editor uploaded (recovery copy)
//   documents/<id>/dirty            exists while latest.bin is newer than original.<ext>
// Nothing is ever written to the install directory.
import { promises as fs } from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

export type Kind = 'docx' | 'xlsx' | 'pptx'

export interface DocumentMeta {
  id: string
  /** File name shown in the list, with extension. */
  title: string
  /** Which editor opens the document. */
  kind: Kind
  /** Extension of the file on disk right now; becomes `kind` after the first save from an editor. */
  ext: string
  createdMs: number
  updatedMs: number
  size: number
}

export class StoreError extends Error {
  constructor(
    public status: number,
    message: string,
    /** The message's code in messages.ts, for the language of the page that asked. */
    public code?: string,
    public params?: Record<string, string>,
  ) {
    super(message)
  }
}

const DATA_DIR = process.env.ACDE_APP_DATA || process.cwd()
export const DOCS_DIR = path.join(DATA_DIR, 'documents')
// Blank documents come from ONLYOFFICE's own templates (assets/document-templates/new/<locale>/new.<kind>).
// The build bundles the backend into one file, so the entry tells the store where that file is
// (import.meta.dir of anything else would not survive bundling).
let resourceRoot = import.meta.dir
const MAX_IMPORT_BYTES = 200 * 1024 * 1024

export function setResourceRoot(dir: string): void {
  resourceRoot = dir
}

/** Where the backend's files are: `vendor/` and `node_modules/` are next to them. */
export function resourceDirectory(): string {
  return resourceRoot
}

function templateRoot(): string {
  return path.join(resourceRoot, 'vendor', 'onlyoffice', 'document-templates', 'new')
}

// Which editor opens an imported file, by its extension.
const KIND_BY_EXT: Record<string, Kind> = {
  docx: 'docx', docm: 'docx', dotx: 'docx', doc: 'docx', odt: 'docx', rtf: 'docx', txt: 'docx',
  xlsx: 'xlsx', xlsm: 'xlsx', xltm: 'xlsx', xls: 'xlsx', ods: 'xlsx', csv: 'xlsx',
  pptx: 'pptx', pptm: 'pptx', potx: 'pptx', ppt: 'pptx', odp: 'pptx',
}
const KIND_LABEL: Record<Kind, string> = { docx: '文档', xlsx: '表格', pptx: '演示文稿' }
// The default names of a new document, in the language it is created for (its locale names it).
const DEFAULT_TITLE: Record<Kind, Record<string, string>> = {
  docx: { zh: '新文档.docx', en: 'New document.docx' },
  xlsx: { zh: '新表格.xlsx', en: 'New spreadsheet.xlsx' },
  pptx: { zh: '新演示文稿.pptx', en: 'New presentation.pptx' },
}

const ID_PATTERN = /^[A-Za-z0-9_-]{6,64}$/
const MAX_LIST_ENTRIES = 5000

function assertId(id: string): string {
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) throw new StoreError(400, '文档 id 不合法', 'invalid-id')
  return id
}

const documentWriteQueues = new Map<string, Promise<void>>()

/**
 * Serialize changes to one document without blocking changes to any other document. A write requested
 * after remove() runs after that removal and fails its metadata read instead of recreating the document.
 */
function withDocumentWrite<T>(id: string, write: () => Promise<T>): Promise<T> {
  const key = assertId(id)
  const previous = documentWriteQueues.get(key) || Promise.resolve()
  const result = previous.then(write)
  const tail = result.then(
    () => undefined,
    () => undefined,
  )
  documentWriteQueues.set(key, tail)
  return result.finally(() => {
    // A later operation owns the queue now and will clean up its own tail when it finishes.
    if (documentWriteQueues.get(key) === tail) documentWriteQueues.delete(key)
  })
}

function kindLabel(kind: Kind): string {
  return KIND_LABEL[kind]
}

export function kindByExt(ext: string): Kind | undefined {
  return KIND_BY_EXT[ext.toLowerCase()]
}

export function kindOf(name: string): Kind | undefined {
  const dot = name.lastIndexOf('.')
  return dot < 0 ? undefined : kindByExt(name.slice(dot + 1))
}

export function newId(): string {
  return `${Date.now().toString(36)}-${crypto.randomBytes(6).toString('hex')}`
}

function docDir(id: string): string {
  return path.join(DOCS_DIR, id)
}

function metaPath(id: string): string {
  return path.join(docDir(id), 'meta.json')
}

export function originalPath(meta: Pick<DocumentMeta, 'id' | 'ext'>): string {
  return path.join(docDir(meta.id), `original.${meta.ext}`)
}

export function latestBinPath(id: string): string {
  return path.join(docDir(id), 'latest.bin')
}

function dirtyPath(id: string): string {
  return path.join(docDir(id), 'dirty')
}

/** Write a file whole: into a temporary file first, then rename it over the target. */
export async function writeFileAtomic(file: string, data: Uint8Array | string): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`
  await fs.writeFile(tmp, data)
  await fs.rename(tmp, file)
}

export async function ensureDirs(): Promise<void> {
  await fs.mkdir(DOCS_DIR, { recursive: true })
}

async function readMeta(id: string): Promise<DocumentMeta> {
  try {
    return JSON.parse(await fs.readFile(metaPath(id), 'utf8')) as DocumentMeta
  } catch {
    throw new StoreError(404, `文档不存在：${id}`, 'no-such-document', { id })
  }
}

async function writeMeta(meta: DocumentMeta): Promise<void> {
  await writeFileAtomic(metaPath(meta.id), JSON.stringify(meta, null, 2))
}

function sanitizeTitle(title: unknown, fallback: string): string {
  const name = typeof title === 'string' ? title.trim() : ''
  if (!name || name.length > 200 || /[\\/:*?"<>|\u0000-\u001f]/.test(name) || name === '.' || name === '..') return fallback
  return name
}

// A creation and an import get a name nobody else in the list has. The reservation also covers the short
// interval before the new document's meta.json has been written, when another create could look at the
// same list.
const titleReservations = new Set<string>()

async function claimTitle(wanted: string): Promise<string> {
  const used = new Set((await list()).map((doc) => doc.title.toLowerCase()))
  const dot = wanted.lastIndexOf('.')
  const stem = dot > 0 ? wanted.slice(0, dot) : wanted
  const extension = dot > 0 ? wanted.slice(dot) : ''
  for (let number = 1; ; number++) {
    const candidate = number === 1 ? wanted : `${stem} ${number}${extension}`
    const key = candidate.toLowerCase()
    if (!used.has(key) && !titleReservations.has(key)) {
      titleReservations.add(key)
      return candidate
    }
  }
}


/** One entry per document, newest first. */
export async function list(): Promise<DocumentMeta[]> {
  let names: string[]
  try {
    names = (await fs.readdir(DOCS_DIR)).slice(0, MAX_LIST_ENTRIES)
  } catch (error) {
    // No documents directory yet is an empty library; an I/O or permission error must not look like one.
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
  const out: DocumentMeta[] = []
  for (const name of names) {
    if (!ID_PATTERN.test(name)) continue
    try {
      out.push(JSON.parse(await fs.readFile(metaPath(name), 'utf8')) as DocumentMeta)
    } catch {
      // A folder without a readable meta.json is not a document; skip it.
    }
  }
  return out.sort((a, b) => b.updatedMs - a.updatedMs)
}

export async function stat(id: string): Promise<DocumentMeta> {
  return readMeta(assertId(id))
}

/** Create a blank document from ONLYOFFICE's blank template for the locale. */
export async function create(input: { title?: unknown; kind?: unknown; locale?: unknown }): Promise<DocumentMeta> {
  const kind = input.kind as Kind
  if (kind !== 'docx' && kind !== 'xlsx' && kind !== 'pptx') throw new StoreError(400, 'kind 必须是 docx、xlsx 或 pptx', 'bad-kind')
  const id = newId()
  const wantedLocale = typeof input.locale === 'string' && /^[a-zA-Z-]{2,16}$/.test(input.locale) ? input.locale : 'en-US'
  // The name of a document that is not given one is the name of the kind in its own language.
  const defaultTitle = DEFAULT_TITLE[kind][/^zh/i.test(wantedLocale) ? 'zh' : 'en']
  const title = await claimTitle(sanitizeTitle(input.title, defaultTitle))
  return withDocumentWrite(id, async () => {
    const dir = docDir(id)
    await fs.mkdir(dir, { recursive: true })

    const language = wantedLocale.split('-')[0].toLowerCase()
    // The package has templates for a few languages only ("default" is English): a system that says
    // "zh" or "zh-TW" gets the one template there is in Chinese.
    const ofTheLanguage = await fs
      .readdir(templateRoot())
      .then((names) => names.filter((name) => name.toLowerCase().startsWith(`${language}-`)))
      .catch(() => [] as string[])
    const candidates = [wantedLocale, language, ...ofTheLanguage, 'default'].map((l) => path.join(templateRoot(), l, `new.${kind}`))
    let template: string | undefined
    for (const file of candidates) {
      const ok = await fs
        .access(file)
        .then(() => true)
        .catch(() => false)
      if (ok) {
        template = file
        break
      }
    }
    const bytes: Uint8Array = template ? new Uint8Array(await fs.readFile(template)) : emptyOfficeFile(kind)
    const now = Date.now()
    const meta: DocumentMeta = {
      id,
      title,
      kind,
      ext: kind,
      createdMs: now,
      updatedMs: now,
      size: bytes.byteLength,
    }
    await fs.writeFile(originalPath(meta), bytes)
    await writeMeta(meta)
    return meta
  }).finally(() => titleReservations.delete(title.toLowerCase()))
}

/** A minimal valid OOXML package (an empty zip with the end-of-central-directory record). */
function emptyOfficeFile(_kind: Kind): Uint8Array {
  return new Uint8Array([0x50, 0x4b, 0x05, 0x06, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])
}

/** Import a file from the user's computer. `name` decides the editor, `bytes` is the file as it is. */
export async function importFile(name: unknown, bytes: Uint8Array): Promise<DocumentMeta> {
  if (typeof name !== 'string' || !name.trim()) throw new StoreError(400, '缺少文件名', 'name-required')
  if (bytes.byteLength > MAX_IMPORT_BYTES) throw new StoreError(413, '文件超过 200 MB', 'file-too-large')
  const kind = kindOf(name)
  if (!kind)
    throw new StoreError(
      400,
      `不支持的文件类型，只能是 docx/doc、xlsx/xls、pptx/ppt、odt/ods/odp、rtf、txt、csv：${name}`,
      'unsupported-file-type',
      { name },
    )
  const id = newId()
  const title = await claimTitle(sanitizeTitle(name.trim(), `导入的${kindLabel(kind)}.${kind}`))
  return withDocumentWrite(id, async () => {
    const now = Date.now()
    const dot = name.trim().lastIndexOf('.')
    const meta: DocumentMeta = {
      id,
      title,
      kind,
      ext: name.trim().slice(dot + 1).toLowerCase(),
      createdMs: now,
      updatedMs: now,
      size: bytes.byteLength,
    }
    await fs.mkdir(docDir(id), { recursive: true })
    await fs.writeFile(originalPath(meta), bytes)
    await writeMeta(meta)
    return meta
  }).finally(() => titleReservations.delete(title.toLowerCase()))
}

export async function readOriginal(id: string): Promise<{ meta: DocumentMeta; bytes: Uint8Array }> {
  const meta = await stat(id)
  try {
    return { meta, bytes: new Uint8Array(await fs.readFile(originalPath(meta))) }
  } catch {
    throw new StoreError(404, '文档文件不存在', 'document-file-missing')
  }
}

/**
 * Store what an editor saved. Editors always save OOXML, so from now on the file is `original.<kind>`
 * and the recovery copy is no longer ahead of it.
 */
export async function replaceOriginal(id: string, bytes: Uint8Array): Promise<DocumentMeta> {
  return withDocumentWrite(id, async () => {
    const meta = await stat(id)
    const next: DocumentMeta = { ...meta, ext: meta.kind, size: bytes.byteLength, updatedMs: Date.now() }
    await writeFileAtomic(originalPath(next), bytes)
    if (meta.ext !== next.ext) await fs.rm(originalPath(meta), { force: true })
    await writeMeta(next)
    await fs.rm(dirtyPath(id), { force: true })
    return next
  })
}

/** Keep the Editor.bin an editor just uploaded, so a save that gets cut short can be finished on the next start. */
export async function keepLatestBin(id: string, bytes: Uint8Array): Promise<void> {
  return withDocumentWrite(id, async () => {
    const meta = await stat(id)
    await writeFileAtomic(latestBinPath(meta.id), bytes)
    await fs.writeFile(dirtyPath(meta.id), String(Date.now()))
  })
}

export async function rename(id: string, title: unknown): Promise<DocumentMeta> {
  return withDocumentWrite(id, async () => {
    const meta = await stat(id)
    const clean = sanitizeTitle(title, '')
    if (!clean)
      throw new StoreError(
        400,
        '文件名不能为空、不能超过 200 个字符，也不能包含 \\ / : * ? " < > | 或控制字符',
        'invalid-name',
      )
    if ((await list()).some((doc) => doc.id !== id && doc.title.toLowerCase() === clean.toLowerCase())) {
      throw new StoreError(409, '已经有同名文档，请换一个名字', 'name-taken')
    }
    const next = { ...meta, title: clean }
    await writeMeta(next)
    return next
  })
}

export async function remove(id: string): Promise<void> {
  return withDocumentWrite(id, async () => {
    await stat(id)
    await fs.rm(docDir(id), { recursive: true, force: true })
  })
}

/**
 * The document key the document service caches by: it changes whenever the file on disk changes.
 */
export async function fileKey(id: string): Promise<string> {
  const meta = await stat(id)
  const file = originalPath(meta)
  const [info, head] = await Promise.all([fs.stat(file), readFileHead(file, 256 * 1024)])
  const hash = crypto.createHash('md5')
  hash.update(String(meta.kind))
  hash.update(String(info.size))
  hash.update(String(info.mtimeMs))
  hash.update(head)
  return hash.digest('hex').slice(0, 20)
}

async function readFileHead(file: string, length: number): Promise<Uint8Array> {
  const handle = await fs.open(file, 'r')
  try {
    const buffer = new Uint8Array(length)
    const { bytesRead } = await handle.read(buffer, 0, length, 0)
    return buffer.subarray(0, bytesRead)
  } finally {
    await handle.close()
  }
}
