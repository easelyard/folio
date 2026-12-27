import { refreshFonts } from '../fonts/ready.js'
import { paintShape } from '../drawing/shape.js'
import { text } from '../drawing/text.js'
import { fillNode, type Theme } from '../drawing/style.js'
import type { PaintContext } from '../render/pages.js'
import type { TextItem, Picture, Sheet } from '../api.js'
import { diagram } from '../drawing/diagram.js'
import { chartPart, drawChart } from '../charts/chart.js'
import { Images } from '../drawing/images.js'
import {
  attr,
  yes,
  children,
  get,
  num,
  px,
  rel,
  type NodeRef,
  type Package,
} from '../container/package.js'
import { maxRows, maxCols, validIndex } from './grid.js'
import type { SheetLinks } from './links.js'
import type { RangeLookup } from '../charts/model.js'
export function drawings(
  pkg: Package,
  root: Element,
  images: Images,
  themePart: NodeRef,
  lookup: RangeLookup,
  grid: Pick<Sheet, 'name' | 'rowHeight' | 'columnWidth' | 'rows' | 'columns'>,
  links: SheetLinks,
  budget: number,
) {
  let { rows, columns } = grid
  const { rowHeight, columnWidth } = grid
  const pictures: Picture[] = []
  const path = pkg.link(pkg.paths.get(root.ownerDocument)!, undefined, rel(get(root, 'drawing')))
  const drawing = pkg.xml(path)
  for (const anchor of children(drawing)) {
    const shape = children(anchor).find((n) => ['sp', 'cxnSp', 'grpSp'].includes(n.localName))
    const fill = get(anchor, 'pic', 'blipFill')
    const ref = get(anchor, 'graphicFrame', 'graphic', 'graphicData', 'chart')
    const chart = ref && chartPart(pkg, ref)
    const diagramRef = get(anchor, 'graphicFrame', 'graphic', 'graphicData', 'relIds')
    if (!shape && !fill && !chart && !diagramRef) continue
    const from = get(anchor, 'from'),
      to = get(anchor, 'to')
    const coordinate = (n: NodeRef, name: string) => {
      const amount = Number(get(n, name)?.textContent ?? 0)
      return Number.isSafeInteger(amount) ? amount : NaN
    }
    const row = coordinate(from, 'row'),
      col = coordinate(from, 'col')
    if (!validIndex(row, maxRows) || !validIndex(col, maxCols)) continue
    let x = px(from ? coordinate(from, 'colOff') : num(get(anchor, 'pos'), 'x'))
    let y = px(from ? coordinate(from, 'rowOff') : num(get(anchor, 'pos'), 'y'))
    const extent = get(anchor, 'ext') ?? get(anchor, 'pic', 'spPr', 'xfrm', 'ext')
    let width = px(num(extent, 'cx')),
      height = px(num(extent, 'cy'))
    if (!Number.isFinite(x + y)) continue
    if (to) {
      const endCol = coordinate(to, 'col')
      const endRow = coordinate(to, 'row')
      if (
        !validIndex(endCol, maxCols + 1) ||
        !validIndex(endRow, maxRows + 1) ||
        endCol < col ||
        endRow < row
      )
        continue
      width = px(coordinate(to, 'colOff')) - x
      height = px(coordinate(to, 'rowOff')) - y
      for (let i = col; i < endCol; i++) {
        if (--budget < 0) throw Error('Workbook too large')
        width += columnWidth(i)
      }
      for (let i = row; i < endRow; i++) {
        if (--budget < 0) throw Error('Workbook too large')
        height += rowHeight(i)
      }
      rows = Math.min(maxRows, Math.max(rows, endRow + (coordinate(to, 'rowOff') > 0 ? 1 : 0)))
      columns = Math.min(
        maxCols,
        Math.max(columns, endCol + (coordinate(to, 'colOff') > 0 ? 1 : 0)),
      )
    }
    // A horizontal or vertical connector still needs a canvas for its stroke.
    if (shape?.localName === 'cxnSp') {
      if (width === 0) {
        x -= 1
        width = 2
      }
      if (height === 0) {
        y -= 1
        height = 2
      }
    }
    if (!(width > 0 && height > 0) || width > 50000 || height > 50000) continue
    rows = Math.max(rows, row + 1)
    columns = Math.max(columns, col + 1)
    if (!to) {
      let remaining = x + width
      for (let i = col; i < maxCols && remaining > 0; i++) {
        if (--budget < 0) throw Error('Workbook too large')
        remaining -= columnWidth(i)
        columns = Math.max(columns, i + 1)
      }
      remaining = y + height
      for (let i = row; i < maxRows && remaining > 0; i++) {
        if (--budget < 0) throw Error('Workbook too large')
        remaining -= rowHeight(i)
        rows = Math.max(rows, i + 1)
      }
    }
    const textItems: TextItem[] | undefined = shape || chart || diagramRef ? [] : undefined
    const picture: Picture = {
      ...(textItems ? { textItems } : {}),
      row,
      col,
      x,
      y,
      width,
      height,
      async render(canvas) {
        refreshFonts()
        const c = canvas.getContext('2d')
        if (!c) throw Error('Canvas unavailable')
        c.reset()
        if (textItems) {
          c.scale(canvas.width / width, canvas.height / height)
          textItems.length = 0
          const page = {
            canvas: c,
            inverse: c.getTransform().inverse(),
            items: textItems,
            compact: false,
          }
          const theme = { root: get(themePart, 'themeElements'), map: undefined, fonts: pkg.fonts }
          if (chart) await drawChart(page, pkg, chart, theme, width, height, images, lookup)
          else if (diagramRef) await diagram(page, pkg, images, diagramRef, theme, width, height)
          else if (shape) await sheetShape(page, images, theme, shape, width, height)
        } else if (fill)
          await images.draw(c, fill, canvas.width, canvas.height, {
            root: get(themePart, 'themeElements'),
            map: undefined,
          })
      },
    }
    const object = shape ?? get(anchor, 'pic') ?? get(anchor, 'graphicFrame')
    const props = get(object?.firstElementChild, 'cNvPr')
    const click = get(props, 'hlinkClick')
    const id = rel(click)
    if (id && !yes(attr(props, 'hidden')) && !attr(click, 'action')) {
      const target = pkg.link(path, 'hyperlink', id)
      if (target.startsWith('#')) links.add(picture, grid.name, target)
    }
    pictures.push(picture)
  }

  return { pictures, rows, columns, budget }
}

