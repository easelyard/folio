import { attr, children, get, num, rel, yes } from '../container/package.js'
import { LegacyParts } from '../container/legacy.js'
import { setVmlTone } from '../drawing/bitmap.js'
import type { Item } from './model.js'
import { fontIdentity, windowsCell } from '../fonts/metrics.js'
import { documentCells, fontWarnings } from '../fonts/fallback.js'
import { latinFallback, localCjkFallback, substitute } from '../fonts/family.js'
import { readyFont } from '../fonts/ready.js'
import { measureBounds, paintText } from '../render/advances.js'
import { layoutCanvas, prepareText, record, type PaintContext } from '../render/pages.js'
import { cellHeight } from './characters.js'
import type { Layout } from './paragraph.js'
import type { Sheet } from './pagination.js'
import { layoutTextBox } from './textBox.js'
import { decoration, pair, shapeType } from './vmlGeometry.js'
import { coordinates, degrees, disabled, length, opacity, style, vmlPaint } from './vmlStyle.js'

type Frame = Extract<Item, { kind: 'image' }>

// Keep each grouped label's orientation with its original XML path.
const groupAxes = new WeakMap<Element, DOMMatrixReadOnly>()

// Word stores relative offsets in tenths of a percent. Negative
// sentinels (-100000 and -100001) leave the normal alignment active.
function relativeOffset(css: ReturnType<typeof style>, edge: 'left' | 'top') {
  const raw = css('mso-' + edge + '-percent')
  const value = Number(raw)
  if (raw && Math.abs(value) < 100000) return value / 1000
}

function alignment(value: string, horizontal: boolean, even: boolean) {
  if (value !== 'inside' && value !== 'outside') return value
  const start = (value === 'inside') !== even
  return horizontal ? (start ? 'left' : 'right') : start ? 'top' : 'bottom'
}

// The paragraph can move to the opposite page after layout. Preserve
// any later translation from a repeated story when selecting its frame.
const evenFrames = new WeakMap<Element, Frame>()
export function vmlFrame(item: Item, even: boolean): Item {
  const alt = even && item.kind === 'image' && evenFrames.get(item.fill)
  return alt ? { ...alt, x: item.x + alt.x, y: item.y + alt.y } : item
}

