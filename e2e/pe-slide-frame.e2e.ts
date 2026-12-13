// The main view must show the top of the current slide — the title placeholder — after the editor
// opens and after slide changes. On open the editor is asked for its fit zoom, so the whole slide
// fits; after zooming in past that, the slide is taller than the view and the title's band must
// still be on screen. The engine reports where it copies the slide onto the view canvas, and the
// saved file proves where typed text went.
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { expect, test } from 'acdev/test'
import { zipFiles } from '../src/backend/ooxml.ts'
import { clickAt, clickElement, CREATED, editorReady, NEW_SLIDES, openList, OPEN, openingClick, pause, pressKeys, RESIZED, savedFile, toolbarIconButton } from './helpers.ts'

// Copy positions of slide-sized images onto the view canvas, as the engine draws them. Installed as
// an init script, so the first draw of the opened editor is captured too.
const HOOK = `(() => {
  window.__slideCopies = window.__slideCopies || []
  const install = () => {
    const canvas = document.getElementById('id_viewer')
    const ctx = canvas && canvas.getContext('2d')
    if (!ctx || ctx.__slideHook) return
    ctx.__slideHook = true
    const prev = ctx.drawImage
    ctx.drawImage = function (page, a, b, c, d, e, f, g, h) {
      const r = prev.call(this, page, a, b, c, d, e, f, g, h)
      try {
        if (page && page.width > 1000 && arguments.length === 9) {
          window.__slideCopies.push({ dst: [e, f, g, h], t: Date.now() })
          if (window.__slideCopies.length > 200) window.__slideCopies.shift()
        }
      } catch {}
      return r
    }
  }
  install()
  setInterval(install, 300)
})()`

/** The last drawn slide's on-screen rect and the viewer's visible rect, in window coordinates. */
async function slideOnScreen(editor: any): Promise<{ slide: number[]; viewer: number[] }> {
  return editor.evaluate(`(() => {
    const canvas = document.getElementById('id_viewer')
    const r = canvas.getBoundingClientRect()
    const copies = window.__slideCopies || []
    const last = copies[copies.length - 1]
    if (!last) throw new Error('no slide was drawn')
    const kx = r.width / canvas.width, ky = r.height / canvas.height
    return {
      slide: [r.x + last.dst[0] * kx, r.y + last.dst[1] * ky, last.dst[2] * kx, last.dst[3] * ky],
      viewer: [r.x, r.y, r.width, r.height],
    }
  })()`)
}

/** The title placeholder's band (8 %..45 % of the drawn slide) must lie inside the viewer. */
async function expectTitleVisible(editor: any, label: string): Promise<{ page: number; count: number }> {
  await pause(900)
  const state = await editor.evaluate(`({ page: Asc.editor.getCurrentPage(), count: Asc.editor.getCountPages() })`)
  const { slide, viewer } = await slideOnScreen(editor)
  const titleTop = slide[1] + slide[3] * 0.08
  const titleBottom = slide[1] + slide[3] * 0.45
  const shot = `${home}/frames/frame-${label}.png`
  try {
    await editor.screenshot({ path: shot })
  } catch {}
  const why = `slide top y=${Math.round(slide[1])}, title band ${Math.round(titleTop)}..${Math.round(titleBottom)}, viewer y=${Math.round(viewer[1])}..${Math.round(viewer[1] + viewer[3])}; shot ${shot}`
  expect(titleTop, `${label}: the title's top edge is off the view — ${why}`).toBeGreaterThanOrEqual(viewer[1] - 2)
  expect(titleBottom, `${label}: the title's band ends below the view — ${why}`).toBeLessThanOrEqual(viewer[1] + viewer[3] + 2)
  return state
}

/** The whole drawn slide must be inside the viewer: the state after the editor's fit zoom. The drawn
 * image carries a shadow band of about ten pixels around the slide itself, hence the tolerance. */
