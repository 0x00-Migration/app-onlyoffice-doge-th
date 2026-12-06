#!/usr/bin/env bun
// Reduces the editors' icon sprites to what this runtime's image decoder can decode.
//
// An image with a side longer than 8192 pixels decodes to nothing here (measured: 96x8192 is
// decoded, 96x8193 comes out empty). The sprites the editors use on high-density screens are
// longer than that — the document editor's toolbar icons at 2x are 96x11136 — so on such a
// screen the toolbars showed no icons at all. Every PNG longer than the limit is reduced to the
// largest size of exactly the same proportions within the limit: the icons then keep their rows
// under the offsets the stylesheets use (the stylesheets fix the width, the height follows).
//
// Usage: bun tools/shrink-sprites.ts <directory>      changes the PNG files in place
import { deflateSync, inflateSync } from 'node:zlib'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'

const LIMIT = 8192

type Image = { width: number; height: number; rgba: Uint8Array }

const paeth = (a: number, b: number, c: number) => {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c
}

// Reads an 8-bit PNG that is not interlaced.
function decodePng(bytes: Uint8Array): Image {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (view.getUint32(0) !== 0x89504e47 || view.getUint32(4) !== 0x0d0a1a0a) throw new Error('not a PNG')
  let width = 0
  let height = 0
  let bytesPerPixel = 0
  let colour = 0
  let palette: Uint8Array | null = null
  let transparency: Uint8Array | null = null
  const data: Uint8Array[] = []
  for (let at = 8; at + 12 <= bytes.length; ) {
    const length = view.getUint32(at)
    const type = String.fromCharCode(bytes[at + 4], bytes[at + 5], bytes[at + 6], bytes[at + 7])
    const body = bytes.subarray(at + 8, at + 8 + length)
    if (type === 'IHDR') {
      width = view.getUint32(at + 8)
      height = view.getUint32(at + 12)
      colour = bytes[at + 17]
      if (bytes[at + 16] !== 8 || bytes[at + 20] !== 0) throw new Error('unsupported PNG (bit depth or interlace)')
      // grey, -, RGB, palette, grey+alpha, -, RGBA: the palette holds one index per pixel.
      bytesPerPixel = [1, 0, 3, 1, 2, 0, 4][colour]
    } else if (type === 'PLTE') {
      palette = body
    } else if (type === 'tRNS') {
      transparency = body
    } else if (type === 'IDAT') {
      data.push(body)
    }
    at += 12 + length
  }
  if (!width || !height || !bytesPerPixel) throw new Error('unsupported PNG (colour type)')
  const raw = inflateSync(Buffer.concat(data.map((part) => Buffer.from(part.buffer, part.byteOffset, part.byteLength))))

  const stride = width * bytesPerPixel
  const lines = new Uint8Array(height * stride)
  let previous = new Uint8Array(stride)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]
    const line = lines.subarray(y * stride, (y + 1) * stride)
    for (let x = 0; x < stride; x++) {
      const value = raw[y * (stride + 1) + 1 + x]
      const left = x >= bytesPerPixel ? line[x - bytesPerPixel] : 0
      const above = previous[x]
      const corner = x >= bytesPerPixel ? previous[x - bytesPerPixel] : 0
      switch (filter) {
        case 1:
          line[x] = value + left
          break
        case 2:
          line[x] = value + above
          break
        case 3:
          line[x] = value + ((left + above) >> 1)
          break
        case 4:
          line[x] = value + paeth(left, above, corner)
          break
        default:
          line[x] = value
      }
    }
    previous = line
  }

  const rgba = new Uint8Array(width * height * 4)
  for (let i = 0, j = 0; i < width * height; i++, j += 4) {
    if (colour === 3 && palette) {
      const index = lines[i]
      const alpha = transparency && index < transparency.length ? transparency[index] : 255
      rgba[j] = palette[index * 3]
      rgba[j + 1] = palette[index * 3 + 1]
      rgba[j + 2] = palette[index * 3 + 2]
      rgba[j + 3] = alpha
    } else {
      for (let c = 0; c < bytesPerPixel; c++) rgba[j + c] = lines[i * bytesPerPixel + c]
      if (bytesPerPixel < 4) rgba[j + 3] = 255
      if (bytesPerPixel === 1 || bytesPerPixel === 2) rgba[j + 1] = rgba[j + 2] = rgba[j]
    }
  }
  return { width, height, rgba }
}

