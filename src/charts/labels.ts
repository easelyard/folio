import { east } from '../drawing/typography.js'
import { attr, get, num, yes } from '../container/package.js'
import { color } from '../drawing/style.js'
import {
  flag,
  formatted,
  labelExtension,
  percentFormat,
  title,
  type Group,
  type Series,
  type Point,
} from './model.js'
import {
  pieLeaders,
  piePosition,
  ringLeader,
  roundedShares,
  type PieFrame,
  type Position,
} from './pieLabels.js'
import { pt, type ChartContext } from './tools.js'
import { wrapCaption, wrapWords } from './wrapping.js'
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
  const visibility =
    s.labelRange && settings.map((n) => labelExtension(n, 'showDataLabelsRange')).find(Boolean)
  const showRange = visibility && yes(attr(visibility, 'val') ?? '1')
  const range = showRange ? s.labelRange?.get(p.index) : undefined
  return { point, settings, show, pick, range }
}

// A visible best-fit or outside label reserves a band around the
// entire circle. Respect inherited settings and point-level deletions.
export function outsidePieLabels(g: Group, worksheet: boolean) {
  const defaults = get(g.node, 'dLbls')
  return g.series.some((s, i) => {
    if (i && g.type !== 'doughnut') return false
    if (!defaults && !get(s.node, 'dLbls')) return false
    return s.points.some((p) => {
      if (!p?.raw) return false
      const { point, pick, show, range } = properties(g, s, p)
      const position = attr(pick('dLblPos'), 'val') ?? 'bestFit'
      if (
        (position !== 'bestFit' && position !== 'outEnd') ||
        show('delete') ||
        (!(worksheet && g.type === 'doughnut') && get(point, 'layout', 'manualLayout'))
      )
        return false
      return (
        !!range ||
        !!title(point) ||
        ['showSerName', 'showCatName', 'showVal', 'showPercent', 'showBubbleSize'].some(show)
      )
    })
  })
}

