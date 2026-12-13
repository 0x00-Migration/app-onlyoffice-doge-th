// A chart's data is a small spreadsheet. Upstream shows it as a frame inside the window of the document
// or presentation editor, and a frame cannot load a page on this runtime: what came up was an empty
// window named "Chart editor". It is a window of the app's own here (public/edit/boot.js,
// src/backend/chart-data.ts): inserting a chart opens it with the chart's data, what is changed there
// comes into the chart when that window is closed — by its close button or by its own Close command —
// and the document goes on from there. In the spreadsheet editor a chart is a drawing of the sheet's
// own cells: nothing opens, and the saved file has the chart.
import { readFileSync } from 'node:fs'
import { expect, test } from 'acdev/test'
import { zipFiles } from '../src/backend/ooxml.ts'
import { clickAt, clickElement, createAndOpen, documentId, openExisting, NEW_DOC, NEW_SHEET, NEW_SLIDES, openList, pause, pressKeys, savedFile, ZH_RUN } from './helpers.ts'

const CHART_WINDOW = ZH_RUN ? '图表数据 - ONLYOFFICE' : 'Chart data - ONLYOFFICE'
const HOW_IT_WORKS = ZH_RUN ? '关闭这个窗口' : 'window is closed'
const EDIT_DATA = ZH_RUN ? '编辑数据' : 'Edit Data'
// The tab of a selected chart (clicked as a user does: upstream goes to it by itself only after a chart
// was inserted), and its command that opens the data of the chart. The caption of the command is of two
// lines in English: the words are compared without what is between them.
const CHART_TAB = `[...document.querySelectorAll('.box-tabs a')].filter((a) => a.getBoundingClientRect().width > 0).find((a) => a.textContent.trim() === ${JSON.stringify(ZH_RUN ? '图表设计' : 'Chart design')})`
const EDIT_CHART = `[...document.querySelectorAll('#toolbar button')].filter((b) => b.getBoundingClientRect().width > 0).find((b) => b.textContent.replace(/\\s+/g, '').includes(${JSON.stringify(EDIT_DATA.replace(/ /g, ''))}))`

const INSERT_TAB = `[...document.querySelectorAll('.box-tabs a')].filter((a) => a.getBoundingClientRect().width > 0).find((a) => ${ZH_RUN ? '/插入/' : '/Insert/'}.test(a.textContent))`
const CHART_ARROW = "document.querySelector('#tlbtn-insertchart button.dropdown-toggle')"
const COLUMN_CHART = `[...document.querySelectorAll('#id-toolbar-menu-insertchart #menu-chart-group-bar .item')].filter((e) => e.getBoundingClientRect().width > 0)[0]`
const DIALOGS = `[...document.querySelectorAll('.asc-window')].filter((e) => e.getBoundingClientRect().width > 0).map((e) => e.textContent.trim().slice(0, 40))`
/** The box of the button beside a selected chart that adds and removes chart elements; null when none is shown. */
const CHART_ELEMENT_BUTTON = `(() => { const e = document.getElementById('chart-element-container'); if (!e || e.getBoundingClientRect().width === 0) return null; const r = e.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) } })()`
/** Where the active cell is, to click it as a user would. */
const CELL_POINT = `(() => {
  const sdk = document.getElementById('editor_sdk').getBoundingClientRect()
  const c = Asc.editor.asc_getActiveCellCoord()
  return { x: sdk.x + c.asc_getX() + c.asc_getWidth() / 2, y: sdk.y + c.asc_getY() + c.asc_getHeight() / 2 }
})()`

/** Whether upstream's view of a chart's data editor answers to this application: taken over as the editor
 * starts, long before a chart is asked for. */
const CHART_EDITOR_TAKEN_OVER = `(() => { const app = window.DE || window.PE; if (!app || typeof app.getController !== 'function') return 'no application'; const c = app.getController('Common.Controllers.ExternalDiagramEditor'); const v = c && c.diagramEditorView; if (!v) return 'the view is not made yet'; if (!v.__ownWindow) return 'not taken over'; return typeof v.setChartData === 'function' && typeof v.hide === 'function' ? 'yes' : 'taken over in part' })()`

