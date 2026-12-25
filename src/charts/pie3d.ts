import { get, num } from '../container/package.js'
import { flag, type Group } from './model.js'
import type { Plot } from './layout.js'
import type { DataLabels } from './labels.js'
import { explosion, tau, type ChartContext } from './tools.js'

// Static projection of a circular disk. Use the same camera for the
// top, the visible rim and the label anchors. View angles are degrees,
// except perspective, which is stored in half-degrees (§21.2.2.136).
export function pie3D(ctx: ChartContext, plot: Plot, output: DataLabels, g: Group) {
  const { c, chart, pointColor } = ctx
  const view = get(chart, 'view3D')
  const angle = (Math.min(90, Math.abs(num(get(view, 'rotX'), 'val', 30))) * tau) / 360
  const rotation = ((num(get(view, 'rotY'), 'val') % 360) * tau) / 360
  const perspective = flag(view, 'rAngAx')
    ? 0
    : Math.min(240, Math.max(0, num(get(view, 'perspective'), 'val', 30)))
  const sin = Math.sin(angle),
    cos = Math.cos(angle)
  // MS-OI29500 §2.1.1481: pie hPercent multiplies the default thickness.
  const depth = 0.25 * Math.min(5, Math.max(0.05, num(get(view, 'hPercent'), 'val', 100) / 100))
  const focal = Math.sin((perspective * tau) / 1440) / 2
  const series = g.series[0]
  const slices = series.points.flatMap((p) =>
    p?.raw ? [{ p, offset: explosion(series.node, p.node) }] : [],
  )
  let total = 0,
    extent = 1
  for (const { p, offset } of slices) {
    total += Math.abs(p.raw)
    extent = Math.max(extent, 1 + offset)
  }
  if (!total) return
  const k = focal / extent
  // Fit the near and far edges to the plot without changing the angular
  // share of any wedge. The perspective denominator stays positive.
  const near = 1 - k * extent * cos,
    far = 1 + k * extent * cos
  const top = (-extent * sin) / far
  const bottom = (extent * sin + depth * cos) / (near + k * depth * sin)
  const halfWidth = extent / Math.sqrt(near * far)
  const radius =
    (ctx.autoPlot ? 1 : 0.88) * Math.min(plot.width / (2 * halfWidth), plot.height / (bottom - top))
  const cx = (plot.l + plot.r) / 2,
    cy = (plot.t + plot.b - radius * (top + bottom)) / 2
  const label = output.ringLabels(g, series, total)
  // Explosion translates a sector along its bisector, keeping it inside
  // its original angular interval. In plan view each sight ray crosses
  // these intervals monotonically away from the camera's +z direction.
  // A sector spanning the front or back has priority on both sides.
  let cursor = rotation - tau / 4
  const wedges = slices.map(({ p, offset }, index) => {
    const portion = Math.abs(p.raw) / total
    const start = cursor
    cursor += portion * tau
    const end = cursor
    const mid = (start + end) / 2
    return { p, offset, index, portion, start, end, mid }
  })
  const sides =
    extent > 1 && wedges.length > 1
      ? wedges
          .flatMap((w) => {
            const distance = Math.acos(Math.sin(w.mid))
            const half = w.portion * Math.PI
            const front = half > distance
            const back = half > Math.PI - distance
            // A reflex wedge spanning both directions has a side on each
            // depth extreme. Keep the explosion vector and omit the internal cut.
            if (front && back) {
              const firstNear = Math.sin(w.mid - half / 2) > Math.sin(w.mid + half / 2)
              return [
                { ...w, end: w.mid, order: firstNear ? 0 : Math.PI },
                { ...w, start: w.mid, order: firstNear ? Math.PI : 0 },
              ]
            }
            return [{ ...w, order: front ? 0 : back ? Math.PI : distance }]
          })
          .sort((a, b) => b.order - a.order)
      : wedges
  // All tops lie in the same plane above the side walls. Keep their
  // original order for shared edges, outlines and data label placement.
  for (const surface of ['side', 'top']) {
    for (const { p, offset, index, portion, start, end, mid } of surface === 'side'
      ? sides
      : wedges) {
      const dx = offset * Math.cos(mid),
        dz = offset * Math.sin(mid)
      const fill = pointColor(g, series, p.index)
      function point(a: number, y: number, r = 1): [number, number] {
        const x = dx + r * Math.cos(a),
          z = dz + r * Math.sin(a)
        const scale = radius / (1 - k * (z * cos - y * sin))
        return [cx + x * scale, cy + (z * sin + y * cos) * scale]
      }
      // The projected circle is an ellipse. Reparameterize by its angle
      // so a single transformed canvas arc follows the perspective projection.
      function arc(a: number, b: number, y: number, reverse = false) {
        const d = 1 - k * (dz * cos - y * sin),
          q = k * cos,
          v = dz * sin + y * cos
        const det = d * d - q * q,
          root = Math.sqrt(det)
        const angle = (t: number) => Math.atan2(d * Math.sin(t) - q, root * Math.cos(t))
        const first = angle(a),
          last = portion >= 1 && surface === 'top' ? first + tau : angle(b)
        if (sin === 0 && (y === 0 || !k)) {
          c.lineTo(...point(a, y))
          c.lineTo(...point(b, y))
          return
        }
        c.save()
        c.transform(
          radius / root,
          0,
          (radius * dx * q) / det,
          (radius * (sin * d + v * q)) / det,
          cx + (radius * dx * d) / det,
          cy + (radius * (v * d + sin * q)) / det,
        )
        c.arc(0, 0, 1, first, last, reverse)
        c.restore()
      }
      const forward = cos - k * dz,
        lateral = -k * dx
      // Join same-color side faces in one fill to avoid translucent
      // hairlines along their shared projected edges.
      c.beginPath()
      if (surface === 'side' && extent > 1 && slices.length > 1) {
        for (const sign of [-1, 1]) {
          const neighbor = slices[(index + sign + slices.length) % slices.length]
          if (!offset && !neighbor.offset) continue
          const a = sign < 0 ? start : end
          if (a === mid) continue
          // Outward normal dotted with the vector toward the camera.
          if (sign * (forward * Math.cos(a) - lateral * Math.sin(a)) <= 0) continue
          const from = sign < 0 ? 0 : 1
          c.moveTo(...point(a, 0, from))
          c.lineTo(...point(a, 0, 1 - from))
          c.lineTo(...point(a, depth, 1 - from))
          c.lineTo(...point(a, depth, from))
          c.closePath()
        }
      }
      if (surface === 'side') {
        // Intersect this sector with the front-facing arc of the cylinder.
        const length = Math.hypot(forward, lateral)
        if (length > k) {
          const limit = Math.asin(k / length)
          const first = limit - Math.atan2(lateral, forward)
          const turn = Math.floor((start - first) / tau)
          for (let i = turn; i <= turn + 1; i++) {
            const a = Math.max(start, first + i * tau)
            const b = Math.min(end, first + i * tau + Math.PI - 2 * limit)
            if (b <= a) continue
            c.moveTo(...point(a, 0))
            arc(a, b, 0)
            arc(b, a, depth, true)
            c.closePath()
          }
        }
        c.fillStyle = shade(fill)
        c.fill()
      } else {
        if (portion < 1) c.moveTo(...point(mid, 0, 0))
        arc(start, end, 0)
        c.closePath()
        c.fillStyle = fill
        c.fill()
        ctx.sliceOutline(series, p, false)
        label(p, portion, point(mid, 0, 0), point(mid, 0))
      }
    }
  }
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
