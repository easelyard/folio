import type { Cell } from '../api.js'
import {
  cellRotations,
  hiddenZeros,
  gridCell,
  hasFormatSpacing,
  wrappedFill,
  measuredLabels,
  measureBox,
  orientedSize,
  richCells,
  substituteLabels,
} from './typography.js'
import { textFormats } from './textFormat.js'
import { rotationGrid } from './gridMetrics.js'
import { wrapSpacing } from './wrapSpacing.js'

// Blank columns participate in the automatic row height, including
// hidden columns. Count equal pitches once, then remove only the columns
// overridden in a particular row. Work remains linear in stored cells.
export function columnPitches(
  count: number,
  normal: number,
  columns: ReadonlyMap<number, number>,
  format: (index: number) => { pitch?: number; below: number; baseline: boolean } | undefined,
  part: 'above' | 'below' | 'whole',
) {
  const counts = new Map<number, number>()
  if (columns.size < count) counts.set(normal, count - columns.size)
  function pitch(col: number) {
    const style = columns.get(col)
    const xf = style ? format(style) : undefined
    if (!xf?.pitch) return normal
    if (part === 'whole') return xf.baseline ? 0 : xf.pitch
    if (!xf.baseline) return 0
    return part === 'below' ? xf.below : xf.pitch - xf.below
  }
  for (const col of columns.keys()) {
    const height = pitch(col)
    counts.set(height, (counts.get(height) ?? 0) + 1)
  }
  const tallest = [...counts.keys()].sort((a, b) => b - a)
  const removed = new Map<number, number>()
  return {
    height: tallest[0],
    replace(col: number) {
      const height = pitch(col)
      removed.set(height, (removed.get(height) ?? 0) + 1)
    },
    remaining() {
      const height = tallest.find((h) => (removed.get(h) ?? 0) < counts.get(h)!)
      removed.clear()
      return height ?? 0
    },
  }
}

// A plain cached empty value or single printable character cannot
// wrap. Its line pitch has already contributed to the row floor.
const single = /^[\p{L}\p{N}\p{S}\p{P}]$/u
function plainLine(cell: Cell) {
  return (
    cell.style?.whiteSpace === 'pre-wrap' &&
    !cell.numberKind &&
    !cell.rowSpan &&
    (!cell.text || single.test(cell.text)) &&
    !richCells.has(cell) &&
    !textFormats.has(cell)
  )
}

// Checking siblings must not consume later sheets' wrap measurements.
const limits = { cells: 8192, characters: 1_000_000, runs: 65_536 }

// Resolve merges and style overrides before measuring. Only XLSX supplies
// floors for cached automatic heights that can also shrink.
export class WrappedRows {
  // Reserve capacity for later sheets, keeping the per-sheet layout
  // and workbook-wide character and run limits unchanged.
  private growth = { ...limits, cells: 2 * limits.cells }
  private oriented = { ...limits }
  private rotations: number[] = []
  private siblings = { ...limits }
  private pending: number[] = []

  private readonly spacing
  readonly grid

  constructor(
    private stride: number,
    mdw: number,
    aliases?: ReadonlyMap<string, string>,
  ) {
    this.grid = rotationGrid(mdw, aliases)
    // Give generated spacing runs their own budget, independent of authored runs.
    this.spacing = wrapSpacing(mdw, aliases, limits.runs)
  }

  consider(index: number, stable?: Cell) {
    if (stable && plainLine(stable)) return true
    if (!this.growth.cells || this.pending.length >= limits.cells) return false
    this.pending.push(index)
    this.growth.cells--
    return true
  }

  considerRotation(index: number, cell: Cell) {
    if (!this.oriented.cells || !cellRotations.has(cell)) return
    this.rotations.push(index)
    this.oriented.cells--
    return true
  }

  // BIFF can supply a ROW record after its labels.
  skipStoredRotations(heights: ReadonlyMap<number, number>) {
    if (this.rotations.length)
      this.rotations = this.rotations.filter(
        (index) => !heights.has(Math.floor(index / this.stride)),
      )
  }