/** A clustered column chart from the Insert tab's chart menu. The menu is laid out as it is shown, and
 * under load the first press on the chart button's arrow now and then shows nothing: the arrow is
 * pressed again until the chart types are there. */
async function insertChart(editor: any): Promise<void> {
  await clickElement(editor, INSERT_TAB)
  for (let i = 0; i < 50; i++) {
    if (await editor.evaluate(`Boolean(${CHART_ARROW} && ${CHART_ARROW}.getBoundingClientRect().width > 0)`)) break
    await pause(200)
  }
  await pause(600)
  for (let attempt = 0; attempt < 6; attempt++) {
    await clickElement(editor, CHART_ARROW)
    for (let i = 0; i < 10; i++) {
      if (await editor.evaluate(`Boolean(${COLUMN_CHART})`)) break
      await pause(300)
    }
    if (await editor.evaluate(`Boolean(${COLUMN_CHART})`)) break
  }
  await clickElement(editor, COLUMN_CHART)
}

/** The window the chart's data comes up in: a spreadsheet editor that is up, with its cells and its name box. */
async function chartDataWindow(acde: any, before: Set<string>): Promise<any> {
  let opened: any = null
  for (let i = 0; i < 240 && !opened; i++) {
    const added = (await acde.windows()).find((window: any) => !before.has(window.id))
    if (added) opened = acde.window({ id: added.id })
    else await pause(250)
  }
  if (!opened) throw new Error('the chart data did not get a window')
  await expect
    .poll(
      async () => {
        try {
          return await opened.evaluate<boolean>("Boolean(window.Asc && Asc.editor && typeof Asc.editor.asc_findCell === 'function' && document.getElementById('ce-cell-name'))")
        } catch {
          // The window starts as another page and navigates to the editor; an evaluation can meet it in between.
          return false
        }
      },
      { timeout: 90_000 },
    )
    .toBe(true)
  // The editor is there, but on a slow machine its sheet is not for a while longer — and a font the start
  // script has to ask for again holds it up four seconds: waited for until it says where a cell is.
  await expect
    .poll(
      async () => {
        try {
          return await opened.evaluate<boolean>(
            "(() => { try { const c = Asc.editor.asc_getActiveCellCoord(); return Boolean(c && typeof c.asc_getX === 'function' && ![...document.querySelectorAll('.asc-loadmask')].some((m) => m.getBoundingClientRect().width > 0)) } catch { return false } })()",
          )
        } catch {
          return false
        }
      },
      { timeout: 90_000 },
    )
    .toBe(true)
  return opened
}

/** Type into a cell of a spreadsheet window as a user does: go to it, click it, type, Enter. */
async function typeCell(window: any, name: string, text: string): Promise<void> {
  await window.focus()
  await window.evaluate(`Asc.editor.asc_findCell(${JSON.stringify(name)})`)
  // Where the cell is, once the sheet says so: it throws while it is still being made.
  let at: any = null
  for (let wait = 0; wait < 150 && !at; wait++) {
    at = await window.evaluate<any>(CELL_POINT).catch(() => null)
    if (!at) await pause(200)
  }
  if (!at) throw new Error(`the sheet did not say where cell ${name} is`)
  await clickAt(window, at.x, at.y)
  await window.keyboard.insertText(text)
  await window.keyboard.press('Enter')
  await pause(600)
}

/** The gallery of the chart's styles shows a few of them. Its "more" button, pressed where it is drawn, opens
 * the whole gallery, with every style where a click gets it. (The button lay outside its group, and the press
 * landed on the group beside it: see the note on auto-width galleries in compat.css.) */
