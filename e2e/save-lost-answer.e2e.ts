// The editor is not told of the document service's answer to its changes, once. A save asked for while the
// editor still has changes to send goes: the editor asks whether it may save, sends its changes, and is told
// by the document service when they are taken; the writing of the file is asked for only then. On the
// Linux CI (and once on macOS) that answer reached the page without the editor — it is told of the
// connection by a handler it sets as a property, and that had not run — so the save never went on, and
// nothing was saved again in that window. The start script now passes such an event on to the editor
// (public/edit/boot.js). Here the telling of the editor of the first of those answers is done away with.
import { readFileSync } from 'node:fs'
import { expect, test } from 'acdev/test'
import { zipFiles } from '../src/backend/ooxml.ts'
import { clickAt, editorReady, openedInListWindow, pause, pressKeys, savedFile } from './helpers.ts'

// Keeps the editor from being told of the first answer to its changes, as the runtime is not. It runs
// before the page's own code, so its listener is the first on the socket: the editor's handler is left out
// of that one dispatch, and put back before the dispatch is looked back on.
const HOOK = `(() => {
  if (window.__keptAnswer !== undefined) return
  window.__keptAnswer = 0
  const Native = window.WebSocket
  window.WebSocket = function (url, protocols) {
    const socket = protocols === undefined ? new Native(url) : new Native(url, protocols)
    socket.addEventListener('message', (event) => {
      if (window.__keptAnswer || !/"type":"unSaveLock"/.test(String(event.data))) return
      window.__keptAnswer++
      const told = socket.onmessage
      socket.onmessage = function () {}
      Promise.resolve().then(() => { socket.onmessage = told })
    })
    return socket
  }
  window.WebSocket.prototype = Native.prototype
  for (const name of ['OPEN', 'CONNECTING', 'CLOSING', 'CLOSED']) window.WebSocket[name] = Native[name]
})()`

test('a save asked for while the editor still has changes goes on although the editor is not told of the answer to them', async ({ acde, app, home }) => {
  const editor = await openedInListWindow(acde, app, 'pptx', HOOK)
  await editorReady(editor)
  const id = await editor.evaluate<string>("new URLSearchParams(location.search).get('doc')")
  const inSlide = async (text: string) => {
    for (let wait = 0; wait < 150; wait++) {
      try {
        const files = zipFiles(new Uint8Array(readFileSync(savedFile(home, id, 'pptx'))))
        if (files && [...files.keys()].some((name) => name.startsWith('ppt/slides/slide1') && Buffer.from(files.get(name)!).toString('utf8').includes(text))) {
          return true
        }
      } catch {
        // Not written yet.
      }
      await pause(200)
    }
    return false
  }
  // Saved at once after typing: the editor still has the change to send when it is asked to save.
  await clickAt(editor, 640, 400)
  await editor.keyboard.insertText('Saved without being told')
  await pressKeys(editor, 'ctrl+s')
  expect(await editor.evaluate<number>('window.__keptAnswer'), 'an answer to its changes was kept from the editor').toBe(1)
  expect(await inSlide('Saved without being told'), 'the first save wrote the file').toBe(true)
  // The window is not done with saving: the next one goes the same way.
  await pressKeys(editor, 'ctrl+a')
  await editor.keyboard.insertText('And told of the next one')
  await pressKeys(editor, 'ctrl+s')
  expect(await inSlide('And told of the next one'), 'the second save wrote the file').toBe(true)
}, { timeout: 240_000 })
