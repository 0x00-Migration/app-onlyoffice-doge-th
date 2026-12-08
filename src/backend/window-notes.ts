// What a window opened by another window of this app is to show, kept for the case that the request which
// tells the new window does not reach it. This runtime loses such a request now and then when the
// machine is heavily loaded: the window then stays the document list, and the document does not open.
//
// The opener notes the document before it opens the window, and the window's number once the runtime has
// given it. A window that was not told by a request within its wait (public/shell.js) takes the note that
// is its own: the one naming it, or else the newest whose window is not known yet — the opener has not
// been told the number, or did not get to say so. A note lives a few seconds; one not taken is dropped.

export interface WindowNote {
  id: string
  /** The window that opened the other one. */
  by: number
  document: { id: string; kind: string; title: string }
  /** The window opened for the document, once the runtime has told its number. */
  window: number | null
  at: number
}

export const NOTE_LIVES_MS = 10_000

const notes: WindowNote[] = []
let next = 1

export function noteWindow(by: number, document: WindowNote['document'], at = Date.now()): WindowNote {
  const note: WindowNote = { id: `note-${next++}`, by, document, window: null, at }
  notes.push(note)
  return note
}

/** The runtime has told which window it opened for the note's document. */
export function nameWindow(noteId: string, window: number): boolean {
  const note = notes.find((candidate) => candidate.id === noteId)
  if (!note) return false
  note.window = window
  return true
}

/** No window was opened for the note's document after all. */
export function dropWindowNote(noteId: string): boolean {
  const index = notes.findIndex((candidate) => candidate.id === noteId)
  if (index < 0) return false
  notes.splice(index, 1)
  return true
}

/** The document a window was opened for, if a note says so; that note is taken. */
export function takeWindowNote(forWindow: number, now = Date.now()): WindowNote['document'] | null {
  notes.splice(0, notes.length, ...notes.filter((note) => now - note.at < NOTE_LIVES_MS))
  let index = notes.findIndex((note) => note.window === forWindow)
  if (index < 0) {
    for (let i = notes.length - 1; i >= 0; i--) {
      if (notes[i].window === null && notes[i].by !== forWindow) {
        index = i
        break
      }
    }
  }
  return index < 0 ? null : notes.splice(index, 1)[0].document
}
