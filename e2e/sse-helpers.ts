// Shared drivers for the spreadsheet editor's regression tests (kept apart from helpers.ts so the
// long-standing shared file stays untouched).

// Enabled controls an overflow ancestor clips and cannot bring fully into view by scrolling. A
// horizontal clip that the toolbar's sideways scroll can reach is fine; a vertical one never is.
export async function clippedToolbarControls(editor: any): Promise<unknown[]> {
  return editor.evaluate(`(() => {
    const visible = (e) => { for (let n = e; n && n !== document.body; n = n.parentElement) { const s = getComputedStyle(n); if (s.display === 'none' || s.visibility === 'hidden' || s.opacity === '0') return false } return true }
    const out = []
    for (const e of document.querySelectorAll('#toolbar button')) {
      if (e.disabled || e.matches('[aria-disabled="true"], .disabled')) continue
      if (!visible(e)) continue
      const r = e.getBoundingClientRect()
      if (!(r.width > 1 && r.height > 1)) continue
      for (let n = e.parentElement; n && n !== document.body; n = n.parentElement) {
        const s = getComputedStyle(n)
        if (s.overflow === 'visible' && s.overflowX === 'visible' && s.overflowY === 'visible') continue
        const c = n.getBoundingClientRect()
        if (r.left < c.left - 0.5 || r.right > c.right + 0.5) {
          const reachable = n.scrollWidth > n.clientWidth && r.right - c.right <= n.scrollWidth - n.clientWidth + 0.5
          if (!reachable) {
            out.push({ what: e.tagName + '.' + String(e.className).slice(0, 40), id: e.id || null, text: (e.textContent || '').trim().slice(0, 16),
              rect: [r.x, r.y, r.width, r.height].map(Math.round), clipper: String(n.className).slice(0, 30) })
            break
          }
        }
        if (r.top < c.top - 0.5 || r.bottom > c.bottom + 0.5) {
          out.push({ what: e.tagName + '.' + String(e.className).slice(0, 40), id: e.id || null, text: (e.textContent || '').trim().slice(0, 16),
            rect: [r.x, r.y, r.width, r.height].map(Math.round), clipper: String(n.className).slice(0, 30) })
          break
        }
      }
    }
    return out
  })()`)
}
