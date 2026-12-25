import { attr, get, type NodeRef } from '../container/package.js'
import type { ShapePath } from './geometry.js'
import type { Context, stroke } from './style.js'

type Outline = Exclude<ReturnType<typeof stroke>, false>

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

// MS-ODRAW §2.4.14. The first band lies on the right-hand normal.
// For a table edge, orient it toward the outside of the cell.
export function outlineSegment(
  c: Context,
  kind: Outline,
  x: number,
  y: number,
  x2: number,
  y2: number,
  side = 1,
) {
  if (kind === true) {
    c.beginPath()
    c.moveTo(x, y)
    c.lineTo(x2, y2)
    c.stroke()
    return
  }
  const length = Math.hypot(x2 - x, y2 - y)
  function band(offset: number, width: number) {
    const dx = length ? ((y2 - y) * offset) / length : 0
    const dy = length ? ((x - x2) * offset) / length : 0
    c.lineWidth = width
    c.beginPath()
    c.moveTo(x + dx, y + dy)
    c.lineTo(x2 + dx, y2 + dy)
    c.stroke()
  }
  const w = c.lineWidth
  const unit = w / (kind === 'dbl' ? 3 : kind === 'tri' ? 6 : 5)
  const outer = kind === 'thickThin' ? 3 * unit : unit
  const inner = kind === 'thinThick' ? 3 * unit : unit
  c.save()
  band((side * (w - outer)) / 2, outer)
  band((-side * (w - inner)) / 2, inner)
  if (kind === 'tri') band(0, 2 * unit)
  c.restore()
}

// Synchronous use only. Reuse one scratch surface across compound paths
// rather than allocating a full set of backing stores for a dense diagram.
const surfaces = new WeakMap<Context, HTMLCanvasElement>()

// Isolate the gap: destination-out must never erase a shape or the page.
// A local mask preserves the original canvas transform, clip and shadow.
export function outlinePath(c: Context, part: ShapePath, kind: Outline, pr: NodeRef) {
  const { path, segment, bounds } = part
  if (kind === true) return c.stroke(path)
  if (segment) return outlineSegment(c, kind, ...segment)
  // A centered gap also works on open curves. A sided gap needs an interior.
  if (
    !bounds ||
    (!bounds.closed && kind !== 'dbl' && kind !== 'tri') ||
    bounds.right < bounds.left ||
    bounds.bottom < bounds.top
  )
    return c.stroke(path)
  const m = c.getTransform()
  const width = c.lineWidth
  const preset = !get(pr, 'custGeom') && attr(get(pr, 'prstGeom'), 'prst')
  const forceMiter = c.lineJoin === 'round' && preset && miterPresets.has(preset)
  const join = forceMiter ? 'miter' : c.lineJoin
  const limit = forceMiter ? 8 : c.miterLimit
  const reach = Math.max(join === 'miter' ? limit : 1, c.lineCap === 'square' ? Math.SQRT2 : 1)
  const pad = (width * reach) / 2 + 1
  const x = bounds.left - pad,
    y = bounds.top - pad
  const rw = bounds.right - bounds.left + 2 * pad,
    rh = bounds.bottom - bounds.top + 2 * pad
  const scale = Math.min(
    2 * Math.max(Math.hypot(m.a, m.b), Math.hypot(m.c, m.d)),
    2048 / Math.max(rw, rh),
    Math.sqrt(2_000_000 / (rw * rh)),
  )
  if (!(scale > 0)) return c.stroke(path)
  let tile = surfaces.get(c)
  if (!tile) {
    tile = document.createElement('canvas')
    surfaces.set(c, tile)
  }
  const cols = Math.max(1, Math.floor(rw * scale))
  const rows = Math.max(1, Math.floor(rh * scale))
  if (tile.width !== cols) tile.width = cols
  if (tile.height !== rows) tile.height = rows
  const ctx = tile.getContext('2d')
  if (!ctx) return c.stroke(path)
  ctx.reset()
  ctx.scale(tile.width / rw, tile.height / rh)
  ctx.translate(-x, -y)
  ctx.lineCap = c.lineCap
  ctx.lineJoin = join
  ctx.miterLimit = limit
  ctx.setLineDash(c.getLineDash())
  ctx.lineDashOffset = c.lineDashOffset
  ctx.lineWidth = width
  ctx.stroke(path)
  ctx.globalCompositeOperation = 'destination-out'
  if (kind === 'dbl' || kind === 'tri') {
    ctx.lineWidth = kind === 'tri' ? (2 * width) / 3 : width / 3
    ctx.stroke(path)
    if (kind === 'tri') {
      ctx.globalCompositeOperation = 'source-over'
      ctx.lineWidth = width / 3
      ctx.stroke(path)
    }
  } else {
    // A 3:1:1 profile leaves a one-unit gap on the thin side.
    ctx.save()
    if (kind === 'thickThin') ctx.clip(path)
    else {
      const outside = new Path2D(path)
      outside.rect(x, y, rw, rh)
      ctx.clip(outside, 'evenodd')
    }
    ctx.lineWidth = (width * 3) / 5
    ctx.stroke(path)
    ctx.restore()
    ctx.globalCompositeOperation = 'source-over'
    ctx.lineWidth = width / 5
    ctx.stroke(path)
  }
  ctx.globalCompositeOperation = 'source-in'
  ctx.fillStyle = c.strokeStyle
  ctx.fillRect(x, y, rw, rh)
  c.drawImage(tile, x, y, rw, rh)
}
