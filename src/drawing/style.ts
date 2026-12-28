import { attr, children, get, num, px, type NodeRef } from '../container/package.js'
import { clamp, color, gradientStops, legacyGradients, type Theme } from './colors.js'
import { textGradient } from '../render/advances.js'
import { pattern } from './patterns.js'
import { mirrored } from './tiles.js'
export { accent, clamp, color, colorValue, tint, type Theme } from './colors.js'

export type Context = CanvasRenderingContext2D
// DrawingML EG_FillProperties. Underline wrappers are separate run properties.
const fills = new Set(['noFill', 'solidFill', 'gradFill', 'blipFill', 'pattFill', 'grpFill'])
export const fillNode = (n: NodeRef) => children(n).find((e) => fills.has(e.localName))
export function matrix(theme: Theme, ref: NodeRef, line = false) {
  const idx = num(ref, 'idx')
  const list = line ? 'lnStyleLst' : idx > 1000 ? 'bgFillStyleLst' : 'fillStyleLst'
  return children(get(theme.root, 'fmtScheme', list))[idx - (idx > 1000 ? 1001 : 1)]
}

export function effectStyle(theme: Theme, ref: NodeRef) {
  return children(get(theme.root, 'fmtScheme', 'effectStyleLst'))[num(ref, 'idx') - 1]
}

// Brushes are lit directly on the page. Only opaque ones can
// receive light without tinting the background.
export function opaqueBrush(
  theme: Theme,
  fill: NodeRef,
  brush: Context['fillStyle'] | undefined,
  base = '',
) {
  if (typeof brush === 'string') return brush.length === 7 || brush.endsWith('ff')
  if (fill?.localName !== 'gradFill') return false
  const stops = children(get(fill, 'gsLst'), 'gs')
  return stops.length > 0 && stops.every((stop) => color(stop, theme, base).endsWith('ff'))
}

// A rectangular shade reaches its final stop along each far edge.
// Sample a bounded color ramp so transparency and authored stops use
// the same interpolation as the other canvas gradients.
const rampSize = 256
function boxGradient(c: Context, ramp: CanvasGradient, w: number, h: number, x: number, y: number) {
  const tile = document.createElement('canvas')
  const size = rampSize
  // Extend the boundary texels for bilinear sampling outside the ramp.
  const padded = size + 2
  tile.width = tile.height = padded
  const ctx = tile.getContext('2d')!
  ctx.fillStyle = ramp
  ctx.fillRect(0, 0, size, 1)
  const row = new Uint32Array(ctx.getImageData(0, 0, size, 1).data.buffer)
  const image = ctx.createImageData(padded, padded)
  const pixels = new Uint32Array(image.data.buffer)
  const distance = (focus: number) =>
    Array.from({ length: padded }, (_, i) => {
      const p = clamp((i - 1) / (size - 1))
      return p === focus ? 0 : p < focus ? (focus - p) / focus : (p - focus) / (1 - focus)
    })
  const dx = distance(clamp(x / w)),
    dy = distance(clamp(y / h))
  for (let j = 0; j < padded; j++)
    for (let i = 0; i < padded; i++)
      pixels[j * padded + i] = row[Math.round((size - 1) * Math.max(dx[i], dy[j]))]
  ctx.putImageData(image, 0, 0)
  const brush = c.createPattern(tile, 'no-repeat')
  brush?.setTransform(new DOMMatrix().scale(w / size, h / size).translate(-1, -1))
  return brush ?? undefined
}