export async function sheetShape(
  page: PaintContext,
  images: Images,
  theme: Theme,
  shape: Element,
  w: number,
  h: number,
  depth = 0,
  groupFill?: NodeRef,
) {
  if (depth > 40) throw Error('Too many nested workbook drawings')
  const group = shape.localName === 'grpSp'
  const pr = get(shape, group ? 'grpSpPr' : 'spPr')
  const xf = get(pr, 'xfrm')
  if (yes(attr(get(shape.firstElementChild, 'cNvPr'), 'hidden'))) return
  const c = page.canvas
  c.save()
  c.translate(w / 2, h / 2)
  c.rotate((num(xf, 'rot') * Math.PI) / 10800000)
  c.scale(yes(attr(xf, 'flipH')) ? -1 : 1, yes(attr(xf, 'flipV')) ? -1 : 1)
  c.translate(-w / 2, -h / 2)
  if (group) {
    const origin = get(xf, 'chOff'),
      extent = get(xf, 'chExt')
    const sx = w / num(extent, 'cx'),
      sy = h / num(extent, 'cy')
    const fill = fillNode(pr) ?? groupFill
    if (Number.isFinite(sx + sy))
      for (const child of children(shape)) {
        if (!['sp', 'cxnSp', 'grpSp', 'pic'].includes(child.localName)) continue
        const transform = get(get(child, 'spPr') ?? get(child, 'grpSpPr'), 'xfrm')
        const off = get(transform, 'off'),
          ext = get(transform, 'ext')
        const width = num(ext, 'cx') * sx,
          height = num(ext, 'cy') * sy
        if (!off || !ext || Math.max(width, height) > 50000) continue
        c.save()
        c.translate(
          (num(off, 'x') - num(origin, 'x')) * sx,
          (num(off, 'y') - num(origin, 'y')) * sy,
        )
        await sheetShape(page, images, theme, child, width, height, depth + 1, fill)
        c.restore()
      }
  } else {
    c.save()
    const [x, y, tw, th] = await paintShape(c, theme, images, undefined, {
      shape,
      chain: [shape],
      props: [pr],
      pr,
      groupFill,
      groupScale: 1,
      w,
      h,
    })
    c.restore()
    c.translate(x, y)
    text(page, c, theme, [get(shape, 'txBody')], [], get(shape, 'style', 'fontRef'), tw, th)
  }
  c.restore()
}
