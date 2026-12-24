import { axisCrossing, automaticAxis, automaticScale, valueAxes } from './scales.js'
import { axisAngle, categoryLayout } from './wrapping.js'
import { get, num, type NodeRef } from '../container/package.js'
import { fillNode, paint } from '../drawing/style.js'
import { flag, formatted, scale, title, val } from './model.js'
import { circular, type ChartContext, type Bounds } from './tools.js'

export type Plot = NonNullable<ReturnType<typeof layoutPlot>>
export function layoutPlot(ctx: ChartContext, bounds: Bounds) {
  const { groups, size, textSize, c, categories, measure, w, h, epoch, chart, theme, count } = ctx
  let { l, r, t, b } = bounds
  const cartesian = groups.filter((g) => !circular(g) && g.type !== 'radar')
  const horizontal = cartesian[0]?.horizontal
  const { axes, refit } = valueAxes(ctx, cartesian, horizontal, r - l, b - t)
  const first = cartesian[0]
  const cat = first?.category
  let base = first ? axisCrossing(first.axis, axes.get(first.axis)!) : 0
  // Keep unpositioned category labels out of negative bars. A declared
  // nextTo position still follows the crossing axis, including crossesAt.
  const outside =
    first?.type === 'bar' &&
    base > 0 &&
    base < 1 &&
    !get(first.axis, 'crossesAt') &&
    !get(first.axis, 'crosses') &&
    !get(cat, 'crossesAt') &&
    !get(cat, 'crosses')
  const catPos = val(cat, 'tickLblPos') ?? (outside ? 'low' : 'nextTo')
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
        const cross = catPos === 'nextTo' ? base : 0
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
        ctx.autoPlot && !horizontal ? axisSize / 2 : size,
        ...domain.ticks.map((n) => measure(formatted(n, domain.format, epoch), axisSize)),
      )
      const span = Math.min(
        w * 0.22,
        Math.abs(Math.cos(angle)) * longest +
          Math.abs(Math.sin(angle)) * axisSize +
          (ctx.autoPlot && !horizontal ? axisSize * 0.55 : size * 0.7),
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
  const plan = (width: number) =>
    categoryLayout(ctx, cat, catSize, width, b - t, between, false, bounds)
  let labels =
    first && !horizontal && !first.numeric && showCat && count && r > l ? plan(r - l) : undefined
  if (labels && !(manual && val(manual, 'layoutTarget') === 'inner')) {
    const above = catPos === 'high' || (catPos === 'nextTo' && base === 1)
    const before = l,
      after = r
    // Reserving space for horizontal end labels can itself trigger tilt.
    const overhang = Math.min(labels.overhang, (after - before) * 0.2)
    const symmetricLeft = Math.max(before, bounds.l + overhang)
    const symmetricRight = Math.min(after, bounds.r - overhang)
    if (!labels.tilt) {
      l = symmetricLeft
      r = symmetricRight
      if (r > l && (before !== l || after !== r)) labels = plan(r - l)
    }
    if (labels.tilt) {
      l = before
      r = after
      // A tick at fraction u moves by (1-u) of a left inset or u of
      // a right inset. Fit the short side before the baseline side.
      const { direction, half, reach } = labels.tilt
      const rightward = above ? direction < 0 : direction > 0
      for (const baseline of [false, true]) {
        const left = baseline ? !rightward : rightward
        for (let i = 0; i < count && i / labels.skip < 8000; i += labels.skip) {
          const u = categoryRatio(i, cat)
          const x = l + (r - l) * u
          const extent = half + (baseline ? reach(i) : 0)
          if (left && u < 1) l += Math.max(0, (bounds.l + extent - x) / (1 - u))
          if (!left && u > 0) r -= Math.max(0, (x + extent - bounds.r) / u)
        }
      }
      const fitted = r - l >= 8 ? plan(r - l) : undefined
      if (fitted?.tilt) labels = fitted
      else {
        l = symmetricLeft
        r = symmetricRight
        if (r > l) labels = plan(r - l)
      }
    }
    if (catPos === 'high' || (labels.tilt && above)) t += labels.depth
    else if (ctx.autoPlot && catPos === 'nextTo' && base > 0 && base < 1) {
      // Only reserve the portion of the label block below the plot.
      b = Math.min(b, h - size * 0.875)
      b -= Math.max(0, (labels.depth - base * (b - t)) / (1 - base))
    } else b -= labels.depth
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
  if (ctx.pieInset) {
    // Fit the plot itself, so its background and frame share the same
    // square as the pie. Keep the title and legend in chart coordinates.
    const side = Math.min(r - l, b - t)
    l += (r - l - side) / 2
    t += (b - t - side) / 2
    r = l + side
    b = t + side
  }
  if (r - l < 8 || b - t < 8) {
    return
  }
  const width = r - l,
    height = b - t
  for (const [axis, plan] of refit) axes.set(axis, plan(horizontal ? width : height))
  if (first && refit.has(first.axis)) base = axisCrossing(first.axis, axes.get(first.axis)!)
  const plotFill = fillNode(get(chart, 'plotArea', 'spPr'))
  if (plotFill) {
    c.save()
    c.translate(l, t)
    const brush = paint(c, theme, plotFill, width, height)
    if (brush) {
      c.fillStyle = brush
      c.fillRect(0, 0, width, height)
    }
    c.restore()
  }
  const xDomain = new Map<NodeRef, ReturnType<typeof scale>>()
  for (const g of cartesian)
    if (g.numeric && !xDomain.has(g.category)) {
      const x: number[] = []
      for (const other of cartesian)
        if (other.numeric && other.category === g.category)
          for (const s of other.series) for (const p of s.points) if (p) x.push(p.x)
      const bubble = cartesian.some((o) => o.category === g.category && o.type === 'bubble')
      // A wide, shallow XY plot should not fill the entire long axis
      // with ticks. Use the geometric mean for the preferred density,
      // but the true width for measuring label collisions.
      const preferred = ctx.autoPlot ? Math.min(width, Math.sqrt(width * height)) : width
      const domain =
        !bubble && x.length && automaticAxis(g.category)
          ? automaticScale(ctx, g.category, x, width, {
              direction: 'x',
              preferredLength: preferred,
            })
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
    base,
    catPos,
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
