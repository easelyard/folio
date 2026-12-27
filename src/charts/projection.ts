import { classicTicks } from './wrapping.js'
import { attr, children, get, num } from '../container/package.js'
import { flag, val, type Group } from './model.js'
import { pt, type Bounds, type ChartContext } from './tools.js'

export type Screen = [number, number]
export type BarProjection = ReturnType<typeof barProjection>

// The plot's category, value and depth axes share one unit cube.
// Use the same projection for layout, gridlines, labels and data.
export function barProjection(ctx: ChartContext, g: Group, bounds: Bounds, outerWidth: number) {
  const view = get(ctx.chart, 'view3D')
  const x = (Math.min(90, Math.max(-90, num(get(view, 'rotX'), 'val'))) * Math.PI) / 180
  const y = ((num(get(view, 'rotY'), 'val') % 360) * Math.PI) / 180
  const sx = Math.sin(x),
    cx = Math.cos(x),
    sy = Math.sin(y),
    cy = Math.cos(y)
  const width = Math.max(1, bounds.r - bounds.l),
    height = Math.max(1, bounds.b - bounds.t)
  const count = Math.max(1, ctx.count)
  const standard = val(g.node, 'grouping') === 'standard'
  const layers = standard ? g.series.length : 1
  const cluster = standard || g.stacked ? 1 : g.series.length
  const authored = num(get(view, 'hPercent'), 'val')
  // Standard bars arrange the series in rows along the depth axis.
  // Automatic height scales with the average of both category counts.
  const aspect =
    authored > 0
      ? (g.horizontal ? Math.floor(10000 / Math.max(5, authored)) : Math.min(500, authored)) / 100
      : height / width
  const h = aspect * (standard ? Math.floor((count + layers) / 2) / count : 1)
  const gap = Math.max(0, Math.min(5, num(get(g.node, 'gapWidth'), 'val', 150) / 100))
  const depthGap = Math.max(0, Math.min(5, num(get(g.node, 'gapDepth'), 'val', 150) / 100))
  const depth = Math.min(20, Math.max(0.2, num(get(view, 'depthPercent'), 'val', 100) / 100))
  const d =
    ((depth * (g.horizontal ? h : 1) * layers) / count) *
    (standard ? 1 : (1 + depthGap) / (cluster + gap))
  const orthogonal = flag(view, 'rAngAx', true)
  const left = sy < -1e-8
  const front = orthogonal || cy >= 0 ? 0 : 1
  let scale: number
  let offsetX = 0,
    offsetY = 0
  // MS-OI29500 §2.1.1516. Perspective stores twice the vertical
  // field of view. Office truncates to whole degrees before projection.
  const angle =
    Math.floor(Math.max(0, Math.min(240, num(get(view, 'perspective'), 'val', 30))) / 2) || 0.1
  const tangent = orthogonal ? 0 : Math.tan((angle * Math.PI) / 360)
  if (orthogonal) {
    // With right-angle axes only depth is foreshortened. Allow for
    // the chart walls and a two-point inset on either side of the model.
    const border = (4 * pt) / Math.max(1, outerWidth)
    // The back wall projects very slightly beyond the inset. Its
    // measured extra depth is about 0.2% of the model width.
    const back = border + 0.002
    scale = Math.min(
      width / (1 + border + Math.abs(sy) * (d + back)),
      height / (h + border + Math.abs(sx) * (d + back)),
    )
    offsetX = (-sy * back) / 2
    offsetY = (-sx * back) / 2
  } else {
    // Fit the eight corners between the four planes of the camera
    // frustum. Opposite planes determine the offset before division.
    let l = -Infinity,
      r = -Infinity,
      t = -Infinity,
      b = -Infinity
    for (const a of [-0.5, 0.5])
      for (const v of [-h / 2, h / 2])
        for (const z of [-d / 2, d / 2]) {
          const u = a * cy + z * sy,
            f = z * cy - a * sy
          const y = v * cx + f * sx
          const k = (f * cx - v * sx) * tangent
          l = Math.max(l, -u - (k * width) / height)
          r = Math.max(r, u - (k * width) / height)
          t = Math.max(t, y - k)
          b = Math.max(b, -y - k)
        }
    offsetX = (l - r) / 2
    offsetY = (b - t) / 2
    // As for 3D pie charts, apply the observed 2.7% model inset
    // before perspective division so it scales with camera distance.
    scale = 0.973 * Math.min(width / (l + r), height / (t + b))
  }
  const centerX = (bounds.l + bounds.r) / 2,
    centerY = (bounds.t + bounds.b) / 2
  function project(x: number, y: number, z: number): Screen {
    const u = x - 0.5,
      v = (y - 0.5) * h,
      f = (z - 0.5) * d
    if (orthogonal)
      return [centerX + scale * (u + f * sy + offsetX), centerY - scale * (v + f * sx + offsetY)]
    const depth = f * cy - u * sy
    const k = scale / (1 + (2 * scale * (depth * cx - v * sx) * tangent) / height)
    return [
      centerX + k * (u * cy + f * sy + offsetX),
      centerY - k * (v * cx + depth * sx + offsetY),
    ]
  }
  return {
    project,
    front,
    left,
    mirrorLight: !orthogonal && left,
    up: sx >= 0,
    cluster,
    gap,
    depthGap,
    layers,
    standard,
  }
}

