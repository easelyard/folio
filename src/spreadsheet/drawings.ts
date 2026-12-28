import { anchoredPicture, type PictureBox, type AnchorEnd, type AnchorMap } from './anchors.js'
import { checkboxAnchors, checkboxInset, paintCheckbox, type Checkboxes } from './checkboxes.js'
import { refreshFonts } from '../fonts/ready.js'
import { paintShape, plainPicture, pictureTurn } from '../drawing/shape.js'
import { text } from '../drawing/text.js'
import { geometry } from '../drawing/presets.js'
import { connectorBounds } from '../drawing/markers.js'
import { fillNode, pictureStroke, resolveStroke, type Theme } from '../drawing/style.js'
import type { PaintContext } from '../render/pages.js'
import type { TextItem, Picture, Sheet } from '../api.js'
import { diagram } from '../drawing/diagram.js'
import { chartChoice, chartEx } from '../charts/extended.js'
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

function connector(shape: NodeRef) {
  const preset = attr(get(shape, 'spPr', 'prstGeom'), 'prst')
  // Connectors may use either element. Keep a zero axis in their
  // local geometry while allowing space for the pen on the canvas.
  return (
    shape?.localName === 'cxnSp' ||
    (shape?.localName === 'sp' &&
      /^(line|lineInv|(?:straight|bent|curved)Connector[1-5])$/.test(preset ?? ''))
  )
}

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
  const sheet = pkg.paths.get(root.ownerDocument)!
  const path = pkg.link(sheet, undefined, rel(get(root, 'drawing')))
  const { anchors: items, boxes, captions } = checkboxAnchors(pkg, sheet, root, pkg.xml(path))
  for (const node of items) {
    const outer = node.localName === 'AlternateContent'
    const holder = chartChoice(outer ? node : get(node, 'AlternateContent'), outer) ?? node
    const anchor = outer ? holder : node
    const shape = children(anchor).find((n) => ['sp', 'cxnSp', 'grpSp'].includes(n.localName))
    const pic = get(anchor, 'pic')
    const fill = get(pic, 'blipFill')
    const ref = get(holder, 'graphicFrame', 'graphic', 'graphicData', 'chart')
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
    const object = shape ?? pic ?? get(holder, 'graphicFrame')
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
    const line = connector(shape)
    const strokes = line || shape?.localName === 'grpSp'
    const caption = captions?.has(anchor)
    const enclose = !!framed || diagonal || strokes || caption
    const create = ({ x, y, width, height }: PictureBox, box: PictureBox): Picture | undefined => {
      if (line && !box.width && !box.height) return
      let w = line ? box.width : width,
        h = line ? box.height : height
      // Worksheet anchors already include the nearest quarter turn.
      // Recover the local frame only here. Group children have their own
      // unrotated extents in the group's coordinate space.
      if (turn) [w, h] = [h, w]
      const cx = x + width / 2,
        cy = y + height / 2
      if (framed || diagonal) {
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
      if (strokes && shape) {
        let right = x + width,
          bottom = y + height
        const origin = new DOMMatrix().translate(cx - w / 2, cy - h / 2)
        for (const frame of frames(shape, w, h, boxes, origin)) {
          if (!connector(frame.shape)) continue
          const ln = get(frame.pr, 'ln')
          const pen = resolveStroke(theme, ln, get(frame.shape, 'style', 'lnRef'), {
            connector: true,
          })
          if (!pen?.width) continue
          const { paths } = geometry(frame.pr, frame.w, frame.h, { connector: true, trace: true })
          for (const part of paths)
            connectorBounds(part, ln, pen, frame.map, (u, v) => {
              x = Math.min(x, u)
              y = Math.min(y, v)
              right = Math.max(right, u)
              bottom = Math.max(bottom, v)
            })
        }
        width = right - x
        height = bottom - y
        if (!(width > 0 && height > 0) || Math.max(width, height) > 50000) return
      }
      if (caption) {
        width += checkboxInset
        if (width > 50000) return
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
          if ((pic || chartEx(ref)) && hidden) return
          if (textItems || framed) {
            c.scale(canvas.width / width, canvas.height / height)
            if (textItems) textItems.length = 0
            const page = {
              canvas: c,
              inverse: c.getTransform().inverse(),
              items: textItems ?? [],
              compact: false,
            }
            if (chart)
              await drawChart(page, pkg, chart, theme, width, height, images, lookup, 'worksheet')
            else if (diagramRef) await diagram(page, pkg, images, diagramRef, theme, width, height)
            else if (drawable) {
              c.translate(cx - x - w / 2, cy - y - h / 2)
              await sheetShape(page, images, theme, drawable, w, h, boxes)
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
      line && shape ? Math.max(2, pictureStroke(theme, shape)) : undefined,
    )
    if (!picture) continue
    // Continue from the end marker when a two-cell picture overhangs.
    // Its interior columns and rows have already been measured.
    if (!to) {
      right = x + width
      bottom = y + height
    }
    if (enclose) {
      // A marker can overhang just one side of the anchor.
      right += Math.max(0, picture.x + picture.width - (x + width))
      bottom += Math.max(0, picture.y + picture.height - (y + height))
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
    if (id && !hidden && !(shape && boxes?.has(shape)) && !attr(click, 'action')) {
      const target = pkg.link(path, 'hyperlink', id)
      if (target.startsWith('#')) links.add(picture, grid.name, target)
    }
    pictures.push(picture)
  }

  return { pictures, anchors, rows, columns, budget }
}

// Layout and paint use the same child frames, including nested
// rotations and flips. The pen stays in sheet pixels.
function* frames(
  shape: Element,
  w: number,
  h: number,
  boxes?: Checkboxes,
  parent = new DOMMatrix(),
  depth = 0,
  groupFill?: NodeRef,
): Generator<{
  shape: Element
  pr: NodeRef
  groupFill: NodeRef
  map: DOMMatrix
  w: number
  h: number
}> {
  if (depth > 40) throw Error('Too many nested workbook drawings')
  const group = shape.localName === 'grpSp'
  const pr = get(shape, group ? 'grpSpPr' : 'spPr')
  const xf = get(pr, 'xfrm')
  const check = boxes?.get(shape)
  if (check === 'hidden' || (!check && yes(attr(get(shape.firstElementChild, 'cNvPr'), 'hidden'))))
    return
  const map = parent
    .translate(w / 2, h / 2)
    .rotate(num(xf, 'rot') / 60000)
    .scale(yes(attr(xf, 'flipH')) ? -1 : 1, yes(attr(xf, 'flipV')) ? -1 : 1)
    .translate(-w / 2, -h / 2)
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
        const position = map.translate(
          (num(off, 'x') - num(origin, 'x')) * sx,
          (num(off, 'y') - num(origin, 'y')) * sy,
        )
        yield* frames(child, width, height, boxes, position, depth + 1, fill)
      }
  } else yield { shape, pr, groupFill, map, w, h }
}

export async function sheetShape(
  page: PaintContext,
  images: Images,
  theme: Theme,
  root: Element,
  width: number,
  height: number,
  boxes?: Checkboxes,
) {
  const c = page.canvas
  for (const { shape, pr, groupFill, map, w, h } of frames(root, width, height, boxes)) {
    c.save()
    c.transform(map.a, map.b, map.c, map.d, map.e, map.f)
    c.save()
    const [x, y, tw, th] = await paintShape(c, theme, images, undefined, {
      shape,
      chain: [shape],
      props: [pr],
      pr,
      groupFill,
      groupScale: 1,
      worksheet: shape.namespaceURI?.endsWith('/spreadsheetDrawing'),
      pictureMode: shape.localName === 'pic' ? 'document' : undefined,
      w,
      h,
    })
    c.restore()
    const check = boxes?.get(shape)
    if (check) paintCheckbox(c, check, w, h)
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
      if (check) {
        c.beginPath()
        c.translate(checkboxInset, 0)
        c.rect(0, 0, width, height)
        c.clip()
      }
      text(
        page,
        c,
        theme,
        [body],
        [],
        get(shape, 'style', 'fontRef'),
        width,
        height,
        false,
        undefined,
        false,
        undefined,
        undefined,
        undefined,
        !!check,
      )
    }
    c.restore()
  }
}
