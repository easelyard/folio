import { get, num } from '../container/package.js'
import { flag, type Group } from './model.js'
import type { Plot } from './layout.js'
import type { DataLabels } from './labels.js'
import { explosion, tau, type ChartContext } from './tools.js'

// Static projection of a circular disk. Use the same camera for the
// face, the visible rim and the label anchors. View angles are degrees,
// except perspective, which is stored in half-degrees (§21.2.2.136).
export function pie3D(ctx: ChartContext, plot: Plot, output: DataLabels, g: Group) {
  const { c, pointColor } = ctx
  if (!(plot.width > 0 && plot.height > 0)) return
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
  const { sector, depth, rotation, k, cap, visible, light } = diskProjection(ctx, plot, extent)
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
  // All visible caps lie in the same plane above the side walls. Keep their
  // original order for shared edges, outlines and data label placement.
  for (const surface of ['side', 'cap']) {
    for (const { p, offset, index, portion, start, end, mid } of surface === 'side'
      ? sides
      : wedges) {
      const fill = pointColor(g, series, p.index)
      const { point, arc, forward, lateral, rim, joinCap } = sector(offset, mid)
      // Only opaque slide walls can take another pass inside the silhouette.
      const opaque = ctx.presentation && c.globalAlpha === 1 && /^#[a-f0-9]{6}(ff)?$/i.test(fill)
      const cuts: { path: () => void; color: string }[] = []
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
          const cut = () => {
            c.moveTo(...point(a, 0, from))
            c.lineTo(...point(a, 0, 1 - from))
            c.lineTo(...point(a, depth, 1 - from))
            c.lineTo(...point(a, depth, from))
            c.closePath()
          }
          cut()
          // Turn a quarter circle into the slice to light the inward face.
          if (opaque) cuts.push({ path: cut, color: shade(fill, light(a - (sign * tau) / 4)) })
        }
      }
      if (surface === 'side') {
        // Intersect this sector with the front-facing arc of the cylinder.
        let gradient: CanvasGradient | undefined
        const joins: [number, number][] = []
        const length = Math.hypot(forward, lateral)
        if (length > k) {
          const limit = Math.asin(k / length)
          const first = limit - Math.atan2(lateral, forward)
          const span = Math.PI - 2 * limit
          const turn = Math.floor((start - first) / tau)
          for (let i = turn; i <= turn + 1; i++) {
            const a = Math.max(start, first + i * tau)
            const b = Math.min(end, first + i * tau + span)
            if (b <= a) continue
            // A reflex slice may cross both ends of the visible arc.
            if (ctx.presentation)
              gradient ??= portion > 0.5 ? rim(fill, first, first + span) : rim(fill, a, b)
            c.moveTo(...point(a, 0))
            arc(a, b, 0)
            arc(b, a, depth, true)
            c.closePath()
            if (opaque && visible && gradient) joins.push([a, b])
          }
        }
        // At the back, two cuts can meet without any visible rim.
        // Use the first cut as the base to avoid a third color at the join.
        const base = gradient ?? cuts[0]?.color ?? shade(fill)
        c.fillStyle = base
        c.fill()
        for (const [a, b] of joins) joinCap(a, b)
        for (const { path, color } of cuts) {
          if (color === base) continue
          c.beginPath()
          path()
          c.fillStyle = color
          c.fill()
        }
      } else {
        // Between the cap planes only the walls face the camera.
        if (visible) {
          if (portion < 1) c.moveTo(...point(mid, cap, 0))
          arc(start, end, cap, false, portion >= 1)
          c.closePath()
          c.fillStyle = fill
          c.fill()
          ctx.sliceOutline(series, p, false)
        }
        label(p, portion, point(mid, cap, 0), point(mid, cap))
      }
    }
  }
}

