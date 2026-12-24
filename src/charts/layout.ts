import { axisAngle, categoryLayout } from './wrapping.js'
import { get, num, type NodeRef } from '../container/package.js'
import { fillNode, paint } from '../drawing/style.js'
import { flag, formatted, scale, title, val } from './model.js'
import { circular, type ChartContext, type Bounds } from './tools.js'

function automaticAxis(axis: NodeRef) {
  return (
    !get(axis, 'majorUnit') &&
    !get(axis, 'scaling', 'min') &&
    !get(axis, 'scaling', 'max') &&
    !get(axis, 'scaling', 'logBase')
  )
}

// For unbounded scatter axes use the same nice-step selection as other
// linear charts. Reconsider the step if the formatted ticks cannot fit.
function scatterScale(
  ctx: ChartContext,
  axis: NodeRef,
  values: number[],
  length: number,
  alongX: boolean,
) {
  const size = ctx.textSize(axis, ctx.size)
  const integerTicks = values.every(Number.isSafeInteger)
  const plan = (intervals: number) =>
    scale(axis, values, { intervals, padding: 0.05, nearest: true, integerTicks })
  const intervals = Math.max(2, Math.min(9, Math.floor(length / (size * 2))))
  const domain = plan(intervals)
  const angle = axisAngle(axis) ?? 0
  const longest = Math.max(
    ...domain.ticks.map((n) => ctx.measure(formatted(n, domain.format, ctx.epoch), size)),
    size,
  )
  const sin = Math.abs(Math.sin(angle)),
    cos = Math.abs(Math.cos(angle))
  const extent = alongX ? longest * cos + size * sin : longest * sin + size * cos
  const capacity = Math.max(2, Math.floor(length / (extent + size * 0.6)) - 1)
  return domain.ticks.length - 1 > capacity ? plan(Math.min(intervals, capacity / 1.5)) : domain
}

