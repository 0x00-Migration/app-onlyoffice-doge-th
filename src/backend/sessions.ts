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
import { t, type Lang } from './messages.ts'
import { StoreError, fileKey } from './store.ts'

const sessionKeys = new Map<string, string>()
// The windows that have a document open, by the token each was given when it opened the document.
const holders = new Map<string, Set<string>>()
// A closing session resolves true only after a final save or a clean "closed without changes" report.
// A timeout or a save error resolves false: an export must not mistake either for a completed save.
const ending = new Map<string, { promise: Promise<boolean>; done: (clean: boolean) => void }>()
// The sessions in which an editor actually loaded the document (the document service reported status 1).
// A session that never got that far has nothing to save: its end is not a failed save, and it must not
// keep the document from being opened again (a stuck startup's recovery reload depends on that).
const openedSessions = new Set<string>()
// A failed final settlement outlives the ending entry. Otherwise the next export or reopen would see
// "no open session" and silently use the previous original. Only a later clean report clears this.
// A failure is a message code (messages.ts): the text follows the language of the page that is told.
const sessionFailures = new Map<string, string>()

function recordSessionSettlement(id: string, clean: boolean): void {
  if (clean) sessionFailures.delete(id)
  else sessionFailures.set(id, 'session-failure')
}

interface SavedReport {
  readonly time: number
  readonly key: string | null
}
// The count is diagnostic. Export and close wait for a particular generation, not for anybody's next
// save. Keep enough recent generations to cover every save that can still be awaited.
const savedReports = new Map<string, { count: number; recent: SavedReport[] }>()
const REMEMBERED_SAVE_REPORTS = 100

// An export asks every editor of the document to flush its local changes. The server alone cannot do
// that: before the editor's Save, its latest changes are not in the document service at all.
interface EditorSaveRequest {
  readonly id: number
  readonly done: Promise<void>
  readonly waiting: Set<string>
  readonly answered: Set<string>
  readonly finish: () => void
  error: string | null
  /** When the app itself knows why (a message code), the text follows the language of the asker. */
  errorCode: string | null
}
const editorSaves = new Map<string, EditorSaveRequest>()
let nextEditorSave = 1

function settleEditorSave(request: EditorSaveRequest): void {
  if (request.waiting.size === 0) request.finish()
}

// How long the next window waits for that report: the document service sends none when the window that
// left did not really go.
const ENDING_WAIT_MS = 20000

