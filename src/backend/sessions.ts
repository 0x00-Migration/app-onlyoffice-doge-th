// Documents that editors have open, by the key the document service knows their editing session by.
//
// The document service runs one editing session per document key, and every window that opens a
// document by the same key joins the same session — which is what makes two windows on one document
// one co-editing. The key of the file on disk changes with every save (store.fileKey), so the key a
// session was opened by is kept for the windows that open the document while the session lasts; once
// the last editor has left, the next window gets a fresh key, for the file as it is then.
//
// When the last window goes, the document service still has to write the document for good. A window
// that opens the document in the meantime must not get the key of the session that is ending — the
// document service would tell it the file was changed under it and not open it — so it waits for the
// end of that session and gets a fresh key.
import { randomUUID } from 'node:crypto'
import { fileKey } from './store.ts'

const sessionKeys = new Map<string, string>()
// The windows that have a document open, by the token each was given when it opened the document.
const holders = new Map<string, Set<string>>()
// The documents whose last window is gone and whose session the document service has not reported over.
const ending = new Map<string, { promise: Promise<void>; done: () => void }>()

// How long the next window waits for that report: the document service sends none when the window that
// left did not really go.
const ENDING_WAIT_MS = 20000

/** The key a window opens the document by, and the token it gives back when it closes the document. */
export async function keyToOpen(id: string): Promise<{ key: string; holder: string }> {
  await ending.get(id)?.promise
  const holder = randomUUID()
  let windows = holders.get(id)
  if (!windows) holders.set(id, (windows = new Set()))
  windows.add(holder)
  const joined = sessionKeys.get(id)
  if (joined) return { key: joined, holder }
  const fresh = await fileKey(id)
  sessionKeys.set(id, fresh)
  return { key: fresh, holder }
}

/** A window has closed the document. The session of the document ends with its last window. */
export function releaseDocument(id: string, holder: unknown): void {
  const windows = holders.get(id)
  if (!windows || typeof holder !== 'string' || !windows.delete(holder)) return
  if (windows.size > 0 || ending.has(id)) return
  holders.delete(id)
  if (!sessionKeys.delete(id)) return
  let finish!: () => void
  const promise = new Promise<void>((resolve) => {
    finish = () => {
      clearTimeout(timer)
      resolve()
      if (ending.get(id)?.promise === promise) ending.delete(id)
    }
  })
  const timer = setTimeout(finish, ENDING_WAIT_MS)
  ending.set(id, { promise, done: finish })
}

/** The document service reported that the editing session of the document is over. */
export function sessionEnded(id: string): void {
  sessionKeys.delete(id)
  holders.delete(id)
  ending.get(id)?.done()
}
