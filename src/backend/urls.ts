// Addresses of the app's own files as the document service (DocService) sees them.
//
// Stock DocService fetches the document to open from an http(s) URL and reports every save to an
// http(s) callback URL. This app's backend has no TCP port, so those two calls are made in process
// instead: the shell hands DocService these internal addresses, and the patched download and
// callback helpers recognise them and call straight into the document store.
export const INTERNAL_ORIGIN = 'app-documents://onlyoffice'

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
