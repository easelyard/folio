import { get } from '../container/package.js'
import { stroke } from '../drawing/style.js'
import type { Point, Series } from './model.js'
import { pt, type ChartContext } from './tools.js'

export type Position = [number, number]

// Each label uses the projection of the entire ring at its own resolution.
// Hidden and custom labels still contribute weight to every projection.
export function roundedShares(
  series: Series,
  total: number,
  format: (p: Point) => string | undefined,
) {
  if (!(total > 0) || !Number.isFinite(total)) return
  const requested = new Map<Point, number>()
  for (const point of series.points) {
    if (!point?.raw) continue
    const mask = format(point)
    // The formatter retains twelve significant digits, including the
    // three integer digits of 100%. This also bounds the projection count.
    if (!mask || !/^0(?:\.0{1,9})?%$/.test(mask)) continue
    requested.set(point, 100 * 10 ** (mask.includes('.') ? mask.length - 3 : 0))
  }
  if (!requested.size) return
  const result = new Map<Point, number>()
  for (const units of new Set(requested.values())) {
    let used = 0
    const parts: { point: Point; whole: number; fraction: number }[] = []
    for (const point of series.points) {
      if (!point?.raw) continue
      const weight = Math.abs(point.raw)
      const product = weight * units
      const quota = Number.isFinite(product) ? product / total : (weight / total) * units
      const whole = Math.floor(quota)
      used += whole
      parts.push({ point, whole, fraction: quota - whole })
    }
    const remaining = units - used
    if (remaining < 0 || remaining > parts.length) continue
    // Stable sorting keeps the original ring order for equal remainders.
    if (remaining) parts.sort((a, b) => b.fraction - a.fraction)
    for (const [i, { point, whole }] of parts.entries())
      if (requested.get(point) === units) result.set(point, (whole + Number(i < remaining)) / units)
  }
  return result
}

// Work in chart coordinates so the same rule handles a projected 3D
// radius and a doughnut's inner-to-outer band. Keep the true slice angle.
export function piePosition(
  position: string,
  inner: Position,
  outer: Position,
  portion: number,
  width: number,
  height: number,
  padding: number,
  slide = false,
): Position {
  const dx = outer[0] - inner[0],
    dy = outer[1] - inner[1]
  const span = Math.hypot(dx, dy)
  if (!span) return inner
  const ux = dx / span,
    uy = dy / span
  if (slide && position === 'inEnd') {
    // The radius crosses the nearer of the two frame edges. Leave
    // a small gap between that intersection and the edge of the pie.
    const reach = Math.min(width / Math.abs(ux), height / Math.abs(uy)) / 2
    const distance = Math.max(0, span * 0.963 - reach)
    return [inner[0] + ux * distance, inner[1] + uy * distance]
  }
  if (slide && (position === 'outEnd' || position === 'bestFit')) {
    // Outside labels stay horizontal. The attachment slides along
    // the frame with the slope of the radius, moving three times as
    // fast across the top or bottom as along the vertical sides.
    const slope = (value: number) => Math.max(-1, Math.min(1, value))
    const x = slope((3 * ux) / Math.abs(uy))
    const y = slope(uy / Math.abs(ux))
    return [outer[0] + dx * 0.0508 + width * 0.51 * x, outer[1] + dy * 0.04 + height * 0.5 * y]
  }
  const radial = (Math.abs(ux) * width + Math.abs(uy) * height) / 2 + padding
  const across = (Math.abs(uy) * width + Math.abs(ux) * height) / 2 + padding
  const center = span / 2
  const inside = Math.max(center, span - radial)
  let distance = center
  if (position === 'outEnd') distance = span + radial
  else if (position === 'inEnd') distance = inside
  else if (position === 'bestFit') {
    const clearance = Math.sin(Math.PI * Math.min(0.5, portion))
    if (radial > center || across > inside * clearance) distance = span + radial
    else if (across > center * clearance) distance = inside
  }
  return [inner[0] + ux * distance, inner[1] + uy * distance]
}

export interface PieFrame {
  at: Position
  size: Position
  anchor: Position
  portion: number
  widths: number[]
  pitch: number
}