// VML groups position their children in a scaled, rotated coordinate
// system. Word lays out each text story upright in its resulting frame.
export function vmlTextBoxes(
  layout: Layout,
  pict: Element,
  sheet: Sheet,
  grid: number,
  cursor: { x: number; top: number; items: Item[] },
  floats: Item[],
  lineHeight: number,
  columnWidth: number,
) {
  if (pict.closest('*|txbxContent')) return false
  // Only standalone, unwrapped picture frames belong to this floating story.
  const pictures = pict.getElementsByTagNameNS('*', 'imagedata')
  const picture = pictures[0]
  const shape = picture && !picture.closest('*|txbxContent') ? picture.parentElement : undefined
  if (shape) {
    const wrap = attr(get(shape, 'wrap'), 'type')
    if (
      pictures.length !== 1 ||
      shape.parentElement !== pict ||
      shape.localName !== 'shape' ||
      shape.namespaceURI !== 'urn:schemas-microsoft-com:vml' ||
      picture.namespaceURI !== shape.namespaceURI ||
      !rel(picture) ||
      style(shape)('position') !== 'absolute' ||
      (wrap && wrap !== 'none') ||
      get(shape, 'textbox') ||
      get(shape, 'textpath') ||
      children(pict).some(
        (n) => n !== shape && n.localName !== 'shapetype' && n.namespaceURI === shape.namespaceURI,
      )
    )
      return false
  }
  const types = new Map(
    Array.from(pict.getElementsByTagNameNS('*', 'shapetype'), (t) => ['#' + attr(t, 'id'), t]),
  )
  const parts = new LegacyParts()
  const add = parts.add.bind(parts)
  const story = pict.getElementsByTagNameNS('*', 'txbxContent')[0]
  const before = floats.length
  let handledStory = false
  type Placed = { item: Frame; w: number; h: number; ow: number; oh: number }
  function frame(
    root: Element,
    css: ReturnType<typeof coordinates>,
    first?: Placed,
  ): Placed | undefined {
    const even = !!first
    let alternate = false
    const anchor = pict.ownerDocument.createElement('anchor')
    const z = parseInt(css('z-index'), 10) || 0
    anchor.setAttribute('relativeHeight', String(z))
    // Store page offsets on the same anchor that pagination reads for
    // DrawingML. Story-relative offsets travel with the paragraph.
    function axis(horizontal: boolean) {
      const start = horizontal ? 'left' : 'top',
        end = horizontal ? 'right' : 'bottom'
      const dimension = horizontal ? 'width' : 'height'
      const position = horizontal ? 'mso-position-horizontal' : 'mso-position-vertical'
      const range = (basis: string, sizing = false) => {
        const size = sheet[dimension]
        if (basis === 'inner-margin-area' || basis === 'outer-margin-area') {
          alternate = true
          // For a size percentage, Word uses the opposite horizontal
          // margin and the inside vertical margin for both vertical names.
          const inside = sizing
            ? !horizontal || basis === 'outer-margin-area'
            : basis === 'inner-margin-area'
          basis = (inside !== even ? start : end) + '-margin-area'
        }
        if (basis === start + '-margin-area') return [0, sheet[start]]
        if (basis === end + '-margin-area') return [size - sheet[end], sheet[end]]
        return basis === 'page' ? [0, size] : [sheet[start], size - sheet[start] - sheet[end]]
      }
      const percent = Number(css('mso-' + dimension + '-percent'))
      const size =
        percent > 0
          ? (range(css('mso-' + dimension + '-relative'), true)[1] * percent) / 1000
          : length(css(dimension))
      function place(extent: number, original: number) {
        const relative = relativeOffset(css, start)
        const raw = relative === undefined ? css(position) : ''
        const align = alignment(raw, horizontal, even)
        const basis = css(position + '-relative')
        const [origin, room] = range(basis)
        const mirrored = align !== raw
        alternate ||= mirrored
        // A relative position places the turned frame's leading edge.
        const offset =
          relative === undefined
            ? length(css('margin-' + start) || css(start)) + (size - original) / 2
            : relative * room
        const aligned = (space: number) =>
          align === 'center'
            ? (space - extent) / 2
            : align === end
              ? space - extent
              : align === start
                ? 0
                : offset
        if (basis === 'char') return cursor.x + aligned(0)
        if (basis === 'line') {
          const previous = cursor.items.at(-1)
          return (
            cursor.top +
            aligned(
              previous?.kind === 'text'
                ? cellHeight(previous.font)
                : (previous?.height ?? lineHeight),
            )
          )
        }
        if (horizontal && root === shape && (!basis || basis === 'text' || basis === 'column')) {
          add(anchor, 'positionH', { relativeFrom: 'column' })
          return aligned(columnWidth)
        }
        if (!basis || basis === 'text') {
          return horizontal ? aligned(room) : raw === 'top' ? 0 : offset
        }
        let value = origin + aligned(room)
        if (!horizontal && mirrored && basis === 'page') {
          // Body frames use half the header or footer distance.
          // Repeating stories use a quarter inch from the page edge.
          const edge = align === 'top' ? sheet.header : sheet.footer
          const inset = layout.decoration ? 24 : edge / 2
          value += align === 'top' ? inset : -inset
        }
        const bottom = !horizontal && basis === 'margin' && align === 'bottom'
        const pos = add(anchor, horizontal ? 'positionH' : 'positionV', {
          relativeFrom: bottom ? 'margin' : 'page',
        })
        if (bottom) {
          add(pos, 'align').textContent = 'bottom'
          return value - origin
        }
        add(pos, 'posOffset').textContent = String(value * 9525)
        return value
      }
      return { size, place }
    }
    const horizontal = axis(true),
      vertical = axis(false)
    const frames: Frame[] = []
    const group = add(anchor, 'wgp')
    const w = horizontal.size,
      h = vertical.size
    if (!(w >= 0 && h >= 0 && w + h > 0 && Math.max(w, h) < 100000)) return
    function visit(
      node: Element,
      props: typeof css,
      width: number,
      height: number,
      parent: DOMMatrix,
      depth: number,
    ) {
      if (depth > 40) throw Error('Excessive drawing nesting')
      if (props('visibility') === 'hidden' || props('display') === 'none') {
        // Prevent the paragraph fallback from making a hidden story inline.
        handledStory ||= node === shape || (!!story && node.contains(story))
        return
      }
      const flip = props('flip')
      const axes = parent
        .scale(flip.includes('x') ? -1 : 1, flip.includes('y') ? -1 : 1)
        .rotate(degrees(props('rotation')))
      if (node.localName === 'group') {
        const [cx, cy] = pair(node, 'coordsize', '1000,1000')
        const [ox, oy] = pair(node, 'coordorigin', '0,0')
        const sx = width / cx,
          sy = height / cy
        if (!(sx > 0 && sy > 0 && Number.isFinite(sx + sy))) return
        for (const child of children(node)) {
          const loc = coordinates(child)
          // The center stays in group coordinates. A quarter-turned
          // drawing takes the other axis's scale for each local edge.
          // Text frames already apply their own orientation below.
          const dx = length(loc('width')),
            dy = length(loc('height'))
          const x = (length(loc('left')) - ox) * sx + (dx * sx - width) / 2
          const y = (length(loc('top')) - oy) * sy + (dy * sy - height) / 2
          const swap = Math.round(degrees(loc('rotation')) / 90) % 2 !== 0 && !get(child, 'textbox')
          const cw = dx * (swap ? sy : sx),
            ch = dy * (swap ? sx : sy)
          if (
            cw >= 0 &&
            ch >= 0 &&
            cw + ch > 0 &&
            Math.max(cw, ch, Math.abs(x), Math.abs(y)) < 100000
          )
            visit(child, loc, cw, ch, axes.translate(x, y), depth + 1)
        }
        return
      }
      if (node === shape && picture) {
        if (!width || !height || !Number.isFinite(axes.a + axes.b + axes.c + axes.d)) return
        // The original part owns the relationship and the decoded bitmap.
        setVmlTone(picture)
        const rot = Math.round((Math.atan2(axes.b, axes.a) * 10800000) / Math.PI)
        const mirrored = axes.a * axes.d < axes.b * axes.c
        if (rot || mirrored)
          add(add(group, 'grpSpPr'), 'xfrm', { rot, flipV: mirrored ? '1' : undefined })
        frames.push({
          kind: 'image',
          fill: picture,
          width,
          height,
          x: -width / 2,
          y: -height / 2,
          behind: false,
        })
        return
      }
      const path = get(node, 'textpath')
      const type = types.get(attr(node, 'type') ?? '')
      if (
        path &&
        !get(node, 'textbox') &&
        attr(path, 'string') &&
        node.localName === 'shape' &&
        (attr(node, 'type') === '#_x0000_t136' ||
          shapeType(type) === '136' ||
          shapeType(node) === '136')
      ) {
        const label = attr(path, 'string')!
        if (
          label.length > 65536 ||
          !label.trim() ||
          !width ||
          !height ||
          disabled(attr(path, 'on')) ||
          !(opacity(node) > 0)
        )
          return
        frames.push({
          kind: 'image',
          fill: path,
          width,
          height,
          x: axes.e - width / 2,
          y: axes.f - height / 2,
          behind: false,
        })
        if (depth) {
          groupAxes.set(path, axes)
          return
        }
        const a = Math.abs(axes.a),
          b = Math.abs(axes.b)
        const w = a * width + b * height,
          h = b * width + a * height
        return [w, h, w, h]
      }
      const box = get(node, 'textbox'),
        content = get(box, 'txbxContent')
      const fill = add(group, 'wsp')
      const pr = add(fill, 'spPr')
      if (!box) {
        if (path || node.namespaceURI !== 'urn:schemas-microsoft-com:vml') return
        const brush = get(node, 'fill') ?? get(type, 'fill')
        const paint = (attr(brush, 'type') ?? 'solid').toLowerCase()
        // Never resolve a link or synthesize a picture fill.
        if (rel(brush) || attr(brush, 'src') || (paint !== 'solid' && paint !== 'gradient')) return
        const kind = decoration(add, pr, node, type, width, height)
        if (!kind) return
        let rot = Math.round((Math.atan2(axes.b, axes.a) * 10800000) / Math.PI)
        let mirrored = axes.a * axes.d < axes.b * axes.c
        // Axis-aligned VML rectangles start their dash pattern at their
        // lower-left corner even after a rotation or reflection.
        if (kind === 'rect' && rot % 5400000 === 0 && paint !== 'gradient') {
          if (rot % 10800000) [width, height] = [height, width]
          rot = 0
          mirrored = true
        }
        add(pr, 'xfrm', {
          rot,
          flipV: mirrored ? '1' : undefined,
        })
        vmlPaint(add, pr, node, type, width, height, kind)
        frames.push({
          kind: 'image',
          fill,
          width,
          height,
          x: axes.e - width / 2,
          y: axes.f - height / 2,
          behind: false,
        })
        return
      }
      if (!width || !height || !content || !['shape', 'rect', 'oval'].includes(node.localName))
        return
      const flow = style(box)
      const turn =
        flow('layout-flow') === 'vertical'
          ? flow('mso-layout-flow-alt') === 'bottom-to-top'
            ? -1
            : 1
          : 0
      // Round the orientation before reflecting the inset edges. This
      // keeps a shape at a half-quadrant tie in the same layout frame.
      const direction = axes.a * axes.d < axes.b * axes.c ? -1 : 1
      const angle = Math.round((direction * Math.atan2(axes.b, axes.a) * 2) / Math.PI + 1e-10)
      const swap = angle % 2 !== 0
      if (swap) [width, height] = [height, width]
      // Rotate the frame only for vertical flow. Keep the original
      // XML story for run styles, relationships, numbering and fields.
      if (turn) add(pr, 'xfrm', { rot: turn * 5400000 })
      const oval = node.localName === 'oval'
      add(pr, 'prstGeom', { prst: oval ? 'ellipse' : 'rect' })
      vmlPaint(add, pr, node, type, width, height)
      const inset = attr(box, 'inset')?.split(',')
      const ins = [9.6, 4.8, 9.6, 4.8].map((d, k) =>
        inset?.[k]?.trim() ? length(inset[k].trim()) : d,
      )
      // VML insets are physical edges in the unrotated shape.
      const [l, t, r, b] = ins.map((_, k) => ins[(direction * (k + turn) - angle + 8) % 4] * 9525)
      // VML inscribes the text rectangle after insetting the ellipse.
      // DrawingML applies the insets to the inscribed rectangle.
      const pen = num(get(pr, 'ln'), 'w')
      const cut = oval ? (1 - Math.SQRT1_2) / 2 : 0
      const dx = (l + r + pen) * cut,
        dy = (t + b + pen) * cut
      const align = props('v-text-anchor')
      const body = add(fill, 'bodyPr', {
        lIns: l - dx,
        tIns: t - dy,
        rIns: r - dx,
        bIns: b - dy,
        anchor: align === 'middle' ? 'ctr' : align === 'bottom' ? 'b' : 't',
      })
      const fit = flow('mso-fit-shape-to-text')
      if (fit === 't' || yes(fit)) add(body, 'spAutoFit')
      const item: Frame = {
        kind: 'image',
        fill,
        width: turn ? height : width,
        height: turn ? width : height,
        x: 0,
        y: 0,
        behind: false,
      }
      layoutTextBox(layout, item, content, grid, turn !== 0)
      handledStory = true
      const shift = turn ? (item.height - item.width) / 2 : 0
      item.x = axes.e - width / 2 + shift
      item.y = axes.f - height / 2 - shift
      frames.push(item)
      return [width, height, turn ? item.height : item.width, turn ? item.width : item.height]
    }
    // Reuse list numbers when measuring a text box at both widths.
    if (alternate && story && !layout.decoration) layout.columnStyles ??= new WeakMap()
    // Only a size percentage relative to an alternating margin can
    // require a second layout of the story or drawing.
    // A picture also needs its rotation on the alternate page's group.
    const reuse = first && root !== shape && first.w === w && first.h === h
    const [ow, oh, width, height] = reuse
      ? [first.ow, first.oh, first.item.width, first.item.height]
      : (visit(root, css, w, h, new DOMMatrix(), 0) ??
        (Math.round(degrees(css('rotation')) / 90) % 2 ? [h, w, h, w] : [w, h, w, h]))
    if (!reuse && !frames.length) return
    for (const item of frames) {
      item.x += ow / 2
      item.y += oh / 2
    }
    const x = horizontal.place(width, ow),
      y = vertical.place(height, oh)
    if (!Number.isFinite(x + y)) return
    const item: Frame = {
      kind: 'image',
      fill: group,
      behind: z < 0,
      x,
      y,
      width,
      height,
      textBox: reuse ? first.item.textBox : frames,
    }
    const placed = { item, w, h, ow, oh }
    if (!even && alternate) {
      const other = frame(root, css, placed)?.item
      if (other) evenFrames.set(group, { ...other, x: other.x - x, y: other.y - y })
    }
    return placed
  }
  for (const root of children(pict)) {
    const css = coordinates(root)
    if (css('position') !== 'absolute') continue
    const styles = layout.columnStyles
    try {
      const placed = frame(root, css)
      if (placed) floats.push(placed.item)
    } finally {
      layout.columnStyles = styles
    }
  }
  // Decorations may share a pict with an inline or unsupported text box.
  // Preserve the paragraph's text fallback when no story was laid out.
  return handledStory || (!story && floats.length > before)
}