function diskProjection(ctx: ChartContext, plot: Plot, extent: number) {
  const { c, chart } = ctx
  const view = get(chart, 'view3D')
  const slide = plot.classic && ctx.measuredLayout
  const angle =
    (Math.min(90, Math.max(-90, num(get(view, 'rotX'), 'val', slide ? 0 : 30))) * tau) / 360
  const rotation = ((num(get(view, 'rotY'), 'val') % 360) * tau) / 360
  // MS-OI29500 §2.1.1516: perspective stores twice the vertical
  // field of view. Zero means 0.1 degree. Slide pies keep perspective
  // even when the chart requests right-angle axes.
  const fov = Math.min(120, Math.max(0, num(get(view, 'perspective'), 'val', 30)) / 2) || 0.1
  const tangent = !slide && flag(view, 'rAngAx') ? 0 : Math.tan((fov * tau) / 720)
  const focal = tangent ? plot.height / (2 * tangent) : Infinity
  const sin = Math.sin(angle),
    cos = Math.cos(angle)
  // MS-OI29500 §2.1.1481: pie hPercent multiplies the default thickness.
  const thickness = Math.min(5, Math.max(0.05, num(get(view, 'hPercent'), 'val', 100) / 100))
  const depth = (slide ? 0.24 : 0.25) * thickness
  // For a slide, aim so the upper and lower rims impose the same
  // vertical fit. The limiting edge switches faces when the view
  // direction crosses either end of the field of view.
  const slope = Math.abs(Math.tan(angle))
  const shift = extent * Math.min(slope, tangent) - (depth / 2) * Math.min(1, tangent * slope)
  const origin = slide ? depth / 2 + Math.sign(sin) * shift : focal === Infinity ? depth / 2 : depth
  const fit = ctx.autoPlot ? 1 : 0.88
  const w = (fit * plot.width) / 2,
    h = (fit * plot.height) / 2
  // Negative elevations look up at the bottom face.
  const cap = sin < 0 ? depth : 0
  // The horizontal tangent to the nearer rim bounds the full cylinder
  // and keeps its nearest point in front of the camera plane.
  let radius = w / (extent * Math.hypot(1, (w / focal) * cos) + (w / focal) * (origin - cap) * sin)
  // For each vertical extreme solve |R * screenY| <= h * (1 - R * distance / focal).
  for (const z of [-extent, extent]) {
    for (const y of [-origin, depth - origin]) {
      const screenY = z * sin + y * cos
      const distance = z * cos - y * sin
      const limit = Math.abs(screenY) + (h / focal) * distance
      if (limit > 0) radius = Math.min(radius, h / limit)
    }
  }
  // The slide rim has a small model-space inset. Apply it before
  // the perspective divide so it scales with distance to the camera.
  if (slide) radius *= 0.973
  const k = radius / focal
  const cx = (plot.l + plot.r) / 2,
    cy = (plot.t + plot.b) / 2
  function light(angle: number) {
    const dot = (cos - sin) * Math.sin(angle) - Math.cos(angle)
    return 0.4 + (0.75 * Math.max(0, dot)) / Math.sqrt(3)
  }
  function sector(offset: number, mid: number) {
    const dx = offset * Math.cos(mid),
      dz = offset * Math.sin(mid)
    function point(a: number, y: number, r = 1): [number, number] {
      y -= origin
      const x = dx + r * Math.cos(a),
        z = dz + r * Math.sin(a)
      const scale = radius / (1 - k * (z * cos - y * sin))
      return [cx + x * scale, cy + (z * sin + y * cos) * scale]
    }
    // The projected circle is an ellipse. Reparameterize by its angle
    // so a single transformed canvas arc follows the perspective projection.
    function arc(a: number, b: number, y: number, reverse = false, full = false) {
      const level = y - origin
      const d = 1 - k * (dz * cos - level * sin),
        q = k * cos,
        v = dz * sin + level * cos
      const det = d * d - q * q,
        root = Math.sqrt(det)
      const angle = (t: number) => Math.atan2(d * Math.sin(t) - q, root * Math.cos(t))
      const first = angle(a),
        last = full ? first + tau : angle(b)
      if (sin + k * level === 0) {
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
    // Project the normals at mid-depth so all slices share one fixed
    // upper-left light. A slide pie retains 40% ambient illumination.
    function rim(fill: string, a: number, b: number) {
      const right = point(a, depth / 2)[0]
      const left = point(b, depth / 2)[0]
      if (!(right > left)) return
      const gradient = c.createLinearGradient(left, 0, right, 0)
      // At most ten degrees per step, with fewer stops for narrow slices.
      const steps = Math.ceil(((b - a) * 36) / tau)
      for (let i = 0; i <= steps; i++) {
        const angle = a + ((b - a) * i) / steps
        const t = (point(angle, depth / 2)[0] - left) / (right - left)
        gradient.addColorStop(Math.min(1, Math.max(0, t)), shade(fill, light(angle)))
      }
      return gradient
    }
    // The wall and cap meet on an antialiased edge. Back it with the
    // rim brush, keeping the extra fill one pixel diagonal inside the
    // silhouette. A sector spanning at most a half turn projects convexly.
    function joinCap(a: number, b: number) {
      const mid = (a + b) / 2,
        half = Math.min((b - a) / 2, Math.PI / 4)
      const left = point(mid + half, depth - cap),
        right = point(mid - half, depth - cap)
      const center = point(mid, cap, 0)
      // Inscribe a triangle and use its incircle in device pixels.
      // Scaling toward its center by d / inradius insets every edge by
      // at least d under rotation, shear and nonuniform scaling.
      const t = c.getTransform()
      const length = (x: number, y: number) => Math.hypot(t.a * x + t.c * y, t.b * x + t.d * y)
      const ax = right[0] - center[0],
        ay = right[1] - center[1]
      const bx = left[0] - center[0],
        by = left[1] - center[1]
      const oppositeA = length(bx, by),
        oppositeB = length(ax, ay)
      const perimeter = oppositeA + oppositeB + length(ax - bx, ay - by)
      const twiceArea = Math.abs((t.a * t.d - t.b * t.c) * (ax * by - ay * bx))
      const inset = (Math.SQRT2 * perimeter) / twiceArea
      if (!(inset < 1)) return
      const x = center[0] + (oppositeA * ax + oppositeB * bx) / perimeter
      const y = center[1] + (oppositeA * ay + oppositeB * by) / perimeter
      c.beginPath()
      c.save()
      c.transform(1 - inset, 0, 0, 1 - inset, x * inset, y * inset)
      c.moveTo(...center)
      c.lineTo(...point(a, cap))
      arc(a, b, depth - cap)
      c.lineTo(...point(b, cap))
      c.closePath()
      c.restore()
      c.fill()
    }
    return { point, arc, forward, lateral, rim, joinCap }
  }
  const visible = slide
    ? Math.abs(sin) > k * (depth / 2 + shift)
    : sin < 0 || !k || sin > k * origin
  return { sector, depth, rotation, k, cap, visible, light }
}

// Retain the alpha channel of each point's authored paint.
function shade(fill: string, gain = 0.72) {
  if (!/^#[a-f0-9]{6}([a-f0-9]{2})?$/i.test(fill)) return fill
  return (
    fill.slice(0, 7).replace(/[a-f0-9]{2}/gi, (v) =>
      Math.min(255, Math.round(parseInt(v, 16) * gain))
        .toString(16)
        .padStart(2, '0'),
    ) + fill.slice(7)
  )
}
