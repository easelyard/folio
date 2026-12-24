import { get, num, type NodeRef } from '../container/package.js'
import { fillNode, paint } from '../drawing/style.js'
import { flag, formatted, scale, title, val } from './model.js'
import { circular, type ChartContext, type Bounds } from './tools.js'

export type Plot = NonNullable<ReturnType<typeof layoutPlot>>
export function layoutPlot(ctx: ChartContext, bounds: Bounds) {
  const {
    groups,
    size,
    textSize,
    c,
    categories,
    font,
    baseFont,
    w,
    h,
    epoch,
    chart,
    theme,
    count,
  } = ctx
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
    // XY axes need extra space around their ticks and point symbols.
    const intervals = Math.max(
      related.some((g) => g.numeric) ? 2.5 : 3.5,
      Math.floor(length / (axisSize * (horizontal ? 4.5 : group.numeric ? 3.5 : 2.7))),
    )
    axes.set(
      group.axis,
      scale(group.axis, values, {
        zero: related.some((g) => ['bar', 'area'].includes(g.type) || g.stacked),
        percent: group.percent,
        intervals,
        // Horizontal bars normally have more room for ticks and endpoint labels.
        padding: related.some((g) => g.type === 'bubble') ? 0.22 : group.horizontal ? 0.05 : 0.14,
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
      c.font = font(catSize)
      const widest = categories
        .slice(0, 1000)
        .reduce((m, v) => Math.max(m, c.measureText(v).width), size * 2)
      c.font = baseFont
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
      if (showCat) b -= catSize * 1.5
      if (catTitle) b -= size * 1.6
    }
    for (const [axis, domain] of axes) {
      if (flag(axis, 'delete')) continue
      c.font = font(textSize(axis, size))
      const extra = title(get(axis, 'title')) ? size * 1.6 : 0
      const span = Math.min(
        w * 0.22,
        Math.max(
          size,
          ...domain.ticks.map((n) => c.measureText(formatted(n, domain.format, epoch)).width),
        ) +
          size * 0.7,
      )
      c.font = baseFont
      sideWidth.set(axis, span)
      if (horizontal) {
        if (val(axis, 'axPos') === 't') t += size * 1.5 + extra
        else b -= size * 1.5 + extra
      } else if (val(axis, 'axPos') === 'r') r -= span + extra
      else l += span + extra
    }
  }
  const manual = get(chart, 'plotArea', 'layout', 'manualLayout')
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
      xDomain.set(
        g.category,
        scale(g.category, x, {
          intervals: Math.floor(width / (textSize(g.category, size) * 4.5)),
          padding: cartesian.some((o) => o.category === g.category && o.type === 'bubble')
            ? 0.22
            : 0.14,
        }),
      )
    }
  const crossing = val(first?.axis, 'crossBetween')
  const between = crossing
    ? crossing === 'between'
    : cartesian.some((g) => ['line', 'bar', 'stock'].includes(g.type))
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
    catSize,
    showCat,
    sideWidth,
    xDomain,
    categoryRatio,
    between,
  }
}
