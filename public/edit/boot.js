// Start script of an editor window.
//
// In a stock ONLYOFFICE Docs installation every editor lives in an iframe that the integration script
// (DocsAPI) creates, and DocsAPI hands the editor its configuration by posting messages into that frame.
// On this runtime frames cannot reach each other's documents, so the editor page is the window's own
// page and this script plays DocsAPI's part in the same window: when the editor announces itself it is
// given the document to open, and the editor's messages are answered.
import { window as self } from 'acde:window'
import { registerActions } from '../actions.js'
import { askForSystemLanguage, editorUrl } from '../editor-url.js'
import { documentOf, exportFile, onLaterRequests, openDocumentWindow, saveToComputer, withExtension } from '../documents.js'
import { fixSpreadsheetClipboard } from './spreadsheet-clipboard.js'

const params = new URLSearchParams(location.search)
const documentId = params.get('doc')
// A window that edits the data of a chart is opened for "chart:<id>": not a document of the store. The
// window of a document or presentation that owns the chart opens it (chartDataInOwnWindow below).
const chartId = /^chart:([0-9a-f-]{36})$/.exec(documentId || '')?.[1] || ''
// In a session with one window only the editor was shown in place of the document list: Back leads there.
const backToList = params.get('back') === '1'
// The language the editor is shown in (editor-url.js): Chinese on a system in Chinese, English on any
// other. What this script says to the user is in it too.
const LANG = params.get('lang') || navigator.language || 'en'
const t = (zh, en) => (/^zh/i.test(LANG) ? zh : en)
const CHART_TITLE = t('图表数据', 'Chart data')

let editorConfig = null
let docPayload = null
let editorReady = false
let documentOpened = false
let documentReady = false
let openRetryTimer = null
let openRetryCount = 0
let modified = false
// A save can already be in flight when the editor clears `modified`. Keep this until this window's
// explicit save-for-close has completed; another coeditor's save report does not prove this window safe.
let dirty = false
// What the backend knows this window by as one having the document open (sessions.ts).
let holder = null
// What is done once everything typed is in the document's file (close the window, go back to the list).
let afterSave = null
let saveRequestWatchStarted = false
let toolbarWatchStarted = false
// The zoom of the presentation editor in percent, as it tells of it (watchSlides).
let zoomPercent = 100

// What happened on the way to the document, newest last. It is kept for a window that does not get
// there: the tests read it when an editor does not become ready.
const timeline = []
window.__bootTimeline = timeline
function note(what) {
  if (timeline.length >= 160) timeline.shift()
  timeline.push(`${Math.round(performance.now())} ${what}`)
}
window.addEventListener('error', (event) => note(`page error ${String(event.message || '').slice(0, 160)}`))
window.addEventListener('unhandledrejection', (event) => {
  const reason = event.reason
  note(`unhandled rejection ${String((reason && reason.message) || reason || '').slice(0, 160)}`)
})

// The editor's own requests while it opens (its fonts above all), and what is done about one that does not
// come back. On a loaded Linux machine an opening now and then stayed at its loading picture for good
// after it took the document, and the stories of those openings show two kinds. In one, the request was
// done — its end had reached the request object — and the editor was not told of it: the editor waits to
// be told by a handler it sets as a property of the request, and that had not run. In the other, the
// request was not answered at all: fifteen fonts were asked at once, fourteen came back in twenty
// milliseconds, and the fifteenth never did. So, until the document is ready:
//  - each way the editor has of being told of a request is wrapped here, once, and kept by this script
//    (and every request has a listener of this script's own on its events). With that the first kind was
//    not seen again on the Linux CI; why that is lies inside the runtime and is not known. A listener
//    alone did not prevent it: with one and no wrapper it was seen four times in four groups.
//  - four times a second the requests still out are looked at. One that is done without the editor
//    having been told is told of by this script. One that is not answered for four seconds is asked
//    again, on the same request object (so what the editor set on it stands), twice at most, and for
//    reading only.
// What the runtime may still deliver of an end that this script has told of is not passed on twice.
{
  const open = XMLHttpRequest.prototype.open
  const send = XMLHttpRequest.prototype.send
  const setHeader = XMLHttpRequest.prototype.setRequestHeader
  const setMime = XMLHttpRequest.prototype.overrideMimeType
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.bootSpec = { method: String(method).toUpperCase(), url: String(url), rest, headers: [], mime: undefined }
    return open.call(this, method, url, ...rest)
  }
  XMLHttpRequest.prototype.setRequestHeader = function (name, value) {
    if (this.bootSpec) this.bootSpec.headers.push([name, value])
    return setHeader.call(this, name, value)
  }
  if (typeof setMime === 'function') {
    XMLHttpRequest.prototype.overrideMimeType = function (type) {
      if (this.bootSpec) this.bootSpec.mime = type
      return setMime.call(this, type)
    }
  }
  XMLHttpRequest.prototype.send = function (...args) {
    if (this.bootSpec && this.bootSpec.url) watchRequest(this, this.bootSpec, args[0])
    return send.apply(this, args)
  }
}

// What the editor asked for while the document opens, newest last, with how each request stands: looked
// at while the document opens (below) and read when an opening is given up on (watchTheOpening).
const requests = []
// The requests not ended yet, at any time, kept by this script: with each its wrappers, and so what the
// editor set on it (said above). A record holds its request, and with it the answer, so it is let go of
// as soon as the request has ended.
const active = new Set()

// How long a request of an opening may be out without an answer before it is asked again, and how often
// that is done; how often the requests still out are looked at.
const ASK_AGAIN_AFTER = 4000
const ASK_AGAIN_TIMES = 2
const LOOK_EVERY = 400

function watchRequest(request, spec, body) {
  const url = spec.url
  // The editor's hundred-odd page templates are not noted: many, quick, and all alike.
  const noted = !documentReady && !/\.template$/.test(url)
  const name = url.replace(/^https?:\/\/[^/]+/, '').slice(-48)
  // A request object can be used for more than one request: what belongs to each is kept apart.
  const turn = (request.bootTurn = (request.bootTurn || 0) + 1)
  const mine = () => request.bootTurn === turn
  const record = {
    request, spec, body, name, turn, noted, at: performance.now(), asks: request.bootAsks || 1,
    over: false, failed: false, state: 0, status: 0, by: '', told: '', ways: null, heard: null, handed: null,
  }
  active.add(record)
  const heard = (record.heard = {})
  const handed = (record.handed = {})
  const ways = (record.ways = {})
  // Kept only while the document opens: a record holds its request, and with it the answer.
  if (!documentReady) requests.push(record)
  if (noted) note(`asked ${name}`)
  // A listener of this script's own, next to the editor's handler (said above). It was there in every
  // Linux run that showed no stall of the first kind, so it stays.
  request.addEventListener('load', () => {})
  for (const type of ['error', 'abort', 'timeout']) {
    request.addEventListener(type, () => {
      if (mine() && !record.over) {
        record.failed = true
        record.over = true
        active.delete(record)
      }
    })
  }
  for (const way of ['onload', 'onreadystatechange']) {
    const handler = request[way]
    if (typeof handler !== 'function') continue
    ways[way] = function (event) {
      // Only the end of it counts: earlier states of a request carry no answer.
      if (mine() && (way === 'onload' || this.readyState === 4)) {
        // Told already, by this script: what the runtime still delivers of that end is not the editor's twice.
        if (handed[way]) return
        heard[way] = true
      }
      return handler.call(this, event)
    }
    request[way] = ways[way]
  }
  record.by = Object.keys(ways).join('+')
  request.addEventListener('loadend', () => {
    if (mine()) settle(record)
  })
}

// The ways of being told that the editor set on a request and has not heard by; one set after this
// script sent the request is not this script's to call.
function unheardOf(record) {
  const { request, ways, heard } = record
  return Object.keys(ways).filter((way) => !heard[way] && request[way] === ways[way])
}

// The end of a request as its request object has it: noted, and passed on to the editor if it was not.
function settle(record) {
  const { request, noted, name } = record
  record.over = true
  active.delete(record)
  record.state = 4
  record.status = request.status
  record.told = Object.keys(record.ways)
    .filter((way) => record.heard[way])
    .join('+')
  if (noted) {
    note(`${request.status === 200 ? 'had' : `failed ${request.status}`} ${name} after ${Math.round(performance.now() - record.at)} ms`)
  }
  if (request.status === 200 && unheardOf(record).length) tellOfTheEnd(record)
}

// The end of a request that reached the request object without being passed on to the editor.
function tellOfTheEnd(record) {
  const { request } = record
  note(`the end of ${record.name} came to its request, but the editor was not told of it: it is told now`)
  for (const way of unheardOf(record)) {
    request[way](typeof ProgressEvent === 'function' ? new ProgressEvent(way === 'onload' ? 'load' : 'readystatechange') : { type: 'readystatechange' })
    // From now on a telling of the same end that the runtime still delivers is not passed on twice.
    record.handed[way] = true
  }
}

// A request of the opening that may be asked again: reading only, one the editor waits to be told of by
// onload, and not more often than said above.
function mayAskAgain(record) {
  const { spec, ways } = record
  return spec.method === 'GET' && Boolean(ways.onload) && !ways.onreadystatechange && record.asks <= ASK_AGAIN_TIMES
}

function askAgain(record) {
  const { request, spec } = record
  note(`no answer to ${record.name} for ${Math.round((performance.now() - record.at) / 1000)} seconds: it is asked again`)
  record.over = true
  active.delete(record)
  request.bootAsks = record.asks + 1
  // The way the editor asks, on the same request object, so that what it set on it stands (its ways of
  // being told, the kind of answer it expects); what it asked of the request is asked again.
  XMLHttpRequest.prototype.open.call(request, spec.method, spec.url, ...spec.rest)
  for (const [header, value] of spec.headers) XMLHttpRequest.prototype.setRequestHeader.call(request, header, value)
  if (spec.mime !== undefined) XMLHttpRequest.prototype.overrideMimeType.call(request, spec.mime)
  XMLHttpRequest.prototype.send.call(request, record.body)
}

// The requests still out, looked at until the document is ready. A look that comes long after the one
// before it (the page was busy) says nothing about a request: the next one does.
let lookedAt = 0
const look = setInterval(() => {
  if (documentReady) {
    clearInterval(look)
    requests.length = 0
    return
  }
  countTheFontEngine()
  const now = performance.now()
  const late = now - lookedAt > 1000
  lookedAt = now
  if (late) return
  for (const record of requests) {
    const request = record.request
    if (record.over || request.bootTurn !== record.turn) continue
    if (record.failed) {
      record.over = true
      continue
    }
    record.state = request.readyState
    // Done without its end having been passed on (the loadend listener did that where it ran).
    if (record.state === 4) settle(record)
    else if (now - record.at >= ASK_AGAIN_AFTER && mayAskAgain(record)) askAgain(record)
  }
}, LOOK_EVERY)

// The engine's programs: files of WebAssembly that the editor takes with fetch, and what is done about
// one that does not come. The font engine's (fonts.wasm, three and a half megabytes) is taken as the
// editor is made, and the editor does not open the document before that engine is running. It waits for
// it without an end and asks for it once: a taking that fails, or that never comes to its end, is an
// opening that stays at its loading picture for good. This runtime has no compiling of a file while it
// comes (WebAssembly.instantiateStreaming is not in it), so the editor takes such a file whole and has
// it compiled from the whole; that is done here, in the editor's place and just as it does it.
// Of the stalls seen on the Linux CI one kind was not understood: the document came within
// milliseconds, and nothing followed, with nothing more asked for. A window in which the taking of this
// file stands still looks just so (made so on macOS: the answer never comes, or it begins and does not
// end), and the stories of those openings did not say whether it was this, for a taking of this kind
// was not in them. It is now.
// So, until the document is ready, a fetch for one of those files is kept by this script: one that is
// not answered for ASK_AGAIN_AFTER, or of which no part comes for as long, or that fails, is asked
// again, twice at most; the editor is given an answer with the file whole in it.

