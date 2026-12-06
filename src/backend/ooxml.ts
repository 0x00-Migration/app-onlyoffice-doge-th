// The text of an Office file, read straight from the file: what the assistant's "read-document" action
// reads. A docx, xlsx and pptx is a zip of XML files, and their text is taken from those files here, with
// nothing but the zip reader and the XML walker below — no dependency, no conversion to wait for.
import { inflateRawSync } from 'node:zlib'

import { StoreError } from './store.ts'

const MAX_TEXT_CHARS = 200_000

/** One file of a zip package. */
interface ZipEntry {
  name: string
  method: number
  compressed: number
  offset: number
}

const u16 = (bytes: Uint8Array, at: number) => bytes[at] | (bytes[at + 1] << 8)
const u32 = (bytes: Uint8Array, at: number) =>
  (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0

/**
 * The files of a zip package, read through its central directory. Gives null for what is not a zip
 * package written the ordinary way (packages of more than 65535 files are not met with here).
 */
export function zipFiles(bytes: Uint8Array): Map<string, Buffer> | null {
  // The end of the central directory is the last record of the file; it is searched for from the end,
  // over the longest a comment after it may be.
  let end = -1
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 65557); at--) {
    if (u32(bytes, at) === 0x06054b50) {
      end = at
      break
    }
  }
  if (end < 0) return null
  const count = u16(bytes, end + 10)
  let at = u32(bytes, end + 16)

  const entries: ZipEntry[] = []
  for (let index = 0; index < count; index++) {
    if (at + 46 > bytes.length || u32(bytes, at) !== 0x02014b50) return null
    const nameLength = u16(bytes, at + 28)
    const extraLength = u16(bytes, at + 30)
    const commentLength = u16(bytes, at + 32)
    entries.push({
      name: Buffer.from(bytes.subarray(at + 46, at + 46 + nameLength)).toString('utf8'),
      method: u16(bytes, at + 10),
      compressed: u32(bytes, at + 20),
      offset: u32(bytes, at + 42),
    })
    at += 46 + nameLength + extraLength + commentLength
  }

  const files = new Map<string, Buffer>()
  for (const entry of entries) {
    // A file's local header can leave its sizes at zero (a data descriptor follows the data instead),
    // so the length is taken from the central directory.
    if (entry.offset + 30 > bytes.length || u32(bytes, entry.offset) !== 0x04034b50) continue
    const start = entry.offset + 30 + u16(bytes, entry.offset + 26) + u16(bytes, entry.offset + 28)
    const data = bytes.subarray(start, start + entry.compressed)
    if (entry.method === 0) files.set(entry.name, Buffer.from(data))
    else if (entry.method === 8) files.set(entry.name, inflateRawSync(data))
  }
  return files
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole: string, entity: string) => {
    if (entity[0] !== '#') return ENTITIES[entity.toLowerCase()] ?? whole
    const code = entity[1].toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10)
    return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole
  })
}

/** `attribute(attrs, "r")` of an opening tag whose attributes are given as `attrs`. */
function attribute(attrs: string | undefined, name: string): string | undefined {
  if (!attrs) return undefined
  const match = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(attrs)
  return match ? match[1] ?? match[2] : undefined
}

interface XmlListener {
  /** An opening tag, with its attributes as written ("" for none); self-closing tags are opened and closed. */
  opened: (name: string, attrs: string) => void
  closed: (name: string) => void
  /** Text between tags, entities decoded, with the name of the element it is in. */
  text: (value: string, element: string) => void
}

/** Walks well-formed XML of one document: every tag and every run of text between tags, in order. */
function walkXml(xml: string, listener: XmlListener): void {
  // A tag, a run of text, or a construct that is neither (a CDATA section is text; the others are skipped).
  const token =
    /<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<![^>]*>|<(\/?)([A-Za-z_][\w.:-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>|([^<]+)/g
  const open: string[] = []
  let match: RegExpExecArray | null
  while ((match = token.exec(xml))) {
    // Group 1 is a CDATA section's text, group 5 a run of text; groups 2 to 4 are the parts of a tag.
    if (match[1] !== undefined || match[5] !== undefined) {
      listener.text(match[1] ?? decodeEntities(match[5]), open[open.length - 1] ?? '')
      continue
    }
    const name = match[3]
    if (name === undefined) continue
    const rest = match[4]
    if (match[2]) {
      open.pop()
      listener.closed(name)
    } else {
      listener.opened(name, rest.replace(/\s*\/$/, ''))
      if (rest.endsWith('/')) listener.closed(name)
      else open.push(name)
    }
  }
}

function finishText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_TEXT_CHARS)
}

/** word/document.xml: one line per paragraph; a tab between the paragraphs of a cell and after a cell. */
function docxText(xml: string): string {
  let out = ''
  let deleted = 0
  walkXml(xml, {
    opened: (name) => {
      if (name === 'w:del') deleted++
      else if (!deleted && name === 'w:tab') out += '\t'
      else if (!deleted && (name === 'w:br' || name === 'w:cr')) out += '\n'
    },
    closed: (name) => {
      if (name === 'w:del') deleted--
      else if (name === 'w:tc') out += '\t'
      else if (name === 'w:p') out += '\n'
    },
    text: (value, element) => {
      // The text of a run is in `w:t`; field instructions (w:instrText) and deleted text are not.
      if (element === 'w:t' && !deleted) out += value
    },
  })
  return out
}

/** ppt/slides/slideN.xml: the text of the shapes, one line per paragraph. */
function pptxText(xml: string): string {
  let out = ''
  walkXml(xml, {
    opened: () => {},
    closed: (name) => {
      if (name === 'a:p') out += '\n'
    },
    text: (value, element) => {
      if (element === 'a:t') out += value
    },
  })
  return out
}

