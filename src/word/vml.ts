import { attr, children, get, num, yes } from '../container/package.js'
import { LegacyParts } from '../container/legacy.js'
import type { Item } from './model.js'
import { fontIdentity, windowsCell } from '../fonts/metrics.js'
import { fontWarnings } from '../fonts/fallback.js'
import { localCjkFallback, substitute } from '../fonts/family.js'
import { readyFont } from '../fonts/ready.js'
import { record, type PaintContext } from '../render/pages.js'
import { cellHeight } from './characters.js'
import type { Layout } from './paragraph.js'
import type { Sheet } from './pagination.js'
import { layoutTextBox } from './textBox.js'

type Frame = Extract<Item, { kind: 'image' }>

function style(n: Element) {
  const values = new Map<string, string>()
  for (const part of attr(n, 'style')?.split(';') ?? []) {
    const [name, value] = part.split(':')
    const key = name.trim().toLowerCase()
    if (value) values.set(key, (key === 'font-family' ? value : value.toLowerCase()).trim())
  }
  return (key: string) => values.get(key) ?? ''
}

function length(value: string) {
  const match = /^([-+]?(?:\d+\.?\d*|\.\d+))(pt|in|px|pc|cm|mm)?$/i.exec(value)
  return match
    ? Number(match[1]) *
        ({ pt: 4 / 3, in: 96, px: 1, pc: 16, cm: 96 / 2.54, mm: 96 / 25.4 }[
          match[2]?.toLowerCase()
        ] ?? 1)
    : 0
}

const disabled = (n: Element, key: string) =>
  ['0', 'f', 'false', 'off'].includes(attr(n, key)?.toLowerCase() ?? '')
const plainText = (n: Element) =>
  Array.from(n.attributes).some((a) => a.localName === 'spt' && a.value === '136')

function opacity(node: Element) {
  const fill = get(node, 'fill')
  if (disabled(node, 'filled') || (fill && disabled(fill, 'on'))) return 0
  const value = attr(fill, 'opacity')?.toLowerCase() ?? '1'
  return Math.min(
    1,
    parseFloat(value) / (value.endsWith('f') ? 65536 : value.endsWith('%') ? 100 : 1),
  )
}

function degrees(value: string) {
  return (parseFloat(value) || 0) / (value.endsWith('fd') ? 65536 : 1)
}

