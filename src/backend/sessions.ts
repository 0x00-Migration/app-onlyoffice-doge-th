// Documents that editors have open, by the key the document service knows their editing session by.
//
// The document service runs one editing session per document key, and every window that opens a
// document by the same key joins the same session — which is what makes two windows on one document
// one co-editing. The key of the file on disk changes with every save (store.fileKey), so the key a
// session was opened by is kept for the windows that open the document while the session lasts; once
// the last editor has left, the next window gets a fresh key, for the file as it is then.
import { fileKey } from './store.ts'

const openSessions = new Map<string, string>()

/** The key a window opens the document by. */
export async function keyToOpen(id: string): Promise<string> {
  const joined = openSessions.get(id)
  if (joined) return joined
  const fresh = await fileKey(id)
  openSessions.set(id, fresh)
  return fresh
}

/** The document service reported that the editing session of the document is over. */
export function sessionEnded(id: string): void {
  openSessions.delete(id)
}