// Whether a fetch is for one of the engine's programs.
function isProgram(url) {
  return typeof url === 'string' && /\.wasm(?:[?#].*)?$/i.test(url)
}

function programName(url) {
  return url.slice(url.lastIndexOf('/') + 1).replace(/[?#].*$/, '')
}

const nativeFetch = window.fetch
{
  if (typeof nativeFetch === 'function') {
    const kept = function (input, init) {
      // Only a file asked for by its address, without a way of its own to be let go of, is kept.
      if (documentReady || typeof input !== 'string' || !isProgram(input) || !init || init.signal) return nativeFetch.apply(this, arguments)
      return takeTheProgram(this, input, init)
    }
    try {
      window.fetch = kept
    } catch {
      // Programs are taken as they always were, without this script's keeping.
    }
  }
}

// A program taken whole and given to the editor as an answer with the file in it. A look that comes
// long after the one before it (the page was busy) says nothing about the taking: the next one does.
function takeTheProgram(context, url, init) {
  const name = programName(url)
  return new Promise((resolve, reject) => {
    let asks = 0
    const ask = () => {
      asks++
      const control = new AbortController()
      const began = performance.now()
      // Whether the answer began, how much of the file came and when the last of it did: an asking is
      // let go of when nothing has come for ASK_AGAIN_AFTER.
      let answered = false
      let came = 0
      let progressAt = began
      let looked = began
      note(asks === 1 ? `asked for the program ${name}` : `the program ${name} is asked again`)
      const watch = setInterval(() => {
        const now = performance.now()
        const late = now - looked > 1000
        looked = now
        if (!late && now - progressAt >= ASK_AGAIN_AFTER) control.abort()
      }, LOOK_EVERY)
      // Said when this asking is let go of, whatever becomes of what it waits for.
      const letGo = new Promise((resolve, reject) => control.signal.addEventListener('abort', () => reject(new Error('AbortError')), { once: true }))
      const untilLetGo = (waiting) => Promise.race([waiting, letGo])
      const take = async () => {
        const response = await untilLetGo(nativeFetch.call(context, url, Object.assign({}, init, { signal: control.signal })))
        answered = true
        if (!response.ok) throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status })
        const parts = []
        if (response.body) {
          const reader = response.body.getReader()
          for (; ;) {
            const { done, value } = await untilLetGo(reader.read())
            if (done) break
            parts.push(value)
            came += value.length
            progressAt = performance.now()
          }
        } else {
          parts.push(new Uint8Array(await untilLetGo(response.arrayBuffer())))
          came = parts[0].length
        }
        const file = new Uint8Array(came)
        let at = 0
        for (const part of parts) {
          file.set(part, at)
          at += part.length
        }
        return new Response(file, { status: 200, statusText: 'OK', headers: response.headers })
      }
      take().then((answer) => {
        clearInterval(watch)
        note(`the program ${name} is taken whole, ${came} bytes, ${Math.round(performance.now() - began)} ms after it was asked for`)
        resolve(answer)
      }, (error) => {
        clearInterval(watch)
        const told = String((error && error.message) || error).slice(0, 80)
        if (asks > ASK_AGAIN_TIMES) {
          note(`the program ${name} is not taken in ${asks} askings (${told}): the editor is told that it failed`)
          reject(error)
          return
        }
        const stood = error && error.status ? `the program ${name} answered ${error.status}`
          : came > 0 ? `the program ${name} stopped coming after ${came} of its bytes`
            : answered ? `the program ${name} answered, and none of it came for ${ASK_AGAIN_AFTER / 1000} seconds`
              : control.signal.aborted ? `no answer to the program ${name} for ${ASK_AGAIN_AFTER / 1000} seconds`
                : `the program ${name} failed`
        note(`${stood} (${told}): it is asked again`)
        ask()
      })
    }
    ask()
  })
}

// The scripts the editor loads by itself — the whole of its engine once more (sdk-all.js, nine and a
// half megabytes: the largest thing a window takes), the font engine's, the chart styles', the packing
// engine's — and how the editor is told that one has come. It sets a handler as the onload property of
// the script, as it does with its requests, and the document is not opened before the editor is told
// that the first of them has come: that is one of the four things it waits for once the document is
// taken. The way of its not being told of the end of a request was seen on the Linux CI, and has not
// been seen since each such way was wrapped and kept here; a window that took its document and then did
// nothing for good was seen there again with the engine's program guarded (the opening begun again, once
// after 45 seconds, as the last resort does), so this is done for these scripts as it is for requests.
// A handler set on a script is wrapped once, the wrapper being what the runtime is given, and kept by
// this script; a listener of this script's own is on the script's load; a load that reaches the script
// without the editor's handler having run is passed on to the editor. What was asked for of such
// scripts, and how each came, is in the story of the window.
// Of the openings seen on the Linux CI in which the document came and nothing followed for good, the
// whole stories (three) have the program taken and the document in, and say nothing of these scripts: it
// is not known whether one of them did not come, or came and the editor was not told of it. Both are
// provided for. The scripts asked for while the document opens are kept here, and an opening in which
// one is out for SCRIPT_COMES_WITHIN is begun again sooner (watchTheOpening).

// The scripts whose handler the editor set, by the element: with it the editor's handler, the wrapper the
// runtime has, this script's listener, and whether the editor was told.
const scriptHandlers = new WeakMap()
// What is kept of each script the editor asked for while the document opens, newest last: looked at by
// watchTheOpening for one that does not come. It holds the handler, so only while the document opens.
const scriptsAsked = []

// The editor's script that has been out longest without coming, with its name and for how long; null
// when every one asked for has come.
function scriptNotCome() {
  const now = performance.now()
  let out = null
  for (const kept of scriptsAsked) {
    if (kept.came) continue
    const forTime = now - kept.at
    if (!out || forTime > out.forTime) out = { name: kept.name, forTime }
  }
  return out
}

{
  const prototype = window.HTMLScriptElement && window.HTMLScriptElement.prototype
  // The way a script's onload has on its own chain, which a script without a kept handler keeps.
  let way = prototype ? Object.getOwnPropertyDescriptor(prototype, 'onload') : null
  for (let object = prototype; object && !way; object = Object.getPrototypeOf(object)) way = Object.getOwnPropertyDescriptor(object, 'onload')
  if (prototype && way && typeof way.get === 'function' && typeof way.set === 'function') {
    try {
      Object.defineProperty(prototype, 'onload', {
        configurable: true,
        get() {
          const kept = scriptHandlers.get(this)
          return kept ? kept.told : way.get.call(this)
        },
        set(handler) {
          const before = scriptHandlers.get(this)
          if (before) {
            this.removeEventListener('load', before.mine)
            scriptHandlers.delete(this)
          }
          if (typeof handler !== 'function') {
            way.set.call(this, handler)
            return
          }
          const script = this
          const src = String(script.src || '')
          const name = src.slice(src.lastIndexOf('/') + 1).replace(/[?#].*$/, '')
          const asked = performance.now()
          // Kept only while the document opens: it says so in the story then.
          const noted = !documentReady
          // Said once of a script that came: whether the editor was told of it before this script did it.
          const kept = { told: null, mine: null, came: false, name, at: asked }
          kept.told = function (event) {
            if (kept.came) return
            kept.came = true
            if (noted) note(`had the editor's script ${name} after ${Math.round(performance.now() - asked)} ms: the editor was told of it`)
            return handler.call(this, event)
          }
          kept.mine = (event) => {
            if (kept.came) return
            kept.came = true
            if (noted) note(`had the editor's script ${name} after ${Math.round(performance.now() - asked)} ms, but the editor was not told of it: it is told now`)
            return handler.call(script, event)
          }
          // The runtime has the wrapper first, so that its telling of the load comes before this script's
          // look at whether it did.
          scriptHandlers.set(script, kept)
          way.set.call(this, kept.told)
          script.addEventListener('load', kept.mine)
          if (noted) {
            scriptsAsked.push(kept)
            note(`the editor asked for its script ${name}`)
          }
        },
      })
    } catch {
      // Scripts are loaded as they always were, without this script's keeping.
    }
  }
}

// The font engine says of itself, by a count, when each part of it has run: the script first, then the
// program. The document is not opened before the engine is running, and it is one of the things the
// editor waits for once the document is taken, so it is said in the story of the window too: an opening
// that came to nothing will say whether this was what it waited for.
let fontEngineCounted = false
function countTheFontEngine() {
  const fonts = window.AscFonts
  if (fontEngineCounted || !fonts || typeof fonts.onLoadModule !== 'function') return
  fontEngineCounted = true
  const onLoadModule = fonts.onLoadModule
  let ran = 0
  try {
    fonts.onLoadModule = function (...args) {
      const result = onLoadModule.apply(this, args)
      ran++
      if (!documentReady) note(ran === 1 ? 'the font engine\'s script has run' : ran === 2 ? 'the font engine is running' : `a ${ran}th part of the font engine has run`)
      return result
    }
  } catch {
    // The engine says of itself when it runs; only the story is without it then.
  }
}

// A save the user asks for (the Save button, Ctrl+S), and what this script does so that the file is
// written every time. The editor sends what is typed to the document service first, and asks it to
// write the file only once the service has taken the changes. Two things of the editor's own came
// between that and the file:
//  - it sends what is typed to the service by itself two seconds after the last keystroke (that is
//    upstream's autosave, set by the editors' app code), and a file is not written for it. A save asked
//    for while that is under way is not started at all: the editor's save says it started nothing, goes
//    on waiting for the service, and reports the document as not modified — while the file is without
//    the last of what was typed. It was seen on the Linux CI (a save in a presentation, asked for three
//    milliseconds after the editor's own sending began) and on macOS.
//  - the service stamps each taking of changes with the time in whole seconds, and the editor asks for
//    the file to be written only when that stamp is later than the one of the last writing. Two saves
//    with typing between them, in one second: the second takes the changes and writes nothing.
// So: a save the editor did not start, with changes still to send, is asked for again as soon as the
// editor has sent them. And a save after which the service does not say that it wrote the file within
// SAVE_WRITTEN_WITHIN is completed by the backend's own save — the one closing a window goes by, which
// has every editor hand in what it holds and has the service write the file from what it has.
// What is said of a save is kept in the story of the window.

// The editor's connection to the document service: a WebSocket made by the editor's own client. It is
// only listened to here: for what is said of a save, and, while the document opens, for every message
// both ways, in the story of the window. An opening was seen on the Linux CI to take its document and
// then to do nothing for good, twice in one window, and what the editor was waiting for was not in the
// story: it asked for nothing more.
{
  const Native = window.WebSocket
  if (typeof Native === 'function') {
    const made = function (url, protocols) {
      const socket = protocols === undefined ? new Native(url) : new Native(url, protocols)
      listenToTheService(socket)
      return socket
    }
    made.prototype = Native.prototype
    for (const name of ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED']) made[name] = Native[name]
    try {
      window.WebSocket = made
    } catch {
      // The connection is made without this script's listening, as it always was.
    }
  }
}

// The kind of a message said over the connection (what its "type" says), '' where it says none.
function messageKind(data) {
  if (typeof data !== 'string') return ''
  const found = /"type":"([A-Za-z]+)"/.exec(data)
  return found ? found[1] : ''
}

// Whether a message of a kind belongs in the story once the document is open: those of a save do.
function toldOfTheKind(kind) {
  return /save/i.test(kind)
}

function listenToTheService(socket) {
  // What the editor asks the service is passed on as it is, and noted.
  const send = socket.send
  socket.send = function (data) {
    const kind = messageKind(data)
    if (kind && (!documentReady || toldOfTheKind(kind))) saidOfConnection(`asked the document service ${kind}`)
    return send.call(this, data)
  }
  socket.addEventListener('message', (event) => heardFromTheService(event.data))
}

// A message of the service as Socket.IO carries it: an array whose first item is the name of the event
// and whose second is what it says.
function serviceMessage(data, kind) {
  if (typeof data !== 'string' || data.indexOf(`"type":"${kind}"`) < 0) return null
  const start = data.indexOf('[')
  if (start < 0) return null
  try {
    const packet = JSON.parse(data.slice(start))
    return Array.isArray(packet) && packet[1] && typeof packet[1] === 'object' ? packet[1] : null
  } catch {
    return null
  }
}

// When the document service last said that it wrote the file (its "forceSave" after the writing).
let fileWrittenAt = -1

function saidOfConnection(line) {
  console.log(`[boot] ${line}`)
  note(line)
}

function heardFromTheService(data) {
  const kind = messageKind(data)
  if (!kind || (documentReady && !toldOfTheKind(kind))) return
  saidOfConnection(`the document service said ${kind}`)
  if (kind !== 'forceSave') return
  const message = serviceMessage(data, kind)
  if (message && message.success === true) fileWrittenAt = performance.now()
}

// How long after a save was asked for the file may be written by the editor's own save; then the
// backend's is asked for. A slow writing (a big document, a loaded machine) is no harm then: the backend
// waits for the writing that is under way.
const SAVE_WRITTEN_WITHIN = 4000
// When the user last asked to save; 0 when none is waiting for its file.
let saveAskedAt = 0
// The editor did not start the save asked for: it was sending what was typed. It is asked for again
// once the editor has sent it.
let saveAskedAgain = false
let saveWatch = null
// Whether a save is being asked for by this script (saveNow, and the asking again above): those are
// looked after by what asked for them.
let saveAskedByScript = false

function watchUserSaves() {
  // The editor of a chart's data has no file.
  if (chartId) return
  const api = window.Asc && window.Asc.editor
  if (!api || api.__userSavesWatched || typeof api.asc_Save !== 'function') return
  api.__userSavesWatched = true
  const save = api.asc_Save
  // The editor's save is one function with two names: "asc_Save", by which the editors' app code asks
  // for it (the Save button, the File menu), and the editor's own name, by which Ctrl+S is answered (the
  // editor's own doing) and by which it sends what is typed by itself — that is a save with true for its
  // first argument. Both are wrapped, and a save with true is left alone.
  const watched = function (...args) {
    if (saveAskedByScript || args[0]) return save.apply(this, args)
    saveAskedAt = performance.now()
    note('save asked for by the user')
    // Said by the editor's save: whether it started to send what is typed.
    const started = save.apply(this, args)
    const toSend = typeof this.isDocumentModified === 'function' && this.isDocumentModified()
    saveAskedAgain = !started && toSend
    if (saveAskedAgain) note('the editor was sending what was typed, so it did not start this save: it is asked for again')
    if (started || saveAskedAgain) watchTheSave(api, save)
    return started
  }
  for (let object = api; object && object !== Object.prototype; object = Object.getPrototypeOf(object)) {
    for (const name of Object.getOwnPropertyNames(object)) {
      const own = Object.getOwnPropertyDescriptor(object, name)
      if (!own || own.value !== save) continue
      try {
        object[name] = watched
      } catch {
        // This name keeps the editor's own function: the other name is asked for too.
      }
    }
  }
}

function watchTheSave(api, save) {
  if (saveWatch) return
  saveWatch = setInterval(() => lookAfterTheSave(api, save), 100)
}

// While the backend is writing the file for a save, that is waited for and not asked for twice.
let saveByBackend = false

async function lookAfterTheSave(api, save) {
  if (saveByBackend) return
  const awaited = saveAskedAt
  if (fileWrittenAt >= awaited) {
    note(`the file was written ${Math.round((performance.now() - saveAskedAt) / 100) / 10} seconds after the save was asked for`)
    return stopWatchingTheSave()
  }
  const toSend = typeof api.isDocumentModified === 'function' && api.isDocumentModified()
  if (saveAskedAgain && !toSend) {
    saveAskedAgain = false
    note('the editor has sent what was typed: the save is asked for again now')
    try {
      save.call(api)
    } catch (error) {
      note(`asking for the save again failed: ${String(error).slice(0, 120)}`)
    }
    return
  }
  // The editor is still sending what was typed: what was asked for is asked for again when it has, and
  // the file with it — unless that takes longer than any sending should.
  if (saveAskedAgain && performance.now() - awaited < 60000) return
  if (performance.now() - awaited < SAVE_WRITTEN_WITHIN) return
  note(`${Math.round((performance.now() - saveAskedAt) / 1000)} seconds after the save was asked for the file is not written: the backend is asked to write it`)
  saveByBackend = true
  try {
    const response = await fetch(`/api/documents/${encodeURIComponent(documentId)}/save`, { method: 'POST' })
    const body = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`)
    note('the backend had the file written')
    // A save asked for meanwhile is waited for by its own: it may hold more than this writing wrote.
    if (saveAskedAt === awaited) {
      fileWrittenAt = performance.now()
      stopWatchingTheSave()
    }
  } catch (error) {
    note(`the backend could not write the file: ${String(error).slice(0, 120)}`)
    say(errorText(t('保存失败', 'Saving failed'), error))
    if (saveAskedAt === awaited) stopWatchingTheSave()
  } finally {
    saveByBackend = false
  }
}

function stopWatchingTheSave() {
  clearInterval(saveWatch)
  saveWatch = null
  saveAskedAt = 0
  saveAskedAgain = false
}

// The document is given back before the window goes on from it: the backend forgets this window, and the
// session of the document ends with its last window — the next window to open the document waits for the
// document's final save instead of joining the session that is ending, which the editor would refuse.
// A window the backend never hears of again is waited for by every later save of the document, which then
// fails although everything was saved. So where the window is still there, the request is heard before the
// window goes (go). A beacon is no way to send it: on this runtime it delivers nothing.
function releaseDocument(settled = false) {
  if (openRetryTimer) clearTimeout(openRetryTimer)
  const token = holder
  holder = null
  if (!documentId || !token) return Promise.resolve()
  const url = `/api/documents/${encodeURIComponent(documentId)}/leave?holder=${encodeURIComponent(token)}&settled=${settled ? '1' : '0'}`
  // The page may be going away as this is sent: the request is kept alive to outlive it.
  return fetch(url, { method: 'POST', keepalive: true }).catch(() => {})
}

function go(after) {
  return () => {
    // This path has either saved the exact generation or had nothing to save. An export already queued
    // behind that save may finish with this window gone; a crash or reload does not get this assurance.
    // A backend that does not answer is not kept waiting for.
    Promise.race([releaseDocument(true), new Promise((resolve) => setTimeout(resolve, 3000))]).then(after, after)
  }
}

window.addEventListener('pagehide', () => releaseDocument(false))

const message = document.createElement('p')
message.id = 'editor-window-message'
message.setAttribute('role', 'status')
message.hidden = true
message.style.cssText =
  'position:fixed;top:8px;left:50%;transform:translateX(-50%);z-index:100000;padding:10px 18px;border-radius:8px;' +
  'background:#c0392b;color:#fff;font:14px/1.5 system-ui,sans-serif;max-width:80vw'
document.body.append(message)

// What this script has to say is shown at the top of the window, in red when something went wrong.
function say(text, kind = 'error') {
  message.textContent = text
  message.hidden = !text
  message.style.background = kind === 'info' ? 'rgba(44, 62, 80, 0.94)' : '#c0392b'
}

// What went wrong, in words of this app, followed by what was caught when that says anything.
function errorText(what, caught) {
  const detail = caught instanceof Error ? caught.message : typeof caught === 'string' ? caught : ''
  if (!detail || detail === what) return what
  return /^zh/i.test(LANG) ? `${what}：${detail}` : `${what}: ${detail}`
}

function tellEditor(command, data) {
  // The editor's gateway takes the data of each command by name ("init" carries the configuration as
  // `config`, "openDocument" the document as `doc`), and only accepts messages from its own origin.
  window.postMessage(JSON.stringify({ command, data }), location.origin)
}

// Whether the editor has taken the document it was asked for (noteWhenTheEditorTakesTheDocument).
let documentTaken = false

// Each editor's own code tells its engine what the document is (asc_setDocInfo) as it takes the open
// command. The engine's classes are told of it here, whichever their names are in the three editors.
function noteWhenTheEditorTakesTheDocument() {
  for (const value of Object.values(window.Asc || {})) {
    const proto = typeof value === 'function' ? value.prototype : null
    const set = proto && proto.asc_setDocInfo
    if (typeof set !== 'function' || set.noted) continue
    const noted = function (...args) {
      documentTaken = true
      note('the editor took the document')
      return set.apply(this, args)
    }
    noted.noted = true
    proto.asc_setDocInfo = noted
  }
}

// The document is given to the editor once the editor has announced itself and the document is at hand.
function openInEditor() {
  if (!editorReady || !editorConfig || documentOpened) return
  documentOpened = true
  noteWhenTheEditorTakesTheDocument()
  tellEditor('init', { config: editorConfig })
  tellEditor('openDocument', { doc: docPayload })
  note('asked the editor to open the document')
  watchTheOpening()
  scheduleOpenRetry()
}

// An opening that does not end. An editor now and then stays at its loading picture for good after it
// took the document — seen on a loaded Linux machine with a spreadsheet and with a presentation, with
// nothing more coming from the page or from the backend. A message the runtime drops under load is the
// likeliest reason (it drops a window's open request the same way); it has not been caught in the act,
// which is what the timeline above is for. Nothing is typed before the document is there, so the opening
// is started once more from the beginning: the document is asked for afresh from a page that has nothing
// out. Once only, and never for an editor that is in use (the word of its being ready can be lost like
// any other message) or for one that has said why it stopped. The page that comes back knows of it by its
// address (the storage of a session does not outlast a reload on this runtime).
const OPENING_TOO_LONG = 45000
// How long a script of the editor's may be out without coming before the opening is begun again. This
// is the way of an opening that does not end on the Linux CI: the story of one of them, read whole,
// has the editor ask for the whole of its engine (sdk-all.js, nine and a half megabytes) as soon as it
// is up, the other three scripts come within four hundred milliseconds, the font engine run and the
// document be taken — and sixteen seconds later nothing of sdk-all.js has come. Begun again, the
// window opens. Asked for, it has come in under two seconds in each opening whose story is in the logs
// of the Linux CI (eighteen, in three runs), so this is not waited for longer. A machine slow enough to
// take longer than this is begun again once, and then left alone for as long as it takes.
const SCRIPT_COMES_WITHIN = 10000
// On a page that is itself the beginning again of an opening nothing is begun again: the user is told
// to close the window and open the document again (nothing was typed, nothing is lost). A script is
// waited for this long there — three times what began the opening again — so that a slow machine is
// not told of a document that then opens; when a document opens, the window's message goes as it
// does whenever one does (onDocumentReady).
const SAID_AFTER = 30000
const RESTARTED = 'onlyoffice:opening-started-again'
function openingTookTooLongText() {
  return t('文档打开超时，请关闭窗口后重新打开。', 'The document took too long to open. Close this window and open it again.')
}
function watchTheOpening() {
  const begunAgain = params.get('again') === '1'
  const since = Date.now()
  const watch = setInterval(() => {
    if (documentReady) return clearInterval(watch)
    const notCome = scriptNotCome()
    const scriptLate = Boolean(notCome && notCome.forTime >= (begunAgain ? SAID_AFTER : SCRIPT_COMES_WITHIN))
    if (!documentTaken || chartId || (Date.now() - since < OPENING_TOO_LONG && !scriptLate)) return
    clearInterval(watch)
    const shown = (e) => e.getBoundingClientRect().width > 0
    const api = window.Asc && window.Asc.editor
    if (modified || (api && typeof api.isDocumentModified === 'function' && api.isDocumentModified())) return
    if (![...document.querySelectorAll('.asc-loadmask')].some(shown) || [...document.querySelectorAll('.asc-window')].some(shown)) return
    const said = begunAgain
      ? ', on a page that is itself the beginning again of the opening: the opening is given up, and the user is told'
      : ': the opening is started again'
    note(scriptLate
      ? `the editor's script ${notCome.name} has not come ${Math.round(notCome.forTime / 1000)} seconds after it was asked for${said}`
      : `still at its loading picture 45 seconds after the editor took the document${said}`)
    note(`scripts asked for: ${JSON.stringify(scriptsAsked.map((kept) => [kept.name, kept.came ? 'came' : 'out']))}`)
    // The last requests of the opening, done or not, with what each came to: said when an opening is given
    // up on, for the story does not otherwise tell a request that was not answered from one whose answer
    // did not reach the editor.
    const size = (request) => {
      try {
        const answer = request.response
        return answer ? (answer.byteLength ?? answer.size ?? (typeof answer === 'string' ? answer.length : -2)) : -1
      } catch {
        return -3
      }
    }
    note(`last requests: ${JSON.stringify(
      requests
        .filter((record) => record.noted || !record.over)
        .slice(-6)
        .map((record) => [record.name.slice(-22), record.over ? 'done' : `out, state ${record.request.readyState}`, record.request.status, size(record.request), record.by, record.told, record.asks]),
    )}`)
    if (begunAgain) {
      say(openingTookTooLongText())
      return
    }
    try {
      localStorage.setItem(`${RESTARTED}:${documentId}`, JSON.stringify(timeline.slice(-60)))
    } catch {
      // Without the story the next page opens just the same, and only does not know what went before.
    }
    const again = new URL(location.href)
    again.searchParams.set('again', '1')
    location.replace(again.toString())
  }, 2000)
}

// A runtime message can very occasionally be lost before the editor has installed its own listener.
// Until the document is ready the user cannot have edited it, so the same init/open is repeated while the
// editor has not taken the document: on a slow machine the editor's scripts take a while to load, and the
// message that opens the document only lands once that has happened. Once the editor has taken the
// document it is left alone, however long the loading takes: the editor's init is not made to be run a
// second time. A second one while the document was still loading made the spreadsheet editor fail with
// "an error has occurred while opening the file" and kept the other two at their loading picture for
// good — on a slow machine, where the loading outlasted the first retry. Give up only after a minute and
// a half, and then only with a word to the user.
const OPEN_RETRY_LIMIT = 12
function scheduleOpenRetry() {
  if (openRetryTimer) clearTimeout(openRetryTimer)
  openRetryTimer = setTimeout(() => {
    if (documentReady) return
    if (openRetryCount >= OPEN_RETRY_LIMIT) {
      say(t('文档打开超时，请关闭窗口后重新打开。', 'The document took too long to open. Close this window and open it again.'))
      return
    }
    openRetryCount++
    note(documentTaken ? `retry ${openRetryCount}: the editor has the document, nothing is sent` : `retry ${openRetryCount}: the editor is asked again`)
    if (!documentTaken) {
      tellEditor('init', { config: editorConfig })
      tellEditor('openDocument', { doc: docPayload })
    }
    scheduleOpenRetry()
  }, 8000)
}

// What the chart's data is in the editor, and what was last brought back from it: the editor's binary
// workbook as text. Nothing is brought back before the user changes something.
let chartPayload = null
let chartSent = ''
let chartResultTimer = null

// A window that edits the data of a chart shows the spreadsheet editor the way upstream shows it as a
// frame inside the window of the document or presentation editor: in the editor's mode for a chart's
// data, where no file is opened and it waits for the data instead, which the owner left with the
// backend. What is changed goes back when the window closes, as it goes back when upstream's dialog is
// hidden.
async function loadChartData() {
  const response = await fetch(`/api/chart-data/${chartId}/open`)
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.error || `${t('无法打开图表数据', 'The chart data could not be opened')} (HTTP ${response.status})`)
  chartPayload = body.data || null
  return {
    config: {
      lang: params.get('lang') || navigator.language || 'en',
      mode: 'editdiagram',
      targetApp: body.app === 'pe' ? 'pe' : 'de',
      canCoAuthoring: false,
      canRequestClose: false,
      canRequestSaveAs: false,
      canRequestHistory: false,
      canRequestHistoryClose: false,
      canRequestRestore: false,
      canRequestEditRights: false,
      canRequestRename: false,
      canRequestUsers: false,
      canRequestCreateNew: false,
      canRequestInsertImage: false,
      canRequestMailMergeRecipients: false,
      canRequestCompareFile: false,
      canRequestSharingSettings: false,
      canBackToFolder: false,
      canMakeActionLink: false,
      user: { id: 'chart-data', name: CHART_TITLE },
      customization: { about: false, feedback: false, help: false, suggestFeature: false, forcesave: false, comments: false, zoom: 100 },
    },
    doc: {
      fileType: 'xlsx',
      key: chartId,
      title: CHART_TITLE,
      // What the engine knows as its own chart editor: it opens no file and waits for the data.
      url: '_chart_',
      permissions: { edit: true, download: false },
    },
    holder: null,
  }
}

async function load() {
  const response = await fetch(`/api/documents/${encodeURIComponent(documentId)}/open`)
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.error || `${t('无法打开文档', 'The document could not be opened')} (HTTP ${response.status})`)
  return body
}

const COLOURS = ['#446795', '#8e44ad', '#16a085', '#c0392b', '#d35400', '#2c3e50', '#7f8c8d', '#27ae60']

// Every window is one editor of its own, so that two windows on one document show as two people. An
// editor is known from the number of its window alone: so each window can tell the editors about the
// others, and all of them agree on who is who.
function editorOfWindow(number) {
  let hash = 0
  for (const digit of String(number)) hash = (hash * 31 + digit.charCodeAt(0)) >>> 0
  // The editors ask about the picture of an editor who has none; a picture made here spares them that.
  const picture =
    `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40">` +
    `<rect width="40" height="40" rx="20" fill="${COLOURS[hash % COLOURS.length]}"/>` +
    `<text x="20" y="27" font-family="sans-serif" font-size="20" font-weight="600" fill="#fff" text-anchor="middle">${10 + (hash % 90)}</text>` +
    `</svg>`
  return {
    id: `window-${number}`,
    name: `${t('编辑者', 'Editor')} ${10 + (hash % 90)}`,
    image: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(picture)}`,
  }
}

function configuration({ document: meta, editor }) {
  return {
    config: {
      lang: params.get('lang') || navigator.language || 'en',
      mode: 'edit',
      callbackUrl: editor.callbackUrl,
      canCoAuthoring: true,
      // The editor asks before it does anything that only the app around it can do.
      canRequestClose: true,
      canRequestSaveAs: false,
      canRequestHistory: false,
      canRequestHistoryClose: false,
      canRequestRestore: false,
      canRequestEditRights: false,
      canRequestRename: false,
      canRequestUsers: false,
      canRequestCreateNew: false,
      canRequestInsertImage: false,
      canRequestMailMergeRecipients: false,
      canRequestCompareFile: false,
      canRequestSharingSettings: false,
      canBackToFolder: false,
      canMakeActionLink: false,
      user: editorOfWindow(self.id),
      customization: {
        about: true,
        feedback: false,
        // The package's help articles are not shipped: they are 390 MB and have no Chinese. The entry
        // would only end in a load error, so the editor does not offer it. There is nowhere to send a
        // suggested feature to either.
        help: false,
        suggestFeature: false,
        // The Save button and Ctrl+S write the document to its file right away.
        forcesave: true,
        goback: { requestClose: true },
        close: { visible: true },
        comments: true,
        zoom: 100,
      },
    },
    doc: {
      fileType: editor.fileType,
      key: editor.key,
      title: editor.title,
      url: editor.url,
      permissions: {
        changeHistory: false,
        chat: false,
        comment: true,
        copy: true,
        download: true,
        edit: true,
        fillForms: true,
        modifyContentControl: true,
        modifyFilter: true,
        // Printing has the editor open a PDF of the document in another frame of the page, which this
        // runtime keeps from it; "下载为 → PDF" makes the same file.
        print: false,
        review: true,
      },
    },
    holder: editor.holder,
  }
}

// A file the document service made (a PDF or a copy to download) is saved where the user chooses.
async function saveDownload(url, suggestedName) {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${t('读取导出的文件失败', 'The exported file could not be read')} (HTTP ${response.status})`)
  await saveMade(new Uint8Array(await response.arrayBuffer()), suggestedName)
}

