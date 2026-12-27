import type { pictureBullets } from './bullets.js'
import { outerShadow } from '../drawing/effects.js'
import { outlineSegment } from '../drawing/compound.js'
import { type PaintContext } from '../render/pages.js'
import { attr, children, get, num, px, yes, type NodeRef } from '../container/package.js'
import {
  color,
  fillNode,
  matrix,
  paint,
  resolveStroke,
  stroke,
  type Context,
  type Theme,
} from '../drawing/style.js'
import { text } from '../drawing/text.js'
import { resolveTableStyle } from './tableStyle.js'

function fillMissing(dimensions: number[], extent: number, allowZero = false) {
  const valid = (length: number) => length > 0 || (allowZero && length === 0)
  let known = 0,
    missing = 0
  for (const length of dimensions) {
    if (valid(length)) known += length
    else missing++
  }
  if (!missing) return
  const fallback =
    extent > known ? (extent - known) / missing : known / Math.max(1, dimensions.length - missing)
  for (let i = 0; i < dimensions.length; i++) if (!valid(dimensions[i])) dimensions[i] = fallback
}

export async function table(
  page: PaintContext,
  target: Context,
  theme: Theme,
  tbl: Element,
  w: number,
  h: number,
  styles: NodeRef,
  scaleX = 1,
  scaleY = scaleX,
  bullets?: ReturnType<typeof pictureBullets>,
) {
  const options = get(tbl, 'tblPr')
  // DrawingML's grid and tr heights describe the table itself. The graphic
  // frame can retain an older extent after editing. Use it only to supply
  // missing dimensions, never to rescale an otherwise complete grid.
  const rows = children(tbl, 'tr')
  const cols = children(get(tbl, 'tblGrid'), 'gridCol').map((n) => px(num(n, 'w')) * scaleX)
  // An explicit zero is a content-sized minimum, not unallocated frame space.
  const heights = rows.map((n) => (attr(n, 'h')?.trim() ? px(num(n, 'h', NaN)) * scaleY : NaN))
  const grid = rows.map((row) => children(row, 'tc'))
  let columns = cols.length
  for (const row of grid) columns = Math.max(columns, row.length)
  while (cols.length < columns) cols.push(0)
  fillMissing(cols, w)
  fillMissing(heights, h, true)
  const { at, lastTop, plain } = resolveTableStyle(tbl, styles, rows.length, columns)
  const regions = grid.map((row, i) => row.map((_, j) => at(i, j)))
  // A merged cell that reaches the final row moves the top rule
  // up to its own top and around the exposed sides.
  const final = (tc: NodeRef, i: number) =>
    i + Math.max(1, Math.floor(num(tc, 'rowSpan', 1))) >= rows.length
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0)
  const spans = rows.map(() => Array<() => void>())
  const shadow = get(options, 'effectLst', 'outerShdw')
  let pen = 0
  const fills = rows.map(() => Array<(ctx: Context) => void>())
  // Find each merge anchor in the occupied grid, regardless of the
  // declared span on malformed input.
  const anchors: Element[][] = []
  for (const [i, row] of grid.entries()) {
    const current: Element[] = []
    anchors.push(current)
    for (const [j, tc] of row.entries()) {
      const anchor = yes(attr(tc, 'hMerge'))
        ? current[j - 1]
        : yes(attr(tc, 'vMerge'))
          ? anchors[i - 1]?.[j]
          : undefined
      current.push(anchor ?? tc)
    }
  }
  function lineAt(i: number, j: number, key: string) {
    const tc = grid[i][j],
      anchor = anchors[i][j]
    return (
      get(get(tc, 'tcPr') ?? tc, key) ??
      (tc !== anchor ? get(get(anchor, 'tcPr') ?? anchor, key) : undefined)
    )
  }
  function samePen(a: NodeRef, b: NodeRef) {
    if (!a || !b || attr(a, 'w') !== attr(b, 'w')) return false
    const ca = get(a, 'solidFill'),
      cb = get(b, 'solidFill')
    return ca && cb ? color(ca, theme) === color(cb, theme) : a.isEqualNode(b)
  }
  const lines = rows.map(() => Array<(ctx: Context) => void>())
  const content = rows.map(() => Array<(ctx: Context) => void>())
  for (const [i, row] of grid.entries()) {
    let x = 0
    for (const [j, tc] of row.entries()) {
      const props = get(tc, 'tcPr') ?? tc
      const merged = yes(attr(tc, 'hMerge')) || yes(attr(tc, 'vMerge'))
      const cell = regions[i][j]
      const left = x
      // Each shared segment belongs to the cell above or to its left.
      // A merge suppresses only the interior segments of its grid.
      function edge(side: 'top' | 'bottom' | 'left' | 'right') {
        const horizontal = side === 'top' || side === 'bottom'
        const start = side === 'top' || side === 'left'
        const next = start ? undefined : horizontal ? grid[i + 1]?.[j] : row[j + 1]
        if (yes(attr(next, horizontal ? 'vMerge' : 'hMerge'))) return
        const outer = !next
        const axis = horizontal ? 'insideH' : 'insideV'
        const other = horizontal ? 'top' : 'left'
        const border = cell.edge(side, outer ? side : axis)
        const adjacent = horizontal ? regions[i + 1]?.[j] : regions[i][j + 1]
        const opposite = next ? adjacent?.edge(other, axis) : undefined
        // Only the upper or left cell owns a one-sided line. Its bottom
        // follows vertical continuations in the anchor column. On other
        // continuation segments both neighbors must author the border.
        const key = 'ln' + side[0].toUpperCase()
        let direct = !merged ? get(props, key) : undefined
        if (merged) {
          // The perimeter has no neighbor. If the style has no line,
          // extend the span's own border across its outer segments.
          const paired = next
            ? horizontal
              ? lineAt(i + 1, j, 'lnT')
              : lineAt(i, j + 1, 'lnL')
            : !border || !resolveStroke(theme, get(border, 'ln'), get(border, 'lnRef'))
          if (paired) direct = lineAt(i, j, key)
          else {
            const anchor = anchors[i][j]
            const source = get(anchor, 'tcPr') ?? anchor
            if (side === 'bottom' && !yes(attr(tc, 'hMerge'))) direct = get(source, key)
            if (!direct && outer && plain) {
              // Matching perimeter lines override the default grid. A
              // continuation at the corner can close an open span.
              const corner = !start && !get(source, key) && (horizontal ? j : i) === 0
              const k = corner ? (horizontal ? 'lnL' : 'lnT') : key
              if (samePen(get(source, k), get(props, k))) direct = get(props, key)
            }
          }
        }
        let selected = border ?? opposite
        if (opposite?.localName === other && border?.localName !== side) selected = opposite
        if (lastTop && next && final(tc, i) !== final(next, horizontal ? i + 1 : i))
          selected = lastTop
        const line = direct ?? get(selected, 'ln')
        const ref = direct ? undefined : get(selected, 'lnRef')
        if (!line && !ref) return
        if (shadow) pen = Math.max(pen, resolveStroke(theme, line, ref)?.width ?? 0)
        lines[i].push((c) => {
          const a = cols[j],
            b = heights[i]
          const x1 = left + (!horizontal && !start ? a : 0),
            y1 = horizontal && !start ? b : 0
          const outline = stroke(c, theme, a, b, line, ref)
          if (outline)
            outlineSegment(
              c,
              outline,
              x1,
              y1,
              x1 + (horizontal ? a : 0),
              y1 + (horizontal ? 0 : b),
              horizontal === start ? 1 : -1,
            )
        })
      }
      if (!j) edge('left')
      if (!i) edge('top')
      edge('right')
      edge('bottom')
      if (!merged) {
        const a = sum(cols.slice(j, j + Math.max(1, num(tc, 'gridSpan', 1))))
        const last = Math.min(rows.length, i + Math.max(1, Math.floor(num(tc, 'rowSpan', 1))))
        const cellHeight = () => sum(heights.slice(i, last))
        const { tx } = cell
        const fill = fillNode(props) ?? cell.fill
        const ref = fill?.localName === 'fillRef' ? fill : undefined
        const body = get(tc, 'txBody')
        if (bullets && body) await bullets([body], [], false)
        const natural =
          text(page, target, theme, [body], [], tx, a, cellHeight(), false, props, true) ?? 0
        if (last === i + 1) heights[i] = Math.max(heights[i], natural)
        else
          spans[last - 1].push(() => {
            heights[last - 1] += Math.max(0, natural - cellHeight())
          })
        fills[i].push((c) => {
          const b = cellHeight()
          c.save()
          c.translate(left, 0)
          const brush = paint(c, theme, ref ? matrix(theme, ref) : fill, a, b, color(ref, theme))
          if (brush) {
            c.fillStyle = brush
            c.fillRect(0, 0, a, b)
          }
          c.restore()
        })
        content[i].push((c) => {
          c.save()
          c.translate(left, 0)
          text(page, c, theme, [body], [], tx, a, cellHeight(), false, props)
          c.restore()
        })
      }
      x += cols[j] ?? 0
    }
    // Apply a merged cell's deficit only after all rows it spans have
    // their own content minima, regardless of the order of columns.
    for (const grow of spans[i]) grow()
  }
  function render(c: Context) {
    for (const layer of c === target ? [fills, lines, content] : [fills, lines]) {
      c.save()
      for (const [i, draw] of layer.entries()) {
        for (const cell of draw) cell(c)
        c.translate(0, heights[i])
      }
      c.restore()
    }
  }
  // The cells cast a single shadow from their fills and borders.
  // Only the foreground includes the text and its selection rectangles.
  if (shadow)
    await outerShadow(
      target,
      shadow,
      color(shadow, theme),
      sum(cols),
      sum(heights),
      pen / 2,
      async (ctx) => render(ctx),
      { pen, rx: 0, ry: 0 },
    )
  render(target)
}