async function expectGalleryOpens(editor: any): Promise<void> {
  const slot = '#slot-field-chart-styles'
  const more = `[...document.querySelectorAll('${slot} .button button, ${slot} button.open-menu')].filter((b) => b.getBoundingClientRect().width > 0)[0]`
  const pressed = await editor.evaluate<any>(`(() => { const b = ${more}; const group = b && b.closest('.group'); if (!b || !group) return null; const r = b.getBoundingClientRect(), g = group.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, right: r.right, groupRight: g.right } })()`)
  expect(pressed, 'the chart styles gallery has its more button').not.toBeNull()
  expect(pressed.right, 'the more button lies within its group').toBeLessThanOrEqual(pressed.groupRight)
  await clickAt(editor, pressed.x, pressed.y)
  const stylesUnderAClick = `(() => { const menu = document.querySelector('${slot} .dropdown-menu'); if (!menu || getComputedStyle(menu).display === 'none') return 0; return [...menu.querySelectorAll('.dataview .item')].filter((e) => { const r = e.getBoundingClientRect(); if (r.width === 0) return false; const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return Boolean(hit && menu.contains(hit)) }).length })()`
  await expect.poll(() => editor.evaluate(stylesUnderAClick), { timeout: 10_000, message: 'the whole gallery of the chart styles comes up under a click' }).toBeGreaterThan(8)
  await pressKeys(editor, 'escape')
  await expect
    .poll(() => editor.evaluate(`(() => { const menu = document.querySelector('${slot} .dropdown-menu'); return !menu || getComputedStyle(menu).display === 'none' })()`), { timeout: 10_000, message: 'the gallery closes on Escape' })
    .toBe(true)
}

/** The chart's own workbook inside a saved document or presentation: its numeric cells as "B2=500". */
function embeddedCells(file: string, folder: 'word' | 'ppt'): string[] {
  const files = zipFiles(new Uint8Array(readFileSync(file)))
  const workbook = [...files.keys()].find((name) => new RegExp(`^${folder}/embeddings/.*[.]xlsx$`).test(name))
  if (!workbook) return []
  const sheet = zipFiles(files.get(workbook)!).get('xl/worksheets/sheet1.xml')?.toString('utf8') ?? ''
  return [...sheet.matchAll(/<c r="([A-Z]+[0-9]+)"[^>]*>(?:<f>[^<]*<[/]f>)?<v>([^<]*)<[/]v>/g)].map((m) => `${m[1]}=${m[2]}`)
}

/** The numbers and words the chart of a saved document or presentation keeps beside its formulas. */
function chartCache(file: string, folder: 'word' | 'ppt'): string[] {
  const chart = zipFiles(new Uint8Array(readFileSync(file))).get(`${folder}/charts/chart1.xml`)?.toString('utf8') ?? ''
  return [...chart.matchAll(/<c:v>([^<]*)<[/]c:v>/g)].map((m) => m[1])
}

/** Wait until the document's file has what the chart's data was changed to. */
async function expectSavedWith(file: string, folder: 'word' | 'ppt', cell: string, value: string): Promise<void> {
  await expect
    .poll(
      () => {
        try {
          return embeddedCells(file, folder).includes(`${cell}=${value}`) && chartCache(file, folder).includes(value)
        } catch {
          return false // not saved yet
        }
      },
      { timeout: 45_000 },
    )
    .toBe(true)
}