// The editor's "Download as" (its File menu) has the engine make the file and then save it the way a
// browser is made to: a hidden frame is sent to the file's address. This runtime has no download from
// a frame — nothing would arrive — so the engine's one function for it is replaced, and the file is
// saved where the user chooses instead.
//
// The tiles of that panel for JPG and PNG give an archive: the document service makes one image a
// page, a slide or a sheet ("image1.jpg", "image2.jpg", ...) and packs them. An archive of one image
// is saved as that image — a document of one page asked for as a JPG comes as a JPG; one of more is
// saved as it is, and it is said how many images it holds.
//
// One tile does not survive any path here: the document editor's HTML never came back from the
// engine's own. The app's converter makes it from the document's file, so the click on that tile is
// taken over and the copy is made the way the document list makes its exports.
const IMAGE_FORMATS = ['jpg', 'png']
const SERVICE_MADE_FORMATS = ['html']
let pickedDownloadFormat = null

// The images an archive holds, as the document service writes it: the names of its central directory
// are read for "image<N>.<ext>". An archive in any other form, or no archive, holds none here.
function imageEntries(bytes) {
  try {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    let end = -1
    for (let at = view.byteLength - 22; at >= Math.max(0, view.byteLength - 65557); at--) {
      if (view.getUint32(at, true) === 0x06054b50) {
        end = at
        break
      }
    }
    if (end < 0) return []
    const count = view.getUint16(end + 10, true)
    let at = view.getUint32(end + 16, true)
    if (count === 0xffff || at === 0xffffffff) return []
    const entries = []
    for (let i = 0; i < count && at + 46 <= view.byteLength && view.getUint32(at, true) === 0x02014b50; i++) {
      const nameLength = view.getUint16(at + 28, true)
      const name = String.fromCharCode(...bytes.subarray(at + 46, at + 46 + nameLength))
      const local = view.getUint32(at + 42, true)
      if (/^image[0-9]+\.[a-z]+$/i.test(name) && local + 30 <= view.byteLength && view.getUint32(local, true) === 0x04034b50) {
        const data = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true)
        const size = view.getUint32(at + 20, true)
        if (data + size <= view.byteLength) entries.push({ name, method: view.getUint16(at + 10, true), size, data })
      }
      at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true)
    }
    return entries
  } catch {
    return []
  }
}

