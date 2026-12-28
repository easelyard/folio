import type { pictureBullets } from './bullets.js'
import { outerShadow } from '../drawing/effects.js'
import { outlineSegment } from '../drawing/compound.js'
import { type PaintContext } from '../render/pages.js'
import { attr, children, get, num, px, yes, type NodeRef } from '../container/package.js'
import {
  color,
  dashPattern,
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

type Rule = {
  ink: string
  width: number
  direct: boolean
  start: number
  end: number
  dash?: string
  head?: Rule
  span?: number
}
type Junction = { left?: Rule; right?: Rule; up?: Rule; down?: Rule; skip?: boolean }

function joinRules({ left, right, up, down, skip }: Junction) {
  // Draw one continuous dash pattern across consecutive matching
  // borders. At a break the wider pen reaches across the crossing.
  function dashes(a?: Rule, b?: Rule, c?: Rule, d?: Rule) {
    if (!a?.dash && !b?.dash) return
    if (a?.dash && a.dash === b?.dash && a.ink === b.ink && a.width === b.width) {
      const head = a.head ?? a
      head.span = (head.span ?? 1) + 1
      b.head = head
      return
    }
    const edge =
      (Math.sign((b?.width ?? 0) - (a?.width ?? 0)) * Math.max(c?.width ?? 0, d?.width ?? 0)) / 2
    if (a?.dash) (a.head ?? a).end = -edge
    if (b?.dash) b.start = edge
  }
  if (left?.dash || right?.dash || up?.dash || down?.dash) {
    dashes(left, right, up, down)
    dashes(up, down, left, right)
    return
  }
  if (skip || !(left?.direct || right?.direct || up?.direct || down?.direct)) return
  // At a T, stop the perpendicular rule at the near edge of the
  // continuous one. Overlap its two halves across the seam.
  function through(a?: Rule, b?: Rule, c?: Rule, d?: Rule) {
    if (!a || !b || a.ink !== b.ink || a.width !== b.width) return
    if (c && d && c.width === d.width) return
    const crossing = Math.min(c?.width ?? Infinity, d?.width ?? Infinity)
    if (a.width <= crossing) return
    if (c) c.end = -a.width / 2
    if (d) d.start = -a.width / 2
    a.end = crossing / 2
    b.start = crossing / 2
    return true
  }
  if (through(left, right, up, down) || through(up, down, left, right)) return
  // Matching sides form a square corner over thinner grid lines.
  const h = (left?.width ?? 0) > (right?.width ?? 0) ? left : right
  const v = (up?.width ?? 0) > (down?.width ?? 0) ? up : down
  if (!h?.direct || !v?.direct || h.ink !== v.ink) return
  const x = h === left ? right : left
  const y = v === up ? down : up
  if ((x && x.width >= h.width) || (y && y.width >= v.width)) return
  h[h === left ? 'end' : 'start'] = v.width / 2
  if (x) x[x === left ? 'end' : 'start'] = -v.width / 2
  if (y) y[y === up ? 'end' : 'start'] = -h.width / 2
}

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
  otherStyle?: NodeRef,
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
  const { at, lastTop, plain, stock, background } = resolveTableStyle(
    tbl,
    styles,
    rows.length,
    columns,
    theme,
  )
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
  let top: Junction[] = []
  for (const [i, row] of grid.entries()) {
    let x = 0
    const bottom: Junction[] = []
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
          // A stock grid owns the perimeter even when the theme
          // hides its pen. Open edges use the span's own segments.
          const paired = next
            ? horizontal
              ? lineAt(i + 1, j, 'lnT')
              : lineAt(i, j + 1, 'lnL')
            : !border || (!stock && !resolveStroke(theme, get(border, 'ln'), get(border, 'lnRef')))
          if (paired) direct = lineAt(i, j, key)
          else {
            const anchor = anchors[i][j]
            const source = get(anchor, 'tcPr') ?? anchor
            // A styled outer border follows the merge anchor along
            // the entire edge, even if the continuation has its own pen.
            if ((outer && !plain) || (side === 'bottom' && !yes(attr(tc, 'hMerge'))))
              direct = get(source, key)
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
          selected = stock && horizontal && opposite?.localName === 'top' ? opposite : lastTop
        const line = direct ?? get(selected, 'ln')
        const ref = direct ? undefined : get(selected, 'lnRef')
        if (!line && !ref) return
        if (shadow) pen = Math.max(pen, resolveStroke(theme, line, ref)?.width ?? 0)
        let rule: Rule | undefined
        const axisRow = horizontal && !start ? bottom : top
        const col = j + Number(!horizontal && !start)
        const from = (axisRow[col] ??= {})
        const to = horizontal ? (axisRow[col + 1] ??= {}) : (bottom[col] ??= {})

        const ruleLine = line ?? matrix(theme, ref, true)
        const fill = get(ruleLine, 'solidFill')
        const ink = fill && color(fill, theme, ref ? color(ref, theme) : '')
        const pattern = attr(get(ruleLine, 'prstDash'), 'val') ?? 'solid'
        const cap = attr(ruleLine, 'cap') ?? 'flat'
        const width = px(num(ruleLine, 'w', 9525))
        if (width > 0 && ink?.endsWith('ff')) {
          const simple = (attr(ruleLine, 'cmpd') ?? 'sng') === 'sng' && !get(ruleLine, 'custDash')
          if (ref || !num(ruleLine, 'w') || cap !== 'flat' || !simple || pattern !== 'solid')
            from.skip = to.skip = true
          rule = { ink, width, direct: !!direct, start: 0, end: 0 }
          if (simple && pattern !== 'solid' && dashPattern(pattern, width).length)
            rule.dash = pattern + ':' + cap
          from[horizontal ? 'right' : 'down'] = to[horizontal ? 'left' : 'up'] = rule
        } else if (!get(line, 'noFill')) from.skip = to.skip = true
        lines[i].push((c) => {
          if (rule?.head) return
          const a = horizontal && rule?.span ? sum(cols.slice(j, j + rule.span)) : cols[j],
            b = !horizontal && rule?.span ? sum(heights.slice(i, i + rule.span)) : heights[i]
          const x1 = left + (!horizontal && !start ? a : 0),
            y1 = horizontal && !start ? b : 0
          const before = rule?.start ?? 0,
            after = rule?.end ?? 0
          if (rule && (horizontal ? a : b) + before + after <= 0) return
          const outline = stroke(c, theme, a, b, line, ref, { table: true })
          if (outline)
            outlineSegment(
              c,
              outline,
              x1 - (horizontal ? before : 0),
              y1 - (horizontal ? 0 : before),
              x1 + (horizontal ? a + after : 0),
              y1 + (horizontal ? 0 : b + after),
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
        const cellText = { props, otherStyle }
        const natural =
          text(page, target, theme, [body], [], tx, a, cellHeight(), false, cellText, true) ?? 0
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
          text(page, c, theme, [body], [], tx, a, cellHeight(), false, cellText)
          c.restore()
        })
      }
      x += cols[j] ?? 0
    }
    // Apply a merged cell's deficit only after all rows it spans have
    // their own content minima, regardless of the order of columns.
    for (const grow of spans[i]) grow()
    top.forEach(joinRules)
    top = bottom
  }
  top.forEach(joinRules)
  function render(c: Context) {
    // Themed styles have one table-wide brush below transparent cells.
    if (background) {
      const width = sum(cols),
        height = sum(heights)
      const brush = paint(
        c,
        theme,
        matrix(theme, background),
        width,
        height,
        color(background, theme),
      )
      if (brush) {
        c.save()
        c.fillStyle = brush
        c.fillRect(0, 0, width, height)
        c.restore()
      }
    }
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
