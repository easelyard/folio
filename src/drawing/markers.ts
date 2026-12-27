import { attr, type NodeRef } from '../container/package.js'
import type { ShapePath, Point } from './geometry.js'
import type { Context } from './style.js'

// The shaft is cut by a chord from the tip, even across a bend.
// De Casteljau gives both the point on the curve and its remaining
// control polygon. Reuse the polygon during the bounded search.
function cut(path: Point[][], distance: number) {
  const [x, y] = path[0][0]
  const span = ([u, v]: Point) => Math.hypot(u - x, v - y)
  const i = path.findIndex((s) => span(s.at(-1)!) > distance)
  if (i < 0) {
    const end = path.at(-1)!.at(-1)!
    path.length = 0
    return end
  }
  path.splice(0, i)
  const s = path[0]
  const right = s.map((): Point => [0, 0])
  function split(t: number) {
    for (let j = 0; j < s.length; j++) {
      right[j][0] = s[j][0]
      right[j][1] = s[j][1]
      for (let k = j - 1; k >= 0; k--) {
        const a = right[k],
          b = right[k + 1]
        a[0] += (b[0] - a[0]) * t
        a[1] += (b[1] - a[1]) * t
      }
    }
    return right[0]
  }
  if (s.length === 2 && i === 0) split(distance / span(s[1]))
  else {
    let lo = 0,
      hi = 1
    for (let j = 0; j < 16; j++) {
      const t = (lo + hi) / 2
      if (span(split(t)) < distance) lo = t
      else hi = t
    }
  }
  path[0] = right
  return right[0]
}

const reversed = (path: Point[][]) => path.map((s) => s.slice().reverse()).reverse()

function marker(path: Point[][], end: NodeRef, pen: number, original?: Point[][]) {
  const type = attr(end, 'type')
  if (!type || type === 'none') return
  const [x, y] = path[0][0]
  // Marker dimensions have a two-point floor. An open arrow has
  // round ends and its miter, rather than its centerline, meets the tip.
  const unit = Math.max(8 / 3, pen)
  const size = (key: string, s: number, m: number, l: number) =>
    unit * (attr(end, key) === 'sm' ? s : attr(end, key) === 'lg' ? l : m)
  const open = type === 'arrow',
    centered = type === 'oval' || type === 'diamond'
  const length = size('len', 2, 3, open ? 4.5 : 5)
  const radius = open ? size('w', 1.25, 1.75, 2.5) : size('w', 1, 1.5, 2.5)
  const notch = size('len', 1, 2, 3)
  const trim = open
    ? ((pen / 2) * Math.hypot(length, radius)) / radius
    : centered
      ? length / 2
      : type === 'stealth'
        ? notch
        : length
  const remaining = centered ? path.slice() : path
  let [u, v] = cut(remaining, trim)
  // Overlapping markers can consume the shaft. In that case recover
  // the second marker's direction from the untrimmed connector.
  if (!remaining.length && original) [u, v] = cut(reversed(original), trim)
  const angle = Math.atan2(y - v, x - u)
  if (!remaining.length) path.length = 0
  // A half-width overlap seals the base of the triangle.
  else if (type === 'triangle')
    path[0][0] = [u + (pen / 2) * Math.cos(angle), v + (pen / 2) * Math.sin(angle)]
  return {
    centered,
    open,
    trim,
    paint(c: Context) {
      c.save()
      c.translate(x, y)
      c.rotate(angle)
      c.setLineDash([])
      c.fillStyle = c.strokeStyle
      c.beginPath()
      if (type === 'oval') c.ellipse(0, 0, length / 2, radius, 0, 0, 2 * Math.PI)
      else if (type === 'diamond') {
        c.moveTo(-length / 2, 0)
        c.lineTo(0, -radius)
        c.lineTo(length / 2, 0)
        c.lineTo(0, radius)
      } else {
        if (open) {
          c.lineCap = 'round'
          c.lineJoin = 'miter'
          c.miterLimit = 8
          c.translate(-trim, 0)
        }
        c.moveTo(-length, -radius)
        c.lineTo(0, 0)
        c.lineTo(-length, radius)
        if (type === 'stealth') c.lineTo(-notch, 0)
      }
      if (open) c.stroke()
      else c.fill()
      c.restore()
    },
  }
}

// Prepare the pen once for direct paint, shadows and reflections.
// Keep the original path and its control hull for fills and capture.
export function connectorEnds(part: ShapePath, head: NodeRef, tail: NodeRef, pen: number) {
  const trace = part.trace
  if (!trace?.length) return
  const start = trace[0][0],
    last = trace.at(-1)!.at(-1)!
  const stroke = new Path2D()
  part.strokePath = stroke
  if (trace.every((s) => s.every(([x, y]) => x === start[0] && y === start[1]))) {
    part.segment = undefined
    return () => {}
  }
  const front = trace.slice()
  const a = marker(front, head, pen)
  const back = front.length ? reversed(front) : [[last, start]]
  const b = !front.length && a?.centered ? undefined : marker(back, tail, pen, trace)
  const path = front.length ? back.reverse() : []
  for (const s of path) s.reverse()
  if (!path.length) part.segment = undefined
  else stroke.moveTo(...path[0][0])
  for (const curve of path) {
    if (curve.length === 2) {
      stroke.lineTo(...curve[1])
      if (part.segment) part.segment = [...curve[0], ...curve[1]]
    } else if (curve.length === 3) stroke.quadraticCurveTo(...curve[1], ...curve[2])
    else stroke.bezierCurveTo(...curve[1], ...curve[2], ...curve[3])
  }
  return (c: Context) => {
    if (!(a?.open && b?.centered && Math.hypot(last[0] - start[0], last[1] - start[1]) <= b.trim))
      a?.paint(c)
    b?.paint(c)
  }
}
