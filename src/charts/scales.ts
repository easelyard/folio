import { attr, get, num, px, yes, type NodeRef } from '../container/package.js'
import { formatted, percentFormat, scale, val, type Group, maxAutoIntervals } from './model.js'
import { bubblePadding, clamp, type ChartContext } from './tools.js'
import { barProjection } from './projection.js'
import { classicTicks, axisAngle, tickText } from './wrapping.js'

// Normalized stacks show shares rather than the series' source units.
// Otherwise honor an explicit link only for an unambiguous numeric format.
function valueFormat(axis: NodeRef, groups: Group[]) {
  const fmt = get(axis, 'numFmt')
  const authored = attr(fmt, 'formatCode')
  if (!yes(attr(fmt, 'sourceLinked')) || groups.some((g) => g.percent)) return authored
  let linked: string | undefined
  for (const g of groups)
    for (const s of g.series) {
      const source = s.format?.trim()
      if (!source || source.length > 512 || !/[0#?]/.test(source) || (linked && source !== linked))
        return authored
      linked = source
    }
  return linked ?? authored
}

export function axisCrossing(axis: NodeRef, domain: ReturnType<typeof scale>, cross = axis) {
  const mode = val(cross, 'crosses')
  const reverse = val(get(axis, 'scaling'), 'orientation') === 'maxMin'
  if (mode === 'max') return reverse ? 0 : 1
  if (mode === 'min') return reverse ? 1 : 0
  return clamp(domain.ratio(num(get(cross, 'crossesAt'), 'val')))
}

export function automaticAxis(axis: NodeRef) {
  return (
    !get(axis, 'majorUnit') &&
    !get(axis, 'scaling', 'min') &&
    !get(axis, 'scaling', 'max') &&
    !get(axis, 'scaling', 'logBase')
  )
}

function digitWidth(ctx: ChartContext, axis: NodeRef, size: number) {
  // Measure at an integral em to avoid fractional CSS font-size rounding.
  // Round the wider digit to 1/200 pt, then to a whole EMU.
  // Round each padded cell outwards.
  const { measure, rp, bold } = tickText(ctx, axis, 512)
  const width = ctx.tickDigit(512, bold, rp) ?? Math.max(measure('0'), measure('8'))
  const digit = Math.round((width * size * 150) / 512)
  const advance = Math.round((digit * 12700) / 200)
  const cell = Math.ceil(advance * 1.25)
  return px(cell) || size * 0.75
}

// Use the projected digit box on the axis closest to the baseline.
// Perpendicular axes reserve two end cells. At 45° both axes use the
// baseline budget. A quarter turn swaps the two unrotated directions.
function numericIntervals(
  ctx: ChartContext,
  axis: NodeRef,
  size: number,
  length: number,
  alongX: boolean,
) {
  const rotation = Math.abs(axisAngle(axis) ?? 0)
  const baseline = alongX ? rotation <= Math.PI / 4 : rotation >= Math.PI / 4
  const angle = rotation === Math.PI / 2 ? 0 : rotation
  const digit = baseline || angle ? digitWidth(ctx, axis, size) : 0
  const cell = !baseline || angle ? classicTicks(ctx, axis, size).cell : 0
  const sin = Math.sin(angle),
    cos = Math.cos(angle)
  return (digits: number) => {
    const advance = digits * digit
    const pitch = baseline ? advance * cos + cell * sin : advance * sin + cell * cos
    return Math.floor(length / pitch + 1e-10) - (baseline ? 0 : 2)
  }
}

// Choose a readable 1/2/5 step, then check the projected tick labels.
export function automaticScale(
  ctx: ChartContext,
  axis: NodeRef,
  values: number[],
  length: number,
  {
    direction,
    zero = false,
    percent = false,
    preferredLength = length,
    format = attr(get(axis, 'numFmt'), 'formatCode'),
  }: {
    direction: 'bar' | 'x' | 'y'
    zero?: boolean
    percent?: boolean
    preferredLength?: number
    format?: string
  },
) {
  const size = ctx.textSize(axis, ctx.size)
  const alongX = direction !== 'y'
  const bars = direction === 'bar'
  const percentage = percent || (ctx.autoPlot && percentFormat(format))
  const integerTicks = !percentage && values.every(Number.isSafeInteger)
  function plan(intervals: number, capacity?: number) {
    const options = {
      intervals,
      padding: 0.05,
      nearest: !percentage,
      integerTicks,
      zero,
      percent,
      capacity,
      format,
    }
    const padded = scale(axis, values, options)
    // A numeric percentage still needs magnitude headroom. If padding
    // alone forces a coarser unit, prefer the tighter readable scale.
    if (percentage && !percent) {
      const tight = scale(axis, values, { ...options, padding: 0 })
      if (tight.ticks.length > padded.ticks.length) return tight
    }
    return padded
  }
  const measure = ctx.classic
    ? (s: string) => ctx.measure(s, size)
    : tickText(ctx, axis, size).measure
  const magnitude = bars && ctx.autoPlot && !ctx.classic && !percentage
  let intervals: number
  if (magnitude) {
    const cells = Math.floor(preferredLength / digitWidth(ctx, axis, size) + 1e-10)
    intervals = Math.max(2, Math.min(maxAutoIntervals, Math.floor(cells / 6)))
  } else {
    const pitch = ctx.autoPlot ? { bar: 4.5, x: 2.5, y: percentage ? 1.5 : 1.8 }[direction] : 2
    const minimum = bars ? 3.5 : ctx.autoPlot && alongX ? 3 : 2
    const maximum = percentage ? maxAutoIntervals : ctx.autoPlot ? 7 : 9
    const target = (bars ? length : preferredLength) / (size * pitch)
    intervals = Math.max(
      minimum,
      Math.min(maximum, percentage ? Math.round(target) : Math.floor(target)),
    )
  }
  const domain = plan(intervals, magnitude ? intervals : undefined)
  const angle = axisAngle(axis) ?? 0
  const longest = Math.max(
    ...domain.ticks.map((n) => measure(formatted(n, domain.format, ctx.epoch))),
    size,
  )
  const sin = Math.abs(Math.sin(angle)),
    cos = Math.abs(Math.cos(angle))
  const extent = alongX ? longest * cos + size * sin : longest * sin + size * cos
  const gap = ctx.autoPlot && (!alongX || magnitude) ? 0.2 : 0.6
  const capacity = Math.max(2, Math.floor(length / (extent + size * gap)) - (ctx.autoPlot ? 0 : 1))
  if (domain.ticks.length - 1 <= capacity) return domain
  return ctx.autoPlot
    ? plan(Math.min(intervals, capacity), capacity)
    : plan(Math.min(intervals, capacity / 1.5))
}

export function valueAxes(
  ctx: ChartContext,
  cartesian: Group[],
  horizontal: boolean,
  width: number,
  height: number,
) {
  const { size, textSize } = ctx
  const axes = new Map<NodeRef, ReturnType<typeof scale>>()
  // Category wrapping and side labels determine the final usable length.
  const refit = new Map<NodeRef, (length: number) => ReturnType<typeof scale>>()
  const xDomain = new Map<NodeRef, ReturnType<typeof scale>>()
  if (ctx.xy) {
    // Select both axes before reserving label space. Their crossings
    // determine how much of each label block falls outside the plot.
    for (const alongX of [true, false]) {
      const domains = alongX ? xDomain : axes
      const key = alongX ? 'category' : 'axis'
      for (const g of cartesian) {
        const axis = g[key]
        if (domains.has(axis)) continue
        const related = cartesian.filter((o) => o[key] === axis)
        const values: number[] = []
        let padding = 0
        for (const group of related) {
          padding = Math.max(padding, bubblePadding(group))
          for (const s of group.series)
            for (const p of s.points) if (p) values.push(alongX ? p.x : p.high)
        }
        const n = textSize(axis, size)
        const fit = numericIntervals(ctx, axis, n, alongX ? width : height, alongX)
        const format = alongX ? undefined : valueFormat(axis, related)
        domains.set(axis, scale(axis, values, { format, slide: { padding, fit } }))
      }
    }
    return { axes, refit, xDomain }
  }
  for (const group of cartesian) {
    if (axes.has(group.axis)) continue
    const related = cartesian.filter((g) => g.axis === group.axis)
    const values: number[] = []
    for (const g of related)
      for (const s of g.series) for (const p of s.points) if (p) values.push(p.high)
    const axisSize = textSize(group.axis, size)
    const length = horizontal ? width : height - size * 1.5
    const automatic = values.length > 0 && automaticAxis(group.axis)
    const percent = related.every((g) => g.percent)
    const format = valueFormat(group.axis, related)
    const zero = related.some((g) => ['bar', 'area'].includes(g.type) || g.stacked)
    if (automatic && ctx.groups?.length === 1 && group.node.localName === 'bar3DChart') {
      // The projected value edge, before subtracting labels, sets
      // the number of available ticks. Leave the extrema unpadded.
      const camera = barProjection(ctx, group, { l: 0, t: 0, r: width, b: height }, width)
      const z = !horizontal && camera.left ? 1 - camera.front : camera.front
      const [x, y] = camera.project(0, 0, z)
      const [r, b] = camera.project(Number(horizontal), Number(!horizontal), z)
      const fit = numericIntervals(ctx, group.axis, axisSize, Math.hypot(r - x, b - y), horizontal)
      axes.set(
        group.axis,
        scale(group.axis, values, { format, percent, padding: 0, slide: { fit, category: true } }),
      )
      continue
    }
    // Like XY charts, automatic category plots choose the major unit
    // before allocating label margins. A percent stack already spans
    // its full range. Other percentage formats keep their own fitting.
    if (
      automatic &&
      (ctx.categoryPlot || ctx.fixedCategory) &&
      (percent || !percentFormat(format))
    ) {
      // Horizontal axes fit the authored inner width. Vertical axes keep
      // the density selected before the manual rectangle is applied.
      const plan = (span: number) => {
        const fit = numericIntervals(ctx, group.axis, axisSize, span, horizontal)
        return scale(group.axis, values, { format, percent, slide: { fit, category: true } })
      }
      axes.set(group.axis, plan(horizontal ? (ctx.fixedCategory?.width ?? width) : height))
      if (ctx.worksheet && ctx.fixedCategory && horizontal) refit.set(group.axis, plan)
      continue
    }
    if (automatic && (ctx.autoPlot || related.every((g) => g.type === 'scatter'))) {
      // Magnitude bars reserve headroom over the full span from zero.
      if (horizontal && ctx.autoPlot && !ctx.classic && zero && !percent && !percentFormat(format))
        values.push(0)
      const plan = (available: number) =>
        automaticScale(ctx, group.axis, values, available, {
          // Prefer the density before labels rotate. Enforce collision
          // limits against the actual final plot length.
          preferredLength: length,
          format,
          direction: horizontal ? 'bar' : 'y',
          zero,
          percent,
        })
      axes.set(group.axis, plan(length))
      if (ctx.autoPlot && (horizontal || percent || percentFormat(format)))
        refit.set(group.axis, plan)
      continue
    }
    const categorical = automatic && !horizontal && !percent && !related.some((g) => g.numeric)
    // XY axes need extra space around their ticks and point symbols.
    const intervals = categorical
      ? Math.max(2, Math.min(9, Math.floor(length / (axisSize * 2.2))))
      : Math.max(
          related.some((g) => g.numeric) ? 2.5 : 3.5,
          Math.floor(length / (axisSize * (horizontal ? 4.5 : group.numeric ? 3.5 : 2.7))),
        )
    axes.set(
      group.axis,
      scale(group.axis, values, {
        format,
        zero,
        percent,
        intervals,
        nearest: categorical,
        // Outward rounding can add a gridline at either end. Apply
        // the same automatic limit independent of the series type.
        capacity:
          categorical &&
          !percentFormat(format) &&
          !get(ctx.chart, 'plotArea', 'layout', 'manualLayout')
            ? maxAutoIntervals
            : undefined,
        // Horizontal bars normally have more room for ticks and endpoint labels.
        padding: related.some((g) => g.type === 'bubble')
          ? 0.22
          : group.horizontal || categorical
            ? 0.05
            : 0.14,
      }),
    )
  }
  return { axes, refit, xDomain }
}
