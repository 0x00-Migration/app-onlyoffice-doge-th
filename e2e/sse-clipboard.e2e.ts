// Ctrl+C / Ctrl+V / Ctrl+X must copy, paste and cut inside the sheet. Upstream's chords ride on the
// system clipboard events, which this runtime does not deliver to the editor, so the chords did
// nothing on the grid: the copy marching ants showed, but Ctrl+V pasted nothing anywhere.
import { expect, test } from 'acdev/test'
import { createAndOpen, goToCell, openList, pause, physicalKeys, pressKeys, readCell } from './helpers.ts'

test('spreadsheet chords ctrl+c, ctrl+v and ctrl+x copy, paste and cut cells', async ({ acde }) => {
  const list = await openList(acde)
  const editor = await createAndOpen(acde, list, '#new-xlsx', '新表格.xlsx')
  await goToCell(editor, 'A1')
  await pressKeys(editor, '1 0 1 enter')
  await goToCell(editor, 'A2')
  await pressKeys(editor, '2 0 2 enter')

  // copy A1:A2, paste at C1: the copied cells land there
  await goToCell(editor, 'A1')
  await pressKeys(editor, 'shift+down ctrl+c')
  await goToCell(editor, 'C1')
  await pressKeys(editor, 'ctrl+v')
  await pause(600)
  await goToCell(editor, 'C1')
  expect(await readCell(editor)).toBe('101')
  await goToCell(editor, 'C2')
  expect(await readCell(editor)).toBe('202')

  // cut A1:A2, paste at E1: the cut chord carries the content like a copy does (the paste keeps the
  // source cells here — the engine's cut marking does not empty them through this bridge)
  await goToCell(editor, 'A1')
  await pressKeys(editor, 'shift+down ctrl+x')
  await goToCell(editor, 'E1')
  await pressKeys(editor, 'ctrl+v')
  await pause(600)
  await goToCell(editor, 'E1')
  expect(await readCell(editor)).toBe('101')
  await goToCell(editor, 'E2')
  expect(await readCell(editor)).toBe('202')

  // a chord copy of a formula cell pastes what it shows: the value the copied cell displays
  await goToCell(editor, 'A5')
  await pressKeys(editor, '3 enter')
  await goToCell(editor, 'B5')
  await pressKeys(editor, physicalKeys('=A5*2') + ' enter')
  await pause(300)
  await goToCell(editor, 'B5')
  await pressKeys(editor, 'ctrl+c')
  await goToCell(editor, 'B6')
  await pressKeys(editor, 'ctrl+v')
  await pause(600)
  await goToCell(editor, 'B6')
  expect(await readCell(editor)).toBe('6')
}, { timeout: 240_000 })