// Word aligns the union of the upright frame and the rotated ink.
// A rotated TextMetrics rectangle includes the glyphs' empty corners.
// Sample the label alone at a fixed resolution independent of page scale.
const masks = new WeakMap<PaintContext, { ctx: CanvasRenderingContext2D; remaining: number }>()

function pathFont(target: CanvasRenderingContext2D, source: CanvasRenderingContext2D) {
  target.font = source.font
  target.fontKerning = source.fontKerning
  target.letterSpacing = source.letterSpacing
}

// Fit the original 256px face independently of the outer page and
// group transforms. Other shapes share the page's measurement canvas.
function pathMetrics(page: PaintContext, text: string) {
  const layout = layoutCanvas(page)
  layout.save()
  try {
    pathFont(layout, page.canvas)
    return measureBounds(layout, text)
  } finally {
    layout.restore()
  }
}

function alignPath(
  page: PaintContext,
  shape: ReturnType<typeof style>,
  w: number,
  h: number,
  rotation: number,
  even: boolean,
  draw: (ctx: CanvasRenderingContext2D) => void,
) {
  const angle = ((rotation % 180) + 180) % 180
  if (!(angle % 90)) return
  const x =
    relativeOffset(shape, 'left') === undefined
      ? alignment(shape('mso-position-horizontal'), true, even)
      : ''
  const vertical = relativeOffset(shape, 'top') === undefined ? shape('mso-position-vertical') : ''
  const basis = shape('mso-position-vertical-relative')
  // Story-relative vertical offsets use the paragraph origin.
  const y =
    (!basis || basis === 'text') && vertical !== 'top' ? '' : alignment(vertical, false, even)
  if (!/^(left|center|right)$/.test(x) && !/^(top|center|bottom)$/.test(y)) return
  const size = 256
  let mask = masks.get(page)
  if (!mask) {
    const canvas = page.canvas.canvas.ownerDocument.createElement('canvas')
    canvas.width = canvas.height = size
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return
    prepareText(ctx, 'alphabetic')
    // Bound both the allocation and total readback for a single page.
    mask = { ctx, remaining: 32 }
    masks.set(page, mask)
  }
  if (mask.remaining-- <= 0) return
  const radians = (angle * Math.PI) / 180
  const a = Math.abs(Math.cos(radians)),
    b = Math.abs(Math.sin(radians))
  const width = w * a + h * b,
    height = w * b + h * a
  const { ctx } = mask
  ctx.resetTransform()
  ctx.clearRect(0, 0, size, size)
  ctx.translate(size / 2, size / 2)
  ctx.scale(size / width, size / height)
  pathFont(ctx, page.canvas)
  draw(ctx)
  let data: Uint8ClampedArray
  try {
    data = ctx.getImageData(0, 0, size, size).data
  } catch {
    mask.remaining = 0
    return
  }
  let left = size,
    top = size,
    right = 0,
    bottom = 0
  for (let p = 3; p < data.length; p += 4) {
    if (data[p] < 16) continue
    const i = (p >> 2) % size,
      j = Math.floor(p / (4 * size))
    left = Math.min(left, i)
    top = Math.min(top, j)
    right = Math.max(right, i + 1)
    bottom = Math.max(bottom, j + 1)
  }
  if (left >= right || (left === 0 && top === 0 && right === size && bottom === size)) return
  const swap = angle >= 45 && angle < 135
  function offset(align: string, extent: number, frame: number, first: number, last: number) {
    const low = Math.min(-frame / 2, (first / size - 0.5) * extent)
    const high = Math.max(frame / 2, (last / size - 0.5) * extent)
    if (align === 'center') return -(low + high) / 2
    if (align === 'left' || align === 'top') return -extent / 2 - low
    if (align === 'right' || align === 'bottom') return extent / 2 - high
    return 0
  }
  page.canvas.translate(
    offset(x, width, swap ? h : w, left, right),
    offset(y, height, swap ? w : h, top, bottom),
  )
}

