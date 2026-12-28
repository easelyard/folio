import { get, num, px, type NodeRef } from '../container/package.js'
import { axisAngle, categoryLayout, classicTicks, labelGap, tickText } from './wrapping.js'
import { chartColor, flag, formatted, title, val } from './model.js'
import type { ChartContext } from './tools.js'
import type { Plot } from './layout.js'
import { axisCrossing } from './scales.js'

// Axis titles occupy the margins reserved by layoutPlot, including
// when the ticks and series are projected into a 3D plot.
export function paintAxisTitle(ctx: ChartContext, plot: Plot, axis: NodeRef, category = false) {
  const text = category ? plot.catTitle : title(get(axis, 'title'))
  if (!text) return
  const { c, label, size } = ctx
  const { l, r, t, b, width, height, horizontal, labels, catSize } = plot
  function verticalTitle(text: string, x: number) {
    c.save()
    c.translate(x, (t + b) / 2)
    c.rotate(-Math.PI / 2)
    label(text, 0, 0, height)
    c.restore()
  }
  if (category) {
    if (horizontal) verticalTitle(text, size)
    else {
      const extra = !plot.highCategory && labels ? labels.depth - catSize * 1.5 : 0
      label(text, (l + r) / 2, b + size * 2.35 + extra, width)
    }
  } else {
    const opposite = plot.oppositeAxis(axis)
    const span = plot.sideWidth.get(axis) ?? 0
    if (horizontal) label(text, (l + r) / 2, opposite ? t - 2.3 * size : b + 2.3 * size, width)
    else verticalTitle(text, opposite ? r + span + size * 0.6 : l - span - size * 0.6)
  }
}

