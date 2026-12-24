import { get, num, px, type NodeRef } from '../container/package.js'
import { axisAngle, categoryLayout } from './wrapping.js'
import { chartColor, flag, formatted, scale, title, val } from './model.js'
import { clamp, type ChartContext } from './tools.js'
import type { Plot } from './layout.js'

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
    catTitle,
    labels,
    showCat,
    sideWidth,
    categoryRatio,
    between,
  } = plot
  function verticalTitle(text: string, x: number) {
    c.save()
    c.translate(x, (t + b) / 2)
    c.rotate(-Math.PI / 2)
    label(text, 0, 0, height)
    c.restore()
  }
  function numberLabel(
    text: string,
    x: number,
    y: number,
    limit: number,
    n: number,
    angle: number | undefined,
    alongX: boolean,
    high: boolean,
  ) {
    if (!angle) {
      label(text, x, y, limit, alongX ? 'center' : high ? 'left' : 'right', n)
      return
    }
    const length = Math.min(limit, ctx.measure(text, n))
    const dx = (length * Math.abs(Math.cos(angle)) + n * Math.abs(Math.sin(angle))) / 2
    const dy = (length * Math.abs(Math.sin(angle)) + n * Math.abs(Math.cos(angle))) / 2
    const cx = alongX ? x : x + (high ? dx : -dx),
      cy = alongX ? y + (high ? -1 : 1) * (dy - n / 2) : y
    c.save()
    c.translate(Math.max(dx, Math.min(ctx.w - dx, cx)), Math.max(dy, Math.min(ctx.h - dy, cy)))
    c.rotate(angle)
    label(text, 0, 0, limit, 'center', n)
    c.restore()
  }
  const axisLabels: (() => void)[] = []
  const axisInk = '#777777'
  function crossing(axis: NodeRef, domain: ReturnType<typeof scale>) {
    const mode = val(axis, 'crosses')
    const reverse = val(get(axis, 'scaling'), 'orientation') === 'maxMin'
    if (mode === 'max') return reverse ? 0 : 1
    if (mode === 'min') return reverse ? 1 : 0
    return clamp(domain.ratio(num(get(axis, 'crossesAt'), 'val')))
  }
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
    const base = crossing(first.axis, axes.get(first.axis)!)
    const numericX = xDomain.get(cat)
    const cross = numericX ? crossing(cat, numericX) : val(cat, 'crosses') === 'max' ? 1 : 0
    const catX = l + base * width,
      catY = b - base * height
    const valueX = l + cross * width,
      valueY = b - cross * height
    // Keep unpositioned category labels out of negative bars. A declared
    // nextTo position still follows the crossing axis, including crossesAt.
    const outside =
      first.type === 'bar' &&
      base > 0 &&
      base < 1 &&
      !get(first.axis, 'crossesAt') &&
      !get(first.axis, 'crosses') &&
      !get(cat, 'crossesAt') &&
      !get(cat, 'crosses')
    const catPos = val(cat, 'tickLblPos') ?? (outside ? 'low' : 'nextTo')
    const categoryX = catPos === 'low' ? l : catPos === 'high' ? r : catX
    const categoryY = catPos === 'low' ? b : catPos === 'high' ? t : catY
    const catSign = catPos === 'high' || (catPos === 'nextTo' && base === 1) ? -1 : 1
    const labelY = categoryY + catSign * catSize * 0.85
    const labelX = categoryX - catSign * catSize * 0.45
    for (const [axis, domain] of axes) {
      if (flag(axis, 'delete')) continue
      const opposite = val(axis, 'axPos') === (horizontal ? 't' : 'r')
      const grid = get(axis, 'majorGridlines')
      const style = chartColor(grid, theme, gridInk, true)
      const gridWidth = Math.max(0.5, px(num(get(grid, 'spPr', 'ln'), 'w', 12700)))
      const axisSize = textSize(axis, size)
      const angle = axisAngle(axis)
      const text = title(get(axis, 'title'))
      const span = sideWidth.get(axis) ?? 0
      const axisX = opposite ? r : valueX,
        axisY = opposite ? t : valueY
      const pos = val(axis, 'tickLblPos') ?? 'nextTo'
      const high = pos === 'high' || (pos === 'nextTo' && opposite)
      const xLabel = (pos === 'nextTo' ? axisX : high ? r : l) + (high ? 1 : -1) * axisSize * 0.42
      const yLabel = (pos === 'nextTo' ? axisY : high ? t : b) + (high ? -1 : 1) * axisSize * 0.85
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
          ? width / domain.ticks.length
          : angle
            ? height / domain.ticks.length
            : span - size * 0.4
        axisLabels.push(() =>
          numberLabel(
            value,
            horizontal ? x : xLabel,
            horizontal ? yLabel : y,
            limit,
            axisSize,
            angle,
            horizontal,
            high,
          ),
        )
      }
      const edge = chartColor(axis, theme, axisInk, true)
      if (horizontal) line(l, axisY, r, axisY, edge)
      else line(axisX, t, axisX, b, edge)
      if (text) {
        if (horizontal) label(text, (l + r) / 2, opposite ? t - 2.3 * size : b + 2.3 * size, width)
        else verticalTitle(text, opposite ? r + span + size * 0.6 : l - span - size * 0.6)
      }
    }
    if (!flag(cat, 'delete')) {
      if (numericX) {
        const grid = get(cat, 'majorGridlines')
        const angle = axisAngle(cat)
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
                width / numericX.ticks.length,
                catSize,
                angle,
                true,
                catSign < 0,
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
      if (catTitle) {
        if (horizontal) verticalTitle(catTitle, size)
        else
          label(
            catTitle,
            (l + r) / 2,
            b + size * 2.35 + (catSign > 0 && labels ? labels.depth - catSize * 1.5 : 0),
            width,
          )
      }
    }
  }

  return axisLabels
}