test('a chart in a document: its data opens in a spreadsheet window, a change there comes into the chart when that window is closed, and the document goes on', async ({ acde, home }) => {
  const list = await openList(acde)
  const doc = await createAndOpen(acde, list, '#new-docx', NEW_DOC)
  const id = await documentId(list, NEW_DOC)
  await expect.poll(() => doc.evaluate(CHART_EDITOR_TAKEN_OVER), { timeout: 30_000, message: "upstream's chart data editor is this application's own" }).toBe('yes')
  await clickAt(doc, 640, 300)
  await doc.keyboard.insertText(ZH_RUN ? '图表之前的一段文字' : 'A paragraph before the chart')
  await pressKeys(doc, 'enter')
  const windowsBefore = new Set((await acde.windows()).map((window) => window.id))
  await insertChart(doc)

  // The data comes up in a window of its own, not in a dialog of the document's window.
  const data = await chartDataWindow(acde, windowsBefore)
  expect(await data.evaluate('document.title')).toBe(CHART_WINDOW)
  expect(await doc.evaluate(DIALOGS), 'a dialog stayed in the document window').toEqual([])
  expect(await data.evaluate("document.getElementById('editor-window-message').textContent"), 'the window says how it works').toContain(HOW_IT_WORKS)

  await typeCell(data, 'B2', '500')
  // The desktop's own close request for the data window.
  const dataId = (await data.info()).id
  await acde.desktop.evaluate(`import('acde:windows').then(({ windows }) => windows.close(${JSON.stringify(dataId)}))`)
  await data.waitFor({ state: 'closed', timeout: 30_000 })
  // What came back from the chart's data is saved with the next save. (It comes into the chart a moment
  // after its window is gone; a save made before that keeps the chart as it was, so the save is made
  // again until the file tells.)
  const file = savedFile(home, id, 'docx')
  const inTheFile = () => embeddedCells(file, 'word').includes('B2=500') && chartCache(file, 'word').includes('500')
  for (let attempt = 0; attempt < 5 && !inTheFile(); attempt++) {
    await doc.focus()
    await pressKeys(doc, 'ctrl+s')
    for (let i = 0; i < 20 && !inTheFile(); i++) await pause(500)
  }
  expect(inTheFile(), 'the chart takes what its data window made, and the file has it').toBe(true)

  // The chart stays selected, with the button that adds and removes its elements beside it: a button
  // as wide as its icon, not a strip across the page.
  await expect.poll(() => doc.evaluate(CHART_ELEMENT_BUTTON), { timeout: 15_000 }).not.toBeNull()
  const elementButton = await doc.evaluate<any>(CHART_ELEMENT_BUTTON)
  expect(elementButton.w, 'the chart element button is compact').toBeLessThan(70)
  expect(elementButton.h).toBeLessThan(40)
  expect(await doc.evaluate(DIALOGS)).toEqual([])

  // The gallery of the chart's styles: its more button opens the whole gallery.
  await clickElement(doc, CHART_TAB)
  await expectGalleryOpens(doc)
  expect(await doc.evaluate(CHART_ELEMENT_BUTTON), 'the chart is still selected').not.toBeNull()

  // The document takes more text after the chart: its keys are the document's again.
  await doc.focus()
  await pressKeys(doc, 'ctrl+End enter')
  await doc.keyboard.insertText(ZH_RUN ? '图表之后的一段文字' : 'A paragraph after the chart')
  await pressKeys(doc, 'ctrl+s')
  const after = ZH_RUN ? '图表之后的一段文字' : 'A paragraph after the chart'
  await expect
    .poll(() => zipFiles(new Uint8Array(readFileSync(file))).get('word/document.xml')?.toString('utf8').includes(after) ?? false, { timeout: 30_000 })
    .toBe(true)

  // The data of the chart that is in the document is opened again by the command for it.
  await clickAt(doc, 640, 400)
  const beforeAgain = new Set((await acde.windows()).map((window) => window.id))
  await clickElement(doc, EDIT_CHART)
  const again = await chartDataWindow(acde, beforeAgain)
  expect(await again.evaluate('document.title')).toBe(CHART_WINDOW)
  await typeCell(again, 'B3', '501')
  const againId = (await again.info()).id
  await acde.desktop.evaluate(`import('acde:windows').then(({ windows }) => windows.close(${JSON.stringify(againId)}))`)
  await again.waitFor({ state: 'closed', timeout: 30_000 })
  // This time nothing is saved by hand: the document's own close saves the change.
  const docId = (await doc.info()).id
  await acde.desktop.evaluate(`import('acde:windows').then(({ windows }) => windows.close(${JSON.stringify(docId)}))`)
  await doc.waitFor({ state: 'closed', timeout: 45_000 })
  await expectSavedWith(file, 'word', 'B3', '501')
  expect(embeddedCells(file, 'word')).toContain('B2=500')

  // A document that was opened again, with nothing else changed in it: its chart's data is changed, the
  // data window closes, and the document's window does. The change is in the file, and the window closes
  // at once. (The engine hands what came from the chart's data to the document service by itself and
  // says from then on that nothing is modified; the window used to wait for a save the engine never made,
  // and stayed open with "Saving failed".)
  const reopened = await openExisting(acde, list, NEW_DOC)
  await clickAt(reopened, 640, 400)
  await clickElement(reopened, CHART_TAB)
  const beforeFixed = new Set((await acde.windows()).map((window) => window.id))
  await clickElement(reopened, EDIT_CHART)
  const fixed = await chartDataWindow(acde, beforeFixed)
  await typeCell(fixed, 'B2', '502')
  const fixedId = (await fixed.info()).id
  await acde.desktop.evaluate(`import('acde:windows').then(({ windows }) => windows.close(${JSON.stringify(fixedId)}))`)
  await fixed.waitFor({ state: 'closed', timeout: 30_000 })
  const reopenedId = (await reopened.info()).id
  await acde.desktop.evaluate(`import('acde:windows').then(({ windows }) => windows.close(${JSON.stringify(reopenedId)}))`)
  await reopened.waitFor({ state: 'closed', timeout: 45_000 })
  await expectSavedWith(file, 'word', 'B2', '502')
  expect(embeddedCells(file, 'word')).toContain('B3=501')

  // Gone with its owner, a change in it: the document's window is closed while the data's is open. That
  // window gives what was made in it and closes by itself, and the change is in the file.
  const owner = await openExisting(acde, list, NEW_DOC)
  await clickAt(owner, 640, 400)
  await clickElement(owner, CHART_TAB)
  const beforeOrphan = new Set((await acde.windows()).map((window) => window.id))
  await clickElement(owner, EDIT_CHART)
  const orphan = await chartDataWindow(acde, beforeOrphan)
  await typeCell(orphan, 'B3', '503')
  const ownerId = (await owner.info()).id
  await acde.desktop.evaluate(`import('acde:windows').then(({ windows }) => windows.close(${JSON.stringify(ownerId)}))`)
  await owner.waitFor({ state: 'closed', timeout: 45_000 })
  await orphan.waitFor({ state: 'closed', timeout: 45_000 })
  await expectSavedWith(file, 'word', 'B3', '503')

  // Looked into only: in a document that was opened again, the chart's data is opened and its window is
  // closed with nothing changed. The document's window then closes at once, and the file is as it was.
  // (The engine says "modified" of a document the whole while a chart's data is being edited; the window
  // used to wait for a save of that, and stay open with "Saving failed".)
  const looked = await openExisting(acde, list, NEW_DOC)
  await clickAt(looked, 640, 400)
  await clickElement(looked, CHART_TAB)
  const beforeLook = new Set((await acde.windows()).map((window) => window.id))
  await clickElement(looked, EDIT_CHART)
  const look = await chartDataWindow(acde, beforeLook)
  const lookId = (await look.info()).id
  await acde.desktop.evaluate(`import('acde:windows').then(({ windows }) => windows.close(${JSON.stringify(lookId)}))`)
  await look.waitFor({ state: 'closed', timeout: 30_000 })
  const lookedId = (await looked.info()).id
  const closingAt = Date.now()
  await acde.desktop.evaluate(`import('acde:windows').then(({ windows }) => windows.close(${JSON.stringify(lookedId)}))`)
  await looked.waitFor({ state: 'closed', timeout: 45_000 })
  expect(Date.now() - closingAt, 'nothing was changed: the window does not wait for a save').toBeLessThan(20_000)
  expect(embeddedCells(file, 'word')).toContain('B3=503')
  expect(embeddedCells(file, 'word')).toContain('B2=502')
}, { timeout: 420_000 })