// Canvas pads a radial gradient with the final stop. Office instead
// repeats the circular tile, mirrored on both axes (MS-OI29500 §2.1.1297).
function circleTile(c: Context, gradient: CanvasGradient, x: number, y: number, r: number) {
  const tile = document.createElement('canvas')
  const m = c.getTransform()
  const scale = Math.max(Math.hypot(m.a, m.b), Math.hypot(m.c, m.d))
  const size = Math.max(1, Math.min(1024, Math.ceil(2 * r * scale)))
  tile.width = tile.height = size
  const ctx = tile.getContext('2d')
  if (!ctx) return gradient
  const step = (2 * r) / size
  ctx.scale(1 / step, 1 / step)
  ctx.translate(r - x, r - y)
  ctx.fillStyle = gradient
  ctx.beginPath()
  ctx.arc(x, y, r, 0, 2 * Math.PI)
  ctx.fill()
  const brush = c.createPattern(mirrored(tile, 'xy'), 'repeat')
  brush?.setTransform(new DOMMatrix().translate(x - r, y - r).scale(step))
  return brush ?? gradient
}

// MS-OI29500 §2.1.1296: fillToRect is shape-relative in Office.
// The focus divides the tile in proportion to the two inset distances.
// Keep the source units until division so opposing distances cancel exactly.
function circleGradient(
  c: Context,
  theme: Theme,
  fill: Element,
  rect: NodeRef,
  w: number,
  h: number,
  base?: string,
) {
  const tile = get(fill, 'tileRect')
  function inset(node: NodeRef, key: string) {
    const raw = attr(node, key)
    return raw?.endsWith('%') ? Number(raw.slice(0, -1)) * 1000 : num(node, key)
  }
  function axis(size: number, near: string, far: string) {
    const a = inset(tile, near),
      b = inset(tile, far)
    const l = rect ? inset(rect, near) : 50000,
      r = rect ? inset(rect, far) : 50000
    const span = 100000 - a - b
    const sum = l - a + (r - b)
    // With no insets at either edge the focus starts at the leading
    // edge. Otherwise a zero denominator has no preferred direction.
    const t = sum ? (l - a) / sum : l || r || a || b ? 0.5 : 0
    const focus = l + r > 100000 ? l : a + span * t
    return {
      focus: size * (focus / 100000),
      center: size * ((a + span / 2) / 100000),
      extent: size * (span / 100000),
      inset: a > 0 || b > 0,
    }
  }
  const x = axis(w, 'l', 'r'),
    y = axis(h, 't', 'b')
  const radius = Math.hypot(x.extent, y.extent) / 2
  if (
    !(Math.fround(radius) > 0) ||
    ![x.focus, y.focus, x.center, y.center, radius].every((v) => Number.isFinite(Math.fround(v)))
  )
    return
  const g = c.createRadialGradient(x.focus, y.focus, 0, x.center, y.center, radius)
  gradientStops(g, fill, theme, base)
  if (
    (x.inset || y.inset) &&
    Math.hypot(Math.max(x.center, w - x.center), Math.max(y.center, h - y.center)) > radius
  )
    return circleTile(c, g, x.center, y.center, radius)
  return g
}

export function paint(
  c: Context,
  theme: Theme,
  fill: NodeRef,
  w: number,
  h: number,
  base?: string,
  text = false,
) {
  if (!fill || fill.localName === 'noFill' || fill.localName === 'blipFill') return
  if (fill.localName === 'pattFill')
    return pattern(
      c,
      attr(fill, 'prst') ?? '',
      color(get(fill, 'fgClr'), theme),
      color(get(fill, 'bgClr'), theme, '#ffffff'),
    )
  if (fill.localName === 'gradFill') {
    const path = get(fill, 'path')
    const rect = get(path, 'fillToRect')
    if (attr(path, 'path') === 'circle') return circleGradient(c, theme, fill, rect, w, h, base)
    const a = (num(get(fill, 'lin'), 'ang') * Math.PI) / 10800000
    const scaled = ['1', 'true'].includes(attr(get(fill, 'lin'), 'scaled') ?? '')
    const angle = scaled ? Math.atan2(w * Math.sin(a), h * Math.cos(a)) : a
    const x = Math.cos(angle),
      y = Math.sin(angle),
      r = legacyGradients.get(fill)?.radius ?? (Math.abs(w * x) + Math.abs(h * y)) / 2
    const cx = (w * (1 + (num(rect, 'l') - num(rect, 'r')) / 100000)) / 2
    const cy = (h * (1 + (num(rect, 't') - num(rect, 'b')) / 100000)) / 2
    const box = attr(path, 'path') === 'rect' && w > 0 && h > 0
    const line = [w / 2 - x * r, h / 2 - y * r, w / 2 + x * r, h / 2 + y * r] as const
    if (text && !path) return textGradient(c, line, (g) => gradientStops(g, fill, theme, base))
    const g = box
      ? c.createLinearGradient(0.5, 0, rampSize - 0.5, 0)
      : path
        ? c.createRadialGradient(
            cx,
            cy,
            0,
            cx,
            cy,
            Math.hypot(Math.max(cx, w - cx), Math.max(cy, h - cy)),
          )
        : c.createLinearGradient(...line)
    gradientStops(g, fill, theme, base)
    return box ? boxGradient(c, g, w, h, cx, cy) : g
  }
  return color(get(fill, 'fgClr') ?? fill, theme, base)
}

