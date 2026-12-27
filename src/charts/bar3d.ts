import { get, num, px, type NodeRef } from '../container/package.js'
import { stroke } from '../drawing/style.js'
import { chartColor, flag, formatted, val, type Group, type Point, type Series } from './model.js'
import { clamp, type ChartContext } from './tools.js'
import { classicTicks } from './wrapping.js'
import { paintAxisTitle } from './axes.js'
import type { Plot } from './layout.js'
import type { DataLabels } from './labels.js'
import type { BarProjection, Screen } from './projection.js'

// Outward winding is clockwise in canvas coordinates. Opposite faces
// use the same four vertices in reverse order. Perspective may expose a
// different side in each column, even for an unrotated camera.
const faces = [
  [0, 1, 3, 2],
  [4, 6, 7, 5],
  [0, 2, 6, 4],
  [1, 5, 7, 3],
  [0, 4, 5, 1],
  [2, 3, 7, 6],
]
function box(ctx: ChartContext, g: Group, s: Series, p: Point, points: Screen[], light: number[]) {
  const { c, theme } = ctx
  const fill = ctx.pointColor(g, s, p.index)
  const outline = get(p.node, 'spPr', 'ln') ?? get(s.node, 'spPr', 'ln')
  c.save()
  const border = outline ? stroke(c, theme, ctx.w, ctx.h, outline) : ctx.invertNegative(g, s, p)
  if (!outline && border) {
    c.lineWidth = 1
    c.strokeStyle = '#000000'
  }
  for (const [face, [i, j, k, l]] of faces.entries()) {
    const a = points[i],
      b = points[j],
      d = points[l]
    if ((b[0] - a[0]) * (d[1] - a[1]) <= (b[1] - a[1]) * (d[0] - a[0])) continue
    c.beginPath()
    c.moveTo(...a)
    c.lineTo(...b)
    c.lineTo(...points[k])
    c.lineTo(...d)
    c.closePath()
    c.fillStyle =
      light[face] === 1 || fill[0] !== '#'
        ? fill
        : fill.slice(0, 7).replace(/[a-f0-9]{2}/gi, (v) =>
            Math.round(parseInt(v, 16) * light[face])
              .toString(16)
              .padStart(2, '0'),
          ) + fill.slice(7)
    c.fill()
    if (border) c.stroke()
  }
  c.restore()
}

