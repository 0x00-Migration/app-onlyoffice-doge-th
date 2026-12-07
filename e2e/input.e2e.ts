// Keyboard and text input, exercised as a user exercises it: physical key chords for ASCII, IME commits
// for Chinese and other non-BMP characters, and clicks between glyphs for the caret.
import { readFileSync } from 'node:fs'
import { expect, test } from 'acdev/test'
import { zipFiles } from '../src/backend/ooxml.ts'
import {
  caret,
  clickAt,
  createAndOpen,
  documentId,
  editorReady,
  goToCell,
  openList,
  pause,
  physicalKeys,
  pressKeys,
  readCell,
  savedFile,
  selectedText,
} from './helpers.ts'

const ASCII_TEXT = 'abcABZ019!@#$%^&*()_+{}|:"<>?~-=[];\'`\\,./ x'

const DOCUMENT_TEXT = 'abcABZ019!@#$%^&*()_+{}|:”<>?~-=[];’`\\,./ x'
const CELL_TEXT = 'xabcABZ019!@#$%^&*()_+{}|:"<>?~-=[];\'`\\,./ x中文，。！？（）【】《》￥…—😀'

test('the document editor accepts the printable keys and puts the caret where the click is', async ({ acde }) => {
  const list = await openList(acde)
  const editor = await createAndOpen(acde, list, '#new-docx', '新文档.docx')
  await clickAt(editor, 640, 300)
  await pressKeys(editor, physicalKeys(ASCII_TEXT))
  await pause(600)
  await pressKeys(editor, 'ctrl+a')
  await pause(200)
  expect((await selectedText(editor)).replace(/\r\n$/, '')).toBe(DOCUMENT_TEXT)

  // A simple line, then the exact caret position at every character boundary.
  await pressKeys(editor, 'backspace')
  await pressKeys(editor, physicalKeys('abcdefgh'))
  await pressKeys(editor, 'home')
  const positions = [await caret(editor)]
  for (let i = 0; i < 8; i++) {
    await pressKeys(editor, 'right')
    await pause(100)
    positions.push(await caret(editor))
  }
  for (let i = 0; i < positions.length - 1; i++) {
    const left = positions[i], right = positions[i + 1]
    for (const [fraction, expected] of [[0.2, left], [0.8, right]] as const) {
      await clickAt(editor, left.x + (right.x - left.x) * fraction, left.y)
      expect((await caret(editor)).x).toBe(expected.x)
    }
  }
}, { timeout: 240_000 })

test('the spreadsheet accepts text, formulas, non-BMP characters and in-cell editing', async ({ acde, home }) => {
  const list = await openList(acde)
  const editor = await createAndOpen(acde, list, '#new-xlsx', '新表格.xlsx')

  await goToCell(editor, 'B1')
  await pressKeys(editor, physicalKeys('12') + ' enter')
  await goToCell(editor, 'B2')
  await pressKeys(editor, physicalKeys('25') + ' enter')
  await goToCell(editor, 'B3')
  await pressKeys(editor, physicalKeys('37') + ' enter')
  await goToCell(editor, 'B4')
  await pressKeys(editor, physicalKeys('=SUM(B1:B3)') + ' enter')
  await goToCell(editor, 'B4')
  await goToCell(editor, 'B5')
  await pressKeys(editor, physicalKeys('=AVERAGE(B1:B3)') + ' enter')
  await goToCell(editor, 'B5')

  // Check the saved package, not the formula editor's current text: both the formula and its cached value.
  const id = await documentId(list, '新表格.xlsx')
  await editor.evaluate("Asc.editor.asc_Save(); 'saving'")
  let sheet = ''
  await expect.poll(() => {
    try {
      const files = zipFiles(new Uint8Array(readFileSync(savedFile(home, id!, 'xlsx'))))
      sheet = files?.get('xl/worksheets/sheet1.xml')?.toString('utf8') || ''
      return sheet.includes('SUM(B1:B3)') && sheet.includes('AVERAGE(B1:B3)')
    } catch { return false }
  }, { timeout: 30_000 }).toBe(true)
  const valueOf = (cell: string) => {
    const match = new RegExp('<c[^>]*r="' + cell + '"[^>]*>([\\s\\S]*?)</c>').exec(sheet)
    return match ? Number(/<v>([^<]*)<\/v>/.exec(match[1])?.[1]) : NaN
  }
  expect(valueOf('B4')).toBe(74)
  expect(Math.abs(valueOf('B5') - 74 / 3)).toBeLessThan(1e-8)

  await goToCell(editor, 'C1')
  await pressKeys(editor, physicalKeys(ASCII_TEXT.replace(/^abc/, 'xabc')))
  await editor.keyboard.insertText('中文，。！？（）【】《》￥…—😀')
  await pressKeys(editor, 'enter')
  await goToCell(editor, 'C1')
  expect(await readCell(editor)).toBe(CELL_TEXT)

  // F2, Home, Delete, Backspace and End must edit the existing text, not start a new cell or lose it.
  await goToCell(editor, 'C2')
  await pressKeys(editor, physicalKeys('abcd') + ' enter')
  await goToCell(editor, 'C2')
  await pressKeys(editor, 'f2 home delete backspace end backspace enter')
  await goToCell(editor, 'C2')
  expect(await readCell(editor)).toBe('bc')
}, { timeout: 240_000 })

test('the presentation editor keeps non-BMP text in the saved file', async ({ acde, home }) => {
  const list = await openList(acde)
  const editor = await createAndOpen(acde, list, '#new-pptx', '新演示文稿.pptx')
  const viewer = await editor.evaluate<{ x: number; y: number; width: number; height: number }>(
    "(() => { const r = document.getElementById('id_viewer').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height } })()",
  )
  const x = viewer.x + viewer.width / 2
  const y = viewer.y + viewer.height * 0.62
  await clickAt(editor, x, y)
  await pause(150)
  await clickAt(editor, x, y)
  const text = '标题😀𠀀𝄞！？（）【】'
  await editor.keyboard.insertText(text)
  await pause(400)
  await editor.evaluate("Asc.editor.asc_Save(); 'saving'")
  const id = await documentId(list, '新演示文稿.pptx')
  expect(id).toBeTruthy()
  await expect
    .poll(
      () => {
        try {
          const files = zipFiles(new Uint8Array(readFileSync(savedFile(home, id!, 'pptx'))))
          return files?.get('ppt/slides/slide1.xml')?.toString('utf8').includes(text) ?? false
        } catch {
          return false
        }
      },
      { timeout: 30_000 },
    )
    .toBe(true)
}, { timeout: 240_000 })