const dashes: Record<string, number[]> = {
  dot: [1, 3],
  dash: [4, 3],
  lgDash: [8, 3],
  dashDot: [4, 3, 1, 3],
  lgDashDot: [8, 3, 1, 3],
  lgDashDotDot: [8, 3, 1, 3, 1, 3],
  sysDash: [3, 1],
  sysDot: [1, 1],
  sysDashDot: [3, 1, 1, 1],
  sysDashDotDot: [3, 1, 1, 1, 1, 1],
}
export function dashPattern(dash: string, width: number) {
  const pattern = dashes[dash]
  return Array.isArray(pattern) ? pattern.map((x) => x * width) : []
}

// MS-OI29500 §2.1.1305. Only these presets override round joins.
const miterPresets = new Set([
  'cube',
  'moon',
  'chevron',
  'ellipseRibbon',
  'ellipseRibbon2',
  'plus',
  'rightArrow',
  'stripedRightArrow',
  'notchedRightArrow',
  'leftArrowCallout',
  'leftRightArrowCallout',
  'upDownArrowCallout',
  'quadArrowCallout',
  'star4',
  'star5',
  'star8',
  'star10',
  'star12',
  'star16',
  'star24',
  'star32',
  'upArrow',
  'downArrow',
  'upDownArrow',
  'leftUpArrow',
  'bentUpArrow',
  'mathPlus',
  'mathMinus',
  'mathMultiply',
  'mathEqual',
  'mathNotEqual',
])

// MS-OI29500 §§2.1.1284, 2.1.1302. Join choices override one
// another; a missing limit can inherit only from another miter.
export function lineJoin(c: Context, chain: NodeRef[], geometry?: NodeRef) {
  let join: CanvasLineJoin = 'round'
  let limit: string | undefined
  for (const layer of chain) {
    if (get(layer, 'bevel') || get(layer, 'round')) {
      if (join !== 'miter' && get(layer, 'bevel')) join = 'bevel'
      break
    }
    const miter = get(layer, 'miter')
    if (!miter) continue
    join = 'miter'
    limit = attr(miter, 'lim')
    if (limit !== undefined) break
  }
  const preset = !get(geometry, 'custGeom') && attr(get(geometry, 'prstGeom'), 'prst')
  c.lineJoin = join === 'round' && preset && miterPresets.has(preset) ? 'miter' : join
  if (c.lineJoin === 'miter') {
    const ratio = limit?.endsWith('%') ? Number(limit.slice(0, -1)) / 100 : Number(limit) / 100000
    c.miterLimit = Number.isFinite(ratio) && ratio >= 0 ? Math.max(1, ratio) : 8
  }
}

