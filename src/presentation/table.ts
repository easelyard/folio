import type { pictureBullets } from './bullets.js'
import { outerShadow } from '../drawing/effects.js'
import { outlineSegment } from '../drawing/compound.js'
import { type PaintContext } from '../render/pages.js'
import { attr, children, get, num, px, yes, type NodeRef } from '../container/package.js'
import {
  accent,
  color,
  fillNode,
  matrix,
  paint,
  resolveStroke,
  stroke,
  tint,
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
  const { style, builtIn, lastTop, cellTheme, textStyle } = resolveTableStyle(tbl, styles, theme)
  const base = accent(theme, Math.max(0, builtIn))
  const headerFont = tbl.ownerDocument.createElement('tcTxStyle')
  headerFont.setAttribute('b', '1')
  const white = headerFont.appendChild(tbl.ownerDocument.createElement('srgbClr'))
  white.setAttribute('val', 'FFFFFF')
  const enabled = (key: string) => yes(attr(options, key))
  // DrawingML's grid and tr heights describe the table itself. The graphic
  // frame can retain an older extent after editing. Use it only to supply
  // missing dimensions, never to rescale an otherwise complete grid.
  const rows = children(tbl, 'tr')
  const cols = children(get(tbl, 'tblGrid'), 'gridCol').map((n) => px(num(n, 'w')) * scaleX)
  // An explicit zero is a content-sized minimum, not unallocated frame space.
  const heights = rows.map((n) => (attr(n, 'h')?.trim() ? px(num(n, 'h', NaN)) * scaleY : NaN))
  let columns = cols.length
  for (const row of rows) columns = Math.max(columns, children(row, 'tc').length)
  while (cols.length < columns) cols.push(0)
  fillMissing(cols, w)
  fillMissing(heights, h, true)
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0)
  const spans = rows.map(() => Array<() => void>())
  const shadow = get(options, 'effectLst', 'outerShdw')
  let pen = 0
  const drawRows = rows.map(() => Array<(ctx: Context) => void>())
  for (const [i, tr] of rows.entries()) {
    let x = 0
    for (const [j, tc] of children(tr, 'tc').entries()) {
      if (!yes(attr(tc, 'hMerge')) && !yes(attr(tc, 'vMerge'))) {
        const a = sum(cols.slice(j, j + Math.max(1, num(tc, 'gridSpan', 1))))
        const last = Math.min(rows.length, i + Math.max(1, Math.floor(num(tc, 'rowSpan', 1))))
        const cellHeight = () => sum(heights.slice(i, last))
        const props = get(tc, 'tcPr') ?? tc
        const regions = [
          i === 0 && enabled('firstRow') ? 'firstRow' : '',
          i === rows.length - 1 && enabled('lastRow') ? 'lastRow' : '',
          j === 0 && enabled('firstCol') ? 'firstCol' : '',
          j === cols.length - 1 && enabled('lastCol') ? 'lastCol' : '',
          enabled('bandRow') ? ((i + Number(enabled('firstRow'))) % 2 ? 'band2H' : 'band1H') : '',
          enabled('bandCol') ? ((j + Number(enabled('firstCol'))) % 2 ? 'band2V' : 'band1V') : '',
          'wholeTbl',
        ]
          .map((key) => get(style, key))
          .filter(Boolean)
        const cells = regions.map((n) => get(n, 'tcStyle'))
        const header =
          (i === 0 && enabled('firstRow')) ||
          (j === 0 && enabled('firstCol')) ||
          (i === rows.length - 1 && enabled('lastRow')) ||
          (j === cols.length - 1 && enabled('lastCol'))
        const tx =
          textStyle(regions) ??
          (builtIn >= 0 && header && !fillNode(props) ? headerFont : undefined)
        const localFill =
          fillNode(props) ?? cells.map((n) => fillNode(get(n, 'fill'))).find(Boolean)
        const ref = cells.map((n) => get(n, 'fillRef')).find(Boolean)
        const left = x
        const body = get(tc, 'txBody')
        if (bullets && body) await bullets([body], [], false)
        const natural =
          text(page, target, theme, [body], [], tx, a, cellHeight(), false, props, true) ?? 0
        if (last === i + 1) heights[i] = Math.max(heights[i], natural)
        else
          spans[last - 1].push(() => {
            heights[last - 1] += Math.max(0, natural - cellHeight())
          })
        function edgePen(side: string, border: string) {
          const edge =
            (side === 'T' && i === rows.length - 1 && enabled('lastRow') ? lastTop : undefined) ??
            cells.map((n) => get(n, 'tcBdr', border)).find(Boolean)
          const direct = get(props, 'ln' + side)
          const fallback =
            builtIn >= 0 && !direct && !edge
              ? side === 'B' && i === 0 && enabled('firstRow')
                ? 3
                : 1
              : 0
          const line = direct ?? get(edge, 'ln')
          const ref = get(edge, 'lnRef')
          const theme = cellTheme(direct ?? edge)
          if (shadow) pen = Math.max(pen, fallback || resolveStroke(theme, line, ref)?.width || 0)
          return { fallback, line, ref, theme }
        }
        const pens = {
          L: edgePen('L', j ? 'insideV' : 'left'),
          T: edgePen('T', i ? 'insideH' : 'top'),
          R: edgePen('R', j + 1 < cols.length ? 'insideV' : 'right'),
          B: edgePen('B', i + 1 < rows.length ? 'insideH' : 'bottom'),
        }
        drawRows[i].push((c) => {
          const b = cellHeight()
          c.save()
          c.translate(left, 0)
          const stripe =
            (enabled('bandRow') && (i + Number(enabled('firstRow'))) % 2 === 0) ||
            (enabled('bandCol') && (j + Number(enabled('firstCol'))) % 2 === 0)
          const fillTheme = cellTheme(localFill ?? ref)
          const fill =
            builtIn >= 0 && !localFill && !ref
              ? header
                ? base
                : tint(base, stripe ? 0.4 : 0.2)
              : paint(c, fillTheme, localFill ?? matrix(theme, ref), a, b, color(ref, fillTheme))
          if (fill) {
            c.fillStyle = fill
            c.fillRect(0, 0, a, b)
          }
          for (const [side, x1, y1, x2, y2] of [
            ['L', 0, 0, 0, b],
            ['T', 0, 0, a, 0],
            ['R', a, 0, a, b],
            ['B', 0, b, a, b],
          ] as const) {
            const { fallback, line, ref, theme } = pens[side]
            if (fallback) {
              c.strokeStyle = 'white'
              c.lineWidth = fallback
              c.setLineDash([])
            }
            const outline = !!fallback || stroke(c, theme, a, b, line, ref)
            if (outline)
              outlineSegment(c, outline, x1, y1, x2, y2, side === 'T' || side === 'R' ? 1 : -1)
          }
          if (c === target) text(page, c, theme, [body], [], tx, a, b, false, props)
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
    c.save()
    for (const [i, draw] of drawRows.entries()) {
      for (const cell of draw) cell(c)
      c.translate(0, heights[i])
    }
    c.restore()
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
