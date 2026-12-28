import { axisCrossing, automaticAxis, automaticScale, valueAxes } from './scales.js'
import {
  axisAngle,
  categoryInterval,
  categoryLayout,
  sideLines,
  classicTicks,
  flatCategoryPlot,
  tickText,
} from './wrapping.js'
import { depthLabels, barProjection } from './projection.js'
import { get, px, type NodeRef } from '../container/package.js'
import { fillNode, paint } from '../drawing/style.js'
import { flag, formatted, scale, title, val } from './model.js'
import { circular, pt, type ChartContext, type Bounds } from './tools.js'
import { outsidePieLabels } from './labels.js'

// A label next to an interior axis only reserves its overhang. The plot
// extends six points past the opposite edge for this calculation.
function outsideDepth(depth: number, length: number, cross: number) {
  return cross === 1 ? 0 : Math.max(0, (depth - (length + 6 * pt) * cross) / (1 - cross))
}

// Keep endpoint margins consistent with the digit width used for
// the major unit, including when a fallback font is wider.
function endpointWidth(ticks: ReturnType<typeof classicTicks>, text: string, digit?: number) {
  const rest = digit ? text.replace(/\d/g, '') : text
  return ticks.measure(rest) + (digit ?? 0) * (text.length - rest.length)
}

// An authored inner bar plot can still overrun the chart once the
// axis labels are included. First infer that outer rectangle. When
// the frame must move, fit the axes again against the adjusted width.
function manualBars(
  ctx: ChartContext,
  cat: NodeRef,
  ticks: ReturnType<typeof classicTicks>,
  right: number,
  depth: number,
  high: boolean,
) {
  const box = ctx.fixedCategory
  if (!box) return
  const authored = get(ctx.chart, 'plotArea', 'layout', 'manualLayout')
  if (val(authored, 'wMode') === 'edge' || val(authored, 'hMode') === 'edge') return
  const { w, h, count } = ctx
  const edge = 6 * pt
  const side = edge + ticks.sideSpace
  const end = edge + right / 2
  const axis = edge + depth
  // Category overhang goes on the edge opposite the numeric ticks.
  const firstOpposite = (val(get(cat, 'scaling'), 'orientation') === 'maxMin') !== high
  const interval = categoryInterval(cat, count)
  // The end overhang uses the measured width of the equal category
  // slots. The number of rows is bounded by their vertical spacing.
  function measure(span: number, across: number, height: number) {
    const step = interval.fit(height, ticks.cell)
    const last = count - 1 - ((count - 1) % step)
    const captions = new Map<number, ReturnType<typeof sideLines>>()
    let left = 0,
      overhang = 0
    for (let i = 0; i < count && i / step < 1000; i += step) {
      const text = ctx.category(i)
      const fitted = sideLines(text, span - side, (height * step) / count, ticks)
      if (fitted.lines.length > 1 || fitted.lines[0] !== text) captions.set(i, fitted)
      left = Math.max(left, fitted.width + side)
      if (i === (firstOpposite ? 0 : last)) {
        // The end caption can extend beyond its half slot.
        const offset = firstOpposite ? 0.5 : count - last - 0.5
        overhang = Math.max(
          0,
          edge + (fitted.lines.length * fitted.pitch) / 2 - (across * offset) / count,
        )
      }
    }
    return { captions, left, top: high ? axis : overhang, bottom: high ? overhang : axis }
  }
  // A factor offsets the centered rectangle. Edge mode is measured
  // from the chart origin instead. Both use chart-relative units.
  const left = box.x + (val(authored, 'xMode') === 'edge' ? 0 : (w - box.width) / 2)
  const top = box.y + (val(authored, 'yMode') === 'edge' ? 0 : (h - box.height) / 2)
  const initial = measure(Math.min(left, w / 2), box.width, box.height)
  const x = left - initial.left,
    y = top - initial.top
  const width = Math.min(w, box.width + initial.left + end)
  const height = Math.min(h, box.height + initial.top + initial.bottom)
  const l = Math.min(w - width, Math.max(0, x))
  const t = Math.min(h - height, Math.max(0, y))
  if (x === l && y === t)
    return { rect: { ...box, x: left, y: top }, captions: initial.captions, length: box.width }
  // Once the outer frame is fixed, a reduced label offset may put
  // text in the shared margin. Keep its full inset for wrapping.
  const inset = Math.max(0, 4.5 * pt - ticks.sideSpace)
  const next = measure(width / 2 - inset, width, height - axis)
  const rect = {
    x: l + next.left,
    y: t + next.top,
    width: width - next.left - end,
    height: height - next.top - next.bottom,
  }
  if (rect.width >= 8 && rect.height > 0) return { rect, captions: next.captions, length: width }
}

