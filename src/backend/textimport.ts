// What a plain-text import (txt, csv) needs so that the document service converts it into a document of
// its own kind with the characters right: the file's encoding and, for a csv, its delimiter.
//
// A text file carries no encoding in its bytes. Windows Notepad saves "ANSI" text in GB18030 on a
// Chinese system, Excel saves a csv that way, and a file without marks is read as UTF-8 by default —
// which comes out 乱码 for everything that is not UTF-8. So the encoding is detected here, from the
// byte order mark if there is one, else from a strict UTF-8 reading (anything that survives it is
// UTF-8; Chinese Windows text does not), else GB18030. The same for a csv's delimiter, from the line
// the file uses most.

export interface TextEncoding {
  /** The Windows code page number the document service's request takes (65001, 936, …); null for UTF-8, its default. */
  codePage: number | null
  /** The delimiter the csv uses, as the document service's c_oAscCsvDelimiter number; null for a txt. */
  delimiter: number | null
}

export const CSV_COMMA = 4
export const CSV_SEMICOLON = 2
export const CSV_TAB = 1

const UTF_8 = 65001
const UTF_16LE = 1200
const UTF_16BE = 1201
const GB18030 = 936

function isUtf8(bytes: Uint8Array): boolean {
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return true
  } catch {
    return false
  }
}

function delimiterOf(bytes: Uint8Array): number | null {
  // The counts come from the first lines' worth of bytes; a quoted comma is counted as a delimiter all
  // the same, which is close enough to choose between , ; and tab.
  const sample = bytes.subarray(0, 8192)
  let comma = 0
  let semicolon = 0
  let tab = 0
  for (const byte of sample) {
    if (byte === 0x2c) comma++
    else if (byte === 0x3b) semicolon++
    else if (byte === 0x09) tab++
  }
  const best = Math.max(comma, semicolon, tab)
  if (best === 0) return null
  if (best === semicolon) return CSV_SEMICOLON
  if (best === tab) return CSV_TAB
  return CSV_COMMA
}

/** The encoding and the csv delimiter of an imported txt/csv, for the conversion of the import. */
export function detectTextEncoding(ext: string, bytes: Uint8Array): TextEncoding {
  if (ext !== 'txt' && ext !== 'csv') return { codePage: null, delimiter: null }
  const codePage = (() => {
    if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return UTF_8
    if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return UTF_16LE
    if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return UTF_16BE
    if (isUtf8(bytes)) return UTF_8
    return GB18030
  })()
  return { codePage: codePage === UTF_8 ? null : codePage, delimiter: ext === 'csv' ? delimiterOf(bytes) : null }
}
