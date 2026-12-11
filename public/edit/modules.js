// The editor page's scripts, run in the order they are asked for.
//
// An editor page brings itself up through RequireJS: a few hundred scripts, asked for in parallel.
// Many of them use what an earlier one put on a global without naming it as a dependency — the
// components of common/main/lib/component all build on Common.UI.BaseView that way — so the page
// only comes up when the scripts run in the order they were asked for. On a busy machine (this app's
// document service is still starting while the first editor opens) the answers arrive in another
// order: a script then runs before what it needs exists, the page dies with an exception, and the
// window stays at its loading picture. RequireJS also gives up on any script that takes longer than
// its waitSeconds, and the page is dead the same way.
//
// So the asking is left to RequireJS and the delivering is ordered here: every script is still
// fetched at once, but runs only after the scripts asked for before it have run. A fetch that fails
// or hangs is made again, and nothing times the loading out. This runs between RequireJS and the
// first require call (see the patch of the editors' pages in vendor/patches).
(function () {
  'use strict'
  const req = window.require
  if (typeof req !== 'function' || !req.s || !req.s.contexts) return
  const context = req.s.contexts._
  if (!context) return

  // How long one answer may take before it is asked for again, and how often that is tried. On a
  // machine that is busy with something else an answer is slow, and it is waited for: only one that
  // never comes at all costs a minute.
  const FETCH_MS = 60000
  const TRIES = 4

  // What became of the loading, for the start script (public/edit/boot.js) to tell the user of, and for
  // the tests to see that the editor came up through this and not around it.
  const progress = { asked: 0, run: 0, retried: [], failed: null }
  window.__editorScripts = progress

  const waiting = []

  function giveUp(entry) {
    progress.failed = { url: entry.url }
    window.dispatchEvent(new CustomEvent('editor-scripts-failed', { detail: progress.failed }))
  }

  function again(entry) {
    progress.retried.push(entry.url)
    if (entry.tries >= TRIES) return giveUp(entry)
    window.setTimeout(fetchText, 200 * entry.tries, entry)
  }

  function fetchText(entry) {
    entry.tries++
    const controller = typeof AbortController === 'function' ? new AbortController() : null
    const timer = window.setTimeout(() => controller && controller.abort(), FETCH_MS)
    fetch(entry.url, controller ? { signal: controller.signal } : undefined)
      .then((response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        return response.text()
      })
      .then(
        (text) => {
          window.clearTimeout(timer)
          entry.text = text
          runReady()
        },
        () => {
          window.clearTimeout(timer)
          again(entry)
        },
      )
  }

  // A script runs as it is put into the page. With its text in the element it is this runtime's own
  // script execution, and it never waits for the network; the address is kept as its name, so that an
  // error in it names the file it came from.
  function run(entry) {
    const node = document.createElement('script')
    node.type = (entry.context.config && entry.context.config.scriptType) || 'text/javascript'
    node.charset = 'utf-8'
    node.async = true
    node.setAttribute('data-requirecontext', entry.context.contextName)
    node.setAttribute('data-requiremodule', entry.name)
    node.textContent = `${entry.text}\n//# sourceURL=${entry.url}`
    document.head.appendChild(node)
    progress.run++
    // What RequireJS does when a script element has reported that it loaded; it reports nothing for
    // a script whose text is in the element.
    entry.context.onScriptLoad({ type: 'load', currentTarget: node })
    node.remove()
  }

  function runReady() {
    while (waiting.length > 0 && waiting[0].text !== undefined) run(waiting.shift())
  }

  req.load = function (context, moduleName, url) {
    const entry = { context, name: moduleName, url, tries: 0, text: undefined }
    waiting.push(entry)
    progress.asked++
    fetchText(entry)
  }

  // Loading is not given up on by time: a slow answer is still answered, and one that never comes is
  // the fetch's own business (FETCH_MS above).
  context.config.waitSeconds = 0
})()