export type Plot = NonNullable<ReturnType<typeof layoutPlot>>
export function layoutPlot(ctx: ChartContext, bounds: Bounds) {
  const { groups, size, textSize, c, categories, measure, w, h, epoch, chart, theme, count } = ctx
  let { l, r, t, b } = bounds
  const cartesian = groups.filter((g) => !circular(g) && g.type !== 'radar')
  const horizontal = cartesian[0]?.horizontal
  const axes = new Map<NodeRef, ReturnType<typeof scale>>()
  for (const group of cartesian) {
    if (axes.has(group.axis)) continue
    const related = cartesian.filter((g) => g.axis === group.axis)
    const values: number[] = []
    for (const g of related)
      for (const s of g.series) for (const p of s.points) if (p) values.push(p.high)
    const axisSize = textSize(group.axis, size)
    const length = horizontal ? r - l : b - t - size * 1.5
    const automatic = values.length > 0 && !horizontal && automaticAxis(group.axis)
    if (automatic && related.every((g) => g.type === 'scatter')) {
      axes.set(group.axis, scatterScale(ctx, group.axis, values, length, false))
      continue
    }
    const categorical = automatic && !related.some((g) => g.numeric || g.percent)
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
        zero: related.some((g) => ['bar', 'area'].includes(g.type) || g.stacked),
        percent: group.percent,
        intervals,
        nearest: categorical,
        // Horizontal bars normally have more room for ticks and endpoint labels.
        padding: related.some((g) => g.type === 'bubble')
          ? 0.22
          : group.horizontal || categorical
            ? 0.05
            : 0.14,
      }),
    )
  }
  const first = cartesian[0]
  const cat = first?.category
  const catTitle = title(get(cat, 'title'))
  const catSize = textSize(cat, size)
  const showCat = !flag(cat, 'delete') && val(cat, 'tickLblPos') !== 'none'
  const sideWidth = new Map<NodeRef, number>()
  if (first) {
    if (horizontal) {
      const widest = categories
        .slice(0, 1000)
        .reduce((m, v) => Math.max(m, measure(v, catSize)), size * 2)
      if (showCat) {
        const domain = axes.get(first.axis)!
        const inside =
          val(cat, 'tickLblPos') === 'nextTo' &&
          !['min', 'max'].includes(val(first.axis, 'crosses') ?? '')
        const cross = inside ? domain.ratio(num(get(first.axis, 'crossesAt'), 'val')) : 0
        // A nextTo label may already fit between the left edge and zero.
        const required = Math.min(w * 0.33, widest + catSize * 0.7)
        l +=
          cross > 0 && cross < 1
            ? Math.max(0, (required - (r - l) * cross) / (1 - cross))
            : required
      }
      if (catTitle) l += size * 1.6
    } else {
      if (showCat && first.numeric) b -= catSize * 1.5
      if (catTitle) b -= size * 1.6
    }
    for (const [axis, domain] of axes) {
      if (flag(axis, 'delete')) continue
      const axisSize = textSize(axis, size)
      const extra = title(get(axis, 'title')) ? size * 1.6 : 0
      const angle = axisAngle(axis) ?? 0
      const longest = Math.max(
        size,
        ...domain.ticks.map((n) => measure(formatted(n, domain.format, epoch), axisSize)),
      )
      const span = Math.min(
        w * 0.22,
        Math.abs(Math.cos(angle)) * longest + Math.abs(Math.sin(angle)) * axisSize + size * 0.7,
      )
      sideWidth.set(axis, span)
      if (horizontal) {
        const depth = angle
          ? Math.abs(Math.sin(angle)) * longest + Math.abs(Math.cos(angle)) * axisSize + size * 0.5
          : size * 1.5
        if (val(axis, 'axPos') === 't') t += depth + extra
        else b -= depth + extra
      } else if (val(axis, 'axPos') === 'r') r -= span + extra
      else l += span + extra
    }
  }
  const crossing = val(first?.axis, 'crossBetween')
  const between = crossing
    ? crossing === 'between'
    : cartesian.some((g) => ['line', 'bar', 'stock'].includes(g.type))
  const manual = get(chart, 'plotArea', 'layout', 'manualLayout')
  const plan = (width: number) => categoryLayout(ctx, cat, catSize, width, b - t, between)
  let labels =
    first && !horizontal && !first.numeric && showCat && count && r > l ? plan(r - l) : undefined
  if (labels && !(manual && val(manual, 'layoutTarget') === 'inner')) {
    const overhang = Math.min(labels.overhang, (r - l) * 0.2)
    const before = l,
      after = r
    l = Math.max(l, bounds.l + overhang)
    r = Math.min(r, bounds.r - overhang)
    if (r > l && (before !== l || after !== r)) labels = plan(r - l)
    if (val(cat, 'tickLblPos') === 'high') t += labels.depth
    else b -= labels.depth
  }
  if (manual && val(manual, 'layoutTarget') === 'inner') {
    const x = num(get(manual, 'x'), 'val', l / w),
      y = num(get(manual, 'y'), 'val', t / h)
    const width = num(get(manual, 'w'), 'val', (r - l) / w),
      height = num(get(manual, 'h'), 'val', (b - t) / h)
    if (width > 0 && height > 0 && x >= 0 && y >= 0 && x + width <= 1.01 && y + height <= 1.01) {
      l = x * w
      t = y * h
      r = l + width * w
      b = t + height * h
      if (labels) labels = plan(r - l)
    }
  }
  if (r - l < 8 || b - t < 8) {
    return
  }
  const width = r - l,
    height = b - t
  const plotFill = fillNode(get(chart, 'plotArea', 'spPr'))
  const brush = paint(c, theme, plotFill, width, height)
  if (brush) {
    c.fillStyle = brush
    c.fillRect(l, t, width, height)
  }
  const xDomain = new Map<NodeRef, ReturnType<typeof scale>>()
  for (const g of cartesian)
    if (g.numeric && !xDomain.has(g.category)) {
      const x: number[] = []
      for (const other of cartesian)
        if (other.numeric && other.category === g.category)
          for (const s of other.series) for (const p of s.points) if (p) x.push(p.x)
      const bubble = cartesian.some((o) => o.category === g.category && o.type === 'bubble')
      const domain =
        !bubble && x.length && automaticAxis(g.category)
          ? scatterScale(ctx, g.category, x, width, true)
          : scale(g.category, x, {
              intervals: Math.floor(width / (textSize(g.category, size) * 4.5)),
              padding: bubble ? 0.22 : 0.14,
            })
      xDomain.set(g.category, domain)
    }
  function categoryRatio(index: number, axis: NodeRef) {
    const ratio = between || count <= 1 ? (index + 0.5) / Math.max(1, count) : index / (count - 1)
    return val(get(axis, 'scaling'), 'orientation') === 'maxMin' ? 1 - ratio : ratio
  }

  return {
    l,
    r,
    t,
    b,
    width,
    height,
    cartesian,
    horizontal,
    axes,
    first,
    cat,
    catTitle,
    labels,
    catSize,
    showCat,
    sideWidth,
    xDomain,
    categoryRatio,
    between,
  }
}