export type Plot = NonNullable<ReturnType<typeof layoutPlot>>
export function layoutPlot(ctx: ChartContext, bounds: Bounds) {
  const { groups, size, textSize, c, categories, w, h, epoch, chart, theme, count } = ctx
  let { l, r, t, b } = bounds
  const { classic } = bounds
  const flat = classic && flatCategoryPlot(ctx)
  const cartesian = groups.filter((g) => !circular(g) && g.type !== 'radar')
  const horizontal = cartesian[0]?.horizontal
  // Compact charts can fall back from a classic style to standard spacing.
  const scaleContext = ctx.classic && !classic ? { ...ctx, classic: false } : ctx
  const { axes, refit, xDomain } = valueAxes(scaleContext, cartesian, horizontal, r - l, b - t)
  const first = cartesian[0]
  const cat = first?.category
  // crosses belongs to the axis being positioned. Its coordinate and
  // high/low tick sides are measured on the perpendicular scale.
  const crossingAxis = flat ? cat : first?.axis
  const crossingBase = () =>
    first ? axisCrossing(first.axis, axes.get(first.axis)!, crossingAxis) : 0
  let base = crossingBase()
  function labelPosition(axis: NodeRef, reverse: boolean) {
    const pos = val(axis, 'tickLblPos')
    return !reverse ? pos : pos === 'low' ? 'high' : pos === 'high' ? 'low' : pos
  }
  const valueReversed = !!flat && val(get(first?.axis, 'scaling'), 'orientation') === 'maxMin'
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
  const catPos = labelPosition(cat, valueReversed) ?? (outside ? 'low' : 'nextTo')
  // With an automatic zero crossing and all negative data, category
  // labels face the data even when the crossing is on the far edge.
  const inward =
    classic &&
    ctx.categoryPlot &&
    val(crossingAxis, 'crosses') === 'autoZero' &&
    val(get(first?.axis, 'scaling'), 'orientation') !== 'maxMin'
  const highCategory = () =>
    catPos === 'high' || (catPos === 'nextTo' && !ctx.xy && base === 1 && !inward)
  const catTitle = title(get(cat, 'title'))
  const catSize = textSize(cat, size)
  const showCat = !flag(cat, 'delete') && val(cat, 'tickLblPos') !== 'none'
  const catTicks = first && classic && showCat ? classicTicks(ctx, cat, catSize) : undefined
  const reversed =
    !first?.numeric &&
    (flat || !get(cat, 'crossesAt')) &&
    val(get(cat, 'scaling'), 'orientation') === 'maxMin'
  const valuePosition = (axis: NodeRef) =>
    labelPosition(axis, !!(flat && reversed && axis === first?.axis))
  const oppositeAxis = (axis: NodeRef) => {
    if (flat && axis === first?.axis && get(axis, 'crosses'))
      return (val(axis, 'crosses') === 'max') !== reversed
    if (reversed && axis === first?.axis) return val(cat, 'crosses') !== 'max'
    return val(axis, 'axPos') === (horizontal ? 't' : 'r')
  }
  let manual: ReturnType<typeof manualBars>
  let sideCaptions: Map<number, ReturnType<typeof sideLines>> | undefined
  let numericEnd: { overhang: number; high: boolean } | undefined
  const sideWidth = new Map<NodeRef, number>()
  if (first) {
    const reserveSide = () => {
      if (showCat) {
        // Only displayed labels contribute to a horizontal plot's margin.
        // Decide their interval after reserving the numeric axes above and below.
        const angle = ctx.categoryPlot && catTicks ? (axisAngle(cat) ?? 0) : 0
        const step =
          catTicks && flat && !angle && count
            ? categoryInterval(cat, count).fit(b - t, catTicks.cell)
            : 1
        const names = catTicks
          ? Array.from({ length: Math.min(Math.ceil(count / step), 1000) }, (_, i) =>
              ctx.category(i * step),
            )
          : categories.slice(0, 1000)
        const { measure } = catTicks ?? tickText(ctx, cat, catSize)
        // Fit a side caption into half the space left by the far
        // numeric label, allowing one horizontal text inset.
        const wrap =
          ctx.worksheet && flat && !angle && count && !ctx.fixedCategory ? catTicks : undefined
        const available =
          ctx.categoryPlot && catTicks ? (r - l) / 2 + (wrap ? 3 * pt : 0) : w * 0.33
        const span = numericEnd
          ? (r - l - numericEnd.overhang - 3 * pt) / 2
          : available - (wrap?.sideSpace ?? 0)
        const firstOpposite = numericEnd && reversed !== numericEnd.high
        const opposite = firstOpposite ? 0 : count - 1 - ((count - 1) % step)
        let overhang = 0
        let widest = catTicks ? 0 : size * 2
        for (const [i, name] of names.entries()) {
          const caption = wrap ? sideLines(name, span, ((b - t) * step) / count, wrap) : undefined
          if (caption && (caption.lines.length > 1 || caption.lines[0] !== name))
            (sideCaptions ??= new Map()).set(i * step, caption)
          if (wrap && caption && numericEnd && i * step === opposite) {
            // A Han-only category can use the theme's generic East
            // Asian slot. An explicit face still owns its own cell.
            const pitch = /^\p{Script=Han}+$/u.test(name)
              ? catSize *
                ctx.lineCell(catSize, wrap.bold, wrap.rp, { eastAsian: true, lang: '' }).leading
              : caption.pitch
            const offset = firstOpposite ? 0.5 : count - opposite - 0.5
            overhang = Math.max(
              0,
              (caption.lines.length * pitch) / 2 - ((r - l + 12 * pt) * offset) / count,
            )
          }
          widest = Math.max(widest, caption?.width ?? measure(name))
        }
        if (numericEnd?.high) b -= overhang
        else t += overhang
        const cross = catPos === 'nextTo' ? base : 0
        // A nextTo label may already fit between the left edge and zero.
        const projected =
          Math.abs(Math.cos(angle)) * widest + Math.abs(Math.sin(angle)) * (catTicks?.cell ?? 0)
        const required = Math.max(
          0,
          Math.min(available, projected + (catTicks?.sideSpace ?? catSize * 0.7)),
        )
        if (classic && highCategory()) r -= required
        else if (!inward || cross !== 1)
          l +=
            cross > 0 && cross < 1
              ? Math.max(0, (required - (r - l) * cross) / (1 - cross))
              : required
      }
      if (catTitle) l += size * 1.6
    }
    if (!horizontal) {
      if (showCat && first.numeric) {
        // Diagonal labels reserve their projected height. A quarter
        // turn changes tick density but keeps the unrotated side depth.
        const domain = ctx.xy ? xDomain.get(cat) : undefined
        const angle = axisAngle(cat)
        let depth = catTicks?.depth() ?? catSize * 1.5
        if (catTicks && domain && angle && Math.abs(angle) < Math.PI / 2) {
          const longest = Math.max(
            0,
            ...domain.ticks.map((n) => catTicks.measure(formatted(n, domain.format, epoch))),
          )
          depth = catTicks.depth(
            Math.abs(Math.sin(angle)) * longest + Math.cos(angle) * catTicks.cell,
          )
        }
        if (ctx.xy && catPos === 'high') t += depth
        else b -= outsideDepth(depth, b - t, ctx.xy && catPos === 'nextTo' ? base : 0)
      }
      if (catTitle) b -= size * 1.6
    }
    for (const [axis, domain] of axes) {
      if (flag(axis, 'delete')) continue
      const axisSize = textSize(axis, size)
      const extra = title(get(axis, 'title')) ? size * 1.6 : 0
      const angle = axisAngle(axis) ?? 0
      const ticks = classic ? classicTicks(ctx, axis, axisSize) : undefined
      const pos = classic ? valuePosition(axis) : undefined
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
      const projected =
        ctx.xy && Math.abs(angle) === Math.PI / 2 ? longest : cos * longest + sin * cell
      const gap = ticks?.sideSpace ?? (ctx.autoPlot && !horizontal ? axisSize * 0.55 : size * 0.7)
      const span = hidden
        ? 0
        : Math.max(
            0,
            Math.min(
              ctx.xy || ctx.categoryPlot ? (bounds.r - bounds.l) * 0.5 : w * 0.22,
              projected + gap,
            ),
          )
      sideWidth.set(axis, span)
      if (horizontal) {
        const height = sin * longest + cos * cell
        const depth = hidden ? 0 : (ticks?.depth(height) ?? height + axisSize * 0.5)
        // For an unrotated pair with left categories, recover the
        // outer frame before fitting the horizontal scale.
        const standardSide =
          !highCategory() &&
          base === 0 &&
          !hidden &&
          !angle &&
          !axisAngle(cat) &&
          !catTitle &&
          !extra
        if (
          ctx.worksheet &&
          flat &&
          catTicks &&
          ticks &&
          count &&
          axes.size === 1 &&
          standardSide
        ) {
          const text = formatted(domain.ticks.at(-1)!, domain.format, epoch)
          const digit = ctx.tickDigit(axisSize, ticks.bold, ticks.rp)
          const end = endpointWidth(ticks, text, digit)
          if (ctx.fixedCategory) manual = manualBars(ctx, cat, catTicks, end, depth, high)
          else numericEnd = { overhang: end / 2, high }
        }
        if (high) t += depth + extra
        else b -= depth + extra
      } else if (high) r -= span + extra
      else {
        const cross = ctx.xy && pos !== 'low' ? axisCrossing(cat, xDomain.get(cat)!) : 0
        l += outsideDepth(span, r - l, cross) + extra
      }
    }
    if (manual) sideCaptions = manual.captions
    else if (horizontal) reserveSide()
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
  // Text categories choose wrapping and rotation once from the full
  // width between numeric axes. Their own overhangs do not shrink it.
  const fixedSlots = ctx.categoryPlot && classic && !dateAxis
  const plan = (width: number, verticalDates = false) =>
    categoryLayout(ctx, cat, catSize, width, b - t, between, false, bounds, verticalDates)
  let labels =
    first && !horizontal && !first.numeric && showCat && count && r > l ? plan(r - l) : undefined
  if (labels && !ctx.innerPlot) {
    const above = highCategory()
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
      if (!fixedSlots && r > l && (before !== l || after !== r)) labels = plan(r - l)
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
          const extent = baseline ? reach(i) : short
          // Between-tick charts estimate the first and last half slots
          // on the outer width, including the shared six-point margins.
          if (fixedSlots && between) {
            const offset = (left ? u : 1 - u) * (bounds.r - bounds.l + 12 * pt)
            if (left) l = Math.max(l, bounds.l + extent - offset)
            else r = Math.min(r, bounds.r - extent + offset)
            continue
          }
          const x = l + (r - l) * u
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
      const fitted = r - l >= 8 ? (fixedSlots ? labels : plan(r - l, verticalDates)) : undefined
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
    } else if (!inward || base !== 1 || catPos !== 'nextTo') b -= labels.depth
  }
  const rect = manual?.rect ?? ctx.fixedCategory ?? ctx.innerPlot?.({ l, r, t, b })
  if (rect) {
    l = rect.x
    t = rect.y
    r = l + rect.width
    b = t + rect.height
    if (labels) labels = plan(r - l)
  }
  if (ctx.pieInset) {
    // Fit the plot itself, so its background and frame share the same
    // square as the pie. Keep the title and legend in chart coordinates.
    let side = Math.min(r - l, b - t)
    // The label band spans one eighth of the available diameter,
    // including the eleven-point margin at each end.
    if (
      !rect &&
      classic &&
      ctx.measuredLayout &&
      groups.some((g) => outsidePieLabels(g, ctx.worksheet))
    )
      side -= (side + 22 * pt) / 8
    l += (r - l - side) / 2
    t += (b - t - side) / 2
    r = l + side
    b = t + side
  }
  // In a shallow frame the automatic plot may collapse to a line.
  // Its labels and symbols still occupy their requested positions.
  const compact = classic && (ctx.xy ? bounds.b > t : flat && t < h)
  if (r - l < 8 || (!compact && b - t < 8)) return
  let width = r - l,
    height = Math.max(0, b - t)
  for (const [axis, plan] of refit)
    axes.set(axis, plan(horizontal ? (manual?.length ?? width) : height))
  if (first && refit.has(first.axis)) base = crossingBase()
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
    const digit = alongX ? ctx.tickDigit(ticks.size, ticks.bold, ticks.rp) : undefined
    for (const value of [domain.ticks[0], domain.ticks.at(-1)!]) {
      // With an authored maximum between ticks, XY axes still keep full end margins.
      const ratio = domain.ratio(value)
      const u = ctx.xy ? Math.round(ratio) : ratio
      // Horizontal number labels sit on interval boundaries. Allow a
      // full spacing at each end before reserving half of its width.
      const slots = domain.ticks.length - Number(ctx.categoryPlot && alongX)
      const slot = (alongX ? width : height) / Math.max(2, slots)
      // Keep the same fallback digit width used to choose the major unit.
      const text = formatted(value, domain.format, epoch)
      const measured = endpointWidth(ticks, text, digit)
      const length = ctx.xy ? measured : Math.min(slot, measured)
      if (alongX) {
        // A tilted XY label reserves a cell at the start of the
        // baseline and its full text advance at the opposite end.
        const start = angle > 0 ? u === 0 : u === 1
        const reach =
          ctx.xy && angle
            ? (start ? ticks.cell : length) * cos
            : (length * cos + ticks.cell * sin) / 2
        const inset = Math.min(width / 2, reach)
        l = Math.max(l, bounds.l + inset - u * width)
        r = Math.min(r, bounds.r - inset + (1 - u) * width)
      } else {
        const available = !angle && flat ? ticks.cell : ctx.xy ? bounds.b - bounds.t : height
        const half = Math.min(available / 2, (length * sin + ticks.cell * cos) / 2) - 6 * pt
        t = Math.max(t, bounds.t + half - (1 - u) * height)
        b = Math.min(b, bounds.b - half + u * height)
      }
    }
    // Recheck the raw magnitudes against the inner width. Authored
    // formatting affects margins but does not alter the major unit.
    if (ctx.xy && alongX && automaticAxis(axis) && domain.ticks.length > 2 && r > l) {
      const labels = domain.ticks
      const longest = Math.max(...labels.map((v) => ticks.measure(formatted(Math.abs(v)))))
      const skip = Math.min(labels.length - 1, Math.ceil((longest * (labels.length - 1)) / (r - l)))
      if (skip > 1) domain.ticks = labels.filter((_, i) => i % skip === 0)
    }
  }
  if (classic && !rect) {
    for (const [axis, domain] of axes) endpoints(axis, domain, horizontal)
    for (const [axis, domain] of xDomain) endpoints(axis, domain, true)
    width = r - l
    // A collapsed category plot keeps a hairline one 600-dpi dot high.
    if (compact) b = Math.max(b, t + (ctx.xy ? px(10) : (72 / 600) * pt))
    height = b - t
    if (width < 8 || (!compact && height < 8)) return
  }
  const volume = groups.length === 1 && first?.node.localName === 'bar3DChart'
  const seriesAxis = volume ? depthLabels(ctx, first, { l, r, t, b }, bounds) : undefined
  if (seriesAxis && !rect) {
    if (seriesAxis.left) l = Math.max(l, bounds.l + seriesAxis.span)
    else r = Math.min(r, bounds.r - seriesAxis.span)
    if (seriesAxis.extra) {
      b -= Math.min(seriesAxis.extra, height / 3)
      height = b - t
    }
    width = r - l
    if (width < 8 || height < 8) return
  }
  const camera = volume ? barProjection(ctx, first, { l, t, r, b }, bounds.r - bounds.l) : undefined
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
    camera,
    seriesAxis,
    bubbleLength: ctx.xy ? Math.min(bounds.r - bounds.l, bounds.b - bounds.t) + 12 * pt : undefined,
    catTicks,
    cartesian,
    horizontal,
    axes,
    first,
    cat,
    base,
    catPos,
    highCategory: highCategory(),
    catTitle,
    labels,
    catSize,
    showCat,
    sideWidth,
    sideCaptions,
    flat,
    oppositeAxis,
    valuePosition,
    xDomain,
    categoryRatio,
    between,
  }
}