// One entry of such an archive as its bytes: as stored, or inflated. Where there are no means to
// inflate, nothing is answered and the archive is saved as it is.
async function inflatedEntry(bytes, entry) {
  const packed = bytes.subarray(entry.data, entry.data + entry.size)
  if (entry.method === 0) return packed
  if (entry.method !== 8 || typeof DecompressionStream !== 'function') return null
  try {
    const stream = new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
    return new Uint8Array(await new Response(stream).arrayBuffer())
  } catch {
    return null
  }
}

// What was made for a "下载为" tile is saved where the user chooses (an archive of one image as that
// image, see above).
async function saveMade(bytes, suggestedName) {
  let more = ''
  if (IMAGE_FORMATS.includes(pickedDownloadFormat)) {
    const images = imageEntries(bytes)
    if (images.length === 1) {
      const image = await inflatedEntry(bytes, images[0])
      if (image) {
        bytes = image
        suggestedName = withExtension(docPayload.title, images[0].name.split('.').pop())
      }
    } else if (images.length > 1) more = t(`（${images.length} 张图片）`, ` (${images.length} images)`)
  }
  const saved = await saveToComputer(bytes, suggestedName)
  say(saved ? t(`已导出 ${saved}`, `Exported ${saved}`) + more : t('已取消导出', 'Export cancelled'), 'info')
}

function watchPickedDownloadFormat() {
  // Every editor's tiles are watched for the format picked, by which the images are told apart from
  // the other files (saveMade); taken over is the document editor's HTML only.
  document.addEventListener(
    'click',
    (event) => {
      if (!(event.target instanceof Element)) return
      const tile = event.target.closest('#panel-saveas .format-item')
      if (!tile) return
      const icon = tile.querySelector('[class*="svg-format-"]')
      const match = icon ? /svg-format-([a-z0-9]+)/i.exec(icon.className) : null
      pickedDownloadFormat = match ? match[1].toLowerCase() : null
      if (pickedDownloadFormat && SERVICE_MADE_FORMATS.includes(pickedDownloadFormat) && location.pathname.includes('/documenteditor/')) {
        event.preventDefault()
        event.stopImmediatePropagation()
        void saveServiceCopy(pickedDownloadFormat)
      }
    },
    true,
  )
}

// A copy of the document in the one format that does not come back from the engine here (documents.js).
async function saveServiceCopy(format) {
  try {
    // Upstream's own tile handler closes the file menu before it goes; the taken-over click must too,
    // or the panel stays over the page and every later menu click lands on it.
    const app = window.DE || window.PE || window.SSE
    const left = app && typeof app.getController === 'function' ? app.getController('LeftMenu') : null
    const fileMenu = left && left.leftMenu && typeof left.leftMenu.getMenu === 'function' ? left.leftMenu.getMenu('file') : null
    if (fileMenu && typeof fileMenu.hide === 'function') fileMenu.hide()
    say(t('正在导出…', 'Exporting…'), 'info')
    const bytes = await exportFile(documentId, docPayload.fileType || 'docx', format)
    const saved = await saveToComputer(bytes, withExtension(docPayload.title, format))
    say(saved ? t(`已导出 ${saved}`, `Exported ${saved}`) : t('已取消导出', 'Export cancelled'), 'info')
  } catch (error) {
    say(errorText(t('导出失败', 'Export failed'), error))
  }
}

function takeOverDownloads() {
  const engine = window.AscCommon
  if (!engine) return
  const saveInstead = async (url) => {
    // ".../output.docx/<title>.docx": the format is the extension of the file the service made. A file
    // the engine made itself has no such extension; the format the user picked is used instead.
    const response = await fetch(url)
    if (!response.ok) throw new Error(`${t('读取导出的文件失败', 'The exported file could not be read')} (HTTP ${response.status})`)
    const extension = new URL(url, location.href).pathname.match(/\.([a-z0-9]+)\/?$/i)
    await saveMade(new Uint8Array(await response.arrayBuffer()), withExtension(docPayload.title, extension ? extension[1] : pickedDownloadFormat || 'bin'))
  }
  // The engine defines that function in a script it loads later (sdk-all.js), by plain assignment.
  // So it is not replaced here — it is made a property that reads as this app's function whatever is
  // assigned to it later; the engine's own assignment is answered by doing nothing.
  Object.defineProperty(engine, 'getFile', {
    configurable: true,
    get: () => (url) => saveInstead(url).catch((error) => say(errorText(t('导出失败', 'Export failed'), error))),
    set: () => {},
  })
}

// Upstream's Close/Back confirmation calls asc_undoAllChanges before requestClose, which would throw
// away the very edit this application is about to save. Those are the only calls here, so make that
// confirmation start our save instead. Cancel still leaves the editor open, as upstream intends.
function protectUnsavedClose() {
  const api = window.Asc && window.Asc.editor
  if (!api || api.__unsavedCloseProtected || typeof api.asc_undoAllChanges !== 'function') return
  api.asc_undoAllChanges = () => saveNow()
  api.__unsavedCloseProtected = true
}

// The document editor's 比较 and 合并 buttons ask the engine to open a local file dialog, which this
// runtime has no way to answer: a click on either only lights the button up, and nothing else happens.
// Their mail-merge neighbour is answered with a message instead, but these two would stay silent dead
// buttons, so the toolbar does not offer them here at all (review/track changes on the same tab work).
function hideUnavailableComparison() {
  for (const id of ['slot-btn-compare', 'slot-btn-combine']) {
    for (const slot of document.querySelectorAll(`#${id}`)) slot.style.display = 'none'
  }
}

// The presentation editor's "下载为" has two tiles more, for a video and for an animation. Upstream
// asks the engine which formats it can export and, answered with none, says so itself. The engine
// answers GIF and MP4 here, the export dialog opens, and an export that is started comes to nothing:
// no file, no progress, no message. It is answered with none here, and the tile says what is so.
function sayAnimatedExportUnavailable() {
  const api = window.Asc && window.Asc.editor
  if (!window.PE || !api || typeof api.asc_getSupportedAnimatedExportFormats !== 'function') return
  api.asc_getSupportedAnimatedExportFormats = (done) => {
    if (typeof done === 'function') done([])
  }
}

// The document and presentation editors copy, cut and paste through this bridge. Their engines ride
// on the page's own copy and paste events (document.execCommand), which this runtime does not perform:
// a chord copy filled only the engine's own buffer, every paste landed nothing, and a copy or a paste
// from the context menu or the toolbar, whose call into the engine answers false, brought up upstream's
// warning dialog. The bridge takes over the engines' three entry points, which is where the chords,
// the context menu and the toolbar all arrive. A copy or a cut is left to the engine (its own buffer
// keeps the formatting of a paste inside the editor) and the selected text is put on the system
// clipboard; a paste of what this editor copied last goes through the engine's own paste, other text
// is handed to the engine as one of its pastes (asc_PasteHtmlAsText, which pastes first and throws
// only in a later callback path, hence the catch). Each answers true: upstream takes a falsy answer for
// "the page cannot do it" and shows its warning dialog.
let clipboardBridgeCopied = ''

const paragraphsOf = (text) =>
  text
    .split(/\r\n|\r|\n/)
    .filter((row) => row !== '')
    .map((row) => '<p>' + row + '</p>')
    .join('')

