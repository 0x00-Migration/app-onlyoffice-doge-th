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
// fetched at once, but runs only after the scripts asked for before it have run. An asking that
// fails is made again at once. One of which nothing comes is asked for again after a while, the
// first asking not being given up: whichever answer comes first is used, so an answer that is only
// slow costs nothing, and one that never comes costs that while and not a minute — this runtime now
// and then answers no request at all (seen on the Linux CI with a script of the editor's own, and
// here on a page that had just been begun again: a minute of "still loading"). Loading is given up
// only after GIVE_UP_AFTER with no answer at all, and nothing else times it out. This runs between
// RequireJS and the first require call (see the patch of the editors' pages in vendor/patches).
(function () {
  'use strict'
  const req = window.require
  if (typeof req !== 'function' || !req.s || !req.s.contexts) return
  const context = req.s.contexts._
  if (!context) return

  // How long an asking may stay unanswered before the script is asked for again; how long an asking
  // that failed is waited before it is made again, and how many of them may fail; and after how long
  // with no answer at all the loading is given up. On the Linux CI each of these scripts comes in
  // under fifty milliseconds.
  const ASK_AGAIN_AFTER = 10000
  const AGAIN_AFTER_A_FAIL = 200
  const FAILS_ALLOWED = 3
  const GIVE_UP_AFTER = 60000

  // What became of the loading, for the start script (public/edit/boot.js) to tell the user of, and for
  // the tests to see that the editor came up through this and not around it.
  const progress = { asked: 0, run: 0, retried: [], failed: null }
  window.__editorScripts = progress

  const waiting = []

  function giveUp(entry) {
    entry.givenUp = true
    progress.failed = { url: entry.url }
    window.dispatchEvent(new CustomEvent('editor-scripts-failed', { detail: progress.failed }))
  }

  // An asking failed: made again in a little while, unless the script is had by now, or it is not
  // made again at all.
  function failed(entry) {
    entry.fails++
    if (entry.text !== undefined || entry.givenUp) return
    if (entry.fails > FAILS_ALLOWED) return giveUp(entry)
    window.setTimeout(ask, AGAIN_AFTER_A_FAIL * entry.tries, entry)
  }

  function ask(entry) {
    if (entry.text !== undefined || entry.givenUp) return
    entry.tries++
    if (entry.tries > 1) progress.retried.push(entry.url)
    fetch(entry.url)
      .then((response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        return response.text()
      })
      .then(
        (text) => {
          // Another asking was answered first, and its answer is the one used.
          if (entry.text !== undefined || entry.givenUp) return
          entry.text = text
          runReady()
        },
        () => failed(entry),
      )
    // Nothing came of this asking in that while: the script is asked for again, this asking being
    // left to come if it will.
    window.setTimeout(() => {
      if (entry.text !== undefined || entry.givenUp) return
      if (Date.now() - entry.at >= GIVE_UP_AFTER) giveUp(entry)
      else ask(entry)
    }, ASK_AGAIN_AFTER)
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
    const entry = { context, name: moduleName, url, tries: 0, fails: 0, at: Date.now(), text: undefined, givenUp: false }
    waiting.push(entry)
    progress.asked++
    ask(entry)
  }

  // Loading is not given up on by RequireJS: a slow answer is still answered, and one that never
  // comes is asked for again (ASK_AGAIN_AFTER above).
  context.config.waitSeconds = 0
})()
