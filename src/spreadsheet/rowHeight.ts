import type { Cell } from '../api.js'

// Checking siblings must not consume later sheets' wrap measurements.
const limits = { cells: 8192, characters: 1_000_000 }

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
      'all:initial;position:fixed;inset:0;visibility:hidden;contain:strict;pointer-events:none;font:14px/1.2 Arial,"Microsoft YaHei",sans-serif'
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
    const boxes: { row: number; box: HTMLElement; wrap: boolean }[] = []
    for (const [i, index] of pending.entries()) {
      const cell = cells.get(index)
      const row = Math.floor(index / this.stride)
      const wrap = i < wrapCount
      if (!wrap && !reflow?.has(row)) continue
      const budget = wrap ? this.growth : this.siblings
      const width = columnWidth(index % this.stride)
      if (
        !cell?.text ||
        (wrap && cell.style?.whiteSpace !== 'pre-wrap') ||
        cell.text.length > budget.characters ||
        fixed.has(row) ||
        !rowHeight(row) ||
        width <= 4 ||
        cell.colSpan ||
        cell.rowSpan
      ) {
        reflow?.delete(row)
        continue
      }
      const style = cell.style ?? {}
      const box = document.createElement('div')
      // The host reset clears the locale used for font fallback.
      if (lang) box.lang = lang
      // The gridline is inset. Only authored borders consume space.
      box.style.cssText =
        'display:grid;box-sizing:border-box;padding:1px 2px;overflow-wrap:anywhere'
      box.style.whiteSpace = style.whiteSpace ?? 'pre'
      box.style.width = width + 'px'
      for (const key of [
        'fontFamily',
        'fontSize',
        'fontWeight',
        'fontStyle',
        'paddingLeft',
        'paddingRight',
        'borderLeft',
        'borderRight',
        'borderTop',
        'borderBottom',
      ] as const) {
        if (style[key]) box.style[key] = style[key]
      }
      box.textContent = cell.text
      root.appendChild(box)
      boxes.push({ row, box, wrap })
      budget.characters -= cell.text.length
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
        if (floor !== undefined && height > floor) reflow?.set(row, Math.ceil(height))
        if (!wrap || height <= rowHeight(row)) continue
        // Font boxes on consecutive lines can overlap. Compare their
        // vertical centers against the line pitch, not the glyph edges.
        range.selectNodeContents(box)
        const rects = range.getClientRects()
        if (rects.length < 2) continue
        const first = rects[0],
          last = rects[rects.length - 1]
        const pitch = parseFloat(document.defaultView.getComputedStyle(box).lineHeight)
        const progression = (last.top + last.bottom - first.top - first.bottom) / 2
        if (progression > pitch / 2) heights.set(row, Math.min(1000, Math.ceil(height)))
      }
      if (reflow) {
        for (const [row, need] of reflow) {
          if (need < rowHeight(row)) heights.set(row, need)
        }
      }
    } finally {
      host.remove()
    }
  }
}