export type DataLabels = ReturnType<typeof dataLabels>
export function dataLabels(ctx: ChartContext, plot: Plot) {
  const { category, epoch, size, label, theme, ink } = ctx
  const { l, t, r, b, width } = plot
  const labels: (() => void)[] = []
  const limit = 3000
  const frames: PieFrame[] = []
  const disk: Position = [(l + r) / 2, (t + b) / 2]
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
    geometry?: { outer: Position; portion: number } | { length: number },
  ) {
    if (labels.length >= limit) return
    const slice = geometry && 'outer' in geometry ? geometry : undefined
    const bar = geometry && 'length' in geometry ? geometry : undefined
    const { point, settings, show, pick, range } = properties(g, s, p)
    if (!settings.some(Boolean)) return
    if (show('delete')) return
    const pieces: string[] = []
    if (show('showSerName')) pieces.push(s.name)
    const name = g.numeric ? formatted(p.x) : category(p.index)
    if (show('showCatName')) pieces.push(name)
    if (range) pieces.push(range)
    const fmt = attr(pick('numFmt'), 'formatCode')
    const share = show('showPercent') && percent != null
    // When both fields are present the percentage mask belongs to the
    // computed share. The raw number keeps the source series format.
    const percentMask = percentFormat(fmt)
    const value = formatted(p.raw, share && percentMask ? s.format : (fmt ?? s.format), epoch)
    const portion = percent != null ? formatted(percent, percentMask ? fmt : '0%') : ''
    if (show('showVal')) pieces.push(value)
    if (share) pieces.push(portion)
    if (show('showBubbleSize')) pieces.push(String(p.size))
    const layout = get(point, 'layout', 'manualLayout')
    const ring = ctx.worksheet && g.type === 'doughnut'
    const flat =
      !!slice && !!ctx.pieInset && ctx.measuredLayout && plot.classic && (!layout || ring)
    // Only the category/percentage pair stacks by default. Here an
    // empty separator also requests that default in slide charts.
    const separator = pick('separator')?.textContent
    const stacked = flat && !separator && share && pieces.length === 2 && show('showCatName')
    // The automatic visibility flag does not suppress an explicit
    // rich-text field. Point deletion hides either representation.
    const rich =
      point &&
      title(
        point,
        new Map([
          ['CELLRANGE', s.labelRange?.get(p.index) ?? ''],
          ['VALUE', value],
          ['CATEGORYNAME', name],
          ['SERIESNAME', s.name],
          ['PERCENTAGE', portion],
          ['BUBBLESIZE', String(p.size)],
        ]),
      )
    const text = rich || pieces.join(stacked ? '\n' : (separator ?? ', '))
    const rp = settings.map((n) => get(n, 'txPr', 'p', 'pPr', 'defRPr')).find(Boolean)
    if (!text || (!slice && (x < l - size || x > r + size || y < t - size || y > b + size))) return
    const n = num(rp, 'sz', (ctx.worksheet ? size : Math.min(12, size)) * 75) / 75
    const foreground = color(get(rp, 'solidFill'), theme, ink)
    let lines = text.split(/\r\n?|\n/, 64)
    const measured = !!bar || !!flat
    const bold = measured && yes(attr(rp, 'b'))
    const style = measured ? rp : undefined
    // Excel stores the offset on the point and the authored frame
    // size in a separate extension. Both use chart-space fractions.
    const box = flat && ring ? get(labelExtension(point, 'layout'), 'manualLayout') : undefined
    const frameWidth = box
      ? Math.max(0, Math.min(ctx.w, num(get(box, 'w'), 'val') * ctx.w))
      : undefined
    const frameHeight = box
      ? Math.max(0, Math.min(ctx.h, num(get(box, 'h'), 'val') * ctx.h))
      : undefined
    if (frameWidth === 0 || frameHeight === 0) return
    // Automatic labels wrap at one fifth of the chart width.
    const wrapWidth = Math.max(1, (frameWidth ?? ctx.w / 5) - 6 * pt)
    const nowrap = measured && attr(get(pick('txPr'), 'bodyPr'), 'wrap') === 'none'
    const kerned = measured && n >= num(rp, 'kern', 1200) / 75 ? {} : undefined
    const measure = (line: string) => ctx.measure(line, n, bold, style, kerned)
    if (measured && !nowrap && (box || text.includes(' '))) {
      // Leave a row for each authored line break.
      let extra = 64 - lines.length
      lines = lines.flatMap((line) => {
        // The word wrapper collapses space runs. Preserve explicit spacing.
        if (!box && /^ | $|  |[^\S ]/u.test(line)) return line
        const rows = box
          ? wrapCaption(line, wrapWidth, extra + 1, measure, true)
          : wrapWords(line, wrapWidth, extra + 1, measure)
        extra -= rows.length - 1
        return rows
      })
    }
    // Keep unbreakable words intact on the automatic wrapping path.
    const maxWidth = box || nowrap ? wrapWidth : geometry ? ctx.w : width * 0.6
    let pitch =
      n * (measured ? ctx.lineCell(n, bold, style, bar || ring ? {} : undefined).leading : 1.2)
    if (flat && ring) {
      // East Asian cells include two 15% text insets. Use the
      // unstyled full-em fallback only in the absence of a run.
      const asian = style ? n * ctx.lineCell(n, bold, style, { eastAsian: true }).leading : n * 1.3
      const height = (line: string) => (east.test(line) ? asian : pitch)
      if (frameHeight !== undefined) {
        let room = frameHeight - 3 * pt
        for (const [i, line] of lines.entries()) {
          room -= height(line)
          if (room >= 0 && measure(line) <= wrapWidth) continue
          const last = Math.max(0, room < 0 ? i - 1 : i)
          lines.length = last + 1
          const mark = Math.max(east.test(lines[last]) ? n : 0, measure('…'))
          const prefix =
            wrapWidth > mark ? wrapCaption(lines[last], wrapWidth - mark, 2, measure, true)[0] : ''
          lines[last] = prefix + '…'
          break
        }
      }
      pitch = lines.reduce((sum, line) => sum + height(line), 0) / lines.length
    }
    const half = ((lines.length - 1) * pitch + n) / 2
    function shift(w: number, h: number): Position {
      const cx = x + num(get(layout, 'x'), 'val') * ctx.w
      const cy = y + num(get(layout, 'y'), 'val') * ctx.h
      return [
        Math.max(w / 2, Math.min(ctx.w - w / 2, cx)),
        Math.max(h / 2, Math.min(ctx.h - h / 2, cy)),
      ]
    }
    let connector: (() => void) | undefined
    let frame: PieFrame | undefined
    if (bar) {
      // Position the padded text box along the signed length of this
      // segment. A point may override the series label placement.
      const w = Math.min(ctx.w, Math.max(...lines.map(measure)) + 6 * pt)
      const h = Math.min(ctx.h, pitch * lines.length + 3 * pt)
      // Rich point labels start from the chart type's default position.
      const setting = get(point, 'tx') ? get(point, 'dLblPos') : pick('dLblPos')
      const pos = attr(setting, 'val') ?? (g.stacked ? 'ctr' : 'outEnd')
      const distance = (bar.length < 0 ? -1 : 1) * ((g.horizontal ? w : h) / 2 + 3 * pt)
      // A short unstacked bar keeps the inside label clear of its baseline.
      const inside = pos === 'inEnd'
      const base =
        pos === 'inBase' || (inside && !g.stacked && Math.abs(bar.length) < 2 * Math.abs(distance))
      const offset =
        pos === 'ctr'
          ? bar.length / 2
          : base
            ? distance
            : bar.length + (inside ? -distance : distance)
      if (g.horizontal) x += offset
      else y -= offset
      ;[x, y] = shift(w, h)
    }
    if (slice) {
      const pos =
        g.type === 'doughnut'
          ? 'ctr'
          : (attr(pick('dLblPos'), 'val') ?? (ctx.worksheet ? 'outEnd' : 'bestFit'))
      const widths = lines.map((line) => Math.min(maxWidth, measure(line)))
      const span = Math.max(...widths)
      // The slide label frame adds three points on each horizontal
      // side and three points to the full line block.
      const w = frameWidth ?? (flat ? Math.min(ctx.w, span + 6 * pt) : span)
      const h = frameHeight ?? (flat ? Math.min(ctx.h, pitch * lines.length + 3 * pt) : 2 * half)
      const centered = x === disk[0] && y === disk[1]
      ;[x, y] = piePosition(pos, [x, y], slice.outer, slice.portion, w, h, n / 4, flat)
      if (flat) {
        const anchor: Position = [x, y]
        ;[x, y] = shift(w, h)
        if (ring && layout && show('showLeaderLines')) {
          const line = get(pick('leaderLines'), 'spPr', 'ln')
          connector = () => ringLeader(ctx, disk, anchor, slice, [x, y], [w, h], line)
        }
        // Bound the pairwise work to a single, unexpanded slide pie.
        if (
          centered &&
          ctx.groups.length === 1 &&
          g.node.localName === 'pieChart' &&
          pos === 'bestFit' &&
          labels.length < 256 &&
          half <= ctx.h / 2
        ) {
          frame = {
            at: [x, y],
            size: [w, h],
            anchor: slice.outer,
            portion: slice.portion,
            widths,
            pitch,
          }
          frames.push(frame)
        }
      }
    }
    // Outside-end labels can use the chart margin beyond the plot.
    const cy = geometry ? y : Math.max(t, Math.min(b, y))
    const center = !slice && lines.length === 1 ? cy : Math.max(half, Math.min(ctx.h - half, cy))
    const cx = geometry ? x : Math.max(l, Math.min(r, x))
    const first = frame && labels.length === 0
    const leader = first && show('showLeaderLines') ? get(pick('leaderLines'), 'spPr', 'ln') : false
    labels.push(() => {
      connector?.()
      // Leave mixed or manually positioned rings intact.
      if (first && frames.length === labels.length) pieLeaders(ctx, disk, frames, leader)
      const middleX = frame?.at[0] ?? cx,
        middleY = frame?.at[1] ?? center
      for (const [i, line] of lines.entries()) {
        const dy = (i - (lines.length - 1) / 2) * pitch
        label(line, middleX, middleY + dy, maxWidth, 'center', n, foreground, bold, style, kerned)
      }
    })
  }

  return { labels, dataLabel, ringLabels }
}
