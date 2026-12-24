import { accent } from '../drawing/style.js'
import { type PaintContext } from '../render/pages.js'
import { attr, children, get, num, px, yes, type NodeRef } from '../container/package.js'
import {
  color,
  fillNode,
  matrix,
  paint,
  stroke,
  tint,
  type Context,
  type Theme,
} from '../drawing/style.js'
import { text } from '../drawing/text.js'
// Medium Style 2 accent variants are built into Office and often have
// only a GUID in the package. Explicit tableStyle parts always take priority.
const medium2 = [
  '5C22544A-7EE6-4342-B048-85BDC9FD1C3A',
  '21E4AEA4-8DFA-4A89-87EB-49C32662AFDA',
  'F5AB1C69-6EDB-4FF4-983F-18BD219EF322',
  '00A15C55-8517-42AA-B614-E9B94910E393',
  '7DF18680-E054-41AD-8BC1-D1AEF772440D',
  '93296810-A885-4BE3-A3E7-6D5BEEA58F35',
]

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

export function table(
  page: PaintContext,
  c: Context,
  theme: Theme,
  tbl: Element,
  w: number,
  h: number,
  styles: NodeRef,
  groupScale = 1,
) {
  const options = get(tbl, 'tblPr')
  // tblStyleLst.def is a creation default. Region flags alone do not
  // select a style for a table that only carries direct cell formatting.
  const id = get(options, 'tableStyleId')?.textContent?.trim()
  const style =
    get(options, 'tableStyle') ??
    (id ? children(styles, 'tblStyle').find((n) => attr(n, 'styleId') === id) : undefined)
  const builtIn = !style && id ? medium2.indexOf(id.replace(/[{}]/g, '').toUpperCase()) : -1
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
  const cols = children(get(tbl, 'tblGrid'), 'gridCol').map((n) => px(num(n, 'w')) * groupScale)
  // An explicit zero is a content-sized minimum, not unallocated frame space.
  const heights = rows.map((n) => (attr(n, 'h')?.trim() ? px(num(n, 'h', NaN)) * groupScale : NaN))
  let columns = cols.length
  for (const row of rows) columns = Math.max(columns, children(row, 'tc').length)
  while (cols.length < columns) cols.push(0)
  fillMissing(cols, w)
  fillMissing(heights, h, true)
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0)
  const spans = rows.map(() => Array<() => void>())
  const drawRows = rows.map(() => Array<() => void>())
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
          regions.map((n) => get(n, 'tcTxStyle')).find(Boolean) ??
          (builtIn >= 0 && header && !fillNode(props) ? headerFont : undefined)
        const localFill =
          fillNode(props) ?? cells.map((n) => fillNode(get(n, 'fill'))).find(Boolean)
        const ref = cells.map((n) => get(n, 'fillRef')).find(Boolean)
        const left = x
        const body = get(tc, 'txBody')
        const natural =
          text(page, c, theme, [body], [], tx, a, cellHeight(), false, props, true) ?? 0
        if (last === i + 1) heights[i] = Math.max(heights[i], natural)
        else
          spans[last - 1].push(() => {
            heights[last - 1] += Math.max(0, natural - cellHeight())
          })
        drawRows[i].push(() => {
          const b = cellHeight()
          c.save()
          c.translate(left, 0)
          const stripe =
            (enabled('bandRow') && (i + Number(enabled('firstRow'))) % 2 === 0) ||
            (enabled('bandCol') && (j + Number(enabled('firstCol'))) % 2 === 0)
          const fill =
            builtIn >= 0 && !localFill && !ref
              ? header
                ? base
                : tint(base, stripe ? 0.4 : 0.2)
              : paint(c, theme, localFill ?? matrix(theme, ref), a, b, color(ref, theme))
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
            const border =
              side === 'L'
                ? j
                  ? 'insideV'
                  : 'left'
                : side === 'T'
                  ? i
                    ? 'insideH'
                    : 'top'
                  : side === 'R'
                    ? j + 1 < cols.length
                      ? 'insideV'
                      : 'right'
                    : i + 1 < rows.length
                      ? 'insideH'
                      : 'bottom'
            const edge = cells.map((n) => get(n, 'tcBdr', border)).find(Boolean)
            const direct = get(props, 'ln' + side)
            const fallback = builtIn >= 0 && !direct && !edge
            if (fallback) {
              c.strokeStyle = 'white'
              c.lineWidth = side === 'B' && i === 0 && enabled('firstRow') ? 3 : 1
              c.setLineDash([])
            }
            if (fallback || stroke(c, theme, a, b, direct ?? get(edge, 'ln'), get(edge, 'lnRef'))) {
              c.beginPath()
              c.moveTo(x1, y1)
              c.lineTo(x2, y2)
              c.stroke()
            }
          }
          text(page, c, theme, [body], [], tx, a, b, false, props)
          c.restore()
        })
      }
      x += cols[j] ?? 0
    }
    // Apply a merged cell's deficit only after all rows it spans have
    // their own content minima, regardless of the order of columns.
    for (const grow of spans[i]) grow()
  }
  for (const [i, draw] of drawRows.entries()) {
    for (const render of draw) render()
    c.translate(0, heights[i])
  }
}