function bridgeEditorClipboard(api) {
  if (!api || api.__clipboardBridged || typeof api.Paste !== 'function') return
  api.__clipboardBridged = true
  const own = { copy: api.Copy, cut: api.Cut, paste: api.Paste }
  const selected = () => (typeof api.asc_GetSelectedText === 'function' ? api.asc_GetSelectedText() || '' : '')
  const copied = (text) => {
    clipboardBridgeCopied = text
    if (typeof ClipboardItem === 'function' && navigator.clipboard.write) {
      const data = { 'text/plain': new Blob([text], { type: 'text/plain' }) }
      data['text/html'] = new Blob([paragraphsOf(text)], { type: 'text/html' })
      navigator.clipboard.write([new ClipboardItem(data)]).catch(() => navigator.clipboard.writeText(text).catch(() => {}))
    } else {
      navigator.clipboard.writeText(text).catch(() => {})
    }
  }
  api.Copy = function (...args) {
    const text = selected()
    own.copy.apply(api, args)
    if (text) copied(text)
    return true
  }
  api.Cut = function (...args) {
    const text = selected()
    own.cut.apply(api, args)
    if (text) copied(text)
    return true
  }
  api.Paste = function (...args) {
    navigator.clipboard
      .readText()
      .then((text) => {
        if (!text || text === clipboardBridgeCopied) {
          own.paste.apply(api, args)
          return
        }
        try {
          api.asc_PasteHtmlAsText(paragraphsOf(text), text, () => {})
        } catch {
          // The paste has landed; only a follow-up callback path of the engine throws here.
        }
      })
      .catch(() => own.paste.apply(api, args))
    return true
  }
}

function bridgeEditorChords() {
  window.addEventListener(
    'keydown',
    (event) => {
      if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return
      const key = (event.key || '').toLowerCase()
      if (key !== 'c' && key !== 'v' && key !== 'x') return
      const api = window.Asc && window.Asc.editor
      if (!api || !api.__clipboardBridged) return
      // A field of the page (a dialog's, the find panel's) keeps the ordinary meaning of the chords.
      const active = document.activeElement
      if (active && active.id !== 'area_id' && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable)) return
      event.preventDefault()
      event.stopImmediatePropagation()
      if (key === 'v') api.Paste()
      else if (key === 'c') api.Copy()
      else api.Cut()
    },
    true,
  )
}

// Entry points kept apart by name: the same file also carries the other editors' takeovers.
function fixDocumentClipboard() {
  bridgeEditorClipboard(window.Asc && window.Asc.editor)
  bridgeEditorChords()
}

function fixPresentationClipboard() {
  bridgeEditorClipboard(window.Asc && window.Asc.editor)
  bridgeEditorChords()
}

// From the moment the document is open, this runtime draws some of the icons that were on screen before
// that (those of the menu on the left) as black squares. Taking the picture from every icon for a moment
// and giving it back has them drawn properly; icons that appear later are drawn properly from the start.
function redrawIcons() {
  const icons = [...document.querySelectorAll('.icon.toolbar__icon')]
  for (const icon of icons) icon.style.backgroundImage = 'none'
  setTimeout(() => {
    for (const icon of icons) icon.style.backgroundImage = ''
  }, 80)
  setTimeout(compactToolbarText, 250)
}

// Upstream compacts captions when a toolbar is too wide, but a late font/layout measurement can still
// leave one button painted over another. Use the actual hit target as the test, not the language or an
// assumed text width, and reuse upstream's compactwidth layout only for the slots that need it.
function compactToolbarText() {
  const panel = document.querySelector('#toolbar .panel.active')
  if (!panel) return
  const slots = [...panel.querySelectorAll('.btn-slot.text.x-huge')]
  for (let pass = 0; pass < slots.length; pass++) {
    let repaired = false
    for (let i = slots.length - 1; i >= 0; i--) {
      const button = slots[i].querySelector('button')
      if (!button) continue
      const rect = button.getBoundingClientRect()
      if (!(rect.width > 0 && rect.height > 0) || rect.right < 0 || rect.left > innerWidth || rect.bottom < 0 || rect.top > innerHeight) continue
      const target = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
      if (target && (target === button || button.contains(target))) continue
      slots[i].classList.add('compactwidth')
      repaired = true
      break
    }
    if (!repaired) break
  }
}

function watchToolbarTabs() {
  if (toolbarWatchStarted) return
  const toolbar = document.getElementById('toolbar')
  if (!toolbar) return
  toolbarWatchStarted = true
  toolbar.addEventListener('click', (event) => {
    if (event.target instanceof Element && event.target.closest('.tabs a')) setTimeout(compactToolbarText, 250)
  })
}

// This runtime sometimes stops painting the editor's window altogether: the DOM and the saved document
// are fine, but the toolbar, the thumbnails and the slide are no longer drawn. Resizing the window by one
// pixel and back is what makes it paint again — a relayout, and no change to the document.
let repaintNudgeAt = 0
/** Whether the window was nudged; it is not nudged again within a moment of the last one. */
function nudgeWindowForRepaint() {
  if (Date.now() - repaintNudgeAt < 1500) return false
  repaintNudgeAt = Date.now()
  const width = innerWidth
  self.setBounds({ width: width - 1 })
  setTimeout(() => self.setBounds({ width }), 60)
  // The window shows the repainted sheet as it is a moment after the resize is over (see flushGridCanvases).
  setTimeout(flushGridCanvases, 500)
  return true
}

// This runtime can keep showing part of what a canvas held before the engine drew it again: after the view
// was scrolled back, a strip at the edge of the sheet went on showing the columns that had been there,
// although the canvas no longer had them. A canvas drawn onto itself is not changed by it, and the runtime
// then shows it as it is. Only the sheet's canvases are drawn again this way; the presentation's large
// canvases are left alone (see watchSlides for what those need).
// The sheet repainted whole, without the window being resized: the editor's area is made a pixel narrower
// and the engine is asked to resize to it, which gives its canvases another size — and a canvas of another
// size is drawn from nothing, with no part of the old view left in it — and then it is given its width back
// and asked again. Both steps are made in one turn of the page's script, so nothing of it is seen. The window
// resize above cures what a scroll by the wheel leaves behind, but not everything a longer scroll does: after
// typing past the edge of the view and coming back, a strip of the old view stayed at the edge of the sheet
// through it. (Only the document is resized; a real resize of the window is not made.)
let gridRepaintAt = 0
function repaintGrid(minimumGap = 600) {
  if (Date.now() - gridRepaintAt < minimumGap) return false
  const api = window.Asc && window.Asc.editor
  const area = document.getElementById('editor_sdk')
  if (!api || typeof api.asc_Resize !== 'function' || !area) return false
  gridRepaintAt = Date.now()
  const width = area.style.width
  try {
    area.style.width = `${Math.floor(area.getBoundingClientRect().width) - 1}px`
    api.asc_Resize()
    area.style.width = width
    api.asc_Resize()
    return true
  } catch {
    area.style.width = width
    return false
  }
}

function flushGridCanvases() {
  try {
    for (const canvas of document.querySelectorAll('#ws-canvas-outer canvas, #ws-v-scrollbar canvas, #ws-h-scrollbar canvas')) {
      if (canvas.width > 0 && canvas.height > 0) canvas.getContext('2d').drawImage(canvas, 0, 0)
    }
  } catch {
    // Nothing can be done about it here; the sheet is drawn right and shown so by the next drawing.
  }
}

// The presentation editor draws each slide into a canvas of its own and copies that into the view. On a screen
// with two device pixels per CSS pixel that canvas is a large one (2701x1581), and this runtime stops accepting
// what is drawn on it once the page has had its fill: after some ten redraws in a row — a longer text typed into
// a placeholder — the slide is shown empty, and stays empty, since every redraw goes on ending the same way.
// Each copy into the view is looked at: an empty one has the editor draw the slide into a canvas of another size
// and back (the zoom, which is put back), and draw again by taking the last step back and forward, which leaves
// the presentation as it is.
function watchSlides() {
  const canvas = document.getElementById('id_viewer')
  const context = canvas && canvas.getContext && canvas.getContext('2d')
  const editor = window.Asc && window.Asc.editor
  if (!context || !editor || typeof editor.Undo !== 'function') return
  const copy = context.drawImage
  const probe = document.createElement('canvas')
  probe.width = 1
  probe.height = 1
  const probeContext = probe.getContext('2d')
  let busy = false
  context.drawImage = function (page, ...rest) {
    const drawn = copy.call(this, page, ...rest)
    if (!busy && page && page.width > 1000 && rest.length === 8) {
      busy = true
      setTimeout(() => {
        try {
          // The middle of the canvas is on the slide, which is never transparent.
          probeContext.clearRect(0, 0, 1, 1)
          probeContext.drawImage(page, page.width >> 1, page.height >> 1, 1, 1, 0, 0, 1, 1)
          if (probeContext.getImageData(0, 0, 1, 1).data[3] === 0) {
            // This zoom round trip reports zoom changes of its own; slide reframing keeps out of it.
            zoomCureUntil = Date.now() + 1200
            nudgeWindowForRepaint()
            editor.zoom(zoomPercent + 1)
            editor.zoom(zoomPercent)
            editor.Undo()
            editor.Redo()
          }
        } catch {
          // Nothing can be done about it here; the next slide typed is drawn properly.
        }
        busy = false
      }, 0)
    }
    return drawn
  }
}

// The spreadsheet's grid is repainted in chunks when it is scrolled, and this runtime can leave the old
// chunks on screen: the painted row numbers no longer match the rows they are on. A one-pixel resize of
// the window and back makes it paint the grid correctly again (see nudgeWindowForRepaint).
function watchGridRepaints() {
  const nudge = () => setTimeout(nudgeWindowForRepaint, 300)
  document.addEventListener(
    'wheel',
    (event) => {
      const target = event.target instanceof Element ? event.target : null
      if (target && target.closest('#editor_sdk, #ws-canvas, #ws-canvas-outer')) nudge()
    },
    true,
  )
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'PageDown' || event.key === 'PageUp') nudge()
    },
    true,
  )
  document.addEventListener(
    'pointerup',
    (event) => {
      const target = event.target instanceof Element ? event.target : null
      if (target && target.closest('#ws-v-scrollbar, #ws-h-scrollbar')) nudge()
    },
    true,
  )
}

// The engine says nothing about a scroll of the sheet, whichever way it was asked for — a key, the name box,
// typing on past the edge of the view, a dialog that takes the view to a cell. A scroll always moves the row
// numbers and the column letters, and little else moves more than one of them (choosing another cell marks
// that one). So, whenever the engine has stopped drawing, the numbers and the letters are compared with
// what they were when the sheet was last whole; when they differ, the sheet is repainted whole (see
// repaintGrid). This cures a part of the old view staying on the canvas: after typing past the edge of the
// view and coming back, the last columns in view kept the letters and the contents they had before.
// The measure is what the sheet was made to be by a scroll's repaint, not what it was the time before
// (a strip of the old view that the engine draws late was, taken as the next measure, there for good: it
// was seen on macOS, the last two columns of the header keeping the letters of the scrolled view), and not
// what it was after a follow-up either: taken there, it could hold such a strip, or miss a scroll made
// in the meantime. And choosing another cell moves none of these pixels — its mark is a colour — so a
// difference of a letter or two is told from it.
function watchGridScrolls() {
  const canvas = document.getElementById('ws-canvas')
  const context = canvas && canvas.getContext && canvas.getContext('2d')
  if (!context) return
  let drawnAt = 0
  for (const name of ['fillRect', 'drawImage', 'fillText', 'clearRect', 'putImageData']) {
    const draw = context[name]
    if (typeof draw === 'function') context[name] = function (...args) { drawnAt = Date.now(); return draw.apply(this, args) }
  }
  // The dark pixels — the writing — of the column letters and of the row numbers, so that a marked row or
  // column, which changes the colour around its writing, does not count as a scroll.
  const writing = () => {
    const width = canvas.getBoundingClientRect().width
    const scale = (width && canvas.width ? canvas.width / width : 1) || 1
    const top = Math.min(canvas.height, Math.round(20 * scale))
    const side = Math.min(canvas.width, Math.round(24 * scale))
    const dark = (data) => {
      const bits = new Uint8Array(data.length >> 2)
      for (let at = 0, bit = 0; at < data.length; at += 4, bit++) if (data[at] + data[at + 1] + data[at + 2] < 300) bits[bit] = 1
      return bits
    }
    return {
      letters: dark(context.getImageData(0, 0, canvas.width, top).data),
      numbers: dark(context.getImageData(0, top, side, canvas.height - top).data),
    }
  }
  // What the letters and the numbers were when the sheet was last made whole by a scroll's repaint: taken
  // at the first look after it, when the engine had stopped drawing after it, and kept through the
  // repaints that follow it.
  let whole = null
  let repaintWanted = false
  // One number or letter is some sixteen of these pixels. Choosing another cell moves none of them, a
  // scroll eight hundred and more; a strip of the old view at the edge of the sheet, a letter or two.
  const IS_A_SCROLL = 24
  // What the watch did, newest last, for a test that is to say why the sheet is as it is.
  const trail = (window.__gridRepaints = [])
  const noted = (what) => {
    trail.push(`${Math.round(performance.now())} ${what}`)
    if (trail.length > 80) trail.splice(0, trail.length - 80)
  }
  const madeWhole = (how, asItWas) => {
    if (!asItWas) whole = null
    noted(how)
    // The window shows the sheet as it is now drawn (see flushGridCanvases).
    flushGridCanvases()
  }
  setInterval(() => {
    try {
      if (repaintWanted) {
        if (repaintGrid()) {
          repaintWanted = false
          madeWhole('repainted')
          // The engine goes on drawing for a moment after the view was moved for it — by the name box, or by a
          // key that took the active cell past the edge of the view — and what it draws last can hold part of
          // the old view again. So the sheet is repainted once more as that drawing comes to an end.
          for (const delay of [500, 1200, 2500]) {
            setTimeout(() => {
              try {
                if (!repaintWanted && repaintGrid(0)) madeWhole('repainted again', true)
              } catch {
                // Nothing can be done about it here.
              }
            }, delay)
          }
        }
        return
      }
      if (!drawnAt || Date.now() - drawnAt < 250) return
      drawnAt = 0
      const now = writing()
      if (!whole || whole.letters.length !== now.letters.length || whole.numbers.length !== now.numbers.length) {
        whole = now
        return
      }
      let moved = 0
      for (const [was, is] of [[whole.letters, now.letters], [whole.numbers, now.numbers]]) {
        for (let bit = 0; bit < is.length; bit++) if (was[bit] !== is[bit]) moved++
      }
      if (moved >= IS_A_SCROLL) {
        repaintWanted = true
        noted(`the letters and the numbers differ from the whole sheet in ${moved} pixels: it is repainted`)
      }
    } catch {
      // Nothing can be done about it here; the repaint asked for by the wheel and the keys remains.
    }
  }, 150)
}

