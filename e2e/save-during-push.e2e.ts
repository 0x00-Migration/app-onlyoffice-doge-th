// A save asked for while the editor is sending what was typed by itself. Two seconds after the last
// keystroke the editor sends what is typed to the document service without a file being written for it
// (that is upstream's autosave). A save asked for while that is under way — it lasts ten milliseconds on
// a quick machine, half a second on a loaded one — was not started at all: the editor went on waiting for
// the service, reported the document as not modified, and the file was without the last of what was
// typed, until something else was typed and saved. Seen on the Linux CI (in a presentation) and on macOS.
// The start script asks for such a save again once the editor has sent what it typed (public/edit/
// boot.js). Here the service's answer to the editor's own sending is held back for a moment, as it is on
// a slow machine, and the save is asked for meanwhile.
import { readFileSync } from 'node:fs'
import { expect, test } from 'acdev/test'
import { zipFiles } from '../src/backend/ooxml.ts'
import { clickAt, editorReady, openedInListWindow, pause, pressKeys, savedFile } from './helpers.ts'

const HOLD = 1200

// Holds the document service's first answer to a save lock for HOLD ms, and counts when the editor asks
// for the lock by itself. It runs before the page's own code, so its listener is the first on the socket.
const HOOK = `(() => {
  if (window.__pushes) return
  window.__pushes = { asked: 0, held: 0 }
  const kindOf = (data) => {
    if (typeof data !== 'string') return ''
    const found = /"type":"([A-Za-z]+)"/.exec(data)
    return found ? found[1] : ''
  }
  const Native = window.WebSocket
  window.WebSocket = function (url, protocols) {
    const socket = protocols === undefined ? new Native(url) : new Native(url, protocols)
    const send = socket.send
    socket.send = function (data) {
      if (kindOf(data) === 'isSaveLock') window.__pushes.asked++
      return send.call(this, data)
    }
    socket.addEventListener('message', (event) => {
      if (kindOf(event.data) !== 'saveLock' || window.__pushes.held) return
      window.__pushes.held++
      // The editor is not told of it now; it is told of it a moment later, by the same message.
      event.stopImmediatePropagation()
      const data = event.data
      setTimeout(() => socket.dispatchEvent(new MessageEvent('message', { data })), ${HOLD})
    })
    return socket
  }
  window.WebSocket.prototype = Native.prototype
  for (const name of ['OPEN', 'CONNECTING', 'CLOSING', 'CLOSED']) window.WebSocket[name] = Native[name]
})()`

const PART = { docx: /^word\/document\.xml$/, xlsx: /^xl\/(sharedStrings|worksheets\/sheet1)\.xml$/, pptx: /^ppt\/slides\/slide1\.xml$/ } as const

for (const kind of ['pptx', 'docx', 'xlsx'] as const) {
  test(`a save asked for in ${kind} while the editor is sending what was typed is in the file`, async ({ acde, app, home }) => {
    const editor = await openedInListWindow(acde, app, kind, HOOK)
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
      for (let wait = 0; wait < 200; wait++) {
        if (inFile(text)) return true
        await pause(150)
      }
      return false
    }
    // The window is the list's, of whatever size it has: the cell a click lands in is read, not assumed.
    if (kind === 'xlsx') {
      await clickAt(editor, 400, 320)
      await editor.keyboard.insertText('Typed before anyone saved')
      await pressKeys(editor, 'enter')
    } else {
      await clickAt(editor, 640, kind === 'docx' ? 300 : 400)
      await editor.keyboard.insertText('Typed before anyone saved')
    }
    // Waited for until the editor asks for the save lock by itself: its sending is under way then.
    await expect.poll(() => editor.evaluate<number>('window.__pushes.asked'), { message: 'the editor sent what was typed by itself', timeout: 20_000 }).toBe(1)
    // Asked for at once, while that is under way.
    await pressKeys(editor, 'ctrl+s')
    expect(await inTheFile('Typed before anyone saved'), 'the save asked for while the editor was sending is in the file').toBe(true)
    const story = await editor.evaluate<string>("JSON.stringify((window.__bootTimeline || []).filter((line) => /save asked for by the user|asked for again/.test(line)).map((line) => line.replace(/^\\d+ /, '')))")
    expect(JSON.parse(story)).toEqual([
      'save asked for by the user',
      'the editor was sending what was typed, so it did not start this save: it is asked for again',
      'the editor has sent what was typed: the save is asked for again now',
    ])
    // The window is not done with saving: the next one goes as always.
    if (kind === 'xlsx') await pressKeys(editor, 'enter')
    else await pressKeys(editor, 'ctrl+a')
    await editor.keyboard.insertText('And saved after it')
    await pressKeys(editor, 'ctrl+s')
    expect(await inTheFile('And saved after it'), 'the next save is in the file').toBe(true)
  }, { timeout: 240_000 })
}
