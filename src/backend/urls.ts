// Addresses of the app's own files as the document service (DocService) sees them.
//
// Stock DocService fetches the document to open from an http(s) URL and reports every save to an
// http(s) callback URL. This app's backend has no TCP port, so those two calls are made in process
// instead: the shell hands DocService these internal addresses, and the adapter (docservice.ts)
// recognises them in DocService's HTTP helpers and calls straight into the document store.
export const INTERNAL_ORIGIN = 'app-documents://onlyoffice'

/** Host name of the internal addresses; DocService is told not to look it up before a download. */
export const INTERNAL_HOST = 'onlyoffice'

/**
 * The origin the runtime gives every page of an app. DocService addresses the files it hands to the
 * editors — the opened document, a PDF, a copy to download — by that origin, so that the editors fetch
 * them from the app's own backend as they do everything else.
 */
export const PAGE_ORIGIN = 'http://acde.local'

export function internalFileUrl(id: string): string {
  return `${INTERNAL_ORIGIN}/${id}/file`
}

export function internalCallbackUrl(id: string): string {
  return `${INTERNAL_ORIGIN}/${id}/callback`
}

export function isInternalUrl(url: unknown): boolean {
  return typeof url === 'string' && url.startsWith(`${INTERNAL_ORIGIN}/`)
}

/** `app-documents://onlyoffice/<id>/file` → { id, part: 'file' } */
export function parseInternalUrl(url: string): { id: string; part: string } | null {
  if (!isInternalUrl(url)) return null
  const rest = url.slice(INTERNAL_ORIGIN.length + 1)
  const slash = rest.indexOf('?')
  const [id, part] = (slash < 0 ? rest : rest.slice(0, slash)).split('/')
  return { id, part }
}