// The spreadsheet's name box keeps what the user is typing in it. The editors' app code writes the
// name of the selection into the box each time the engine reports it, whenever that is — also while
// the user is in the box typing where to go — and what they typed is gone: Enter then goes to the
// cell that was selected all along. It is the only thing in the editors' app code that writes in the
// box, and a window was seen once on macOS, in a run of the regressions, with the box back at the
// name of the cell after a reference had been typed into it and Enter pressed. While the box has the
// focus nothing is written into it; a name reported then is written in when the user leaves the box
// without going anywhere, so that the box does not keep a reference that was not gone to. (When the
// user does go somewhere the selection changes, and its name is reported as always.)
function keepTheNameBoxTyped() {
  const views = window.SSE && window.SSE.Views
  const prototype = views && views.CellEditor && views.CellEditor.prototype
  const update = prototype && prototype.updateCellInfo
  if (typeof update !== 'function' || update.kept) return
  const kept = function (info) {
    const box = this.$cellname && this.$cellname[0]
    if (!box || document.activeElement !== box) return update.call(this, info)
    this.theNameToWriteIn = info
  }
  kept.kept = true
  try {
    prototype.updateCellInfo = kept
  } catch {
    // The box is then written into as the editors' app code does it.
    return
  }
  document.addEventListener('focusout', (event) => {
    if (!event.target || event.target.id !== 'ce-cell-name') return
    const getController = window.SSE && window.SSE.getController
    const controller = typeof getController === 'function' ? getController.call(window.SSE, 'CellEditor') : null
    const view = controller && controller.editor
    if (!view || !view.theNameToWriteIn) return
    const info = view.theNameToWriteIn
    view.theNameToWriteIn = null
    update.call(view, info)
  })
}

// The File menu of each editor is shown only once the app pack is in: code.js, the last of the editors' own
// code — one and a half to three megabytes of dialogs and settings — which the editor asks for only when it is up.
// Until it has come, a click on File does nothing at all: the toolbar's own handler of a tab's click returns
// before the tab is activated (Toolbar.js, on LaunchController.isScriptLoaded), and so does the left menu
// for anything that would show one of its file pages. On a quick machine that is a moment after the document
// opens; on a slow or a busy one it is seconds, and this runtime now and then answers no request at all,
// when it is ten seconds and more — on the Linux CI a click was dead for ten and for thirty seconds, four
// times, each time in a spreadsheet's window, with the document open and nothing to say why. So a click on
// File, and any other asking for a page of the file menu, made before the pack is in is kept: the window says
// that the menu is being loaded, and what was asked for is done by itself the moment the scripts are.
let theFileMenuWanted = null
let theFileMenuSaid = ''
function openTheFileMenuWhenItsScriptsAreIn(attempt = 0) {
  const app = window.DE || window.PE || window.SSE
  const prototype = app && app.Views && app.Views.LeftMenu && app.Views.LeftMenu.prototype
  const launch = window.Common && Common.Controllers && Common.Controllers.LaunchController
  const center = window.Common && Common.NotificationCenter
  const show = prototype && prototype.showMenu
  if (typeof show !== 'function' || !center || typeof center.on !== 'function' || !launch || typeof launch.isScriptLoaded !== 'function') {
    // The left menu's view is part of what the editor loads to come up; a minute is waited for it.
    if (attempt < 240) setTimeout(() => openTheFileMenuWhenItsScriptsAreIn(attempt + 1), 250)
    return
  }
  // The editors' code shows the File menu only once the document is ready and the app pack is in.
  const canBeShown = () => documentReady && launch.isScriptLoaded()
  const keptForLater = (open) => {
    if (theFileMenuWanted) return
    theFileMenuWanted = open
    theFileMenuSaid = t('正在准备“文件”菜单，请稍候。', 'The File menu is still being loaded. One moment.')
    say(theFileMenuSaid, 'info')
  }
  const doWhatWasKept = () => {
    const open = theFileMenuWanted
    if (!open) return
    // Said again when the document's becoming ready has cleared it.
    if (!canBeShown()) {
      if (message.textContent !== theFileMenuSaid) say(theFileMenuSaid, 'info')
      return
    }
    theFileMenuWanted = null
    note('the app pack is in: what was asked of the File menu is done as it was asked')
    if (message.textContent === theFileMenuSaid) say('')
    try {
      open()
    } catch (caught) {
      note(`what was asked of the File menu could not be done: ${String((caught && caught.message) || caught).slice(0, 120)}`)
    }
  }
  if (show.kept) {
    doWhatWasKept()
    return
  }
  // A click on the File tab. The toolbar binds its handler of the tabs' clicks when it is drawn, to the
  // function as it is then, so it is not wrapped: the click is looked at on its way to the page instead.
  document.addEventListener(
    'click',
    (event) => {
      const target = event.target instanceof Element ? event.target : null
      const tab = target && target.closest('.ribtab')
      if (!tab || !tab.querySelector('a[data-tab="file"]') || canBeShown()) return
      note('File was clicked before the app pack was in: the window says so, and the click is made again when it is')
      keptForLater(() => {
        const again = document.getElementById('file')
        if (again) again.click()
      })
    },
    true,
  )
  // Every other way of asking for a page of the file menu: the keyboard's, the save-as chord's, the
  // header's print.
  const kept = function (menu, opts) {
    if (typeof menu !== 'string' || !/^file\b/.test(menu) || canBeShown()) return show.call(this, menu, opts)
    note(`the File menu was asked for before the app pack was in (${menu}): the window says so, and it is opened when they are`)
    keptForLater(() => show.call(this, menu, opts))
  }
  kept.kept = true
  try {
    prototype.showMenu = kept
  } catch {
    // The menu is then shown as the editors' code does it: not before the app pack is in.
  }
  center.on('script:loaded', doWhatWasKept)
  doWhatWasKept()
}

// The cell styles gallery of the spreadsheet's toolbar is found laid out open when the editor loads:
// its tiles cover the toolbar, the formula bar and the sheet, where they take the clicks meant for
// what is drawn there, until some later layout step closes it. Close it right away, the way closing
// it leaves it; the strip's own button opens it again.
function closeCellStylesGallery(attempt = 0) {
  const open = document.querySelector('#slot-field-styles .combo-cell-styles .btn-group.open')
  if (open) {
    open.classList.remove('open')
    return
  }
  if (attempt < 10) setTimeout(() => closeCellStylesGallery(attempt + 1), 500)
}

// When the current slide changes — a thumbnail pick, adding, duplicating or deleting a slide, undo or
// redo of those, a zoom — the editor draws the slide vertically centred. Once the user has zoomed in
// past the fit zoom this app asks for on open, the slide is taller than the view and the centred
// position hides the top of the slide, where the title placeholder is. After such an event the view
// is scrolled back to the top of the current slide: that is where the engine itself puts the view
// when the user wheels up within a slide, and a scroll that stays inside one slide's range cannot
// change the current slide again, so nothing here moves what the user reads.
let slideFramingWatched = false
let thumbPickedAt = 0
let zoomCureUntil = 0

function slideFramingApi() {
  const api = window.Asc && window.Asc.editor
  if (!api || typeof api.ViewScrollToY !== 'function' || typeof api.GetDocHeightPx !== 'function' || typeof api.getCountPages !== 'function') return null
  const count = api.getCountPages()
  const height = api.GetDocHeightPx()
  if (!(count > 0) || !(height > 0)) return null
  // The slides are stacked without gaps: a slide's top is its index times one slide's share of the
  // total height. The engine clamps any smaller scroll value to this top as well.
  const page = typeof api.getCurrentPage === 'function' ? Math.max(0, api.getCurrentPage()) : 0
  return { api, top: page * Math.floor(height / count) }
}

function reframeSlideSoon() {
  // The editor repaints the changed slide at its centred position first; scroll once that has happened.
  for (const delay of [250, 700]) {
    setTimeout(() => {
      if (fullScreen || Date.now() < zoomCureUntil) return
      const framed = slideFramingApi()
      // The notes and master pages draw a document of their own; their framing is their own.
      if (!framed || (typeof framed.api.asc_IsSlidePageMode === 'function' && !framed.api.asc_IsSlidePageMode())) return
      framed.api.ViewScrollToY(framed.top)
      nudgeWindowForRepaint()
    }, delay)
  }
}

function watchSlideFraming() {
  if (slideFramingWatched) return
  const api = window.Asc && window.Asc.editor
  if (!api || typeof api.asc_registerCallback !== 'function') return
  slideFramingWatched = true
  // A pick on a thumbnail changes the current slide without changing the slide count. A wheel crossing
  // between slides reports the current slide too, and there the engine's own follow-on position is the
  // wanted one: remember the picks, so the next current-slide event is known to be a user's pick.
  let thumbPanel = null
  const bindThumbPicks = (attempt = 0) => {
    thumbPanel = thumbPanel || document.getElementById('id_panel_thumbnails')
    if (!thumbPanel) {
      if (attempt < 20) setTimeout(() => bindThumbPicks(attempt + 1), 500)
      return
    }
    const picked = () => {
      thumbPickedAt = Date.now()
    }
    thumbPanel.addEventListener('pointerdown', picked, true)
    thumbPanel.addEventListener('mousedown', picked, true)
  }
  bindThumbPicks()
  api.asc_registerCallback('asc_onCountPages', () => reframeSlideSoon())
  api.asc_registerCallback('asc_onCurrentPage', () => {
    if (Date.now() - thumbPickedAt < 1500) reframeSlideSoon()
  })
  api.asc_registerCallback('asc_onZoomChange', (percent) => {
    // The editor never posts this event as a message, so the zoom that watchSlides puts back on a
    // wedged canvas would stay the configured 100 % instead of the zoom the user is at.
    if (typeof percent === 'number') zoomPercent = percent
    if (Date.now() >= zoomCureUntil) reframeSlideSoon()
  })
}

// The presentation editor's presenter view (the 演讲者视图放映 item of the two slideshow menus) opens
// a view that stays empty on this runtime: neither its slide canvases nor its controls are ever
// drawn, and Esc does not leave it, so the only way out is closing the document window. The play
// buttons of the quick access toolbar and of the status bar keep their menus with the two working
// items, starting the show from the beginning and from the current slide; the presenter item is
// taken out of both menus.
function hidePresenterViewItem(attempt = 0) {
  const app = window.PE
  if (!app || typeof app.getController !== 'function') return
  const toolbar = app.getController('Toolbar')
  const statusbar = app.getController('Statusbar')
  const menus = [
    toolbar && toolbar.toolbar && toolbar.toolbar.btnPreview && toolbar.toolbar.btnPreview.menu,
    statusbar && statusbar.statusbar && statusbar.statusbar.btnPreview && statusbar.statusbar.btnPreview.menu,
  ].filter(Boolean)
  let pending = menus.length < 2
  for (const menu of menus) {
    const item = (menu.items || []).find((candidate) => candidate && candidate.value === 2)
    if (item && typeof item.setVisible === 'function') item.setVisible(false)
    else pending = true
  }
  if (pending && attempt < 40) setTimeout(() => hidePresenterViewItem(attempt + 1), 500)
}

// The show can also end without the page's fullscreen state being cleared (Esc inside the show).
// While the window is in its show mode, the editor's own preview container tells whether the show
// is still on: once it is gone, the window is given its place and size back.
function watchFullScreenExit() {
  const tick = () => {
    if (fullScreen) {
      const preview = document.getElementById('pe-preview')
      if (!preview || preview.getBoundingClientRect().width === 0) document.exitFullscreen()
    }
    setTimeout(tick, 400)
  }
  setTimeout(tick, 1000)
}

// ONLYOFFICE Docs is used here in a modified version, and its licence asks a modified version to say so
// where the user can see it, with the licence within reach: the editor's About box says it, and shows
// the licence's full text (the backend's /license.txt) on request.
const MODIFIED_ON = '2026-12-12'

