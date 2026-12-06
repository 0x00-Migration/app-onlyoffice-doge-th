// Where each document is edited. An editor is a page of the ONLYOFFICE package, opened as the window's
// own page: the runtime keeps frames apart, so an editor inside an iframe could not reach its engine.
const EDITOR_PAGE = {
  docx: 'documenteditor',
  xlsx: 'spreadsheeteditor',
  pptx: 'presentationeditor',
}

export function editorUrl(id, kind) {
  const page = EDITOR_PAGE[kind] || EDITOR_PAGE.docx
  const params = new URLSearchParams({
    doc: id,
    // What the editor page expects from the integration script.
    frameEditorId: 'editor',
    parentOrigin: location.origin,
    lang: navigator.language || 'en',
  })
  return `/web-apps/apps/${page}/main/index.html?${params}`
}
