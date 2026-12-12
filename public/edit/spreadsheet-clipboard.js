// The spreadsheet's copy, cut and paste on this runtime, for every window that shows the spreadsheet
// editor: a document's own window, and the window of a chart's data (public/edit/boot.js).
// The spreadsheet's copy, cut and paste with the key chords, the context menu and the toolbar. The
// engine copies and pastes with document.execCommand("copy"/"paste"), which the page cannot perform
// here: a copy filled only the engine's own buffer and put nothing on the system clipboard, and a
// paste answered false — so the context menu and the toolbar showed upstream's warning dialog instead
// of pasting — and landed what that buffer held, never what another program had copied. The engine's
// asc_Copy, asc_Cut and asc_Paste are taken over (the chords arrive here first; the menu and the
// toolbar call them by name) and answered from the page:
//   - a copy or a cut is the engine's own. Its buffer is what a paste inside this sheet lands — the
//     cells as they are, formulas with their references moved, and a cut moves its cells, the formulas
//     that named them following — and what was copied goes on the system clipboard as well, which the
//     engine's own attempt leaves empty here.
//   - a paste of what was copied or cut here goes the engine's way; anything else on the system
//     clipboard is handed to the engine as one of its own pastes (asc_PasteHtmlAsText), as a table of
//     values. On this runtime that paste path then trips over its own completion slot (an uncaught
//     TypeError that surfaces as the "使用文档时出错" dialog), so the call is guarded and the slot is
//     cleared after it.
//   - Escape ends a copy or a cut the engine's way and empties the system clipboard with it: a paste
//     that follows lands what was last copied here, as a copy.
// The cell editor keeps the engine's own handling (the chords there act on the text being typed).
export function fixSpreadsheetClipboard() {
  const api = window.Asc && window.Asc.editor
  const engine = window.AscCommon && window.AscCommon.IG
  if (!api || !engine || api.__clipboardBridged || typeof api.asc_PasteHtmlAsText !== 'function') return
  api.__clipboardBridged = true
  // The engine's own copy and cut, and its paste of its own buffer.
  const own = { copy: api.asc_Copy, cut: api.asc_Cut, paste: engine.v7f }
  // What this sheet copied last. Escape ends the engine's copy (its marching ants go) and with it the
  // system clipboard comes back empty, although what was copied is still what a paste means: the
  // paste falls back on this.
  let lastCopied = ''
  const engineCopy = (type) => {
    const entry = engine.fja && engine.fja.find((item) => Number(item.type) === type)
    return entry ? String(entry.data) : ''
  }
  const textAsTable = (text) =>
    '<table><tbody>' +
    text
      .split(/\r\n|\r|\n/)
      .filter((row) => row !== '')
      .map((row) => '<tr>' + row.split('\t').map((cell) => '<td>' + cell + '</td>').join('') + '</tr>')
      .join('') +
    '</tbody></table>'
  // Whether the keys go to a field of the page (a dialog's, the name box's, the find panel's) rather
  // than to the sheet, which takes its keys through the engine's own area.
  const typedIntoPageField = () => {
    const active = document.activeElement
    return Boolean(active && active.id !== 'area_id' && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable))
  }
  // What the engine has just copied goes to the system clipboard, read a moment after the engine's
  // own attempt to put it there (which here comes to nothing without a click or a key of its own).
  const copiedToSystem = () =>
    setTimeout(() => {
      if (!engine.fja) return
      const text = engineCopy(1)
      lastCopied = text
      // An empty cell copied clears the system clipboard in its turn: what is pasted from then on is nothing.
      if (!text) {
        navigator.clipboard.writeText('').catch(() => {})
        return
      }
      const html = engineCopy(2)
      if (typeof ClipboardItem === 'function' && navigator.clipboard.write) {
        const data = { 'text/plain': new Blob([text], { type: 'text/plain' }) }
        if (html) data['text/html'] = new Blob([html], { type: 'text/html' })
        navigator.clipboard.write([new ClipboardItem(data)]).catch(() => navigator.clipboard.writeText(text).catch(() => {}))
      } else {
        navigator.clipboard.writeText(text).catch(() => {})
      }
    }, 150)

  const copy = (cut) => {
    try {
      if (cut && typeof own.cut === 'function') own.cut.call(api)
      else own.copy.call(api)
    } catch {
      // the engine could not copy; nothing is on the clipboard then
    }
    copiedToSystem()
    return true
  }
  api.Copy = api.asc_Copy = function () {
    return copy(false)
  }
  api.Cut = api.asc_Cut = function () {
    return copy(true)
  }
  api.Paste = api.asc_Paste = function () {
    navigator.clipboard
      .readText()
      .then((text) => {
        // What was copied or cut here is what is being pasted when the system clipboard holds the same
        // text — or nothing, once Escape emptied it.
        const fromHere = engineCopy(1)
        if (typeof own.paste === 'function' && (text === fromHere || (!text && lastCopied === fromHere))) {
          let landed = false
          try {
            landed = own.paste.call(engine) !== false
          } catch {
            // the engine's paste did not go through: the text is pasted instead
          }
          if (landed) return
        }
        if (!text) text = lastCopied
        if (!text) return
        try {
          api.asc_PasteHtmlAsText(textAsTable(text), text)
        } catch {
          // the cells are in; nothing else to do here
        }
        setTimeout(() => {
          try {
            if (window.AscCommonExcel && AscCommonExcel.hs && AscCommonExcel.hs.Lr) AscCommonExcel.hs.Lr.cB = null
          } catch {
            // the engine may have been replaced under us; nothing to clear then
          }
        }, 0)
      })
      .catch(() => {})
    return true
  }

  window.addEventListener(
    'keydown',
    (event) => {
      if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return
      const key = (event.key || '').toLowerCase()
      if (key !== 'c' && key !== 'v' && key !== 'x') return
      if (api.isCellEdited) return
      // A field of the page (a dialog's, the find panel's) keeps the ordinary meaning of the chords.
      if (typedIntoPageField()) return
      event.preventDefault()
      event.stopImmediatePropagation()
      if (key === 'v') api.Paste()
      else if (key === 'c') api.Copy()
      else api.Cut()
    },
    true,
  )
}