function noticeInAbout(attempt = 0) {
  const app = window.DE || window.PE || window.SSE
  const menu = app && typeof app.getController === 'function' ? app.getController('LeftMenu') : null
  const about = menu && menu.leftMenu && typeof menu.leftMenu.getMenu === 'function' ? menu.leftMenu.getMenu('about') : null
  if (!about || typeof about.show !== 'function') {
    if (attempt < 20) setTimeout(() => noticeInAbout(attempt + 1), 500)
    return
  }
  const add = () => {
    const table = about.$el && about.$el.find('#id-about-licensor-info')
    if (!table || !table.length || document.getElementById('app-notice')) return
    const cell = document.createElement('td')
    cell.id = 'app-notice'
    cell.colSpan = 3
    cell.align = 'center'
    cell.className = 'padding-small'
    // One line each, and wrapped inside the box (the styles of the box do not wrap these labels).
    const put = (element, className) => {
      if (className) element.className = className
      element.style.cssText = 'display:block;white-space:normal;overflow-wrap:anywhere;text-align:center'
      cell.append(element)
      return element
    }
    const line = (className, text) => {
      const label = document.createElement('label')
      label.textContent = text
      return put(label, className)
    }
    line('asc-about-desc-name', t('为 Dopame OS 修改的版本', 'Modified version for Dopame OS'))
    line('asc-about-desc', t(
      `修改于 ${MODIFIED_ON}：本版本为适配 Dopame OS 做了修改，基于 Ascensio System SIA 开发的 ONLYOFFICE Docs 10.0.0。`,
      `Modified on ${MODIFIED_ON}: this version was modified for Dopame OS. It is based on ONLYOFFICE Docs 10.0.0 by Ascensio System SIA.`,
    ))
    line('asc-about-desc', t('许可证：GNU Affero General Public License v3 及其附加条款', 'Licence: GNU Affero General Public License v3 with additional terms'))
    const link = document.createElement('a')
    link.href = '/license.txt'
    link.textContent = t('许可证全文', 'Full licence text')
    put(link, '')
    const full = document.createElement('pre')
    full.hidden = true
    full.style.cssText =
      'display:block;max-height:40vh;overflow:auto;text-align:left;font-size:12px;user-select:text'
    cell.append(full)
    link.addEventListener('click', async (event) => {
      event.preventDefault()
      if (!full.textContent) {
        const response = await fetch('/license.txt')
        full.textContent = response.ok ? await response.text() : `${t('读取许可证失败', 'The licence could not be read')} (HTTP ${response.status})`
      }
      full.hidden = !full.hidden
    })
    const row = document.createElement('tr')
    row.append(cell)
    table[0].append(row)
  }
  const show = about.show
  about.show = function (...args) {
    const shown = show.apply(this, args)
    add()
    return shown
  }
  add()
}

function saveNow() {
  // A chart's data has no file to be saved to: what is changed in it goes to its chart as it changes.
  if (chartId) return
  // With "forcesave" on, the editor's Save sends everything typed to the document service, which
  // writes the document's file and then reports back.
  dirty = true
  const api = window.Asc && window.Asc.editor
  if (api && typeof api.asc_Save === 'function') {
    saveAskedByScript = true
    try {
      api.asc_Save()
    } finally {
      saveAskedByScript = false
    }
  }
}

// The editor of a chart's data has opened its empty sheet. The chart's data goes into it the way the
// window that owns the chart sends it to upstream's frame ("setChartData"), and what is made of the
// data comes back the same way ("getChartData" is asked, and "chartData" is the answer).
let chartSending = Promise.resolve()
let chartAnswered = true
// The chart whose data is being edited in a window of its own from this window, while that window is
// up: it is finished before this window saves and goes (leaveThen).
let chartEditing = null

function chartWindowHeard(data) {
  if (!data) return
  if (data.type === 'documentReady' && chartPayload !== null) {
    const payload = chartPayload
    chartPayload = null
    chartSent = String((payload && payload.binary) || '')
    tellEditor('internalCommand', { command: 'setChartData', data: payload })
  } else if (data.type === 'chartData' && data.data && data.data.data && typeof data.data.data === 'object') {
    chartAnswered = true
    const made = data.data.data
    if (String(made.binary) !== chartSent) {
      chartSent = String(made.binary)
      chartSending = fetch(`/api/chart-data/${chartId}/result`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ data: made }),
      }).catch(() => {})
    }
  }
}

// What is changed in a chart's data goes back to its chart as it is changed: a moment after each
// change, and while no cell is being typed in.
function chartResultSoon() {
  if (chartResultTimer) clearTimeout(chartResultTimer)
  chartResultTimer = setTimeout(askChartData, 400)
}

function askChartData() {
  chartResultTimer = null
  const api = window.Asc && window.Asc.editor
  if (api && api.isCellEdited) {
    chartResultSoon()
    return
  }
  chartAnswered = false
  tellEditor('internalCommand', { command: 'getChartData' })
}

// The window of a chart's data goes once what was changed last is on its way to the chart. A cell being
// typed in is ended first, as upstream's frame ends it when it is asked whether it can close.
// What is said to the backend as this window closes by its own decision (main adds to it).
const closingWith = []
let chartClosing = false
async function closeChartWindow() {
  if (chartClosing) return
  chartClosing = true
  if (chartResultTimer) clearTimeout(chartResultTimer)
  chartResultTimer = null
  tellEditor('internalCommand', { command: 'queryClose', data: {} })
  askChartData()
  const deadline = Date.now() + 2000
  while (!chartAnswered && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 100))
  await chartSending
  // Said here, where it is sure to be heard, and not only as the page goes.
  for (const say of closingWith) await say()
  self.close()
}

// Upstream edits the data of a chart in a small spreadsheet shown as a frame inside this window. A
// frame cannot load a page on this runtime, so the spreadsheet is a window of this app's own instead:
// when the chart editor is asked for, the chart's data is left with the backend (chart-data.ts), the
// window is opened for it, and what that window makes of the data — as the chart's own binary workbook,
// the form upstream's frame brings back — is put into the chart as it comes, by the very handling
// upstream gives its frame's answer. The window closes when the user is done; nothing else is needed.
function chartDataInOwnWindow() {
  let tries = 0
  const install = setInterval(() => {
    // Nothing in here may throw: an exception of this script ends the editing session (the engine
    // reports it as its own error).
    try {
      const chartEditor = chartEditorView()
      if (!chartEditor) {
        // The view is made as the editor starts: it is there long before a chart is asked for.
        if (++tries >= 600) clearInterval(install)
        return
      }
      clearInterval(install)
      if (chartEditor.__ownWindow) return
      chartEditor.__ownWindow = true
      chartEditor.show = function () {
        // The data follows right after this call (setChartData): then the window is opened.
        this.__chartWindowWanted = true
      }
      const hide = chartEditor.hide
      chartEditor.hide = function () {
        this.__chartWindowWanted = false
        return hide.apply(this, arguments)
      }
      const setChartData = chartEditor.setChartData
      chartEditor.setChartData = function (data) {
        if (!this.__chartWindowWanted) return setChartData.apply(this, arguments)
        this.__chartWindowWanted = false
        void openChartWindow(this, data)
      }
    } catch {
      // The chart's data is then shown as upstream shows it; nothing else of the editor is touched.
      clearInterval(install)
    }
  }, 200)
}

// Upstream's view of a chart's data editor: the one instance its controller made. It is taken over
// method by method, not its class: on the Linux runtime the class, as this script sees it, has no
// prototype (the first run of these tests there ended every document's session on that).
function chartEditorView() {
  const application = window.DE || window.PE
  if (!application || typeof application.getController !== 'function') return null
  const controller = application.getController('Common.Controllers.ExternalDiagramEditor')
  const made = controller && controller.diagramEditorView
  if (made && typeof made.show === 'function' && typeof made.setChartData === 'function') return made
  return null
}

