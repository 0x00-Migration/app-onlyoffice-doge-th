import { expect, test } from 'bun:test'
import { dropWindowNote, nameWindow, noteWindow, NOTE_LIVES_MS, takeWindowNote } from '../src/backend/window-notes.ts'

const documentOf = (id: string) => ({ id, kind: 'docx', title: `${id}.docx` })

test('a window opened for a document takes the note that is its own, never one it made itself', () => {
  const now = 1_000_000
  noteWindow(1, documentOf('a'), now)
  noteWindow(1, documentOf('b'), now)
  // The runtime has not yet said which window is which: the newest note that is not the taker's own.
  expect(takeWindowNote(2, now)).toEqual(documentOf('b'))
  // The window that made the notes is the list, which stays the list.
  expect(takeWindowNote(1, now)).toBeNull()
  expect(takeWindowNote(3, now)).toEqual(documentOf('a'))
  expect(takeWindowNote(4, now)).toBeNull()
})

test('a note names its window once the runtime has, and a note nobody takes is dropped after its time', () => {
  const now = 2_000_000
  const named = noteWindow(1, documentOf('c'), now)
  noteWindow(1, documentOf('d'), now)
  expect(nameWindow(named.id, 7)).toBe(true)
  // Window 8 has no note of its own: it gets the one whose window is not known, not the one naming 7.
  expect(takeWindowNote(8, now)).toEqual(documentOf('d'))
  expect(takeWindowNote(8, now)).toBeNull()
  expect(takeWindowNote(7, now)).toEqual(documentOf('c'))
  noteWindow(1, documentOf('e'), now)
  expect(takeWindowNote(9, now + NOTE_LIVES_MS - 1)).toEqual(documentOf('e'))
  noteWindow(1, documentOf('f'), now)
  expect(takeWindowNote(9, now + NOTE_LIVES_MS)).toBeNull()
  expect(nameWindow('note-none', 9)).toBe(false)
  // No window was opened after all: the note is dropped, and not left for another window to take.
  const undone = noteWindow(1, documentOf('g'), now)
  expect(dropWindowNote(undone.id)).toBe(true)
  expect(takeWindowNote(9, now)).toBeNull()
  expect(dropWindowNote(undone.id)).toBe(false)
})
