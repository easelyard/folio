import { axisCrossing, automaticAxis, automaticScale, valueAxes } from './scales.js'
import { axisAngle, categoryLayout, classicTicks, tickText } from './wrapping.js'
import { get, num, type NodeRef } from '../container/package.js'
import { fillNode, paint } from '../drawing/style.js'
import { flag, formatted, scale, title, val } from './model.js'
import { circular, pt, type ChartContext, type Bounds } from './tools.js'

export type Plot = NonNullable<ReturnType<typeof layoutPlot>>
export function layoutPlot(ctx: ChartContext, bounds: Bounds) {
  const { groups, size, textSize, c, categories, w, h, epoch, chart, theme, count } = ctx
  let { l, r, t, b } = bounds
  const { classic } = bounds
  const cartesian = groups.filter((g) => !circular(g) && g.type !== 'radar')
  const horizontal = cartesian[0]?.horizontal
  // Compact charts can fall back from a classic style to standard spacing.
  const scaleContext = ctx.classic && !classic ? { ...ctx, classic: false } : ctx
  const { axes, refit } = valueAxes(scaleContext, cartesian, horizontal, r - l, b - t)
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
  const catTicks = first && classic && showCat ? classicTicks(ctx, cat, catSize) : undefined
  // Reversing category order swaps the primary crossing edge.
  // Secondary axes and explicit positions retain their own placement.
  const reversed =
    !first?.numeric &&
    !get(cat, 'crossesAt') &&
    val(get(cat, 'scaling'), 'orientation') === 'maxMin'
  const oppositeAxis = (axis: NodeRef) =>
    reversed && axis === first?.axis
      ? val(cat, 'crosses') !== 'max'
      : val(axis, 'axPos') === (horizontal ? 't' : 'r')
  const sideWidth = new Map<NodeRef, number>()
  if (first) {
    if (horizontal) {
      if (showCat) {
        const names = catTicks
          ? Array.from({ length: Math.min(count, 1000) }, (_, i) => ctx.category(i))
          : categories.slice(0, 1000)
        const { measure } = catTicks ?? tickText(ctx, cat, catSize)
        const widest = names.reduce((m, v) => Math.max(m, measure(v)), catTicks ? 0 : size * 2)
        const cross = catPos === 'nextTo' ? base : 0
        // A nextTo label may already fit between the left edge and zero.
        const required = Math.max(
          0,
          Math.min(w * 0.33, widest + (catTicks?.sideSpace ?? catSize * 0.7)),
        )
        if (classic && (catPos === 'high' || cross === 1)) r -= required
        else
          l +=
            cross > 0 && cross < 1
              ? Math.max(0, (required - (r - l) * cross) / (1 - cross))
              : required
      }
      if (catTitle) l += size * 1.6
    } else {
      if (showCat && first.numeric) b -= catTicks?.depth() ?? catSize * 1.5
      if (catTitle) b -= size * 1.6
    }
    for (const [axis, domain] of axes) {
      if (flag(axis, 'delete')) continue
      const axisSize = textSize(axis, size)
      const extra = title(get(axis, 'title')) ? size * 1.6 : 0
      const angle = axisAngle(axis) ?? 0
      const ticks = classic ? classicTicks(ctx, axis, axisSize) : undefined
      const pos = classic ? val(axis, 'tickLblPos') : undefined
      const hidden = pos === 'none'
      const opposite = oppositeAxis(axis)
      const high = pos === 'high' || (pos !== 'low' && opposite)
      const { measure, cell } = ticks ?? tickText(ctx, axis, axisSize)
      const longest = Math.max(
        ticks ? 0 : ctx.autoPlot && !horizontal ? axisSize / 2 : size,
        ...domain.ticks.map((n) => measure(formatted(n, domain.format, epoch))),
      )
      const sin = Math.abs(Math.sin(angle)),
        cos = Math.abs(Math.cos(angle))
      const projected = cos * longest + sin * cell
      const gap = ticks?.sideSpace ?? (ctx.autoPlot && !horizontal ? axisSize * 0.55 : size * 0.7)
      const span = hidden ? 0 : Math.max(0, Math.min(w * 0.22, projected + gap))
      sideWidth.set(axis, span)
      if (horizontal) {
        const height = sin * longest + cos * cell
        const depth = hidden ? 0 : (ticks?.depth(height) ?? height + axisSize * 0.5)
        if (high) t += depth + extra
        else b -= depth + extra
      } else if (high) r -= span + extra
      else l += span + extra
    }
  }
  const crossing = val(first?.axis, 'crossBetween')
  // Dates on a classic line axis use the endpoint ticks. A column
  // series sharing the axis still needs half a category on either side.
  const dateAxis = classic && (cat?.localName === 'dateAx' || ctx.dateCategories)
  const between = crossing
    ? crossing === 'between'
    : cartesian.some(
        (g) => g.type === 'bar' || g.type === 'stock' || (!dateAxis && g.type === 'line'),
      )
  const manual = get(chart, 'plotArea', 'layout', 'manualLayout')
  const plan = (width: number, verticalDates = false) =>
    categoryLayout(ctx, cat, catSize, width, b - t, between, false, bounds, verticalDates)
  let labels =
    first && !horizontal && !first.numeric && showCat && count && r > l ? plan(r - l) : undefined
  if (labels && !(manual && val(manual, 'layoutTarget') === 'inner')) {
    const above = catPos === 'high' || (catPos === 'nextTo' && base === 1)
    const before = l,
      after = r
    // Reserving space for horizontal end labels can itself trigger tilt.
    const cap = (after - before) * 0.2
    const reverse = val(get(cat, 'scaling'), 'orientation') === 'maxMin'
    const flatLeft = Math.max(before, bounds.l + Math.min(labels.overhang(reverse), cap))
    const flatRight = Math.min(after, bounds.r - Math.min(labels.overhang(!reverse), cap))
    if (!labels.tilt) {
      l = flatLeft
      r = flatRight
      if (r > l && (before !== l || after !== r)) labels = plan(r - l)
    }
    if (labels.tilt) {
      l = before
      r = after
      // A tick at fraction u moves by (1-u) of a left inset or u of
      // a right inset. Fit the short side before the baseline side.
      const { direction, short, reach } = labels.tilt
      const rightward = above ? direction < 0 : direction > 0
      for (const baseline of [false, true]) {
        const left = baseline ? !rightward : rightward
        for (let i = 0; i < count && i / labels.skip < 8000; i += labels.skip) {
          const u = categoryRatio(i, cat)
          const x = l + (r - l) * u
          const extent = baseline ? reach(i) : short
          if (left && u < 1) l += Math.max(0, (bounds.l + extent - x) / (1 - u))
          if (!left && u > 0) r -= Math.max(0, (x + extent - bounds.r) / u)
        }
      }
      // Check diagonal clearance after fitting both ends. Vertical dates
      // center over their ticks and can give back the diagonal overhang.
      const verticalDates = labels.tilt.preferVertical(r - l, after - before)
      if (verticalDates) {
        l = before
        r = after
      }
      const fitted = r - l >= 8 ? plan(r - l, verticalDates) : undefined
      if (fitted?.tilt) labels = fitted
      // A tilted box can free just enough width for horizontal text,
      // but restoring the horizontal end margins would force tilt again.
      else if (!classic || !fitted) {
        l = flatLeft
        r = flatRight
        if (r > l) labels = plan(r - l)
      }
    }
    if (catPos === 'high' || ((classic || labels.tilt) && above)) t += labels.depth
    else if (ctx.autoPlot && catPos === 'nextTo' && base > 0 && base < 1) {
      // Only reserve the portion of the label block below the plot.
      if (!classic) b = Math.min(b, h - size * 0.875)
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
  let width = r - l,
    height = b - t
  for (const [axis, plan] of refit) axes.set(axis, plan(horizontal ? width : height))
  if (first && refit.has(first.axis)) base = axisCrossing(first.axis, axes.get(first.axis)!)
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
          ? automaticScale(scaleContext, g.category, x, width, {
              direction: 'x',
              preferredLength: preferred,
            })
          : scale(g.category, x, {
              intervals: Math.floor(width / (textSize(g.category, size) * 4.5)),
              padding: bubble ? 0.22 : 0.14,
            })
      xDomain.set(g.category, domain)
    }
  // Centered numeric labels can share space with perpendicular labels.
  // Measure the actual extremes after interval selection, including axes
  // with a reversed direction or an explicit limit between major ticks.
  function endpoints(axis: NodeRef, domain: ReturnType<typeof scale>, alongX: boolean) {
    if (flag(axis, 'delete') || val(axis, 'tickLblPos') === 'none' || !domain.ticks.length) return
    const ticks = classicTicks(ctx, axis, textSize(axis, size))
    const angle = axisAngle(axis) ?? 0
    const sin = Math.abs(Math.sin(angle)),
      cos = Math.abs(Math.cos(angle))
    for (const value of [domain.ticks[0], domain.ticks.at(-1)!]) {
      const u = domain.ratio(value)
      const slot = (alongX ? width : height) / Math.max(2, domain.ticks.length)
      const length = Math.min(slot, ticks.measure(formatted(value, domain.format, epoch)))
      if (alongX) {
        const half = Math.min(width / 2, (length * cos + ticks.cell * sin) / 2)
        l = Math.max(l, bounds.l + half - u * width)
        r = Math.min(r, bounds.r - half + (1 - u) * width)
      } else {
        const half = Math.min(height / 2, (length * sin + ticks.cell * cos) / 2) - 6 * pt
        t = Math.max(t, bounds.t + half - (1 - u) * height)
        b = Math.min(b, bounds.b - half + u * height)
      }
    }
  }
  if (classic) {
    for (const [axis, domain] of axes) endpoints(axis, domain, horizontal)
    for (const [axis, domain] of xDomain) endpoints(axis, domain, true)
    width = r - l
    height = b - t
    if (width < 8 || height < 8) return
  }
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
    classic,
    catTicks,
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
    oppositeAxis,
    xDomain,
    categoryRatio,
    between,
  }
}