test('a chart in a presentation: its data opens in a spreadsheet window and a change there comes into the chart when that window is closed', async ({ acde, home }) => {
  const list = await openList(acde)
  const slides = await createAndOpen(acde, list, '#new-pptx', NEW_SLIDES)
  const id = await documentId(list, NEW_SLIDES)
  await expect.poll(() => slides.evaluate(CHART_EDITOR_TAKEN_OVER), { timeout: 30_000, message: "upstream's chart data editor is this application's own" }).toBe('yes')
  await clickAt(slides, 640, 730)
  const windowsBefore = new Set((await acde.windows()).map((window) => window.id))
  await insertChart(slides)

  const data = await chartDataWindow(acde, windowsBefore)
  expect(await data.evaluate('document.title')).toBe(CHART_WINDOW)
  expect(await slides.evaluate(DIALOGS), 'a dialog stayed in the presentation window').toEqual([])
  await typeCell(data, 'B2', '500')
  const dataId = (await data.info()).id
  await acde.desktop.evaluate(`import('acde:windows').then(({ windows }) => windows.close(${JSON.stringify(dataId)}))`)
  await data.waitFor({ state: 'closed', timeout: 30_000 })
  expect(await slides.evaluate(DIALOGS)).toEqual([])
  // Nothing is saved by hand: closing the presentation saves what the chart was changed to.
  const slidesId = (await slides.info()).id
  await acde.desktop.evaluate(`import('acde:windows').then(({ windows }) => windows.close(${JSON.stringify(slidesId)}))`)
  await slides.waitFor({ state: 'closed', timeout: 45_000 })
  const file = savedFile(home, id, 'pptx')
  await expectSavedWith(file, 'ppt', 'B2', '500')

  // Opened again, with nothing else changed in it: the chart's data is changed, the data window closes,
  // and the presentation's window does, at once — with the change in the file.
  const again = await openExisting(acde, list, NEW_SLIDES)
  await clickAt(again, 640, 400)
  await clickElement(again, CHART_TAB)
  await expectGalleryOpens(again)
  const beforeFixed = new Set((await acde.windows()).map((window) => window.id))
  await clickElement(again, EDIT_CHART)
  const fixed = await chartDataWindow(acde, beforeFixed)
  await typeCell(fixed, 'B2', '502')
  const fixedId = (await fixed.info()).id
  await acde.desktop.evaluate(`import('acde:windows').then(({ windows }) => windows.close(${JSON.stringify(fixedId)}))`)
  await fixed.waitFor({ state: 'closed', timeout: 30_000 })
  const againId = (await again.info()).id
  await acde.desktop.evaluate(`import('acde:windows').then(({ windows }) => windows.close(${JSON.stringify(againId)}))`)
  await again.waitFor({ state: 'closed', timeout: 45_000 })
  await expectSavedWith(file, 'ppt', 'B2', '502')
}, { timeout: 420_000 })

