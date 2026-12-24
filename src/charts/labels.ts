import { attr, get, num } from '../container/package.js'
import { color } from '../drawing/style.js'
import {
  flag,
  formatted,
  percentFormat,
  title,
  type Group,
  type Series,
  type Point,
} from './model.js'
import { piePosition, roundedShares, type Position } from './pieLabels.js'
import { type ChartContext } from './tools.js'
import type { Plot } from './layout.js'

function properties(g: Group, s: Series, p: Point) {
  const point = s.labels.get(p.index)
  const settings = [point, get(s.node, 'dLbls'), get(g.node, 'dLbls')]
  const pick = (name: string) => settings.map((n) => get(n, name)).find(Boolean)
  const show = (name: string) =>
    flag(
      settings.find((n) => get(n, name)),
      name,
    )
  return { point, settings, show, pick }
}

export type DataLabels = ReturnType<typeof dataLabels>
export function dataLabels(ctx: ChartContext, plot: Plot) {
  const { category, epoch, size, label, theme, ink } = ctx
  const { l, t, r, b, width } = plot
  const labels: (() => void)[] = []
  const limit = 3000
  function ringLabels(g: Group, s: Series, total: number) {
    const shares =
      s.points.length <= limit - labels.length &&
      (s.labels.size ||
        flag(get(s.node, 'dLbls'), 'showPercent') ||
        flag(get(g.node, 'dLbls'), 'showPercent')) &&
      roundedShares(s, total, (p) => {
        const { point, pick, show } = properties(g, s, p)
        if (get(point, 'tx') || show('delete') || !show('showPercent')) return
        const fmt = attr(pick('numFmt'), 'formatCode')
        return !fmt || /^General$/i.test(fmt) ? '0%' : fmt
      })
    return (p: Point, portion: number, inner: Position, outer: Position) => {
      const value = shares ? (shares.get(p) ?? portion) : portion
      dataLabel(g, s, p, inner[0], inner[1], value, { outer, portion })
    }
  }
  function dataLabel(
    g: Group,
    s: Series,
    p: Point,
    x: number,
    y: number,
    percent?: number,
    slice?: { outer: Position; portion: number },
  ) {
    if (labels.length >= limit) return
    const { point, settings, show, pick } = properties(g, s, p)
    if (!settings.some(Boolean)) return
    if (show('delete')) return
    const pieces: string[] = []
    if (show('showSerName')) pieces.push(s.name)
    if (show('showCatName')) pieces.push(g.numeric ? formatted(p.x) : category(p.index))
    const fmt = attr(pick('numFmt'), 'formatCode')
    const share = show('showPercent') && percent != null
    // When both fields are present the percentage mask belongs to the
    // computed share. The raw number keeps the source series format.
    const percentMask = percentFormat(fmt)
    if (show('showVal'))
      pieces.push(formatted(p.raw, share && percentMask ? s.format : (fmt ?? s.format), epoch))
    if (share) pieces.push(formatted(percent, percentMask ? fmt : '0%'))
    if (show('showBubbleSize')) pieces.push(String(p.size))
    const separator = pick('separator')?.textContent ?? ', '
    const text = title(point) || pieces.join(separator)
    const rp = settings.map((n) => get(n, 'txPr', 'p', 'pPr', 'defRPr')).find(Boolean)
    if (!text || (!slice && (x < l - size || x > r + size || y < t - size || y > b + size))) return
    const n = num(rp, 'sz', Math.min(12, size) * 75) / 75
    const foreground = color(get(rp, 'solidFill'), theme, ink)
    const lines = text.split(/\r\n?|\n/, 64)
    const pitch = n * 1.2
    const half = ((lines.length - 1) * pitch + n) / 2
    const maxWidth = slice ? ctx.w : width * 0.6
    if (slice) {
      const pos = g.type === 'doughnut' ? 'ctr' : (attr(pick('dLblPos'), 'val') ?? 'bestFit')
      const span = Math.min(maxWidth, Math.max(...lines.map((line) => ctx.measure(line, n))))
      ;[x, y] = piePosition(pos, [x, y], slice.outer, slice.portion, span, 2 * half, n / 4)
    }
    // Outside-end labels can use the chart margin beyond the plot.
    const cy = slice ? y : Math.max(t, Math.min(b, y))
    const center = !slice && lines.length === 1 ? cy : Math.max(half, Math.min(ctx.h - half, cy))
    const cx = slice ? x : Math.max(l, Math.min(r, x))
    labels.push(() => {
      for (const [i, line] of lines.entries()) {
        const dy = (i - (lines.length - 1) / 2) * pitch
        label(line, cx, center + dy, maxWidth, 'center', n, foreground)
      }
    })
  }

  return { labels, dataLabel, ringLabels }
}
