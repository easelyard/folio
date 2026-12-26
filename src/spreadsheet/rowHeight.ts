import type { Cell } from '../api.js'
import { measureBox, richCells } from './typography.js'

// Blank columns participate in the automatic row height, including
// hidden columns. Count equal pitches once, then remove only the columns
// overridden in a particular row. Work remains linear in stored cells.
export function columnPitches(
  count: number,
  normal: number,
  columns: ReadonlyMap<number, number>,
  formats: readonly { pitch?: number; below: number }[],
  below = false,
) {
  const counts = new Map<number, number>()
  if (columns.size < count) counts.set(normal, count - columns.size)
  function pitch(col: number) {
    const style = columns.get(col)
    const xf = style ? formats[style] : undefined
    if (!xf?.pitch) return normal
    return below ? xf.below : xf.pitch - xf.below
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

// Checking siblings must not consume later sheets' wrap measurements.
const limits = { cells: 8192, characters: 1_000_000, runs: 65_536 }

// Resolve merges and style overrides before measuring. Only XLSX supplies
// floors for cached automatic heights that can also shrink.
export class WrappedRows {
  private growth = { ...limits }
  private siblings = { ...limits }
  private pending: number[] = []

  constructor(private stride: number) {}

  consider(index: number) {
    if (!this.growth.cells) return false
    this.pending.push(index)
    this.growth.cells--
    return true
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
    if (
      !pending.length ||
      typeof document === 'undefined' ||
      !document.defaultView ||
      !document.body?.isConnected ||
      !document.createRange
    )
      return
    // A closed, isolated layout uses the browser's actual advances,
    // fallback glyphs and Unicode line breaks. Batch writes before reads.
    const host = document.createElement('div')
    const range = document.createRange()
    if (!host.attachShadow || !range.getClientRects) return
    host.style.cssText =
      'all:initial;position:fixed;inset:0;visibility:hidden;contain:strict;pointer-events:none'
    const root = host.attachShadow({ mode: 'closed' })
    const lang = document.documentElement.lang
    // Siblings can raise a row's floor but never trigger auto-growth.
    // Drop the entire row from shrink consideration on any missed box.
    const wrapCount = pending.length
    if (reflow?.size) {
      const wraps = new Set(pending)
      for (const [index, cell] of cells) {
        const row = Math.floor(index / this.stride)
        if (!reflow.has(row) || !cell.text || wraps.has(index) || !columnWidth(index % this.stride))
          continue
        if (!this.siblings.cells) reflow.delete(row)
        else {
          pending.push(index)
          this.siblings.cells--
        }
      }
    }
    const measured = new Set<number>()
    const boxes: { row: number; box: HTMLElement; wrap: boolean }[] = []
    for (const [i, index] of pending.entries()) {
      const cell = cells.get(index)
      const row = Math.floor(index / this.stride)
      const wrap = i < wrapCount
      if (!wrap && !reflow?.has(row)) continue
      const budget = wrap ? this.growth : this.siblings
      const width = columnWidth(index % this.stride)
      // Merged content has no independent row height. Other unmerged
      // cells in that row can still supply a reliable wrap measurement.
      if (cell?.colSpan || cell?.rowSpan || cell?.covered) continue
      const runs = cell ? (richCells.get(cell)?.length ?? 0) : 0
      if (
        !cell?.text ||
        (wrap && cell.style?.whiteSpace !== 'pre-wrap') ||
        cell.text.length > budget.characters ||
        runs > budget.runs ||
        fixed.has(row) ||
        !rowHeight(row) ||
        width <= 4
      ) {
        reflow?.delete(row)
        continue
      }
      const box = document.createElement('div')
      // The host reset clears the locale used for font fallback.
      if (lang) box.lang = lang
      measureBox(box, cell, width)
      root.appendChild(box)
      boxes.push({ row, box, wrap })
      if (wrap) measured.add(row)
      budget.characters -= cell.text.length
      budget.runs -= runs
    }
    if (!boxes.length) return
    document.body.appendChild(host)
    try {
      for (const { row, box, wrap } of boxes) {
        const height = box.getBoundingClientRect().height
        if (!(height > 0 && Number.isFinite(height))) {
          reflow?.delete(row)
          continue
        }
        const floor = reflow?.get(row)
        if (floor !== undefined && height > floor) reflow?.set(row, Math.ceil(height * 2) / 2)
        const grow = height > rowHeight(row)
        if (!wrap || (!grow && !guarded?.has(row))) continue
        // Font boxes on consecutive lines can overlap. Compare their
        // vertical centers against the line pitch, not the glyph edges.
        range.selectNodeContents(box.firstElementChild ?? box)
        const rects = range.getClientRects()
        if (rects.length < 2) continue
        const first = rects[0],
          last = rects[rects.length - 1]
        const pitch = parseFloat(document.defaultView.getComputedStyle(box).lineHeight)
        const progression = (last.top + last.bottom - first.top - first.bottom) / 2
        if (progression <= pitch / 2) continue
        if (grow) heights.set(row, Math.min(1000, Math.ceil(height * 2) / 2))
        guarded?.delete(row)
      }
      if (reflow) {
        for (const [row, need] of reflow) {
          // Preserve drawing-dependent caches unless the browser confirms
          // multiple lines, whether explicit or wrapped to the column.
          if (!measured.has(row) || guarded?.has(row)) continue
          if (need < rowHeight(row)) heights.set(row, need)
        }
      }
    } finally {
      host.remove()
    }
  }
}