/** "B12" → 35 (A is 0). */
function columnOf(cell: string): number {
  let column = 0
  for (const letter of cell) {
    const code = letter.charCodeAt(0)
    if (code < 65 || code > 90) break
    column = column * 26 + (code - 64)
  }
  return column - 1
}

/**
 * The workbook as lines: the name of each sheet, then its rows with the cells separated by tabs, in the
 * order of the sheets in the workbook. A cell shows its value; a cell with a formula shows the value
 * the formula gave, and the formula in braces after it.
 */
function xlsxText(files: Map<string, Buffer>): string {
  const shared: string[] = []
  const sharedStrings = files.get('xl/sharedStrings.xml')
  if (sharedStrings) {
    let index = -1
    walkXml(sharedStrings.toString('utf8'), {
      opened: (name) => {
        // One shared string per `si` element; the text of its runs is appended as it comes.
        if (name === 'si') {
          index++
          shared.push('')
        }
      },
      closed: () => {},
      text: (value, element) => {
        if (element === 't' && index >= 0) shared[index] += value
      },
    })
  }

  // The name of each sheet and the file it is in: xl/workbook.xml names them, its relationships say
  // which file each relationship id leads to.
  const sheetFiles: string[] = []
  const targets = new Map<string, string>()
  const relations = files.get('xl/_rels/workbook.xml.rels')
  if (relations) {
    walkXml(relations.toString('utf8'), {
      opened: (name, attrs) => {
        if (name === 'Relationship') targets.set(attribute(attrs, 'Id') ?? '', attribute(attrs, 'Target') ?? '')
      },
      closed: () => {},
      text: () => {},
    })
  }
  const sheets: { name: string; file: string }[] = []
  const workbook = files.get('xl/workbook.xml')
  if (workbook) {
    walkXml(workbook.toString('utf8'), {
      opened: (name, attrs) => {
        if (name !== 'sheet') return
        const file = targets.get(attribute(attrs, 'r:id') ?? '') ?? ''
        sheets.push({
          name: decodeEntities(attribute(attrs, 'name') ?? ''),
          file: file.startsWith('/') ? file.slice(1) : `xl/${file}`,
        })
      },
      closed: () => {},
      text: () => {},
    })
  }
  for (const name of [...files.keys()]) {
    if (/^xl\/worksheets\/sheet\d+\.xml$/.test(name) && !sheets.some((sheet) => sheet.file === name)) sheetFiles.push(name)
  }
  for (const file of sheetFiles.sort((a, b) => parseInt(a.match(/\d+/)![0], 10) - parseInt(b.match(/\d+/)![0], 10))) {
    sheets.push({ name: file, file })
  }

  let out = ''
  for (const [index, sheet] of sheets.entries()) {
    if (index > 0) out += '\n'
    out += `[${sheet.name}]\n`
    let row = new Map<number, string>()
    let cell: { column: number; type: string; value: string; formula: string } | null = null
    walkXml((files.get(sheet.file) ?? Buffer.alloc(0)).toString('utf8'), {
      opened: (name, attrs) => {
        if (name === 'c') {
          const reference = attribute(attrs, 'r') ?? ''
          cell = { column: columnOf(reference), type: attribute(attrs, 't') ?? '', value: '', formula: '' }
        }
      },
      closed: (name) => {
        if (name === 'c' && cell) {
          const value = cell.type === 's' ? shared[Number(cell.value)] ?? '' : cell.type === 'b' ? (cell.value === '1' ? 'TRUE' : 'FALSE') : cell.value
          if (value !== '' || cell.formula !== '') row.set(cell.column, cell.formula ? `${value} {=${cell.formula}}` : value)
          cell = null
        } else if (name === 'row' && row.size > 0) {
          const last = Math.max(...row.keys())
          const cells: string[] = []
          for (let column = 0; column <= last; column++) cells.push(row.get(column) ?? '')
          out += `${cells.join('\t').replace(/\t+$/, '')}\n`
          row = new Map()
        }
      },
      text: (value, element) => {
        if (!cell) return
        if (element === 'v' || element === 't') cell.value += value
        else if (element === 'f') cell.formula += value
      },
    })
  }
  return out
}

const TEXT_EXTENSIONS = new Set(['txt', 'csv', 'tsv', 'htm', 'html'])

/**
 * The text of the stored file. Documents written in Office's own formats (docx, xlsx, pptx — what the
 * editors save) and plain text are read directly; other formats (doc, xls, ppt, odt, rtf, …) would need
 * a conversion first, and are refused with the reason.
 */
export function textOfFile(ext: string, bytes: Uint8Array): string {
  const lower = ext.toLowerCase()
  if (TEXT_EXTENSIONS.has(lower)) {
    let text = new TextDecoder('utf-8').decode(bytes)
    if (lower === 'htm' || lower === 'html') text = text.replace(/<[^>]+>/g, ' ')
    return finishText(text)
  }
  const files = zipFiles(bytes)
  if (!files) throw new StoreError(415, `不能直接读出 ${lower} 文件的文字`)
  if (lower === 'docx') {
    const document = files.get('word/document.xml')
    if (document) return finishText(docxText(document.toString('utf8')))
  } else if (lower === 'xlsx') {
    if (files.has('xl/workbook.xml')) return finishText(xlsxText(files))
  } else if (lower === 'pptx') {
    const slides = [...files.keys()]
      .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
      .sort((a, b) => parseInt(a.match(/\d+/)![0], 10) - parseInt(b.match(/\d+/)![0], 10))
    if (slides.length > 0) return finishText(slides.map((name) => pptxText(files.get(name)!.toString('utf8'))).join('\n'))
  }
  throw new StoreError(415, `不能直接读出 ${lower} 文件的文字：在编辑器里打开并保存一次后就可以了`)
}