async function openChartWindow(chartEditor, data) {
  let id = ''
  // What this window had not saved before the chart's data was opened stays so: the flags are told anew
  // when the chart's editing is at its end (closeChartEditing).
  const wasDirty = dirty
  const ownerGone = () => fetch(`/api/chart-data/${id}/owner-gone`, { method: 'POST', keepalive: true }).catch(() => {})
  try {
    const response = await fetch('/api/chart-data', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ data, app: window.PE ? 'pe' : 'de', by: self.id }),
    })
    const body = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`)
    id = body.id
    await openDocumentWindow({ id: `chart:${id}`, kind: 'xlsx', title: CHART_TITLE, hops: 0 })
    // Said as this window goes away — by leaveThen before it saves, or as a beacon as its page goes:
    // the other window then closes, giving what was made in it first.
    window.addEventListener('pagehide', ownerGone)
    chartEditing = { finish: ownerGone }
  } catch (error) {
    say(errorText(t('无法打开图表数据', 'The chart data could not be opened'), error))
    // Left as it is when the other window is gone, or the document would not take its keys again.
    closeChartEditing(wasDirty, false)
    return
  }
  // What the other window makes of the data is asked for while that window is up.
  let sent = String((data && data.binary) || '')
  let unanswered = 0
  let changed = false
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, 700))
    let state = null
    try {
      state = await (await fetch(`/api/chart-data/${id}`)).json()
    } catch {
      // asked again in a moment
    }
    if (!state || typeof state !== 'object') {
      // A backend that does not answer is not gone for good: asked again, for a while.
      if (++unanswered < 20) continue
      break
    }
    unanswered = 0
    const result = state.result
    if (result && typeof result === 'object' && String(result.binary) !== sent) {
      sent = String(result.binary)
      changed = true
      chartEditor.fireEvent('internalmessage', chartEditor, { type: 'chartData', data: { data: result } })
    }
    if (!state.open) break
  }
  // The window is gone: the chart's editing is at its end, as it is when upstream's dialog is hidden.
  window.removeEventListener('pagehide', ownerGone)
  closeChartEditing(wasDirty, changed)
  chartEditing = null
}

// The chart's editing is at its end: the engine's chart editor is closed, as upstream closes it when its
// dialog is hidden, and the flags follow the engine's own word. The engine counts the document as modified
// the whole while that editor is open — though nothing can be changed in the document then — and says
// nothing when it closes: that is not an action of its own. What came from the chart's data it treats as
// it does anything typed: sent to the document service at once, and "not modified" from then on, while
// the file itself is written only by a save made from here (leaveThen). It is kept as not saved until
// then, as anything typed is. The engine's own flag is not set for it: set with nothing for the engine to
// send, it makes every save wait for a change that never comes.
function closeChartEditing(wasDirty, dataChanged) {
  const editor = window.Asc && window.Asc.editor
  try {
    if (editor && typeof editor.asc_onCloseFrameEditor === 'function') editor.asc_onCloseFrameEditor()
    if (editor && typeof editor.asc_enableKeyEvents === 'function') editor.asc_enableKeyEvents(true)
  } catch {
    // The editor has gone with its window.
  }
  modified = Boolean(editor && typeof editor.isDocumentModified === 'function' && editor.isDocumentModified())
  dirty = wasDirty || dataChanged
}

// The chart's editing is at its end: its window closes and gives what was made in it, which comes into
// the chart (openChartWindow). While that window is up the engine does not save the document — it was
// closed before, and the document's window did not close.
async function finishChartEditing() {
  const editing = chartEditing
  if (!editing) return
  try {
    await editing.finish()
  } catch {
    // Asked again in a moment, as the window says of itself.
  }
  const deadline = Date.now() + 15000
  while (chartEditing === editing && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 200))
}

function onMessage(event) {
  if (event.source !== window || typeof event.data !== 'string') return
  let msg
  try {
    msg = JSON.parse(event.data)
  } catch {
    return
  }
  // Commands are what this script posts; events are what the editor posts.
  if (!msg || typeof msg.event !== 'string') return
  if (!documentReady || msg.event === 'onError') {
    note(msg.event === 'onError' ? `error ${JSON.stringify((msg.data && msg.data.error) || {}).slice(0, 200)}` : msg.event)
  }

  switch (msg.event) {
    case 'onAppReady':
      editorReady = true
      note('the editor is up')
      openTheFileMenuWhenItsScriptsAreIn()
      if (!chartId) takeOverDownloads()
      openInEditor()
      break
    case 'onInternalMessage':
      // The editor of a chart's data says of itself to the window that owns the chart this way, as it
      // would to upstream's frame (chartDataInOwnWindow below).
      if (chartId) chartWindowHeard(msg.data)
      break
    case 'onDocumentReady':
      documentReady = true
      note('document ready')
      if (openRetryTimer) clearTimeout(openRetryTimer)
      if (chartId) {
        redrawIcons()
        fixSpreadsheetClipboard()
        // A window of its own is not what a user looks for: said for a moment how this one works.
        const hint = t('在这里修改图表的数据；关闭这个窗口时，图表随之更新。', "Edit the chart's data here: the chart takes it when this window is closed.")
        say(hint, 'info')
        setTimeout(() => {
          if (message.textContent === hint) say('')
        }, 8000)
        break
      }
      protectUnsavedClose()
      watchUserSaves()
      say('')
      openTheFileMenuWhenItsScriptsAreIn()
      redrawIcons()
      watchToolbarTabs()
      noticeInAbout()
      watchPickedDownloadFormat()
      void watchEditorSaveRequests()
      if (location.pathname.includes('/documenteditor/')) hideUnavailableComparison()
      else if (window.PE) sayAnimatedExportUnavailable()
      if (location.pathname.includes('/spreadsheeteditor/')) {
        fixSpreadsheetClipboard()
        closeCellStylesGallery()
        keepTheNameBoxTyped()
        watchGridRepaints()
        try {
          watchGridScrolls()
        } catch {
          // The view is then repainted only for the wheel, the keys and the scrollbars, as before.
        }
      }
      if (location.pathname.includes('/presentationeditor/')) {
        // The configured zoom of 100 % is taller than these windows, and the editor then frames the
        // slide so that its top — the title placeholder — is off the view, on open and after every
        // slide change. Ask for the editor's own fit zoom instead: it shows the whole slide, and the
        // editor keeps re-fitting it when the window changes size. The editor applies the configured
        // zoom when the document has loaded, which can come after this event, so the fit is asked
        // for again shortly after — a repeated fit that changes nothing is fine.
        const fitSlides = (attempt = 0) => {
          const slideApi = window.Asc && window.Asc.editor
          if (!slideApi || typeof slideApi.zoomFitToPage !== 'function') return
          slideApi.zoomFitToPage()
          if (attempt < 2) setTimeout(() => fitSlides(attempt + 1), 700)
        }
        fitSlides()
        watchSlides()
        watchSlideFraming()
        hidePresenterViewItem()
        watchFullScreenExit()
      }
      if (location.pathname.includes('/documenteditor/')) fixDocumentClipboard()
      if (location.pathname.includes('/presentationeditor/')) fixPresentationClipboard()
      chartDataInOwnWindow()
      break
    case 'asc_onZoomChange':
      if (msg.data && typeof msg.data.percent === 'number') zoomPercent = msg.data.percent
      break
    case 'onDocumentStateChange':
      modified = msg.data === true
      if (modified) dirty = true
      if (chartId && modified) chartResultSoon()
      break
    case 'onRequestClose':
      // The header's Back button, and the window menu's item to close the document.
      if (chartId) {
        // A chart's data goes back to its chart first, as it does when the window's own close button is used.
        void closeChartWindow()
      } else if (backToList) leaveThen(go(() => (location.href = '/')))
      else leaveThen(go(() => self.close()))
      break
    case 'onDownloadAs':
      // What the integrator asked for (the "downloadAs" command to the editor) comes back this way.
      saveDownload(msg.data.url, withExtension(docPayload.title, msg.data.fileType)).catch((error) =>
        say(errorText(t('导出失败', 'Export failed'), error)),
      )
      break
    case 'onRequestEditRights':
      tellEditor('applyEditRights', { allowed: false, message: t('这个应用里不能切换编辑权限', 'Editing permissions cannot be changed in this app') })
      break
    case 'onError':
      say(errorText(t('编辑器出错', 'The editor reported an error'), msg.data && (msg.data.description || msg.data.eventName || '')))
      break
    case 'onRequestUsers': {
      // The editors ask about editors by their id — the one who selected text, wrote a comment — and
      // answer with a list for mentioning people; there is no such list here, every editor is a window.
      const data = msg.data || {}
      const asked = Array.isArray(data.id) ? data.id : [data.id]
      const editors = data.c === 'info' ? asked.filter((id) => typeof id === 'string').map(editorOfId).filter(Boolean) : []
      tellEditor('setUsers', { c: data.c, users: editors })
      break
    }
    case 'onRequestHistory':
    case 'onRequestHistoryData':
    case 'onRequestHistoryClose':
    case 'onRequestRestore':
    case 'onRequestRename':
    case 'onRequestSaveAs':
    case 'onRequestCreateNew':
    case 'onRequestInsertImage':
    case 'onRequestMailMergeRecipients':
    case 'onRequestCompareFile':
    case 'onRequestSharingSettings':
      // Nothing asks for these (the flags above are off); an answer keeps the editor from waiting.
      tellEditor('showMessage', { msg: t('这个功能在这个应用里不可用', 'This feature is not available in this app') })
      break
    default:
      break
  }
}

// Everything typed goes into the document's file before the window goes on to something else.
// The editor's "not modified" event is not that proof: it can arrive before the document service has
// converted and written the file. The backend waits for the exact save generation after every editor
// has flushed, which also keeps a coeditor's unrelated report from finishing this window's close.

// The list exports and the close path save through the backend, which cannot reach into this window.
// Pick up their requests here, where Save can flush changes the document service has not received yet.
async function watchEditorSaveRequests() {
  if (saveRequestWatchStarted) return
  saveRequestWatchStarted = true
  while (holder) {
    try {
      const response = await fetch(
        `/api/documents/${encodeURIComponent(documentId)}/save-request?holder=${encodeURIComponent(holder)}`,
        { cache: 'no-store' },
      )
      if (response.ok) {
        const update = await response.json()
        if (typeof update.request === 'number') await answerEditorSaveRequest(update.request)
      }
    } catch {
      // A save has its own timeout. A temporary polling failure must not break editing or closing.
    }
    if (holder) await new Promise((resolve) => setTimeout(resolve, 400))
  }
}

async function answerEditorSaveRequest(request) {
  let error = ''
  try {
    if (editorHasChanges()) {
      saveNow()
      // This flag clears when the editor's changes have reached the document service. It is not yet
      // proof of a completed file: the backend waits for the save report before it exports the bytes.
      const deadline = Date.now() + 15000
      while (editorHasChanges() && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 100))
      if (editorHasChanges()) throw new Error(t('编辑器还没有把修改提交到文档服务', 'The editor has not handed its changes to the document service yet'))
    }
  } catch (caught) {
    error = caught instanceof Error ? caught.message : String(caught)
  }
  try {
    const response = await fetch(`/api/documents/${encodeURIComponent(documentId)}/save-request`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ holder, request, error }),
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
  } catch (caught) {
    say(errorText(t('导出前的保存没有确认成功', 'The save before the export was not confirmed'), caught))
  }
}

function editorHasChanges() {
  const api = window.Asc && window.Asc.editor
  return modified || Boolean(api && typeof api.isDocumentModified === 'function' && api.isDocumentModified())
}

async function saveForLeaving() {
  const response = await fetch(`/api/documents/${encodeURIComponent(documentId)}/save`, { method: 'POST' })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.error || `${t('保存请求失败', 'The save request failed')} (HTTP ${response.status})`)
}

async function leaveThen(after) {
  // A chart's data has no file: there is nothing to save before going on from its window.
  if (chartId) {
    after()
    return
  }
  if (chartEditing) await finishChartEditing()
  if (afterSave) return
  if (!editorHasChanges() && !dirty) {
    after()
    return
  }
  say(t('正在保存…', 'Saving…'), 'info')
  afterSave = after
  const deadline = Date.now() + 35000
  try {
    // The backend's response follows the completed save generation, not just the editor's modified flag.
    // If more was typed while that save was running, flush it too before leaving the window.
    do {
      if (Date.now() >= deadline) throw new Error(t('等待文档保存超时', 'Timed out waiting for the document to be saved'))
      await saveForLeaving()
    } while (editorHasChanges() && Date.now() < deadline)
    if (editorHasChanges()) throw new Error(t('编辑器还有没有保存的修改', 'The editor still has changes that were not saved'))
    dirty = false
    const done = afterSave
    afterSave = null
    done()
  } catch (error) {
    afterSave = null
    say(errorText(t('保存失败', 'Saving failed'), error))
  }
}

self.on('beforeclose', () => {
  if (chartId) {
    void closeChartWindow()
    return false
  }
  leaveThen(go(() => self.close()))
  return false
})

// The document list may be closed while editors are open; the window of this app that has been open
// the longest then is an editor, and that is where what the system or another app asks this app to
// show arrives. It goes to a window of its own; where there is only one window, it takes this one's
// place once everything typed here is saved. The request this window itself was opened for is not one
// of them (see onLaterRequests).
onLaterRequests(async (request) => {
  let doc = null
  try {
    doc = await documentOf(request)
  } catch (error) {
    say(errorText(t('导入失败', 'Import failed'), error))
  }
  if (!doc) return
  try {
    await openDocumentWindow(doc)
  } catch {
    leaveThen(go(() => (location.href = editorUrl(doc.id, doc.kind, { back: backToList }))))
  }
})

// What the assistant and other agents can ask of this app (actions.js) reaches the window of this app
// that has been open the longest, which may be this one. A document asked for is shown in a window of
// its own; where the app has one window only, it takes this one's place once everything typed here is
// in the document's file.
registerActions({
  showHere: (doc) => leaveThen(go(() => (location.href = editorUrl(doc.id, doc.kind, { back: backToList })))),
})

// An editor's id is its window's number ("window-1048576"); anything else is not one of this app's.
function editorOfId(id) {
  const match = /^window-(\d{1,16})$/.exec(id)
  return match ? editorOfWindow(match[1]) : null
}

// The runtime has no Fullscreen API: a window goes full screen as a window state instead. The
// presentation's slide show asks the page for full screen, so that is answered with the window state.
// The window's place and size are remembered and put back when the show is over: the runtime does not
// always return a single window from its full-screen mode on its own.
let fullScreen = false
let fullScreenBounds = null
Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, get: () => true })
Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => (fullScreen ? document.documentElement : null) })
Element.prototype.requestFullscreen = async function () {
  fullScreen = true
  try {
    if (typeof self.getBounds === 'function') fullScreenBounds = self.getBounds()
  } catch {}
  self.requestState('fullscreen')
  document.dispatchEvent(new Event('fullscreenchange'))
}
document.exitFullscreen = async function () {
  fullScreen = false
  self.requestState('normal')
  const bounds = fullScreenBounds
  fullScreenBounds = null
  if (bounds && typeof self.setBounds === 'function') setTimeout(() => self.setBounds(bounds), 200)
  document.dispatchEvent(new Event('fullscreenchange'))
}
// The slide show leaves full screen under the old names of that function (Common.Utils.cancelFullscreen
// looks for these and none other): without them a window stays in full screen once the show is over.
for (const name of ['cancelFullScreen', 'webkitCancelFullScreen', 'mozCancelFullScreen', 'msExitFullscreen']) {
  document[name] = document.exitFullscreen
}
self.on('state', ({ state }) => {
  if (state !== 'fullscreen' && fullScreen) {
    fullScreen = false
    document.dispatchEvent(new Event('fullscreenchange'))
  }
})

async function main() {
  if (!documentId) {
    say(t('没有指定要打开的文档。', 'No document was given to open.'))
    return
  }
  console.log('[boot] start', documentId, location.href)
  note('start')
  // The story of the opening that was started again (watchTheOpening), for whoever looks at why.
  try {
    const key = `${RESTARTED}:${documentId}`
    const before = JSON.parse(localStorage.getItem(key) || 'null')
    localStorage.removeItem(key)
    if (Array.isArray(before)) window.__bootBeforeRestart = before
  } catch {
    // Nothing is kept then.
  }
  openTheFileMenuWhenItsScriptsAreIn()
  window.addEventListener('pagehide', () => console.log('[boot] pagehide', location.href))
  window.addEventListener('message', onMessage)
  if (chartId) {
    // The window that owns the chart asks for this one while it is up (openChartWindow): it is said of,
    // and said whether that one is still there — gone, nothing takes what is made here, and this
    // window goes too.
    const alive = () =>
      fetch(`/api/chart-data/${chartId}/alive`, { method: 'POST' })
        .then((response) => response.json())
        .then((body) => {
          if (body && body.owner === false) void closeChartWindow()
        })
        .catch(() => {})
    alive()
    setInterval(alive, 3000)
    // Said as this window goes, so that the owner knows at once and goes on from the chart (a beacon is
    // not delivered from this runtime: the owner waited for this window to fall silent, 15 seconds).
    const sayClosed = () => fetch(`/api/chart-data/${chartId}/closed`, { method: 'POST', keepalive: true }).catch(() => {})
    window.addEventListener('pagehide', sayClosed)
    closingWith.push(sayClosed)
  }
  // The editor's own scripts (public/edit/modules.js) say so when one of them could not be had.
  window.addEventListener('editor-scripts-failed', (event) => {
    const url = String((event.detail && event.detail.url) || '')
    const file = url.replace(/^.*\/(?:web-apps|sdkjs)\//, '')
    say(t(`编辑器加载失败：没有收到 ${file}。请关闭窗口后重新打开。`, `The editor could not be loaded: ${file} was not received. Close this window and open the document again.`))
  })
  // While the editor's own scripts are coming the page shows nothing but its loading picture. Said so
  // when that takes long, and when nothing came of it: the window is not left waiting without a word.
  const loadingStuck = () => Boolean(window.__editorScripts && window.__editorScripts.failed)
  window.setTimeout(() => {
    if (!editorReady && !loadingStuck()) say(t('编辑器还在加载，请稍候…', 'The editor is still loading…'), 'info')
  }, 15000)
  window.setTimeout(() => {
    if (!editorReady && !loadingStuck()) say(t('编辑器加载超时，请关闭窗口后重新打开。', 'The editor took too long to load. Close this window and open the document again.'))
  }, 150000)
  // Where this window goes on from the document, it names the system's language (editor-url.js).
  askForSystemLanguage()
  // The editor may have posted messages while this script was still loading: the page kept them
  // (see the patch of the editors' pages in vendor/patches), and they are taken over here.
  for (const data of window.__onlyofficeEarlyEvents.splice(0)) onMessage({ source: window, data })
  window.removeEventListener('message', window.__onlyofficeEarlyListener)
  try {
    const loaded = chartId ? await loadChartData() : configuration(await load())
    editorConfig = loaded.config
    docPayload = loaded.doc
    holder = loaded.holder
    note('the document is at hand')
    openInEditor()
  } catch (error) {
    note(`the document could not be loaded: ${String((error && error.message) || error).slice(0, 160)}`)
    say(errorText(t('无法打开文档', 'The document could not be opened'), error))
  }
}

main()