/** The key a window opens the document by, and the token it gives back when it closes the document. */
export async function keyToOpen(id: string): Promise<{ key: string; holder: string }> {
  await ending.get(id)?.promise
  const failure = sessionFailure(id)
  if (failure) throw new StoreError(503, t('zh', failure), failure)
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
export function releaseDocument(id: string, holder: unknown, settled = false): void {
  const windows = holders.get(id)
  if (!windows || typeof holder !== 'string' || !windows.delete(holder)) return
  const requested = editorSaves.get(id)
  if (requested?.waiting.delete(holder)) {
    requested.answered.add(holder)
    if (!settled) {
      requested.error ||= t('zh', 'window-closed-before-confirm')
      requested.errorCode ||= 'window-closed-before-confirm'
    }
    settleEditorSave(requested)
  }
  if (windows.size > 0 || ending.has(id)) return
  holders.delete(id)
  if (!sessionKeys.delete(id)) return
  let finish!: (clean: boolean) => void
  const promise = new Promise<boolean>((resolve) => {
    finish = (clean) => {
      clearTimeout(timer)
      recordSessionSettlement(id, clean)
      resolve(clean)
      if (ending.get(id)?.promise === promise) ending.delete(id)
      openedSessions.delete(id)
    }
  })
  // Only the timeout path is relaxed for a session whose editor never loaded the document: that session
  // has nothing to save, so its end is not a failed save. A reported save failure is a failure either way.
  const timer = setTimeout(() => finish(!openedSessions.has(id)), ENDING_WAIT_MS)
  ending.set(id, { promise, done: finish })
}

/** The document service reported an editor loading the document (status 1). */
export function noteEditorOpened(id: string): void {
  openedSessions.add(id)
}

/** The final settlement of the session whose last window has gone, if there is one. */
export function endingDocument(id: string): Promise<boolean> | null {
  return ending.get(id)?.promise ?? null
}

/** Why this document is blocked from reopening or export, or null when its last settlement was clean. */
export function sessionFailure(id: string): string | null {
  return sessionFailures.get(id) ?? null
}

/** The key of the session a document is currently open in, if it is open. */
export function openSessionKey(id: string): string | null {
  return sessionKeys.get(id) ?? null
}

/** Whether a window still has the document open, or its final save is still being reported. */
export function documentIsOpen(id: string): boolean {
  return (holders.get(id)?.size ?? 0) > 0 || ending.has(id)
}

/** The number of completed save reports, for diagnostics and tests. */
export function saveReportSequence(id: string): number {
  return savedReports.get(id)?.count ?? 0
}

/** A save report's file has been written to the store. */
export function noteSavedReport(id: string, report: { key?: unknown; lastsave?: unknown }): void {
  let reports = savedReports.get(id)
  if (!reports) savedReports.set(id, (reports = { count: 0, recent: [] }))
  reports.count++
  const time = typeof report.lastsave === 'string' ? Date.parse(report.lastsave) : Number.NaN
  if (!Number.isFinite(time)) return
  reports.recent.push({ time, key: typeof report.key === 'string' ? report.key : null })
  if (reports.recent.length > REMEMBERED_SAVE_REPORTS) reports.recent.shift()
}

/** Whether the store has completed the save of this editing session and force-save generation. */
export function hasSaveReport(id: string, key: string, time: number): boolean {
  const recent = savedReports.get(id)?.recent ?? []
  return recent.some((report) => report.time === time && (report.key === null || report.key === key))
}

/** Ask every window that has the document open to flush its edit. Calls of one document are serialized. */
export function requestEditorSave(id: string): EditorSaveRequest | null {
  const windows = holders.get(id)
  if (!windows?.size) return null
  if (editorSaves.has(id)) throw new Error('上一个编辑器保存请求还没有结束')
  let finish!: () => void
  const done = new Promise<void>((resolve) => {
    finish = resolve
  })
  const request: EditorSaveRequest = {
    id: nextEditorSave++,
    waiting: new Set(windows),
    answered: new Set(),
    finish,
    error: null,
    errorCode: null,
    done,
  }
  editorSaves.set(id, request)
  return request
}

/** The save request for one editor. It is repeated until an answer is recorded, so lost responses retry. */
export function pollEditorSave(id: string, holder: unknown): { request: number | null } | null {
  if (typeof holder !== 'string' || !holders.get(id)?.has(holder)) return null
  const request = editorSaves.get(id)
  return { request: request && request.waiting.has(holder) ? request.id : null }
}

/** An editor has flushed its local edit, or says why it could not. Repeated answers are idempotent. */
export function answerEditorSave(id: string, holder: unknown, requestId: unknown, error: unknown): boolean {
  const request = editorSaves.get(id)
  if (!request || request.id !== requestId || typeof holder !== 'string') return false
  if (request.waiting.delete(holder)) {
    request.answered.add(holder)
    if (typeof error === 'string' && error && !request.error) request.error = error
    settleEditorSave(request)
    return true
  }
  return request.answered.has(holder)
}

/** Forget a completed request, but not a newer one made for the same document. */
export function finishEditorSave(id: string, request: EditorSaveRequest): void {
  if (editorSaves.get(id) === request) editorSaves.delete(id)
}

/** The document service reported that the editing session of the document is over. */
export function sessionEnded(id: string, clean: boolean): void {
  recordSessionSettlement(id, clean)
  sessionKeys.delete(id)
  holders.delete(id)
  openedSessions.delete(id)
  const requested = editorSaves.get(id)
  if (requested) {
    if (!clean) {
      requested.error ||= t('zh', 'session-final-save-failed')
      requested.errorCode ||= 'session-final-save-failed'
    }
    if (requested.waiting.size > 0) {
      for (const holder of requested.waiting) requested.answered.add(holder)
      requested.waiting.clear()
      requested.error ||= t('zh', 'session-ended-before-confirm')
      requested.errorCode ||= 'session-ended-before-confirm'
      settleEditorSave(requested)
    }
  }
  ending.get(id)?.done(clean)
}