async function expectSlideFits(editor: any, label: string): Promise<void> {
  const { slide, viewer } = await slideOnScreen(editor)
  const shot = `${home}/frames/frame-${label}.png`
  const why = `slide ${Math.round(slide[0])},${Math.round(slide[1])} ${Math.round(slide[2])}x${Math.round(slide[3])}, viewer ${Math.round(viewer[0])},${Math.round(viewer[1])} ${Math.round(viewer[2])}x${Math.round(viewer[3])}; shot ${shot}`
  expect(slide[1], `${label}: the slide's top is above the view — ${why}`).toBeGreaterThanOrEqual(viewer[1] - 12)
  expect(slide[1] + slide[3], `${label}: the slide's bottom is below the view — ${why}`).toBeLessThanOrEqual(viewer[1] + viewer[3] + 12)
  expect(slide[0], `${label}: the slide's left is right of the view — ${why}`).toBeGreaterThanOrEqual(viewer[0] - 12)
  expect(slide[0] + slide[2], `${label}: the slide's right is beyond the view — ${why}`).toBeLessThanOrEqual(viewer[0] + viewer[2] + 12)
}

/** A real right click on the last slide's thumbnail, answered with the menu item named `itemText`. */
async function lastThumbnailMenu(editor: any, itemText: RegExp): Promise<void> {
  const rect = await editor.evaluate(`(() => {
    const t = document.getElementById('id_thumbnails')
    if (!t) return null
    const r = t.getBoundingClientRect()
    return { x: r.x + r.width / 2, top: r.top }
  })()`)
  expect(rect, 'the thumbnails canvas exists').toBeTruthy()
  const item = "[...document.querySelectorAll('.dropdown-menu li')].filter((e) => e.getBoundingClientRect().width > 0).find((e) => " + itemText.toString() + '.test(e.textContent))'
  // The thumbnails are drawn on the canvas at an even pitch, roughly 130px apart on these windows;
  // try the depths where the last slide's thumbnail can take the click.
  const count = await editor.evaluate<number>('Asc.editor.getCountPages()')
  const last = count - 1
  for (const depth of [55, 85, 25]) {
    const y = rect.top + depth + last * 130
    await editor.mouse.move(Math.round(rect.x), Math.round(y))
    await pause(80)
    await editor.mouse.down({ button: 'right' })
    await pause(100)
    await editor.mouse.up({ button: 'right' })
    await pause(600)
    if (await editor.evaluate(`Boolean(${item})`)) {
      await clickElement(editor, item)
      await pause(400)
      return
    }
    await editor.keyboard.press('escape')
    await pause(300)
  }
  throw new Error(`no thumbnail menu offered ${itemText}`)
}

