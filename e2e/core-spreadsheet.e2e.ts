// Core feature 2: values and formulas in a new spreadsheet survive save, close and reopen.
import { readFileSync } from 'node:fs'
import { expect, test } from 'acdev/test'
import { zipFiles } from '../src/backend/ooxml.ts'
import { createAndOpen, documentId, downloadAs, goToCell, openExisting, openList, pdfText, pressKeys, readCell, saveAndClose, savedFile } from './helpers.ts'

test('a spreadsheet keeps its values, formulas and calculated results through save and reopen', async ({ acde, home }) => {
  const list = await openList(acde)
  const editor = await createAndOpen(acde, list, '#new-xlsx', '新表格.xlsx')
  const id = await documentId(list, '新表格.xlsx')
  for (const [cell, value] of [['A1', '12'], ['A2', '25'], ['A3', '37']] as const) {
    await goToCell(editor, cell)
    await pressKeys(editor, value.split('').join(' ') + ' enter')
  }
  await goToCell(editor, 'A4')
  await pressKeys(editor, '= shift+s shift+u shift+m shift+9 a 1 shift+; a 3 shift+0 enter')
  await goToCell(editor, 'A5')
  await pressKeys(editor, '= shift+a shift+v shift+e shift+r shift+a shift+g shift+e shift+9 a 1 shift+; a 3 shift+0 enter')
  await saveAndClose(editor)

  const files = zipFiles(new Uint8Array(readFileSync(savedFile(home, id, 'xlsx'))))!
  const sheet = files.get('xl/worksheets/sheet1.xml')!.toString('utf8')
  expect(sheet).toContain('SUM(A1:A3)')
  expect(sheet).toContain('AVERAGE(A1:A3)')
  const values = [...sheet.matchAll(/<c[^>]+r="A([45])"[^>]*>[\s\S]*?<v>([^<]*)<\/v>/g)]
  expect(Number(values.find((match) => match[1] === '4')?.[2])).toBe(74)
  expect(Number(values.find((match) => match[1] === '5')?.[2])).toBeCloseTo(74 / 3, 6)

  const reopened = await openExisting(acde, list, '新表格.xlsx')
  await goToCell(reopened, 'A4')
  expect(await readCell(reopened)).toContain('SUM(A1:A3)')
  await goToCell(reopened, 'A5')
  expect(await readCell(reopened)).toContain('AVERAGE(A1:A3)')
  const pdf = `${home}/重开公式.pdf`
  await downloadAs(acde, reopened, 'pdf', pdf)
  const text = pdfText(pdf)
  expect(text).toContain('74')
  expect(text).toContain('24.66667')
}, { timeout: 300_000 })