export function depthLabels(ctx: ChartContext, g: Group, box: Bounds, bounds: Bounds) {
  const ids = children(g.node, 'axId').map((n) => attr(n, 'val'))
  const axis = children(get(ctx.chart, 'plotArea'), 'serAx').find((n) =>
    ids.includes(val(n, 'axId')),
  )
  if (!axis || val(g.node, 'grouping') !== 'standard') return
  const ticks = classicTicks(ctx, axis, ctx.textSize(axis, ctx.size))
  const { project, left, layers } = barProjection(ctx, g, box, bounds.r - bounds.l)
  const reverse = val(get(axis, 'scaling'), 'orientation') === 'maxMin'
  const name = (i: number) => g.series[reverse ? layers - 1 - i : i].name
  const side = Number(!left)
  const [x, y] = project(side, 0, 0)
  const [x1, y1] = project(side, 0, 1)
  const dx = Math.abs(x - x1),
    dy = Math.abs(y - y1)
  const pitch = dy / layers
  // A shallow depth edge carries labels underneath it. A collapsed
  // edge still has one visible series label, anchored at the front.
  const below = dx > 2 * dy
  const pitchLimit = ticks.cell + 2 * pt
  const inward = below && (left ? x1 > x : x1 < x)
  const hidden = flag(axis, 'delete') || val(axis, 'tickLblPos') === 'none' || ticks.hidden
  const skip = hidden
    ? 0
    : Math.max(
        1,
        Math.floor(num(get(axis, 'tickLblSkip'), 'val')) ||
          Math.ceil(pitchLimit / Math.max(0.01, below ? dx / layers : pitch)),
      )
  let span = 0
  // At eye level a receding edge can project back under the
  // category axis. Fit its first label into the projected slot.
  const letters: string[] = []
  if (inward && skip && dx / layers < ticks.cell) {
    // A stacked cell holds a complete character, including combining marks.
    const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    for (const { segment } of graphemes.segment(name(0))) {
      letters.push(segment)
      if (letters.length === 128) break
    }
  }
  const extra = inward && skip ? (letters.length ? letters.length * ticks.cell : pitchLimit) : 0
  if (skip && !below)
    for (let i = 0; i < layers; i += skip)
      span = Math.max(span, ticks.measure(name(i)) + ticks.cell / 2 - 4.5 * pt)
  return {
    axis,
    ticks,
    name,
    reverse,
    left,
    skip,
    below,
    inward,
    extra,
    letters,
    span: Math.min(span, (bounds.r - bounds.l) / 3),
  }
}