  fit(
    cells: Map<number, Cell>,
    heights: Map<number, number>,
    fixed: Set<number>,
    rowHeight: (row: number) => number,
    columnWidth: (col: number) => number,
    reflow?: Map<number, number>,
    guarded?: Set<number>,
  ) {
    const pending = this.pending
    this.pending = []
    const rotations = this.rotations
    this.rotations = []
    if (
      (!pending.length && !rotations.length && !reflow?.size) ||
      typeof document === 'undefined' ||
      !document.defaultView ||
      !document.body?.isConnected ||
      !document.createRange
    )
      return
    // An isolated layout uses the browser's actual advances,
    // fallback glyphs and Unicode line breaks. Batch writes before reads.
    const host = document.createElement('div')
    const range = document.createRange()
    if (!range.getClientRects) return
    host.style.cssText =
      'all:initial;position:fixed;inset:0;visibility:hidden;contain:strict;pointer-events:none;opacity:0!important;overflow:hidden;height:0'
    host.inert = true
    let root: ShadowRoot | HTMLElement = host
    try {
      if (host.attachShadow) root = host.attachShadow({ mode: 'closed' })
    } catch {
      // Some embedding policies expose the method but disallow its use.
      // Reuse the same text-only layout under the inert host.
    }
    const lang = document.documentElement.lang
    // Siblings can raise a row's floor but never trigger auto-growth.
    // Drop the entire row from shrink consideration on any missed box.
    const measured = new Set<number>()
    const wrapCount = pending.length
    if (reflow?.size) {
      const wraps = new Set(pending)
      for (const index of rotations) wraps.add(index)
      for (const [index, cell] of cells) {
        const row = Math.floor(index / this.stride)
        if (
          !reflow.has(row) ||
          cell.blank ||
          hiddenZeros.has(cell) ||
          wraps.has(index) ||
          !columnWidth(index % this.stride)
        )
          continue
        if (plainLine(cell)) {
          measured.add(row)
          continue
        }
        if (!cell.text && !textFormats.has(cell)) continue
        if (!this.siblings.cells) reflow.delete(row)
        else {
          pending.push(index)
          this.siblings.cells--
        }
      }
    }
    const ordinary = pending.length
    if (rotations.length) pending.push(...rotations)
    const natural = new Set<number>()
    const widths = [0]
    const boxes: {
      row: number
      box: HTMLElement
      wrap: boolean
      rotation?: number
      cell: Cell
      substitute?: Cell
    }[] = []
    for (const [i, index] of pending.entries()) {
      const source = cells.get(index)
      const cell = source && gridCell(source)
      const row = Math.floor(index / this.stride)
      const wrap = i < wrapCount
      const rotated = i >= ordinary
      if (!rotated && !wrap && !reflow?.has(row)) continue
      // A repeated address can replace the queued cell with a different format.
      const rotation = cell && cellRotations.get(cell)
      if (rotated !== !!rotation) continue
      const budget = rotation ? this.oriented : wrap ? this.growth : this.siblings
      const col = index % this.stride
      let width = columnWidth(col)
      // Reuse cumulative widths across rows, including long hidden runs.
      if (cell?.centerAcross && cell.centerAcross > 1) {
        const end = col + cell.centerAcross
        for (let i = widths.length - 1; i < end; i++) widths.push(widths[i] + columnWidth(i))
        width = widths[end] - widths[col]
      }
      // Merged content has no independent row height. Other unmerged
      // cells in that row can still supply a reliable wrap measurement.
      if (cell?.colSpan || cell?.rowSpan || cell?.covered) continue
      const runs = cell ? (richCells.get(cell)?.length ?? 0) : 0
      if (
        !cell ||
        (wrap && cell.style?.whiteSpace !== 'pre-wrap') ||
        cell.text.length > budget.characters ||
        runs > budget.runs ||
        fixed.has(row) ||
        !rowHeight(row) ||
        width <= (rotation ? 0 : 4)
      ) {
        reflow?.delete(row)
        continue
      }
      // A plain cached empty label or a line of spaces adds no ink.
      // Its formatted pitch is already part of the row floor.
      if (
        wrap &&
        reflow?.has(row) &&
        !cell.blank &&
        !runs &&
        source === cell &&
        !textFormats.has(cell) &&
        /^[ \u3000]*$/u.test(cell.text)
      ) {
        budget.characters -= cell.text.length
        measured.add(row)
        continue
      }
      if (!cell.text) {
        reflow?.delete(row)
        continue
      }
      const box = document.createElement('div')
      // The host reset clears the locale used for font fallback.
      if (lang) box.lang = lang
      // Only retain labels with measured wrap adjustments, after checking
      // the shared run and character budgets.
      const adjust = wrap && (!hasFormatSpacing(cell) || (!runs && wrappedFill(cell)))
      if (adjust && source && source !== cell) measuredLabels.set(source, cell)
      const substitute = adjust ? this.spacing(cell) : undefined
      // A single visible character has no internal soft break.
      if (wrap && guarded?.has(row) && !cell.style?.gridTemplateColumns && !single.test(cell.text))
        natural.add(row)
      measureBox(box, cell, width)
      if (root === host) {
        box.style.cssText = 'all:initial;visibility:hidden;' + box.style.cssText
        for (const span of box.getElementsByTagName('span'))
          span.style.cssText = 'all:unset;' + span.style.cssText
      }
      root.appendChild(box)
      boxes.push({ row, box, wrap, rotation, substitute, cell })
      if (wrap || rotation) measured.add(row)
      budget.characters -= cell.text.length
      budget.runs -= runs
    }
    if (!boxes.length && !measured.size) return
    try {
      document.body.appendChild(host)
      for (const { row, box, wrap, rotation, substitute, cell } of boxes) {
        // The resolved border-box height stays in layout pixels even
        // when the embedding page scales the document.
        const style = document.defaultView.getComputedStyle(box)
        if (rotation) {
          const oblique = rotation !== 255 && rotation !== 90 && rotation !== 180
          // A wrapped diagonal uses the available row height. It can
          // shorten a stale automatic height but never grows the row.
          const wrapped = oblique && cell.style?.whiteSpace === 'pre-wrap'
          const raw = orientedSize(style, rotation, cell, this.grid, true).height
          const height = wrapped ? Math.min(rowHeight(row), raw) : raw
          if (!(height > 0 && Number.isFinite(height))) {
            reflow?.delete(row)
            continue
          }
          const required = Math.min(546, Math.ceil(height * 2) / 2)
          const floor = reflow?.get(row)
          if (floor !== undefined && required > floor) reflow?.set(row, required)
          if (required > rowHeight(row)) heights.set(row, required)
          continue
        }
        const height = parseFloat(style.height)
        if (!(height > 0 && Number.isFinite(height))) {
          reflow?.delete(row)
          continue
        }
        // Excel caps wrapped text at 409.5 pt (546 CSS px) before the
        // shared baseline adjustment and the row's thick edges.
        const rounded = Math.ceil(height * 2) / 2
        const required = wrap ? Math.min(546 + parseFloat(style.paddingBottom), rounded) : rounded
        if (substitute) {
          const content = height - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)
          if (content >= parseFloat(style.lineHeight))
            substituteLabels.set(substitute, { width: box.style.width, height: content })
        }
        const floor = reflow?.get(row)
        if (floor !== undefined && required > floor) reflow?.set(row, required)
        const grow = required > rowHeight(row)
        if (!wrap || (!grow && !guarded?.has(row))) continue
        const pitch = parseFloat(style.lineHeight)
        if (!box.firstElementChild) {
          const content = height - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)
          if (Math.round(content / pitch) < 2) continue
        } else if (!/[\r\n]$/.test(cell.text)) {
          // A terminal break guarantees another line even when its range
          // has no ink. Otherwise a single tall run can mimic two lines.
          range.selectNodeContents(box.firstElementChild)
          const rects = range.getClientRects()
          if (rects.length < 2) continue
          const first = rects[0],
            last = rects[rects.length - 1]
          const scale = box.getBoundingClientRect().height / height
          const progression = (last.top + last.bottom - first.top - first.bottom) / 2
          if (Math.abs(progression) <= (pitch * scale) / 2) continue
        }
        if (grow) heights.set(row, required)
        guarded?.delete(row)
      }
      if (reflow) {
        for (const [row, need] of reflow) {
          // With drawings, keep one-line caches when any wrapped label
          // uses natural browser widths instead of the worksheet grid.
          if (!measured.has(row) || (guarded?.has(row) && natural.has(row))) continue
          if (need < rowHeight(row)) heights.set(row, need)
        }
      }
    } finally {
      host.remove()
      if (root === host) {
        // A subtree observer can retain removed boxes until delivery.
        const text = document.createTreeWalker(host, NodeFilter.SHOW_TEXT)
        for (let node = text.nextNode(); node; node = text.nextNode()) node.nodeValue = ''
        host.replaceChildren()
      }
    }
  }
}