test('the current slide keeps its title visible across slide changes', async ({ app, acde, home }) => {
  mkdirSync(`${home}/frames`, { recursive: true })
  const win = await openList(acde, app)
  // A desktop run keeps the app's own window size (1280x860); a standalone run is set here.
  if (app) await win.resize(1280, 800, RESIZED)
  await win.addInitScript(HOOK)
  await win.locator('#new-pptx').click()
  await expect(win.locator('#status')).toHaveText(`${CREATED} ${NEW_SLIDES}`, { timeout: 30_000 })
  const before = new Set((await acde.windows()).map((window) => window.id))
  await openingClick(win, `#document-rows button[aria-label="${OPEN} ${NEW_SLIDES}"]`)
  // The desktop gives the document a window of its own; a session with one window only shows the
  // editor in place of the list. Wait for whichever of the two happens.
  let editor = win
  for (let i = 0; ; i++) {
    const added = (await acde.windows()).find((window) => !before.has(window.id))
    if (added) {
      editor = acde.window({ id: added.id })
      break
    }
    const navigating = await win
      .evaluate<boolean>("document.title.includes(' - ONLYOFFICE')")
      .catch(() => false)
    if (navigating || i > 200) break
    await pause(250)
  }
  await editorReady(editor)
  const id = await editor.evaluate<string>("new URLSearchParams(location.search).get('doc')")

  // A window opened by the desktop did not exist when the init script was registered, and the page's
  // canvas cannot be reached from a later evaluate. There the framing is checked functionally: with
  // the slide framed from the top, a click where the title placeholder sits must land in it, and the
  // saved file proves it; with the slide scrolled away the same clicks land on the empty slide.
  if (!((await editor.evaluate('(window.__slideCopies || []).length')) > 0)) {
    const viewer = await editor.evaluate<{ x: number; y: number; width: number; height: number }>(
      "(() => { const r = document.getElementById('id_viewer').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height } })()",
    )
    const typeAt = async (fraction: number, text: string): Promise<void> => {
      const point = { x: viewer.x + viewer.width / 2, y: viewer.y + viewer.height * fraction }
      await clickAt(editor, point.x, point.y)
      await pause(150)
      await clickAt(editor, point.x, point.y)
      await editor.keyboard.insertText(text)
      await pause(300)
      await editor.keyboard.press('escape')
      await pause(200)
    }
    await typeAt(0.25, '桌面第一页标题')
    await clickElement(editor, toolbarIconButton('btn-addslide'))
    await typeAt(0.25, '桌面第二页标题')
    await pressKeys(editor, 'ctrl+s')
    const desktopPath = savedFile(home, id, 'pptx')
    await expect
      .poll(
        () => {
          try {
            const files = zipFiles(new Uint8Array(readFileSync(desktopPath)))!
            const first = files.get('ppt/slides/slide1.xml')!.toString('utf8')
            const second = files.get('ppt/slides/slide2.xml')!.toString('utf8')
            return (
              first.split('<p:sp>').some((shape) => /type="ctrTitle"/.test(shape) && shape.includes('桌面第一页标题')) &&
              second.split('<p:sp>').some((shape) => /type="(ctr)?title"/.test(shape) && shape.includes('桌面第二页标题'))
            )
          } catch {
            return false
          }
        },
        { timeout: 60_000 },
      )
      .toBe(true)
    const thumb = await editor.evaluate(`(() => { const t = document.getElementById('id_thumbnails'); const r = t.getBoundingClientRect(); return { x: r.x + r.width / 2, top: r.top } })()`)
    await clickAt(editor, thumb.x, thumb.top + 60)
    expect(await editor.evaluate('Asc.editor.getCurrentPage()')).toBe(0)
    await clickAt(editor, thumb.x, thumb.top + 190)
    expect(await editor.evaluate('Asc.editor.getCurrentPage()')).toBe(1)
    await lastThumbnailMenu(editor, /重复幻灯片|Duplicate slide/)
    expect(await editor.evaluate('Asc.editor.getCountPages()')).toBe(3)
    expect(await editor.evaluate('Asc.editor.getCurrentPage()')).toBe(2)
    await lastThumbnailMenu(editor, /删除幻灯片|Delete slide/)
    expect(await editor.evaluate('Asc.editor.getCountPages()')).toBe(2)
    return
  }

  // On open the fit zoom shows the whole slide, not its lower part.
  await expectSlideFits(editor, '0-open')

  // A title on the first slide, typed where the placeholder is.
  const viewer = await editor.evaluate<{ x: number; y: number; width: number; height: number }>(
    "(() => { const r = document.getElementById('id_viewer').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height } })()",
  )
  const titlePoint = { x: viewer.x + viewer.width / 2, y: viewer.y + viewer.height * 0.28 }
  await clickAt(editor, titlePoint.x, titlePoint.y)
  await pause(150)
  await clickAt(editor, titlePoint.x, titlePoint.y)
  await editor.keyboard.insertText('第一页标题')
  await pause(300)
  await editor.keyboard.press('escape')
  await pause(200)
  await expectTitleVisible(editor, '1-typed')

  // Add a slide; its title placeholder must be on screen, and typing there lands in the title.
  await clickElement(editor, toolbarIconButton('btn-addslide'))
  const added = await expectTitleVisible(editor, '2-addslide')
  expect(added.page).toBe(1)
  const blank = await slideOnScreen(editor)
  const newTitle = { x: blank.slide[0] + blank.slide[2] / 2, y: blank.slide[1] + blank.slide[3] * 0.18 }
  await clickAt(editor, newTitle.x, newTitle.y)
  await pause(150)
  await clickAt(editor, newTitle.x, newTitle.y)
  await editor.keyboard.insertText('第二页的标题')
  await pause(300)
  await editor.keyboard.press('escape')
  await pause(200)

  await pressKeys(editor, 'ctrl+s')
  const pptxPath = savedFile(home, id, 'pptx')
  await expect
    .poll(
      () => {
        try {
          return existsSync(pptxPath) && zipFiles(new Uint8Array(readFileSync(pptxPath)))!.get('ppt/slides/slide2.xml')!.toString('utf8').includes('第二页的标题')
        } catch {
          return false
        }
      },
      { timeout: 60_000 },
    )
    .toBe(true)
  // The typed text sits in the title placeholder of the second slide, not in the body below it.
  const slide2 = zipFiles(new Uint8Array(readFileSync(pptxPath)))!.get('ppt/slides/slide2.xml')!.toString('utf8')
  const titleShape = slide2.split('<p:sp>').find((shape) => shape.includes('type="title"'))!
  expect(titleShape).toContain('第二页的标题')

  // Thumbnails: to the first slide and back to the second.
  const thumb = await editor.evaluate(`(() => { const t = document.getElementById('id_thumbnails'); const r = t.getBoundingClientRect(); return { x: r.x + r.width / 2, top: r.top } })()`)
  await clickAt(editor, thumb.x, thumb.top + 60)
  expect((await expectTitleVisible(editor, '3-thumb-first')).page).toBe(0)
  await clickAt(editor, thumb.x, thumb.top + 190)
  expect((await expectTitleVisible(editor, '4-thumb-second')).page).toBe(1)

  // Duplicate from the thumbnail's context menu.
  await lastThumbnailMenu(editor, /重复幻灯片|Duplicate slide/)
  const duplicated = await expectTitleVisible(editor, '5-duplicate')
  expect(duplicated.count).toBe(3)
  expect(duplicated.page).toBe(2)

  // Another slide from the toolbar, then undo and redo (the keyboard chords; the static panel's
  // undo button sits under the paste icon in this window size), which take it away and back.
  await clickElement(editor, toolbarIconButton('btn-addslide'))
  const reAdded = await expectTitleVisible(editor, '6-addslide-again')
  expect(reAdded.count).toBe(4)
  await pressKeys(editor, 'ctrl+z')
  const undone = await expectTitleVisible(editor, '7-undo')
  expect(undone.count).toBe(3)
  await pressKeys(editor, 'ctrl+y')
  const redone = await expectTitleVisible(editor, '8-redo')
  expect(redone.count).toBe(4)

  // Delete the fourth slide from its thumbnail's context menu.
  await lastThumbnailMenu(editor, /删除幻灯片|Delete slide/)
  const deleted = await expectTitleVisible(editor, '9-delete')
  expect(deleted.count).toBe(3)

  // A smaller window: the fit zoom re-fits and shows the whole slide again.
  await editor.resize(1024, 700, RESIZED)
  await expectTitleVisible(editor, '10-resized')
  await expectSlideFits(editor, '11-resized-fits')
  await editor.resize(1280, 800, RESIZED)
  await expectSlideFits(editor, '12-resized-back')

  // Zoom out and in from the status bar; at the zoomed-in size the slide is taller than the view
  // again, and the title still stays on screen.
  await clickElement(editor, "document.getElementById('btn-zoom-down')")
  await clickElement(editor, "document.getElementById('btn-zoom-up')")
  await clickElement(editor, "document.getElementById('btn-zoom-up')")
  await expectTitleVisible(editor, '13-zoom')
  expect((await editor.evaluate('Asc.editor.getCountPages()'))).toBe(3)

  // Typing in the title must not move the view: the drawn position stays where it was.
  const slideNow = await slideOnScreen(editor)
  const inTitle = { x: slideNow.slide[0] + slideNow.slide[2] / 2, y: slideNow.slide[1] + slideNow.slide[3] * 0.18 }
  await clickAt(editor, inTitle.x, inTitle.y)
  await pause(150)
  await clickAt(editor, inTitle.x, inTitle.y)
  await editor.keyboard.press('end')
  await editor.keyboard.insertText('续')
  const slideAfter = await slideOnScreen(editor)
  await pause(700)
  const slideSettled = await slideOnScreen(editor)
  expect(Math.abs(slideAfter.slide[1] - slideNow.slide[1]), 'typing must not scroll the view').toBeLessThanOrEqual(2)
  expect(Math.abs(slideSettled.slide[1] - slideNow.slide[1]), 'the view must stay put after typing').toBeLessThanOrEqual(2)
}, { timeout: 300_000 })
