import { attr, get, type NodeRef } from '../container/package.js'
import { presetDefinition } from '../container/presets.js'
import { evaluate, type Geometry, type ShapePath } from './geometry.js'
import type { Context } from './style.js'

export function geometry(
  pr: NodeRef,
  w: number,
  h: number,
  connector = false,
  compound = false,
  polygon = false,
  dashed = false,
): Geometry {
  const custom = get(pr, 'custGeom')
  if (custom) return evaluate(custom, w, h, undefined, compound, polygon, dashed)
  const preset = get(pr, 'prstGeom')
  const name = attr(preset, 'prst') ?? (connector ? 'line' : 'rect')
  return evaluate(
    presetDefinition(name),
    w,
    h,
    get(preset, 'avLst'),
    compound,
    polygon && name !== 'rect',
    dashed,
  )
}

// Path-level light/dark variants modulate the existing paint, including
// its alpha. They are never independent opaque patches on unfilled shapes.
export function fillPath(
  c: Context,
  part: ShapePath,
  brush: string | CanvasGradient | CanvasPattern,
) {
  if (!part.fill) return
  const mode = part.mode
  c.fillStyle = brush
  if (!mode || mode === 'norm') {
    c.fill(part.path)
    return
  }
  const strength = mode.endsWith('Less') ? 0.8 : 0.6
  c.save()
  c.filter = mode.startsWith('lighten')
    ? 'invert(1) brightness(' + strength + ') invert(1)'
    : 'brightness(' + strength + ')'
  c.fill(part.path)
  c.restore()
}

function marker(end: NodeRef, key: string) {
  return attr(end, key) === 'sm' ? 2 : attr(end, key) === 'lg' ? 5 : 3
}

export function arrowRadius(end: NodeRef, width: number) {
  const type = attr(end, 'type')
  if (!type || type === 'none') return width / 2
  const unit = Math.max(8 / 3, width)
  const l = unit * marker(end, 'len'),
    h = (unit * marker(end, 'w')) / 2
  if (type === 'oval' || type === 'diamond') return Math.max(l / 2, h)
  // The reflection envelope includes the pointed marker's full
  // length. A narrow open arrow also carries its own miter.
  const length = type === 'arrow' ? l + (width * Math.max(0, l / h - 2)) / 2 : l
  return Math.hypot(length, h) * (type === 'arrow' ? 1 : 0.9)
}

export function arrow(c: Context, end: NodeRef, x: number, y: number, angle: number) {
  const type = attr(end, 'type')
  if (!type || type === 'none') return
  const size = (key: string) => Math.max(2, c.lineWidth) * marker(end, key)
  const w = size('len'),
    h = size('w') / 2
  c.save()
  c.translate(x, y)
  c.rotate(angle)
  c.setLineDash([])
  c.fillStyle = c.strokeStyle
  c.beginPath()
  if (type === 'oval') c.ellipse(-w / 2, 0, w / 2, h, 0, 0, 2 * Math.PI)
  else {
    const left = type === 'diamond' ? -w / 2 : -w
    c.moveTo(left, -h)
    c.lineTo(0, 0)
    c.lineTo(left, h)
    if (type === 'diamond' || type === 'stealth') c.lineTo(type === 'diamond' ? -w : -0.65 * w, 0)
  }
  if (type === 'arrow') c.stroke()
  else c.fill()
  c.restore()
}