function pair(n: Element, key: string, fallback: string) {
  return (attr(n, key) ?? fallback)
    .trim()
    .split(/[\s,]+/)
    .map(Number)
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
) {
  if (
    (!pict.getElementsByTagNameNS('*', 'txbxContent').length &&
      !pict.getElementsByTagNameNS('*', 'textpath').length) ||
    pict.closest('*|txbxContent')
  )
    return false
  // Keep the existing picture path when the object also carries a bitmap.
  const picture = pict.getElementsByTagNameNS('*', 'imagedata')[0]
  if (picture && !picture.closest('*|txbxContent')) return false
  const types = new Set(
    children(pict, 'shapetype')
      .filter(plainText)
      .map((t) => '#' + attr(t, 'id')),
  )
  const parts = new LegacyParts()
  const add = parts.add.bind(parts)
  const before = floats.length
  for (const root of children(pict)) {
    const css = style(root)
    if (css('position') !== 'absolute') continue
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
      const range = (basis: string) => {
        const size = sheet[dimension]
        if (basis === start + '-margin-area') return [0, sheet[start]]
        if (basis === end + '-margin-area') return [size - sheet[end], sheet[end]]
        return basis === 'page' ? [0, size] : [sheet[start], size - sheet[start] - sheet[end]]
      }
      const percent = Number(css('mso-' + dimension + '-percent'))
      const size =
        percent > 0
          ? (range(css('mso-' + dimension + '-relative'))[1] * percent) / 1000
          : length(css(dimension))
      function place(extent: number, original: number) {
        const align = css(position),
          basis = css(position + '-relative')
        const [origin, room] = range(basis)
        const offset = length(css('margin-' + start) || css(start)) + (size - original) / 2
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
            aligned(previous?.kind === 'text' ? cellHeight(previous.font) : (previous?.height ?? 0))
          )
        }
        if (!basis || basis === 'text') {
          return horizontal ? aligned(room) : align === 'top' ? 0 : offset
        }
        const value = origin + aligned(room)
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
    if (!(w > 0 && h > 0 && Math.max(w, h) < 100000)) continue
    function visit(
      node: Element,
      props: typeof css,
      width: number,
      height: number,
      parent: DOMMatrix,
      depth: number,
    ) {
      if (depth > 40) throw Error('Excessive drawing nesting')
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
          const loc = style(child)
          const cw = length(loc('width')) * sx,
            ch = length(loc('height')) * sy
          const x = (length(loc('left')) - ox) * sx + (cw - width) / 2
          const y = (length(loc('top')) - oy) * sy + (ch - height) / 2
          if (cw > 0 && ch > 0 && Math.max(cw, ch, Math.abs(x), Math.abs(y)) < 100000)
            visit(child, loc, cw, ch, axes.translate(x, y), depth + 1)
        }
        return
      }
      const path = get(node, 'textpath')
      if (
        !depth &&
        path &&
        !get(node, 'textbox') &&
        attr(path, 'string') &&
        node.localName === 'shape' &&
        (attr(node, 'type') === '#_x0000_t136' ||
          types.has(attr(node, 'type') ?? '') ||
          plainText(node))
      ) {
        const label = attr(path, 'string')!
        if (
          label.length > 65536 ||
          !label.trim() ||
          props('visibility') === 'hidden' ||
          disabled(path, 'on') ||
          !(opacity(node) > 0)
        )
          return
        frames.push({
          kind: 'image',
          fill: path,
          width,
          height,
          x: -width / 2,
          y: -height / 2,
          behind: false,
        })
        const a = Math.abs(axes.a),
          b = Math.abs(axes.b)
        const w = a * width + b * height,
          h = b * width + a * height
        return [w, h, w, h]
      }
      const box = get(node, 'textbox'),
        content = get(box, 'txbxContent')
      if (!box || !content || !['shape', 'rect', 'oval'].includes(node.localName)) return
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
      const fill = add(group, 'wsp')
      const pr = add(fill, 'spPr')
      if (turn) add(pr, 'xfrm', { rot: turn * 5400000 })
      const oval = node.localName === 'oval'
      add(pr, 'prstGeom', { prst: oval ? 'ellipse' : 'rect' })
      function paint(color: string, off: string, line = false) {
        const enabled = !disabled(node, off)
        const parent = line
          ? add(pr, 'ln', { w: enabled ? length(attr(node, 'strokeweight') ?? '1pt') * 9525 : 0 })
          : pr
        if (!enabled) add(parent, 'noFill')
        else
          add(add(parent, 'solidFill'), 'srgbClr', {
            val:
              /^#([a-f0-9]{6})/i.exec(attr(node, color) ?? '')?.[1] ?? (line ? '000000' : 'FFFFFF'),
          })
      }
      paint('fillcolor', 'filled')
      paint('strokecolor', 'stroked', true)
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
      layoutTextBox(layout, item, content, grid)
      const shift = turn ? (item.height - item.width) / 2 : 0
      item.x = axes.e - width / 2 + shift
      item.y = axes.f - height / 2 - shift
      frames.push(item)
      return [width, height, turn ? item.height : item.width, turn ? item.width : item.height]
    }
    const [ow, oh, width, height] =
      visit(root, css, w, h, new DOMMatrix(), 0) ??
      (Math.round(degrees(css('rotation')) / 90) % 2 ? [h, w, h, w] : [w, h, w, h])
    if (!frames.length) continue
    for (const item of frames) {
      item.x += ow / 2
      item.y += oh / 2
    }
    const x = horizontal.place(width, ow),
      y = vertical.place(height, oh)
    if (Number.isFinite(x + y))
      floats.push({
        kind: 'image',
        fill: group,
        behind: z < 0,
        x,
        y,
        width,
        height,
        textBox: frames,
      })
  }
  return floats.length > before
}

// VML plain text WordArt maps the whole advance to the frame width
// and one em to its height. Descenders fall below the baseline.
export function paintTextPath(
  page: PaintContext,
  path: Element,
  w: number,
  h: number,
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
  // The supplementary Song faces omit most basic Han. Keep their
  // own glyphs first, then use the document's SimSun for missing ones.
  const song = /^(?:SimSun|宋体)-Ext[BG]$/i.test(font)
  const fallback = song
    ? '"' + (substitute(fonts, 'SimSun') || 'SimSun') + '", "Noto Serif CJK SC", serif'
    : localCjkFallback(font, face) + 'sans-serif'
  const c = page.canvas
  const em = 256
  c.font = readyFont(
    (italic ? 'italic ' : '') + (bold ? 'bold ' : '') + em + 'px "' + face + '", ' + fallback,
    c.canvas,
  )
  const measure = c.measureText(text)
  if (!(measure.width > 0)) return
  const cell = windowsCell(identity)
  const below = cell ? (cell.leading - cell.ascent) * em : measure.fontBoundingBoxDescent
  c.translate(w / 2, h / 2)
  const flip = shape('flip')
  c.scale(flip.includes('x') ? -1 : 1, flip.includes('y') ? -1 : 1)
  c.rotate((degrees(shape('rotation')) * Math.PI) / 180)
  c.scale(w / measure.width, h / em)
  c.globalAlpha *= opacity(node)
  c.fillStyle = '#000'
  const ink = (attr(get(node, 'fill'), 'color') ?? attr(node, 'fillcolor') ?? '').split(' ')[0]
  if (/^(#[a-f0-9]{3}(?:[a-f0-9]{3})?|[a-z]+)$/i.test(ink)) c.fillStyle = ink
  c.fillText(text, -measure.width / 2, em / 2 - below)
  if (c.globalAlpha > 0 && !/^transparent$/i.test(ink))
    fontWarnings(
      fonts,
      windowsCell,
    )?.({ identity, face: c.font, size: em, spacing: 0, widthScale: 1 })
  record(page, text, -measure.width / 2, -em / 2, measure.width, em)
}