test('a chart in a spreadsheet is a drawing of the selected cells: nothing else opens and the saved file has the chart', async ({ acde, home }) => {
  const list = await openList(acde)
  const sheet = await createAndOpen(acde, list, '#new-xlsx', NEW_SHEET)
  const id = await documentId(list, NEW_SHEET)
  for (const [name, value] of [['A1', 'Kind'], ['B1', 'Sold'], ['A2', 'Desk'], ['B2', '12'], ['A3', 'Lamp'], ['B3', '30']]) {
    await typeCell(sheet, name as string, value as string)
  }
  await sheet.focus()
  await sheet.evaluate("Asc.editor.asc_findCell('A1:B3')")
  await pause(700)
  const windowsBefore = new Set((await acde.windows()).map((window) => window.id))
  await insertChart(sheet)
  await pause(2500)
  // Nothing comes up for it: the chart takes its data from the sheet.
  expect((await acde.windows()).map((window) => window.id).filter((windowId) => !windowsBefore.has(windowId))).toEqual([])
  expect(await sheet.evaluate(DIALOGS)).toEqual([])
  // The gallery of the chart's styles here too.
  await clickElement(sheet, `[...document.querySelectorAll('#toolbar .tabs a')].filter((a) => a.getBoundingClientRect().width > 0).find((a) => a.textContent.trim() === ${JSON.stringify(ZH_RUN ? '图表设计' : 'Chart design')})`)
  await expectGalleryOpens(sheet)
  await pressKeys(sheet, 'ctrl+s')
  const file = savedFile(home, id, 'xlsx')
  await expect
    .poll(
      () => {
        try {
          const chart = zipFiles(new Uint8Array(readFileSync(file))).get('xl/charts/chart1.xml')?.toString('utf8') ?? ''
          const refs = [...(zipFiles(new Uint8Array(readFileSync(file))).get('xl/charts/chart1.xml')?.toString('utf8') ?? '').matchAll(/<c:f>([^<]*)<[/]c:f>/g)].map((m) => m[1])
          return refs.some((ref) => ref.endsWith('$B$2:$B$3')) ? refs : []
        } catch {
          return [] // not saved yet
        }
      },
      { timeout: 45_000 },
    )
    .toContain(`${ZH_RUN ? '工作表1' : 'Sheet1'}!$A$2:$A$3`)
}, { timeout: 420_000 })