// A manual doughnut label needs a leader once its padded rectangle
// leaves the original sector, including moves into the central hole.
export function ringLeader(
  ctx: ChartContext,
  center: Position,
  anchor: Position,
  slice: { outer: Position; portion: number },
  [x, y]: Position,
  [w, h]: Position,
  line?: Element,
) {
  if (get(line, 'noFill')) return
  const [cx, cy] = center
  const [ax, ay] = anchor
  const dx = slice.outer[0] - cx,
    dy = slice.outer[1] - cy
  const outer = Math.hypot(dx, dy)
  if (!outer) return
  const inner = Math.max(0, 2 * Math.hypot(ax - cx, ay - cy) - outer)
  const left = x - cx - w / 2,
    right = left + w,
    top = y - cy - h / 2,
    bottom = top + h
  const nearX = Math.max(left, Math.min(right, 0)),
    nearY = Math.max(top, Math.min(bottom, 0))
  const radius = Math.hypot(nearX, nearY)
  if (radius <= outer) {
    const angle = Math.PI * slice.portion
    const cos = Math.cos(angle),
      sin = Math.sin(angle)
    const inside = (a: number, b: number) => a * dx + b * dy >= outer * Math.hypot(a, b) * cos
    if (radius >= inner && inside(nearX, nearY)) return
    for (const sign of [-1, 1]) {
      // The radial edges may cross the frame even if all corners miss.
      const ux = (dx * cos - sign * dy * sin) / outer || Number.EPSILON
      const uy = (dy * cos + sign * dx * sin) / outer || Number.EPSILON
      const lo = Math.max(inner, Math.min(left / ux, right / ux), Math.min(top / uy, bottom / uy))
      const hi = Math.min(outer, Math.max(left / ux, right / ux), Math.max(top / uy, bottom / uy))
      if (lo <= hi) return
      // When the nearest point lies inside the hole, check whether
      // the inner arc crosses a horizontal or vertical edge.
      if (radius < inner) {
        for (const a of [left, right]) {
          const b = sign * Math.sqrt(inner ** 2 - a ** 2)
          if (b >= top && b <= bottom && inside(a, b)) return
        }
        for (const b of [top, bottom]) {
          const a = sign * Math.sqrt(inner ** 2 - b ** 2)
          if (a >= left && a <= right && inside(a, b)) return
        }
      }
    }
  }
  const { c } = ctx
  c.save()
  c.lineWidth = 1
  c.strokeStyle = ctx.ink
  if (!line || stroke(c, ctx.theme, ctx.w, ctx.h, line)) {
    c.beginPath()
    c.moveTo(ax, ay)
    // Attach to the nearer side with a short horizontal terminal.
    // A label spanning the anchor uses its top or bottom midpoint.
    if (Math.abs(x - ax) > w / 2 + 1e-6) {
      const sign = Math.sign(x - ax),
        edge = x - (sign * w) / 2
      c.lineTo(edge - sign * Math.min(4.25 * pt, Math.abs(edge - ax)), y)
      c.lineTo(edge, y)
    } else c.lineTo(x, y - (Math.sign(y - ay) * h) / 2)
    c.stroke()
  }
  c.restore()
}

// Balance the laid-out text between the radial sides of a sector.
// Project each line separately so a short second line contributes
// only its own width.
function insideSlice(
  { anchor, portion, widths, pitch }: PieFrame,
  center: Position,
  radius: number,
): Position | undefined {
  const ux = (anchor[0] - center[0]) / radius,
    uy = (anchor[1] - center[1]) / radius
  const angle = Math.PI * Math.min(0.5, portion)
  const sin = Math.sin(angle),
    cos = Math.cos(angle)
  const y = (i: number) => pitch * (i - (widths.length - 1) / 2)
  function reach(side: number) {
    const nx = -ux * sin - side * uy * cos,
      ny = -uy * sin + side * ux * cos
    return Math.max(
      ...widths.map((w, i) => (Math.abs(nx) * w) / 2 + (Math.abs(ny) * pitch) / 2 + ny * y(i)),
    )
  }
  const before = reach(-1),
    after = reach(1)
  const offset = cos > 1e-6 ? (before - after) / (2 * cos) : 0
  // The farthest text corner sets the available radial distance.
  // Keep the same inset from the arc as an explicit inside-end label.
  const edge = 0.963 * radius
  let distance = edge
  for (const [i, width] of widths.entries()) {
    for (const dx of [-width / 2, width / 2])
      for (const dy of [y(i) - pitch / 2, y(i) + pitch / 2]) {
        const side = offset - uy * dx + ux * dy
        if (Math.abs(side) > edge) return
        distance = Math.min(distance, Math.sqrt(edge ** 2 - side ** 2) - ux * dx - uy * dy)
      }
  }
  if (before + after > 2 * distance * sin) return
  return [center[0] + distance * ux - uy * offset, center[1] + distance * uy + ux * offset]
}

