import { get, num } from '../container/package.js'
import { flag, val, type Group } from './model.js'
import type { Plot } from './layout.js'
import type { DataLabels } from './labels.js'
import { tau, type ChartContext } from './tools.js'

// Static projection of a circular disk. Use the same camera for the
// top, the visible rim and the label anchors. View angles are degrees,
// except perspective, which is stored in half-degrees (§21.2.2.136).
export function pie3D(ctx: ChartContext, plot: Plot, output: DataLabels, g: Group) {
  const { c, chart, size, pointColor } = ctx
  const view = get(chart, 'view3D')
  const angle = (Math.min(90, Math.abs(num(get(view, 'rotX'), 'val', 30))) * tau) / 360
  const rotation = ((num(get(view, 'rotY'), 'val') % 360) * tau) / 360
  const perspective = flag(view, 'rAngAx')
    ? 0
    : Math.min(240, Math.max(0, num(get(view, 'perspective'), 'val', 30)))
  const sin = Math.sin(angle),
    cos = Math.cos(angle)
  const depth = 0.25
  const focal = Math.sin((perspective * tau) / 1440) / 2
  const series = g.series[0]
  let total = 0,
    explosion = 0
  function offset(node: Element | undefined) {
    return Math.min(
      4,
      Math.max(0, num(get(node, 'explosion') ?? get(series.node, 'explosion'), 'val') / 100),
    )
  }
  for (const p of series.points)
    if (p?.raw) {
      total += Math.abs(p.raw)
      explosion = Math.max(explosion, offset(p.node))
    }
  if (!total) return
  const extent = 1 + explosion
  const k = focal / extent
  // Fit the near and far edges to the plot without changing the angular
  // share of any wedge. The perspective denominator stays positive.
  const near = 1 - k * extent * cos,
    far = 1 + k * extent * cos
  const top = (-extent * sin) / far
  const bottom = (extent * sin + depth * cos) / (near + k * depth * sin)
  const halfWidth = extent / Math.sqrt(near * far)
  const radius = 0.88 * Math.min(plot.width / (2 * halfWidth), plot.height / (bottom - top))
  const cx = (plot.l + plot.r) / 2,
    cy = (plot.t + plot.b - radius * (top + bottom)) / 2
  const labelPos = val(get(series.node, 'dLbls') ?? get(g.node, 'dLbls'), 'dLblPos')
  c.save()
  c.lineWidth = 1
  c.strokeStyle = '#fff'
  // Back faces are hidden. Paint all front-facing sides before the tops.
  for (const side of [true, false]) {
    let start = rotation - tau / 4
    for (const p of series.points) {
      if (!p?.raw) continue
      const portion = Math.abs(p.raw) / total
      const end = start + portion * tau,
        mid = (start + end) / 2
      const delta = offset(p.node)
      const dx = delta * Math.cos(mid),
        dz = delta * Math.sin(mid)
      function point(a: number, y: number, r = 1): [number, number] {
        const x = dx + r * Math.cos(a),
          z = dz + r * Math.sin(a)
        const scale = radius / (1 - k * (z * cos - y * sin))
        return [cx + x * scale, cy + (z * sin + y * cos) * scale]
      }
      // Bound arc sampling by angular coverage, not canvas resolution.
      const steps = Math.max(1, Math.ceil(portion * 256))
      const path = new Path2D()
      const at = (i: number) => start + ((end - start) * i) / steps
      if (side) {
        if (cos > k) {
          let first = -1
          for (let i = 0; i <= steps; i++) {
            const a = at(i + 0.5)
            const front =
              i < steps && cos * Math.sin(a) > k * (1 + dx * Math.cos(a) + dz * Math.sin(a))
            if (front && first < 0) first = i
            if (!front && first >= 0) {
              path.moveTo(...point(at(first), 0))
              for (let j = first + 1; j <= i; j++) path.lineTo(...point(at(j), 0))
              for (let j = i; j >= first; j--) path.lineTo(...point(at(j), depth))
              path.closePath()
              first = -1
            }
          }
        }
      } else {
        if (portion < 1) path.moveTo(...point(mid, 0, 0))
        for (let i = 0; i <= steps; i++) path.lineTo(...point(at(i), 0))
        path.closePath()
        const distance =
          labelPos === 'outEnd'
            ? 1 + Math.min(0.2, size / radius)
            : labelPos === 'inEnd'
              ? Math.max(0, 1 - size / radius)
              : 0.65
        const [x, y] = point(mid, 0, distance)
        output.dataLabel(g, series, p, x, y, portion)
      }
      const fill = pointColor(g, series, p.index)
      c.fillStyle = side ? shade(fill) : fill
      c.fill(path)
      c.stroke(path)
      start = end
    }
  }
  c.restore()
}

// Retain the alpha channel of each point's authored paint.
function shade(fill: string) {
  if (!/^#[a-f0-9]{6}([a-f0-9]{2})?$/i.test(fill)) return fill
  return (
    fill.slice(0, 7).replace(/[a-f0-9]{2}/gi, (v) =>
      Math.round(parseInt(v, 16) * 0.72)
        .toString(16)
        .padStart(2, '0'),
    ) + fill.slice(7)
  )
}
