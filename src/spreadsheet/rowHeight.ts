import type { Cell } from '../api.js'

// Only wrap-enabled cells enter the sizing pass. Resolve merges and style
// overrides before measuring, and finalize heights before drawing anchors.
export class WrappedRows {
  private remaining = 8192
  private characters = 1_000_000
  private pending: number[] = []

  constructor(private stride: number) {}

  consider(index: number) {
    if (this.remaining > 0) {
      this.pending.push(index)
      this.remaining--
    }
  }

  fit(
    cells: Map<number, Cell>,
    heights: Map<number, number>,
    fixed: Set<number>,
    rowHeight: (row: number) => number,
    columnWidth: (col: number) => number,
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
    const boxes: { row: number; box: HTMLElement }[] = []
    for (const index of pending) {
      const cell = cells.get(index)
      const row = Math.floor(index / this.stride)
      const width = columnWidth(index % this.stride)
      if (
        !cell?.text ||
        cell.style?.whiteSpace !== 'pre-wrap' ||
        cell.text.length > this.characters ||
        fixed.has(row) ||
        !rowHeight(row) ||
        width <= 4 ||
        cell.colSpan ||
        cell.rowSpan
      )
        continue
      const style = cell.style
      const box = document.createElement('div')
      // The host reset clears the locale used for font fallback.
      if (lang) box.lang = lang
      // The gridline is inset. Only authored borders consume space.
      box.style.cssText =
        'display:grid;box-sizing:border-box;padding:1px 2px;white-space:pre-wrap;overflow-wrap:anywhere'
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
      boxes.push({ row, box })
      this.characters -= cell.text.length
    }
    if (!boxes.length) return
    document.body.appendChild(host)
    try {
      for (const { row, box } of boxes) {
        const height = box.getBoundingClientRect().height
        if (height <= rowHeight(row)) continue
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
    } finally {
      host.remove()
    }
  }
}