// Keep consecutive colliding labels in slice order. Pack along the
// dominant tangent and translate the block as little as possible,
// respecting the chart, the pie and the labels outside this group.
export function pieLeaders(
  ctx: ChartContext,
  center: Position,
  frames: PieFrame[],
  line?: Element | false,
) {
  const { c, w, h, theme } = ctx
  const count = frames.length
  const touching = (a: PieFrame, b: PieFrame) =>
    Math.abs(a.at[0] - b.at[0]) < (a.size[0] + b.size[0]) / 2 &&
    Math.abs(a.at[1] - b.at[1]) < (a.size[1] + b.size[1]) / 2
  const radius = Math.hypot(frames[0].anchor[0] - center[0], frames[0].anchor[1] - center[1])
  if (!radius) return
  const leaders = new Map<Position, Position>()
  const bounded = get(ctx.chart, 'title') || get(ctx.chart, 'legend')
  function pack(retry = false) {
    const start = frames.findIndex((item, i) => !touching(item, frames.at(i - 1)!))
    if (start < 0) return
    const order = frames.slice(start).concat(frames.slice(0, start))
    for (let i = 0; i < count; ) {
      const begin = i++
      while (i < count && touching(order[i - 1], order[i])) i++
      if (i === begin + 1) continue
      const group = order.slice(begin, i)
      const radial = (axis: number) =>
        group.reduce((sum, f) => sum + f.anchor[axis] - center[axis], 0)
      const along = Math.abs(radial(0)) > Math.abs(radial(1)) ? 1 : 0
      const across = 1 - along
      const side = group[0].anchor[across] - center[across]
      if (group.some((f) => (f.anchor[across] - center[across]) * side <= 0)) continue
      group.sort((a, b) => a.anchor[along] - b.anchor[along])
      const members = new Set(group)
      const limit = bounded ? center[along] + radius : along ? h : w
      // Keep tangential movement within the plot when a title or
      // legend may already occupy the chart margin.
      let low = bounded ? center[along] - radius : 0,
        high = limit,
        sum = 0,
        used = 0
      const offsets = group.map(({ at, size }) => {
        const half = size[along] / 2
        const offset = used + half
        used += size[along]
        sum += at[along] - offset
        function avoid(position: number, distance: number) {
          if (at[along] < position) high = Math.min(high, position - distance - offset)
          else low = Math.max(low, position + distance - offset)
        }
        // Keep a clamped frame from cutting farther into the disk.
        const gap = Math.max(0, Math.abs(at[across] - center[across]) - size[across] / 2)
        const distance = Math.abs(at[along] - center[along])
        // On retry a frame spanning the center can move either way.
        if (gap < radius && (!retry || distance > half))
          avoid(center[along], Math.min(distance, half + Math.sqrt(radius ** 2 - gap ** 2)))
        for (const other of frames)
          if (
            !members.has(other) &&
            Math.abs(at[across] - other.at[across]) < (size[across] + other.size[across]) / 2
          )
            avoid(other.at[along], half + other.size[along] / 2)
        return offset
      })
      high = Math.min(high, limit - used)
      if (low > high) continue
      const origin = Math.min(high, Math.max(low, sum / group.length))
      for (const [j, f] of group.entries()) {
        const target = origin + offsets[j]
        if (Math.abs(target - f.at[along]) < 0.001) continue
        f.at[along] = target
        const end: Position = [...f.at]
        // Stop at the facing edge. If the arc reaches the frame,
        // continue parallel to the packed row to avoid crossing lines.
        const sign = Math.sign(side)
        const reach = sign * (end[across] - f.anchor[across])
        end[across] -= sign * Math.min(f.size[across] / 2, Math.max(0, reach))
        leaders.set(f.anchor, end)
      }
    }
  }
  pack()
  // Preserve separated exterior groups while moving any labels
  // that fit wholly inside their own sector.
  let moved = false
  for (const frame of frames) {
    const at = insideSlice(frame, center, radius)
    if (!at) continue
    // Neighboring inset labels can share a single padding strip.
    const size: Position = [frame.size[0] - 3 * pt, frame.size[1] - 1.5 * pt]
    const candidate = { ...frame, at, size }
    if (!frames.some((other) => other !== frame && touching(other, candidate))) {
      moved = true
      leaders.delete(frame.anchor)
      frame.at = at
      frame.size = size
    }
  }
  // A free gap can make a previously crowded group feasible.
  if (moved) pack(true)
  if (!leaders.size || line === false || get(line, 'noFill')) return
  c.save()
  c.strokeStyle = ctx.ink
  c.lineWidth = 1
  if (!line || stroke(c, theme, w, h, line)) {
    // Clip behind label frames, including the neighboring labels.
    for (const { at, size } of frames) {
      c.beginPath()
      c.rect(0, 0, w, h)
      c.rect(at[0] - size[0] / 2, at[1] - size[1] / 2, size[0], size[1])
      c.clip('evenodd')
    }
    c.beginPath()
    for (const [anchor, at] of leaders) {
      c.moveTo(...anchor)
      c.lineTo(...at)
    }
    c.stroke()
  }
  c.restore()
}
