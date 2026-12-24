import { attr, get, num } from '../container/package.js'
import { color } from '../drawing/style.js'
import { flag, formatted, title, type Group, type Series, type Point } from './model.js'
import { type ChartContext } from './tools.js'
import type { Plot } from './layout.js'

export type DataLabels = ReturnType<typeof dataLabels>
export function dataLabels(ctx: ChartContext, plot: Plot) {
  const { category, epoch, size, label, theme, ink } = ctx
  const { l, t, r, b, width } = plot
  const labels: (() => void)[] = []
  function dataLabel(g: Group, s: Series, p: Point, x: number, y: number, percent?: number) {
    const settings = [s.labels.get(p.index), get(s.node, 'dLbls'), get(g.node, 'dLbls')]
    if (!settings.some(Boolean) || labels.length >= 3000) return
    const show = (name: string) =>
      flag(
        settings.find((n) => get(n, name)),
        name,
      )
    if (show('delete')) return
    const pieces: string[] = []
    if (show('showSerName')) pieces.push(s.name)
    if (show('showCatName')) pieces.push(g.numeric ? formatted(p.x) : category(p.index))
    if (show('showVal'))
      pieces.push(
        formatted(
          p.raw,
          attr(settings.map((n) => get(n, 'numFmt')).find(Boolean), 'formatCode') ?? s.format,
          epoch,
        ),
      )
    if (show('showPercent') && percent != null) {
      const fmt = attr(settings.map((n) => get(n, 'numFmt')).find(Boolean), 'formatCode')
      pieces.push(formatted(percent, fmt?.includes('%') ? fmt : '0%'))
    }
    if (show('showBubbleSize')) pieces.push(String(p.size))
    const text =
      title(settings[0]) ||
      pieces.join(
        get(
          settings.find((n) => get(n, 'separator')),
          'separator',
        )?.textContent ?? ', ',
      )
    const rp = settings.map((n) => get(n, 'txPr', 'p', 'pPr', 'defRPr')).find(Boolean)
    if (text && x >= l - size && x <= r + size && y >= t - size && y <= b + size)
      labels.push(() =>
        label(
          text,
          Math.max(l, Math.min(r, x)),
          Math.max(t, Math.min(b, y)),
          width * 0.6,
          'center',
          num(rp, 'sz', Math.min(12, size) * 75) / 75,
          color(get(rp, 'solidFill'), theme, ink),
        ),
      )
  }

  return { labels, dataLabel }
}
