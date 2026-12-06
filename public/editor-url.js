// Where each document is edited. An editor is a page of the ONLYOFFICE package, opened as the window's
// own page: the runtime keeps frames apart, so an editor inside an iframe could not reach its engine.
const EDITOR_PAGE = {
  docx: 'documenteditor',
  xlsx: 'spreadsheeteditor',
  pptx: 'presentationeditor',
}

// The language of the system, as the backend knows it: this runtime's pages all report English as
// navigator.language, whatever the system's language is, and the editors would come up in English on a
// system in another language. It is asked for once, early, so that it is at hand when a window is opened;
// until it comes, and if it does not come, the runtime's answer stands.
let ofSystem = null
let asking = null

export function askForSystemLanguage() {
  if (!asking) {
    asking = fetch('/api/locale')
      .then((response) => response.json())
      .then((body) => {
        ofSystem = body && typeof body.locale === 'string' ? body.locale : null
        return ofSystem
      })
      .catch(() => null)
  }
  return asking
}

/** The language to show the editors in: the system's, else the runtime's, else English. */
export function language() {
  return ofSystem || navigator.language || 'en'
}

/**
 * @param {string} id document of the store
 * @param {string} kind docx, xlsx or pptx
 * @param {{ back?: boolean }} [options] `back`: the editor's Back button leads to the document list in
 *   this window, for a session that has one window only
 */
export function editorUrl(id, kind, options = {}) {
  const page = EDITOR_PAGE[kind] || EDITOR_PAGE.docx
  const params = new URLSearchParams({
    doc: id,
    // What the editor page expects from the integration script.
    frameEditorId: 'editor',
    parentOrigin: location.origin,
    lang: language(),
  })
  if (options.back) params.set('back', '1')
  return `/web-apps/apps/${page}/main/index.html?${params}`
}
