// The data of a chart — a small workbook in the chart's own binary form — is edited in a spreadsheet
// window of its own (public/edit/boot.js). Upstream opens that spreadsheet as a frame inside the window
// of the document or presentation editor, and a frame cannot load a page on this runtime. So the window
// that owns the chart leaves the data here before it opens the other window; that window takes the data
// from here, and brings back what the user makes of it; the owner asks for that while the other window
// is open and puts it into its chart as it comes.

import crypto from 'node:crypto'

// Anything of the editors is typed loosely: their objects come and go as JSON.
type Loose = any // eslint-disable-line @typescript-eslint/no-explicit-any

interface ChartData {
  /** What the owner left: the chart's data as its engine gives it. */
  data: Loose
  /** What the editing window brought back last. */
  result: Loose | null
  /** The window that owns the chart. */
  by: number
  /** The editor of that window: "de" for a document, "pe" for a presentation. */
  app: string
  /** Until when the editing window has said of itself; it says so every few seconds while it is up. */
  aliveUntil: number
  closed: boolean
  /** The window that owns the chart has gone: nothing is left to take what the editing window makes. */
  ownerGone: boolean
  at: number
}

/** How long an editing window that has not said of itself is waited for. */
export const ALIVE_MS = 15_000
/** What is left here for a chart whose windows are both gone is dropped after this. */
const KEPT_MS = 60 * 60 * 1000

const charts = new Map<string, ChartData>()

function dropOld(now: number): void {
  for (const [id, chart] of charts) {
    if (now - chart.at > KEPT_MS && !isOpen(chart, now)) charts.delete(id)
  }
}

function isOpen(chart: ChartData, now: number): boolean {
  return !chart.closed && now < chart.aliveUntil
}

/** The owner leaves its chart's data; the editing window will know it by what this returns. */
export function leaveChartData(data: Loose, by: number, app: string, now = Date.now()): string {
  dropOld(now)
  let id = ''
  do id = crypto.randomUUID()
  while (charts.has(id))
  charts.set(id, { data, result: null, by, app, aliveUntil: now + ALIVE_MS, closed: false, ownerGone: false, at: now })
  return id
}

/** The data the owner left and the editor it comes from, for the editing window; null when nothing is left under the id. */
export function takeChartData(id: string): { data: Loose; app: string } | null {
  const chart = charts.get(id)
  return chart ? { data: chart.data, app: chart.app } : null
}

/** The editing window brings back what the user made of the data; it is said of itself at the same time. */
export function bringChartData(id: string, result: Loose, now = Date.now()): boolean {
  const chart = charts.get(id)
  if (!chart) return false
  chart.result = result
  chart.aliveUntil = now + ALIVE_MS
  chart.closed = false
  chart.at = now
  return true
}

/** The editing window says that it is still up. */
export function touchChartData(id: string, now = Date.now()): boolean {
  const chart = charts.get(id)
  if (!chart) return false
  chart.aliveUntil = now + ALIVE_MS
  return true
}

/** Whether the window that owns the chart is still there; null when nothing is known under the id. */
export function chartOwnerGone(id: string): boolean | null {
  const chart = charts.get(id)
  return chart ? chart.ownerGone : null
}

/** The window that owns the chart is gone. */
export function ownerGoneChartData(id: string): boolean {
  const chart = charts.get(id)
  if (!chart) return false
  chart.ownerGone = true
  return true
}

/** The editing window is gone. */
export function closeChartData(id: string): boolean {
  const chart = charts.get(id)
  if (!chart) return false
  chart.closed = true
  chart.at = Date.now()
  return true
}

/** What the owner asks for: what was brought back last, and whether the editing window is still up. */
export function chartDataState(id: string, now = Date.now()): { result: Loose | null; open: boolean } | null {
  const chart = charts.get(id)
  return chart ? { result: chart.result, open: isOpen(chart, now) } : null
}
