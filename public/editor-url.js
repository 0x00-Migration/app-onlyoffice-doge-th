// Where each document is edited. An editor is a page of the ONLYOFFICE package, opened as the window's
// own page: the runtime keeps frames apart, so an editor inside an iframe could not reach its engine.
const EDITOR_PAGE = {
  docx: 'documenteditor',
  xlsx: 'spreadsheeteditor',
  pptx: 'presentationeditor',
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
    lang: navigator.language || 'en',
  })
  if (options.back) params.set('back', '1')
  return `/web-apps/apps/${page}/main/index.html?${params}`
}