// VML plain text WordArt maps the whole advance to the frame width
// and one em to its height. Descenders fall below the baseline.
export function paintTextPath(
  page: PaintContext,
  path: Element,
  w: number,
  h: number,
  even: boolean,
  fonts?: ReadonlyMap<string, string>,
) {
  const node = path.parentElement!
  const text = attr(path, 'string')!
  const shape = style(node),
    props = style(path)
  const font = props('font-family').replace(/["'\\]/g, '') || 'Arial'
  const weight = props('font-weight')
  const bold = weight === 'bold' || Number(weight) >= 600,
    italic = props('font-style') === 'italic'
  const identity = fontIdentity(font, fonts, bold, italic)
  const face = identity.alias || font
  const family = (!identity.alias && latinFallback(fonts, font)) || '"' + face + '", '
  // The supplementary Song faces omit most basic Han. Keep their
  // own glyphs first, then use the document's SimSun for missing ones.
  const song = /^(?:SimSun|宋体)-Ext[BG]$/i.test(font)
  const fallback = song
    ? '"' + (substitute(fonts, 'SimSun') || 'SimSun') + '", "Noto Serif CJK SC", serif'
    : localCjkFallback(font, face) + 'sans-serif'
  const c = page.canvas
  const em = 256
  c.font = readyFont(
    (italic ? 'italic ' : '') + (bold ? 'bold ' : '') + em + 'px ' + family + fallback,
    c.canvas,
  )
  const { advance, fontDescent, inkDescent } = pathMetrics(page, text)
  if (!(advance > 0)) return
  // A host CSS declaration under an extension name can have its own bounds.
  const profile =
    song && fonts && !identity.alias && documentCells(fonts).declaredCss(font)
      ? () => undefined
      : windowsCell
  const cell = profile(identity)
  // Older canvases may expose only ink bounds. Fit that ink to the
  // lower edge, or use the edge as the baseline if neither is available.
  const below = cell ? (cell.leading - cell.ascent) * em : (fontDescent ?? inkDescent ?? 0)
  const axes = groupAxes.get(path)
  const flip = shape('flip').split(/\s+/)
  const rotation = degrees(shape('rotation'))
  const draw = (ctx: CanvasRenderingContext2D) => {
    if (axes) ctx.transform(axes.a, axes.b, axes.c, axes.d, 0, 0)
    else {
      ctx.scale(flip.includes('x') ? -1 : 1, flip.includes('y') ? -1 : 1)
      ctx.rotate((rotation * Math.PI) / 180)
    }
    ctx.scale(w / advance, h / em)
    paintText(ctx, text, -advance / 2, em / 2 - below, 1)
  }
  c.translate(w / 2, h / 2)
  if (!axes && text.length <= 4096) alignPath(page, shape, w, h, rotation, even, draw)
  c.globalAlpha *= opacity(node)
  c.fillStyle = '#000'
  const ink = (attr(get(node, 'fill'), 'color') ?? attr(node, 'fillcolor') ?? '').split(' ')[0]
  if (/^(#[a-f0-9]{3}(?:[a-f0-9]{3})?|[a-z]+)$/i.test(ink)) c.fillStyle = ink
  draw(c)
  if (c.globalAlpha > 0 && !/^transparent$/i.test(ink))
    fontWarnings(fonts, profile)?.({ identity, face: c.font, size: em, spacing: 0, widthScale: 1 })
  record(page, text, -advance / 2, -em / 2, advance, em)
}