export function paintAxes(ctx: ChartContext, plot: Plot) {
  const { c, label, line, epoch, gridInk, size, textSize, theme, count } = ctx
  const {
    l,
    t,
    b,
    r,
    width,
    height,
    horizontal,
    first,
    axes,
    xDomain,
    cat,
    catSize,
    catTicks,
    classic,
    labels,
    showCat,
    sideWidth,
    categoryRatio,
    between,
  } = plot
  function numberLabel(
    text: string,
    x: number,
    y: number,
    limit: number,
    angle: number | undefined,
    alongX: boolean,
    high: boolean,
    ticks: ReturnType<typeof tickText>,
  ) {
    if (ticks.hidden) return
    const { size: n, cell, ink, bold, rp } = ticks
    if (!angle) {
      label(text, x, y, limit, alongX ? 'center' : high ? 'left' : 'right', n, ink, bold, rp)
      return
    }
    const sin = Math.sin(angle),
      cos = Math.cos(angle)
    if (ctx.xy) limit = alongX ? ctx.w : ctx.h
    const length = Math.min(limit, ticks.measure(text))
    const dx = (length * cos + cell * Math.abs(sin)) / 2
    const dy = (length * Math.abs(sin) + cell * cos) / 2
    // On a diagonal XY label the near end of the baseline aligns
    // with the tick. A quarter turn centers the label again.
    const sign = high ? -1 : 1
    const offset = ctx.xy && Math.abs(angle) < Math.PI / 2 ? (sign * length) / 2 : 0
    const cx = alongX ? x + Math.sign(angle) * cos * offset : x - sign * dx
    const cy = alongX ? y + sign * (dy - cell / 2) : y - sin * offset
    c.save()
    c.translate(Math.max(dx, Math.min(ctx.w - dx, cx)), Math.max(dy, Math.min(ctx.h - dy, cy)))
    c.rotate(angle)
    label(text, 0, 0, limit, 'center', n, ink, bold, rp)
    c.restore()
  }
  const axisLabels: (() => void)[] = []
  const axisInk = ctx.themeInk ?? '#777777'
  function tick(axis: NodeRef, x: number, y: number, alongX: boolean, sign: number) {
    const kind = val(axis, 'majorTickMark') ?? 'out'
    if (kind === 'none') return
    const d = size * 0.22 * sign
    const a = kind === 'in' || kind === 'cross' ? -d : 0
    const z = kind === 'out' || kind === 'cross' ? d : 0
    const ink = chartColor(axis, theme, axisInk, true)
    if (alongX) line(x, y + a, x, y + z, ink)
    else line(x + a, y, x + z, y, ink)
  }
  if (first) {
    const { base, catPos } = plot
    const numericX = xDomain.get(cat)
    const cross = numericX
      ? axisCrossing(cat, numericX)
      : Number(!plot.flat && val(cat, 'crosses') === 'max')
    const catX = l + base * width,
      catY = b - base * height
    const valueX = l + cross * width,
      valueY = b - cross * height
    const categoryX = catPos === 'low' ? l : catPos === 'high' ? r : catX
    const categoryY = catPos === 'low' ? b : catPos === 'high' ? t : catY
    const catSign = plot.highCategory ? -1 : 1
    const labelY =
      categoryY +
      catSign *
        (catTicks ? catTicks.cell / 2 + catTicks.gap : catSize / 2 + labelGap(ctx, cat, catSize))
    const labelX = categoryX - catSign * (catTicks?.side ?? catSize * 0.45)
    for (const [axis, domain] of axes) {
      if (flag(axis, 'delete')) continue
      const opposite = plot.oppositeAxis(axis)
      const grid = get(axis, 'majorGridlines')
      const style = chartColor(grid, theme, gridInk, true)
      const gridWidth = Math.max(0.5, px(num(get(grid, 'spPr', 'ln'), 'w', 12700)))
      const axisSize = textSize(axis, size)
      const ticks = classic ? classicTicks(ctx, axis, axisSize) : undefined
      const tickStyle = ticks ?? tickText(ctx, axis, axisSize)
      const angle = axisAngle(axis)
      const span = sideWidth.get(axis) ?? 0
      const axisX = opposite ? r : valueX,
        axisY = opposite ? t : valueY
      const pos = plot.valuePosition(axis) ?? 'nextTo'
      const high = pos === 'high' || (pos === 'nextTo' && opposite)
      const xLabel =
        (pos === 'nextTo' ? axisX : high ? r : l) +
        (high ? 1 : -1) * (ticks?.side ?? axisSize * 0.42)
      const yLabel =
        (pos === 'nextTo' ? axisY : high ? t : b) +
        (high ? -1 : 1) *
          (ticks ? ticks.cell / 2 + ticks.gap : axisSize / 2 + labelGap(ctx, axis, axisSize))
      for (const mark of domain.ticks) {
        const ratio = domain.ratio(mark),
          x = l + width * ratio,
          y = b - height * ratio
        if (grid || (!axis && axis === first.axis)) {
          if (horizontal) line(x, t, x, b, style, gridWidth)
          else line(l, y, r, y, style, gridWidth)
        }
        if (horizontal) tick(axis, x, axisY, true, opposite ? -1 : 1)
        else tick(axis, axisX, y, false, opposite ? 1 : -1)
        if (pos === 'none') continue
        const value = formatted(mark, domain.format, epoch)
        const limit = horizontal
          ? width /
            (ctx.categoryPlot && classic
              ? Math.max(2, domain.ticks.length - 1)
              : domain.ticks.length)
          : angle
            ? height / domain.ticks.length
            : span - (ticks?.sideSpace ?? (ctx.autoPlot ? axisSize : size) * 0.4)
        axisLabels.push(() =>
          numberLabel(
            value,
            horizontal ? x : xLabel,
            horizontal ? yLabel : y,
            limit,
            angle,
            horizontal,
            high,
            tickStyle,
          ),
        )
      }
      const edge = chartColor(axis, theme, axisInk, true)
      if (horizontal) line(l, axisY, r, axisY, edge)
      else line(axisX, t, axisX, b, edge)
      paintAxisTitle(ctx, plot, axis)
    }
    if (!flag(cat, 'delete')) {
      if (numericX) {
        const grid = get(cat, 'majorGridlines')
        const tickStyle = catTicks ?? tickText(ctx, cat, catSize)
        const angle = axisAngle(cat)
        // An authored number format can expand beyond its tick slot.
        const styled = numericX.format && !/^general$/i.test(numericX.format)
        const slots = Math.max(1, numericX.ticks.length - (ctx.xy ? 1 : 0))
        const limit = ctx.xy && styled ? ctx.w : width / slots
        for (const mark of numericX.ticks) {
          const x = l + numericX.ratio(mark) * width
          if (grid)
            line(
              x,
              t,
              x,
              b,
              chartColor(grid, theme, gridInk, true),
              Math.max(0.5, px(num(get(grid, 'spPr', 'ln'), 'w', 12700))),
            )
          tick(cat, x, catY, true, catSign)
          if (showCat)
            axisLabels.push(() =>
              numberLabel(
                formatted(mark, numericX.format, epoch),
                x,
                labelY,
                limit,
                angle,
                true,
                catSign < 0,
                tickStyle,
              ),
            )
        }
      } else {
        // Tick marks and labels have independent intervals.
        const spacing = (horizontal ? height : width) / Math.max(1, between ? count : count - 1)
        const plan =
          horizontal && showCat
            ? categoryLayout(
                ctx,
                cat,
                catSize,
                Math.max(1, catSign === 1 ? labelX : ctx.w - labelX),
                height,
                between,
                true,
                plot,
              )
            : labels
        const skip = plan?.skip ?? 1
        const ticks = Math.floor(num(get(cat, 'tickMarkSkip'), 'val'))
        const tickStep = ticks > 0 ? ticks : Math.max(1, Math.ceil(2 / spacing))
        for (let i = 0; i < count + (between ? 1 : 0); i += tickStep) {
          const mark = categoryRatio(between ? i - 0.5 : i, cat)
          if (horizontal) tick(cat, catX, b - mark * height, false, -catSign)
          else tick(cat, l + mark * width, catY, true, catSign)
        }
        for (let i = 0; showCat && i < count && i / skip < 8000; i += skip) {
          const k = categoryRatio(i, cat),
            x = l + k * width,
            y = b - k * height
          axisLabels.push(() => {
            if (horizontal) plan?.draw(i, labelX, y, catSign)
            else plan?.draw(i, x, categoryY, catSign)
          })
        }
      }
      const edge = chartColor(cat, theme, axisInk, true)
      if (horizontal) line(catX, t, catX, b, edge)
      else line(l, catY, r, catY, edge)
      paintAxisTitle(ctx, plot, cat, true)
    }
  }

  return axisLabels
}
