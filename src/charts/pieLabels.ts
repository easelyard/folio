import type { Point, Series } from './model.js'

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