export function bar3D(
  ctx: ChartContext,
  plot: Plot,
  g: Group,
  output: DataLabels,
  camera: BarProjection,
) {
  const { project, front, left, standard, cluster, gap, layers, depthGap } = camera
  const { horizontal, axis, category } = g
  const domain = plot.axes.get(axis)!
  const { count, size } = ctx
  const labels: (() => void)[] = []
  const at = (i: number) => plot.categoryRatio(i, category)
  const base = plot.base
  const reverse = val(get(category, 'scaling'), 'orientation') === 'maxMin'
  const back = 1 - front
  const side = left ? 1 : 0
  const farCategory = horizontal ? Number(!camera.up) : side
  const point = (cat: number, value: number, z: number) =>
    horizontal ? project(value, cat, z) : project(cat, value, z)
  function line(a: Screen, b: Screen, node: NodeRef, grid = false) {
    const ink = chartColor(node, ctx.theme, grid ? ctx.gridInk : (ctx.themeInk ?? '#777777'), true)
    ctx.line(
      ...a,
      ...b,
      ink,
      Math.max(0.5, px(num(get(node, 'spPr', 'ln'), 'w', grid ? 12700 : 9525))),
    )
  }
  function tick(axis: NodeRef, [x, y]: Screen, horiz: boolean, sign: number) {
    const kind = val(axis, 'majorTickMark') ?? 'out'
    if (kind === 'none') return
    const d = size * 0.22 * sign
    const mark = (n: number): Screen => (horiz ? [x, y + n] : [x + n, y])
    line(mark(kind === 'out' ? 0 : -d), mark(kind === 'in' ? 0 : d), axis)
  }
  const pos = val(axis, 'tickLblPos')
  if (!flag(axis, 'delete')) {
    const grid = get(axis, 'majorGridlines')
    const ticks = classicTicks(ctx, axis, ctx.textSize(axis, size))
    const opposite = plot.oppositeAxis(axis)
    const edge = Number(opposite)
    const high = pos === 'high' || (pos !== 'low' && opposite)
    const depth = !horizontal && left !== opposite ? back : front
    line(point(edge, 0, depth), point(edge, 1, depth), axis)
    for (const value of domain.ticks) {
      const r = domain.ratio(value)
      if (grid) {
        line(point(0, r, back), point(1, r, back), grid, true)
        line(point(side, r, back), point(side, r, front), grid, true)
      }
      tick(axis, point(edge, r, depth), horizontal, horizontal !== opposite ? 1 : -1)
      if (pos === 'none' || ticks.hidden) continue
      const text = formatted(value, domain.format, ctx.epoch)
      const [x, y] = point(Number(high), r, depth)
      const sign = high ? -1 : 1
      labels.push(() =>
        ctx.label(
          text,
          horizontal ? x : x - sign * ticks.side,
          horizontal ? y + sign * (ticks.gap + ticks.cell / 2) : y,
          ctx.w,
          horizontal ? 'center' : sign > 0 ? 'right' : 'left',
          ticks.size,
          ticks.ink,
          ticks.bold,
          ticks.rp,
        ),
      )
    }
    paintAxisTitle(ctx, plot, axis)
  }
  if (!flag(category, 'delete')) {
    const sign = plot.highCategory ? -1 : 1
    const ratio = plot.catPos === 'high' ? 1 : plot.catPos === 'low' ? 0 : base
    const ticks = plot.catTicks ?? classicTicks(ctx, category, plot.catSize)
    line(point(0, base, front), point(1, base, front), category)
    const step = Math.max(
      1,
      Math.floor(num(get(category, 'tickMarkSkip'), 'val')),
      Math.ceil(count / 8000),
    )
    for (let i = 0; i < count + Number(plot.between); i += step) {
      tick(
        category,
        point(at(plot.between ? i - 0.5 : i), base, front),
        !horizontal,
        horizontal ? -sign : sign,
      )
    }
    const skip =
      plot.labels?.skip ??
      Math.max(
        1,
        Math.floor(num(get(category, 'tickLblSkip'), 'val')),
        Math.ceil((count * ticks.cell) / plot.height),
      )
    const [xa, ya] = point(0, ratio, front),
      [xb, yb] = point(1, ratio, front)
    const slope = horizontal ? 0 : Math.abs((yb - ya) / (xb - xa || Infinity))
    for (let i = 0; plot.showCat && i < count && i / skip < 8000; i += skip) {
      const [x, y] = point(at(i), ratio, front)
      if (horizontal && !ticks.hidden)
        labels.push(() =>
          ctx.label(
            ctx.category(i),
            x - sign * ticks.side,
            y,
            ctx.w,
            sign > 0 ? 'right' : 'left',
            ticks.size,
            ticks.ink,
            ticks.bold,
            ticks.rp,
          ),
        )
      else if (!horizontal)
        labels.push(() =>
          plot.labels?.draw(i, x, y + (sign * slope * ticks.measure(ctx.category(i))) / 2, sign),
        )
    }
    paintAxisTitle(ctx, plot, category, true)
  }
  const series = plot.seriesAxis
  if (series && !flag(series.axis, 'delete')) {
    const { axis, ticks, name, skip, below, inward, letters } = series
    const side = Number(!left)
    const r = horizontal ? 0 : base
    const edge = (z: number) => project(side, r, z)
    line(edge(0), edge(1), axis)
    // Move each label clear of the sloping edge at its nearest corner.
    const [a, b] = edge(0),
      [u, v] = edge(1)
    const slope = Math.abs((a - u) / (b - v || Number.EPSILON))
    const gap = ticks.cell / 2 + (Math.abs(v - b) < ticks.cell ? 0 : slope * ticks.size * 0.42)
    if (letters.length) {
      const [x, y] = edge(0.5 / layers)
      labels.push(() =>
        letters.forEach((ch, i) =>
          ctx.label(
            ch,
            x,
            y - (letters.length - i + 1) * ticks.cell,
            ctx.w,
            'center',
            ticks.size,
            ticks.ink,
            ticks.bold,
            ticks.rp,
          ),
        ),
      )
    } else if (skip && !inward)
      for (let i = 0; i < layers; i += skip) {
        const [x, y] = edge((i + 0.5) / layers)
        labels.push(() =>
          ctx.label(
            name(i),
            below ? x : x + (left ? -1 : 1) * gap,
            below ? y + ticks.gap + ticks.cell / 2 + ticks.measure(name(i)) / (2 * slope) : y,
            ctx.w,
            below ? 'center' : left ? 'right' : 'left',
            ticks.size,
            ticks.ink,
            ticks.bold,
            ticks.rp,
          ),
        )
      }
  }

  // Paint depth layers back to front and each row from its far side.
  // The sparse cache occupies the full width even where no bar is drawn.
  const n = g.series.length
  // The perspective light follows the camera, while a right-angle
  // chart is lit from the right even when its depth tilts left.
  const light = [1, 0.4, 0.4, 0.64, 0.76, 0.4]
  if (front) [light[0], light[1]] = [light[1], light[0]]
  if (camera.mirrorLight) [light[2], light[3]] = [light[3], light[2]]
  const width = 1 / (Math.max(1, count) * (cluster + gap))
  const depth = 0.5 / (layers * (1 + depthGap))
  const farFirst = reverse ? farCategory === 0 : farCategory === 1
  const reversedDepth = series?.reverse ?? false
  for (let j = 0; j < n; j++) {
    const descending = standard ? (front === 0) !== reversedDepth : cluster > 1 && farFirst
    const index = descending ? n - j - 1 : j
    const s = g.series[index]
    const z = standard ? ((reversedDepth ? n - 1 - index : index) + 0.5) / layers : 0.5
    const offset = cluster > 1 ? (index - (n - 1) / 2) * width * (reverse ? -1 : 1) : 0
    const pos = val(get(s.node, 'dLbls') ?? get(g.node, 'dLbls'), 'dLblPos') ?? 'ctr'
    for (let k = 0; k < s.points.length; k++) {
      const p = s.points[farFirst ? s.points.length - k - 1 : k]
      if (!p) continue
      const start = clamp(domain.ratio(p.low)),
        end = clamp(domain.ratio(p.high))
      if (!Number.isFinite(start + end) || (start === end && p.raw !== 0)) continue
      const center = at(p.index) + offset
      const low = Math.min(start, end),
        high = Math.max(start, end)
      const a = clamp(center - width / 2),
        b = clamp(center + width / 2)
      const points: Screen[] = []
      for (const f of [z - depth, z + depth])
        for (const y of horizontal ? [b, a] : [high, low])
          for (const x of horizontal ? [low, high] : [a, b]) points.push(project(x, y, f))
      box(ctx, g, s, p, points, light)
      const target = pos === 'ctr' ? (start + end) / 2 : pos === 'inBase' ? start : end
      const [x, y] = point(center, target, z)
      const delta = pos === 'ctr' ? 0 : (pos === 'inEnd' ? -1 : 1) * Math.sign(end - start) * size
      output.dataLabel(
        g,
        s,
        p,
        x + (horizontal ? delta : 0),
        y - (horizontal ? 0 : delta),
        g.percent ? p.high - p.low : undefined,
      )
    }
  }
  return labels
}
