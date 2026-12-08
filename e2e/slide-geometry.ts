// Where a slide is on screen, and where a placeholder of its layout is in it. A click on a slide has to
// follow the slide: the editor's zoom (fit-to-page on open) and the window's size move it within the
// viewer, so fixed fractions of the window are not a place to click.
import { Png } from 'acdev/test'
import { zipFiles } from '../src/backend/ooxml.ts'

/** The slide's rectangle in window coordinates: the white area drawn in the viewer. */
export async function slideRect(editor: any): Promise<{ x: number; y: number; width: number; height: number }> {
  const viewer = await editor.evaluate<{ x: number; y: number; width: number; height: number }>(
    "(() => { const r = document.getElementById('id_viewer').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height } })()",
  )
  const shot = await editor.screenshot()
  const image = Png.decode(shot.png)
  const [innerWidth, innerHeight] = await editor.evaluate<[number, number]>('[innerWidth, innerHeight]')
  const scaleX = image.width / innerWidth
  const scaleY = image.height / innerHeight
  const x0 = Math.max(0, Math.round(viewer.x * scaleX))
  const y0 = Math.max(0, Math.round(viewer.y * scaleY))
  const x1 = Math.min(image.width, Math.round((viewer.x + viewer.width) * scaleX))
  const y1 = Math.min(image.height, Math.round((viewer.y + viewer.height) * scaleY))
  const white = (x: number, y: number) => {
    const at = (y * image.width + x) * 4
    return image.data[at] > 250 && image.data[at + 1] > 250 && image.data[at + 2] > 250
  }
  // A row or column belongs to the slide when most of it is white; the viewer's own ground is grey.
  const whiteRow = (y: number) => {
    let count = 0
    let total = 0
    for (let x = x0; x < x1; x += 3) {
      total++
      if (white(x, y)) count++
    }
    return count / total > 0.6
  }
  const whiteColumn = (x: number) => {
    let count = 0
    let total = 0
    for (let y = y0; y < y1; y += 3) {
      total++
      if (white(x, y)) count++
    }
    return count / total > 0.6
  }
  let top = -1
  let bottom = -1
  let left = -1
  let right = -1
  for (let y = y0; y < y1; y++) if (whiteRow(y)) { top = y; break }
  for (let y = y1 - 1; y >= y0; y--) if (whiteRow(y)) { bottom = y; break }
  for (let x = x0; x < x1; x++) if (whiteColumn(x)) { left = x; break }
  for (let x = x1 - 1; x >= x0; x--) if (whiteColumn(x)) { right = x; break }
  if (top < 0 || bottom < 0 || left < 0 || right < 0) throw new Error('no slide rectangle in the viewer')
  return { x: left / scaleX, y: top / scaleY, width: (right - left) / scaleX, height: (bottom - top) / scaleY }
}

/** The centre of a placeholder of a layout or master, in EMU, if that file states where it is. */
function placeholderCentre(xml: string, type: string): { x: number; y: number } | null {
  const shape = xml.split('<p:sp>').find((part) => new RegExp(`<p:ph type="${type}"`).test(part))
  if (!shape) return null
  const off = /<a:off x="(-?\d+)" y="(-?\d+)"\/>/.exec(shape)
  const ext = /<a:ext cx="(\d+)" cy="(\d+)"\/>/.exec(shape)
  return off && ext ? { x: Number(off[1]) + Number(ext[1]) / 2, y: Number(off[2]) + Number(ext[2]) / 2 } : null
}

/** The centre of a placeholder of a slide layout, as fractions of the slide. The layout may leave the
 * place to the slide master, which is where these templates keep it for the title of a content slide. */
export function placeholderFraction(pptx: Uint8Array, layout: string, type: string): { x: number; y: number } {
  const files = zipFiles(pptx)!
  const size = /<p:sldSz cx="(\d+)" cy="(\d+)"\/>/.exec(files.get('ppt/presentation.xml')!.toString('utf8'))!
  const centre =
    placeholderCentre(files.get(`ppt/slideLayouts/${layout}`)!.toString('utf8'), type) ??
    placeholderCentre(files.get('ppt/slideMasters/slideMaster1.xml')!.toString('utf8'), type)
  if (!centre) throw new Error(`no ${type} placeholder in ${layout} or its master`)
  return { x: centre.x / Number(size[1]), y: centre.y / Number(size[2]) }
}

/** Where a placeholder of a layout is on screen. */
export function placeholderPoint(
  frame: { x: number; y: number; width: number; height: number },
  fraction: { x: number; y: number },
): { x: number; y: number } {
  return { x: frame.x + frame.width * fraction.x, y: frame.y + frame.height * fraction.y }
}
