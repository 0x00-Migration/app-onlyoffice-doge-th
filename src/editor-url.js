// Where each document is edited. An editor is a page of this app: the window's own top-level document,
// because the runtime keeps frames apart (an editor inside an iframe could not reach its engine).
export function editorUrl(id) {
  return `./edit/index.html?doc=${encodeURIComponent(id)}`
}
