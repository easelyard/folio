import { pie3D } from './pie3d.js'
import { radar } from './radar.js'
import { get, num } from '../container/package.js'
import { type Group } from './model.js'
import { explosion, circular, tau, clamp, type ChartContext } from './tools.js'
import type { Plot } from './layout.js'
import type { DataLabels } from './labels.js'

export function paintRadial(ctx: ChartContext, plot: Plot, output: DataLabels) {
  for (const group of ctx.groups) {
    if (group.node.localName === 'pie3DChart') pie3D(ctx, plot, output, group)
    else if (circular(group)) pie(ctx, plot, output, group)
    else if (group.type === 'radar') radar(ctx, plot, output, group)
  }
}
function pie(ctx: ChartContext, plot: Plot, { ringLabels }: DataLabels, g: Group) {
  const { dataFill, c } = ctx
  const { l, r, t, b, width, height } = plot
  const hole = g.type === 'doughnut' ? clamp(num(get(g.node, 'holeSize'), 'val', 50) / 100) : 0
  const rings = g.type === 'doughnut' ? g.series : g.series.slice(0, 1)
  // Inner rings in a slide doughnut stay concentric. Only the
  // outermost series can displace slices beyond the chart radius.
  const firstMovable = ctx.measuredLayout ? rings.length - 1 : 0
  let extra = 0
  if (ctx.autoPlot)
    for (const s of rings.slice(firstMovable)) {
      for (const p of s.points) if (p?.raw) extra = Math.max(extra, explosion(s.node, p.node))
    }
  const radius = Math.min(width, height) * (ctx.autoPlot ? 0.5 / (1 + extra) : 0.44)
  const step = (radius * (1 - hole)) / rings.length
  for (const [j, s] of rings.entries()) {
    let total = 0
    for (const p of s.points) if (p) total += Math.abs(p.raw)
    if (!total) continue
    const label = ringLabels(g, s, total)
    let a = ((num(get(g.node, 'firstSliceAng'), 'val') - 90) * Math.PI) / 180
    const inner = radius * hole + j * step,
      outer = inner + step
    for (const p of s.points) {
      if (!p?.raw) continue
      const portion = Math.abs(p.raw) / total
      const end = a + portion * tau,
        mid = (a + end) / 2
      const explode = j < firstMovable ? 0 : radius * explosion(s.node, p.node)
      const x = (l + r) / 2 + explode * Math.cos(mid),
        y = (t + b) / 2 + explode * Math.sin(mid)
      c.beginPath()
      c.arc(x, y, outer, a, end)
      if (inner) c.arc(x, y, inner, end, a, true)
      else c.lineTo(x, y)
      c.closePath()
      c.fillStyle = dataFill(g, s, p.index)
      c.fill()
      ctx.sliceOutline(s, p, true)
      const at = (d: number): [number, number] => [x + Math.cos(mid) * d, y + Math.sin(mid) * d]
      label(p, portion, at(inner), at(outer))
      a = end
    }
  }
}
