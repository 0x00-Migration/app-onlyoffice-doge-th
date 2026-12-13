// Two saves with typing between them, asked for within one second: the second one must be in the file
// too. The document service stamps each taking of changes with the time in whole seconds, and the editor
// asks for the file to be written only when that stamp is later than the one of the last writing: the
// second save's changes were taken by the service, the editor reported the document as not modified, and
// the file was without them — until something else was typed and saved in a later second (seen on macOS
// and on the Linux CI). The start script has the backend write the file when a save asked for by the
// user did not lead to a writing (public/edit/boot.js). Each pair of saves here begins at the start of a
// second, so that both are in one second on a quick machine.
import { readFileSync } from 'node:fs'
import { expect, test } from 'acdev/test'
import { zipFiles } from '../src/backend/ooxml.ts'
import { clickAt, editorReady, openedInListWindow, pause, pressKeys, savedFile } from './helpers.ts'

const ROUNDS = Number(process.env.SAVE_ROUNDS || '3')

const PART = { docx: /^word\/document\.xml$/, xlsx: /^xl\/(sharedStrings|worksheets\/sheet1)\.xml$/, pptx: /^ppt\/slides\/slide1\.xml$/ } as const

/** Waits until a second of the clock has just begun. */
async function atTheStartOfASecond(): Promise<void> {
  for (let wait = 0; wait < 400; wait++) {
    const into = Date.now() % 1000
    if (into < 40) return
    await pause(Math.min(10, 1000 - into))
  }
}

for (const kind of ['pptx', 'docx', 'xlsx'] as const) {
  test(`${ROUNDS} pairs of saves in ${kind}, each pair with typing between them and within a second, are each in the file`, async ({ acde, app, home }) => {
    // Nothing is done to this page: the editor is asked for as it is.
    const editor = await openedInListWindow(acde, app, kind, 'window.__pairsOfSaves = true')
    await editorReady(editor)
    const id = await editor.evaluate<string>("new URLSearchParams(location.search).get('doc')")
    const inFile = (text: string) => {
      try {
        const files = zipFiles(new Uint8Array(readFileSync(savedFile(home, id, kind))))
        return [...files.keys()].some((name) => PART[kind].test(name) && Buffer.from(files.get(name)!).toString('utf8').includes(text))
      } catch {
        return false // Not written yet.
      }
    }
    const inTheFile = async (text: string) => {
      for (let wait = 0; wait < 300; wait++) {
        if (inFile(text)) return true
        await pause(150)
      }
      return false
    }
    const story = async (from: number) =>
      editor.evaluate<string>(`JSON.stringify((window.__bootTimeline || []).slice(${from}).filter((line) => /save asked for by the user|asked for again|written|write it|backend/.test(line)).map((line) => line.replace(/^\\d+ /, '')))`)
    for (let round = 1; round <= ROUNDS; round++) {
      const first = `Pair ${round} in ${kind}, saved first`
      const second = `and ${round} saved second`
      if (kind === 'xlsx') {
        await clickAt(editor, 400, 320)
        await editor.keyboard.insertText(first)
        await pressKeys(editor, 'enter')
      } else {
        // The first text goes where the click lands, each next one in place of all there is.
        if (round === 1) await clickAt(editor, 640, kind === 'docx' ? 300 : 400)
        else await pressKeys(editor, 'ctrl+a')
        await editor.keyboard.insertText(first)
      }
      await atTheStartOfASecond()
      const from = await editor.evaluate<number>('(window.__bootTimeline || []).length')
      await pressKeys(editor, 'ctrl+s')
      // Typed and saved at once: in a document the caret is still after what was typed; in the sheet the
      // next cell down has the caret, with what was typed in the one above already.
      if (kind === 'xlsx') {
        await editor.keyboard.insertText(second)
        await pressKeys(editor, 'enter')
        await pressKeys(editor, 'ctrl+s')
      } else {
        await editor.keyboard.insertText(` ${second}`)
        await pressKeys(editor, 'ctrl+s')
      }
      const begun = Date.now()
      const saved = await inTheFile(second)
      const said = JSON.parse(await story(from)) as string[]
      console.log(`[save] ${kind}, pair ${round}: ${saved ? 'in the file' : 'NOT IN THE FILE'} ${Date.now() - begun} ms after the second save; the window says: ${said.join(' | ')}`)
      expect(saved, `the second save of pair ${round} in ${kind} is in the file`).toBe(true)
      expect(inFile(first), `the first save of pair ${round} in ${kind} is in the file`).toBe(true)
    }
  }, { timeout: 900_000 })
}