// Averages what each pixel covers. Colours are averaged premultiplied by alpha, so a
// transparent pixel's colour does not bleed into its neighbours.
function resize(image: Image, width: number, height: number): Image {
  const { width: sourceWidth, height: sourceHeight, rgba: source } = image
  const stepX = sourceWidth / width
  const stepY = sourceHeight / height
  const covered = new Float64Array(sourceWidth * sourceHeight * 4)
  for (let k = 0; k < covered.length; k += 4) {
    const alpha = source[k + 3] / 255
    covered[k] = source[k] * alpha
    covered[k + 1] = source[k + 1] * alpha
    covered[k + 2] = source[k + 2] * alpha
    covered[k + 3] = alpha
  }
  const rgba = new Uint8Array(width * height * 4)
  for (let dy = 0; dy < height; dy++) {
    const y0 = dy * stepY
    const y1 = y0 + stepY
    for (let dx = 0; dx < width; dx++) {
      const x0 = dx * stepX
      const x1 = x0 + stepX
      let red = 0
      let green = 0
      let blue = 0
      let alpha = 0
      for (let sy = Math.floor(y0); sy < Math.min(Math.ceil(y1), sourceHeight); sy++) {
        const rows = Math.min(y1, sy + 1) - Math.max(y0, sy)
        for (let sx = Math.floor(x0); sx < Math.min(Math.ceil(x1), sourceWidth); sx++) {
          const weight = rows * (Math.min(x1, sx + 1) - Math.max(x0, sx))
          const k = (sy * sourceWidth + sx) * 4
          red += covered[k] * weight
          green += covered[k + 1] * weight
          blue += covered[k + 2] * weight
          alpha += covered[k + 3] * weight
        }
      }
      const j = (dy * width + dx) * 4
      alpha /= stepX * stepY
      // A fully transparent pixel takes the colour black: rows of such pixels compress smaller.
      const share = alpha > 0 ? 1 / (stepX * stepY) / alpha : 0
      rgba[j] = red * share
      rgba[j + 1] = green * share
      rgba[j + 2] = blue * share
      rgba[j + 3] = alpha * 255
    }
  }
  return { width, height, rgba }
}

const CRC = new Int32Array(256).map((_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c
})

function crc32(bytes: Uint8Array): number {
  let c = -1
  for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 255] ^ (c >>> 8)
  return (c ^ -1) >>> 0
}

function chunk(type: string, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(body.length + 12)
  const view = new DataView(out.buffer)
  view.setUint32(0, body.length)
  out.set(Buffer.from(type, 'latin1'), 4)
  out.set(body, 8)
  view.setUint32(out.length - 4, crc32(out.subarray(4, out.length - 4)))
  return out
}

// Writes an 8-bit RGBA PNG, choosing for each row the filter that makes it smallest.
function encodePng({ width, height, rgba }: Image): Uint8Array {
  const stride = width * 4
  const filtered = new Uint8Array(height * (stride + 1))
  const tried = [0, 1, 2, 3, 4].map(() => new Uint8Array(stride))
  const empty = new Uint8Array(stride)
  for (let y = 0; y < height; y++) {
    const line = rgba.subarray(y * stride, (y + 1) * stride)
    const above = y ? rgba.subarray((y - 1) * stride, y * stride) : empty
    let best = tried[0]
    let bestFilter = 0
    let bestScore = Infinity
    for (const filter of [0, 1, 2, 3, 4]) {
      const out = tried[filter]
      let score = 0
      for (let x = 0; x < stride; x++) {
        const left = x >= 4 ? line[x - 4] : 0
        const corner = x >= 4 ? above[x - 4] : 0
        const value =
          filter === 0 ? line[x]
          : filter === 1 ? line[x] - left
          : filter === 2 ? line[x] - above[x]
          : filter === 3 ? line[x] - ((left + above[x]) >> 1)
          : line[x] - paeth(left, above[x], corner)
        out[x] = value
        score += value & 128 ? 256 - (value & 255) : value & 255
      }
      if (score < bestScore) {
        bestScore = score
        bestFilter = filter
        best = out
      }
    }
    filtered[y * (stride + 1)] = bestFilter
    filtered.set(best, y * (stride + 1) + 1)
  }
  const header = new Uint8Array(13)
  const view = new DataView(header.buffer)
  view.setUint32(0, width)
  view.setUint32(4, height)
  header[8] = 8 // bit depth
  header[9] = 6 // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from(chunk('IHDR', header)),
    Buffer.from(chunk('IDAT', new Uint8Array(deflateSync(filtered, { level: 9 })))),
    Buffer.from(chunk('IEND', new Uint8Array(0))),
  ])
}

function sizeOf(bytes: Uint8Array): [number, number] {
  // Some files of the editors are placeholders with no header at all.
  if (bytes.byteLength < 24) return [0, 0]
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (view.getUint32(0) !== 0x89504e47) return [0, 0]
  return [view.getUint32(16), view.getUint32(20)]
}

function* pngFiles(directory: string): Generator<string> {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) yield* pngFiles(path)
    else if (entry.isFile() && /\.png$/i.test(entry.name)) yield path
  }
}

const commonDivisor = (a: number, b: number): number => (b ? commonDivisor(b, a % b) : a)

const root = process.argv[2]
if (!root) {
  console.error('usage: shrink-sprites.ts <directory>')
  process.exit(2)
}

let reduced = 0
for (const path of pngFiles(root)) {
  const bytes = new Uint8Array(readFileSync(path))
  const [width, height] = sizeOf(bytes)
  if (Math.max(width, height) <= LIMIT) continue
  // The same proportions exactly: both sides are a whole number of the same unit, and the unit
  // is made as small as keeps the longer side within the limit.
  const unit = commonDivisor(width, height)
  const scale = Math.floor(LIMIT / (height / unit))
  const image = decodePng(bytes)
  if (image.width !== width || image.height !== height) throw new Error(`${path}: header and data disagree`)
  const shrunk = resize(image, (scale * width) / unit, (scale * height) / unit)
  writeFileSync(path, encodePng(shrunk))
  console.log(`${width}x${height} -> ${shrunk.width}x${shrunk.height}  ${relative(root, path)}`)
  reduced++
}
console.log(`sprites reduced: ${reduced}`)