interface StrokeOptions {
  inherited?: NodeRef[]
  connector?: boolean
  scale?: number
  geometry?: NodeRef
  placeholder?: string
  picture?: boolean
  slideShape?: boolean
  table?: boolean
  text?: boolean
}

// Share the same pen fallback rules between layout and painting.
export function resolveStroke(theme: Theme, line: NodeRef, ref?: NodeRef, options?: StrokeOptions) {
  const def = matrix(theme, ref, true)
  const chain = [line, ...(options?.inherited ?? []), def]
  const fill = chain.map(fillNode).find(Boolean)
  // Width and dash settings alone do not enable a shape outline.
  if (
    !fill &&
    !options?.connector &&
    !def &&
    !(num(ref, 'idx') > 0) &&
    (options?.inherited || !line)
  )
    return
  const width =
    px(
      num(
        chain.find((n) => attr(n, 'w') != null),
        'w',
        9525,
      ),
    ) / (options?.scale ?? 1)
  if (fill?.localName === 'noFill' || width < 0) return
  return { chain, fill, width }
}

// Leave room for a device hairline even when the specified width is zero.
export function pictureStroke(theme: Theme, shape: Element) {
  const pen = resolveStroke(theme, get(shape, 'spPr', 'ln'), get(shape, 'style', 'lnRef'), {
    inherited: [],
  })
  return pen ? pen.width || 1 : 0
}

export function stroke(
  c: Context,
  theme: Theme,
  w: number,
  h: number,
  line: NodeRef,
  ref?: NodeRef,
  options?: StrokeOptions,
) {
  const pen = resolveStroke(theme, line, ref, options)
  if (!pen) return false
  const { chain, fill } = pen
  let { width } = pen
  const dash = attr(chain.map((n) => get(n, 'prstDash')).find(Boolean), 'val') ?? ''
  if (options?.slideShape && width > 0 && Object.hasOwn(dashes, dash)) {
    // Size a dashed pen and its pattern at the nearest horizontal
    // DPI before resampling. The first row excludes shape rotation.
    const m = c.getTransform()
    const dpi = Math.max(1, Math.round(96 * Math.hypot(m.a, m.c)))
    // The EMU-to-pixel factor is single precision. At half pixels
    // it can round either side of the tie, depending on the DPI.
    const pixels = width * 9525 * Math.fround(dpi / 914400)
    width = (Math.max(1, Math.round(pixels)) * 96) / dpi
  } else if (options?.text || (options?.picture && width === 0)) {
    // Text pens round to whole device pixels. A zero-width picture
    // or glyph outline still uses a one-pixel hairline.
    const { a, b } = c.getTransform()
    const scale = Math.hypot(a, b) || 1
    width = Math.max(1, Math.round(width * scale)) / scale
  }
  if (width <= 0) return false
  c.lineWidth = width
  const base = options?.placeholder ?? color(ref, theme)
  c.strokeStyle = paint(c, theme, fill, w, h, base, options?.text) ?? base
  const cap = attr(
    chain.find((n) => attr(n, 'cap') != null),
    'cap',
  )
  c.lineCap = cap === 'rnd' ? 'round' : cap === 'sq' ? 'square' : 'butt'
  lineJoin(c, chain, options?.geometry ?? line?.parentElement)
  const pattern = dashPattern(dash, width)
  // Individual dashes on a square-ended table rule have flat ends.
  if (options?.table && pattern.length && c.lineCap === 'square') c.lineCap = 'butt'
  if ((options?.picture || options?.table) && c.lineCap !== 'butt') {
    // A projecting cap contributes half a pen width at each end.
    for (let i = 0; i < pattern.length; i++) pattern[i] += i % 2 ? width : -width
  }
  c.setLineDash(pattern)
  const compound = attr(
    chain.find((n) => attr(n, 'cmpd') != null),
    'cmpd',
  )
  return compound === 'dbl' ||
    compound === 'tri' ||
    compound === 'thickThin' ||
    compound === 'thinThick'
    ? compound
    : true
}
