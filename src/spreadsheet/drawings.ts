import { anchoredPicture, type PictureBox, type AnchorEnd, type AnchorMap } from './anchors.js'
import { refreshFonts } from '../fonts/ready.js'
import { paintShape, plainPicture, pictureTurn } from '../drawing/shape.js'
import { text } from '../drawing/text.js'
import { geometry } from '../drawing/presets.js'
import { fillNode, pictureStroke, type Theme } from '../drawing/style.js'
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
  const anchors: AnchorMap = new Map()
  const theme = { root: get(themePart, 'themeElements'), map: undefined, fonts: pkg.fonts }
  const path = pkg.link(pkg.paths.get(root.ownerDocument)!, undefined, rel(get(root, 'drawing')))
  const drawing = pkg.xml(path)
  for (const anchor of children(drawing)) {
    const shape = children(anchor).find((n) => ['sp', 'cxnSp', 'grpSp'].includes(n.localName))
    const pic = get(anchor, 'pic')
    const fill = get(pic, 'blipFill')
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
    const xf = get(pic, 'spPr', 'xfrm')
    const extent = get(anchor, 'ext') ?? get(xf, 'ext')
    let width = px(num(extent, 'cx')),
      height = px(num(extent, 'cy'))
    if (!Number.isFinite(x + y)) continue
    let right = 0,
      bottom = 0
    let end: AnchorEnd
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
      const mode =
        anchor.localName === 'twoCellAnchor' ? (attr(anchor, 'editAs') ?? 'twoCell') : undefined
      if (mode === 'absolute') end = 'absolute'
      else if (mode === 'twoCell') end = { col: endCol, row: endRow }
      // Cached offsets can exceed the current cell size after reflow.
      // All editAs modes start from the same two bounded markers.
      x = Math.min(x, columnWidth(col))
      y = Math.min(y, rowHeight(row))
      right = Math.min(px(coordinate(to, 'colOff')), endCol < maxCols ? columnWidth(endCol) : 0)
      bottom = Math.min(px(coordinate(to, 'rowOff')), endRow < maxRows ? rowHeight(endRow) : 0)
      width = right - x
      height = bottom - y
      for (let i = col; i < endCol; i++) {
        if (--budget < 0) throw Error('Workbook too large')
        width += columnWidth(i)
      }
      for (let i = row; i < endRow; i++) {
        if (--budget < 0) throw Error('Workbook too large')
        height += rowHeight(i)
      }
      rows = Math.min(maxRows, Math.max(rows, endRow + (bottom > 0 ? 1 : 0)))
      columns = Math.min(maxCols, Math.max(columns, endCol + (right > 0 ? 1 : 0)))
    }
    const object = shape ?? pic ?? get(anchor, 'graphicFrame')
    const props = get(object?.firstElementChild, 'cNvPr')
    const hidden = yes(attr(props, 'hidden'))
    const framed = pic && fill && !hidden && !plainPicture(pic) ? pic : undefined
    const drawable = shape ?? framed
    const transform = shape
      ? get(shape, shape.localName === 'grpSp' ? 'grpSpPr' : 'spPr', 'xfrm')
      : framed && xf
    const rotation = num(transform, 'rot')
    const turn = pictureTurn(rotation)
    const diagonal = rotation % 5400000 !== 0
    const enclose = !!framed || diagonal
    const preset = attr(get(shape, 'spPr', 'prstGeom'), 'prst')
    // Connectors may use either element. Keep a zero axis in their
    // local geometry while allowing space for the pen on the canvas.
    const line =
      shape?.localName === 'cxnSp' ||
      (shape?.localName === 'sp' &&
        /^(line|lineInv|(?:straight|bent|curved)Connector[1-5])$/.test(preset ?? ''))
    const create = (
      { x, y, width, height }: PictureBox,
      geometry: PictureBox,
    ): Picture | undefined => {
      if (line && !geometry.width && !geometry.height) return
      let w = line ? geometry.width : width,
        h = line ? geometry.height : height
      // Worksheet anchors already include the nearest quarter turn.
      // Recover the local frame only here. Group children have their own
      // unrotated extents in the group's coordinate space.
      if (turn) [w, h] = [h, w]
      if (enclose) {
        const angle = (rotation * Math.PI) / 10800000
        const dx = Math.abs(Math.cos(angle)),
          dy = Math.abs(Math.sin(angle))
        const pen = framed ? pictureStroke(theme, framed) : 0
        const bw = w + 2 * pen,
          bh = h + 2 * pen
        const outerW = diagonal ? dx * bw + dy * bh : width + 2 * pen
        const outerH = diagonal ? dx * bh + dy * bw : height + 2 * pen
        if (!(outerW > 0 && outerH > 0) || Math.max(outerW, outerH) > 50000) return
        const extraX = (outerW - width) / 2,
          extraY = (outerH - height) / 2
        x -= extraX
        y -= extraY
        width = outerW
        height = outerH
      }
      const textItems: TextItem[] | undefined = shape || chart || diagramRef ? [] : undefined
      return {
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
          if (pic && hidden) return
          if (textItems || framed) {
            c.scale(canvas.width / width, canvas.height / height)
            if (textItems) textItems.length = 0
            const page = {
              canvas: c,
              inverse: c.getTransform().inverse(),
              items: textItems ?? [],
              compact: false,
            }
            if (chart) await drawChart(page, pkg, chart, theme, width, height, images, lookup)
            else if (diagramRef) await diagram(page, pkg, images, diagramRef, theme, width, height)
            else if (drawable) {
              c.translate((width - w) / 2, (height - h) / 2)
              await sheetShape(page, images, theme, drawable, w, h)
            }
          } else if (fill) await images.draw(c, fill, canvas.width, canvas.height, theme)
        },
      }
    }
    const picture = anchoredPicture(
      anchors,
      { x, y, width, height },
      end,
      line,
      create,
      line ? Math.max(2, pictureStroke(theme, shape)) : undefined,
    )
    if (!picture) continue
    // Continue from the end marker when a two-cell picture overhangs.
    // Its interior columns and rows have already been measured.
    if (!to) {
      right = picture.x + picture.width
      bottom = picture.y + picture.height
    }
    if (enclose) {
      // Cover both the original anchor and ink extending beyond it.
      const extraX = (picture.width - width) / 2,
        extraY = (picture.height - height) / 2
      right += Math.max(0, to ? extraX : -extraX)
      bottom += Math.max(0, to ? extraY : -extraY)
    }
    rows = Math.max(rows, row + 1)
    columns = Math.max(columns, col + 1)
    if (!to || enclose) {
      for (let i = to ? coordinate(to, 'col') : col; i < maxCols && right > 0; i++) {
        if (--budget < 0) throw Error('Workbook too large')
        right -= columnWidth(i)
        columns = Math.max(columns, i + 1)
      }
      for (let i = to ? coordinate(to, 'row') : row; i < maxRows && bottom > 0; i++) {
        if (--budget < 0) throw Error('Workbook too large')
        bottom -= rowHeight(i)
        rows = Math.max(rows, i + 1)
      }
    }
    const click = get(props, 'hlinkClick')
    const id = rel(click)
    if (id && !hidden && !attr(click, 'action')) {
      const target = pkg.link(path, 'hyperlink', id)
      if (target.startsWith('#')) links.add(picture, grid.name, target)
    }
    pictures.push(picture)
  }

  return { pictures, anchors, rows, columns, budget }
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
      pictureMode: shape.localName === 'pic' ? 'document' : undefined,
      w,
      h,
    })
    c.restore()
    const body = get(shape, 'txBody')
    if (body) {
      let width = tw,
        height = th
      if (body.namespaceURI?.endsWith('/spreadsheetDrawing')) {
        // Resolve all group flips in worksheet units. The output canvas
        // may have different horizontal and vertical scales.
        const m = page.inverse.multiply(c.getTransform())
        if (yes(attr(get(body, 'bodyPr'), 'upright'))) {
          const turn = (v: number) =>
            pictureTurn(Math.round((Math.atan2(v, m.a) * 10800000) / Math.PI))
          const local = turn(m.b)
          let cx = x + tw / 2,
            cy = y + th / 2
          // At a reflected diagonal the local and sheet axes can round
          // to different quarter turns. Evaluate the text guides in
          // the sheet-oriented frame, keeping the same shape center.
          if (local !== turn(-m.c)) {
            const [left, top, rw, rh] = geometry(pr, h, w).rect
            width = rw
            height = rh
            cx = left + (rw - h + w) / 2
            cy = top + (rh - w + h) / 2
          }
          if (local) [width, height] = [height, width]
          const center = m.transformPoint({ x: cx, y: cy })
          c.setTransform(page.inverse.inverse())
          c.translate(center.x - width / 2, center.y - height / 2)
        } else {
          c.translate(x, y)
          // A vertical flip includes a half turn. Remove only the
          // reflection about the text rectangle, preserving that turn.
          if (m.a * m.d < m.b * m.c) {
            c.translate(tw, 0)
            c.scale(-1, 1)
          }
        }
      } else c.translate(x, y)
      text(page, c, theme, [body], [], get(shape, 'style', 'fontRef'), width, height)
    }
  }
  c.restore()
}
