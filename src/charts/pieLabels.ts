import { get } from '../container/package.js'
import { stroke } from '../drawing/style.js'
import type { Point, Series } from './model.js'
import type { ChartContext } from './tools.js'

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
}

// Keep consecutive colliding labels in slice order. Pack along the
// dominant tangent and translate the block as little as possible,
// respecting the chart, the pie and the labels outside this group.
export function pieLeaders(
  ctx: ChartContext,
  center: Position,
  frames: PieFrame[],
  line?: Element,
) {
  const { c, w, h, theme } = ctx
  const count = frames.length
  const touching = (a: PieFrame, b: PieFrame) =>
    Math.abs(a.at[0] - b.at[0]) < (a.size[0] + b.size[0]) / 2 &&
    Math.abs(a.at[1] - b.at[1]) < (a.size[1] + b.size[1]) / 2
  const start = frames.findIndex((item, i) => !touching(item, frames.at(i - 1)!))
  if (start < 0) return
  const order = frames.slice(start).concat(frames.slice(0, start))
  const radius = Math.hypot(frames[0].anchor[0] - center[0], frames[0].anchor[1] - center[1])
  const leaders: [Position, Position][] = []
  const bounded = get(ctx.chart, 'title') || get(ctx.chart, 'legend')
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
      // Keep a clamped frame already touching the disk from cutting
      // any farther into it.
      const gap = Math.max(0, Math.abs(at[across] - center[across]) - size[across] / 2)
      if (gap < radius)
        avoid(
          center[along],
          Math.min(Math.abs(at[along] - center[along]), half + Math.sqrt(radius ** 2 - gap ** 2)),
        )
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
      end[across] -= (Math.sign(side) * f.size[across]) / 2
      leaders.push([f.anchor, end])
    }
  }
  if (!leaders.length) return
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
