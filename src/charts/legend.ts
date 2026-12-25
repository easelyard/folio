import { radarSeriesStroke } from './radar.js'
import { wrapWords } from './wrapping.js'
import { attr, children, get, num, px, yes } from '../container/package.js'
import { color } from '../drawing/style.js'
import { flag, title, val, type Group } from './model.js'
import { circular, lineType, type ChartContext, type Bounds } from './tools.js'

export function chartBounds(ctx: ChartContext): Bounds {
  const { w, h, size, chart, lookup, label, theme, ink } = ctx
  const margin = ctx.pieInset || (ctx.autoPlot ? Math.min(size * 0.7, w / 12, h / 12) : size)
  let l = margin,
    r = w - margin,
    t = ctx.pieInset || (ctx.autoPlot ? Math.min(size * 0.875, h / 8) : size * 0.4),
    b = h - (ctx.autoPlot ? margin : size * 0.25)
  const heading = get(chart, 'title')
  const sole =
    ctx.groups.length === 1 && ctx.groups[0].series.length === 1
      ? ctx.groups[0].series[0].caption
      : undefined
  const caption =
    title(heading) ||
    (heading && lookup ? lookup(get(heading, 'tx', 'strRef', 'f')?.textContent ?? '')[0] : '') ||
    (heading && !get(heading, 'tx') && !flag(chart, 'autoTitleDeleted')
      ? sole || 'Chart Title'
      : '')
  if (caption) {
    const rich = get(heading, 'tx', 'rich', 'p')
    const props = get(heading, 'txPr', 'p')
    // A title run can set just the font face while inheriting its size
    // and weight from the paragraph or chart title text properties.
    const styles = [
      get(rich, 'r', 'rPr'),
      get(rich, 'pPr', 'defRPr'),
      get(props, 'pPr', 'defRPr'),
      get(props, 'endParaRPr'),
    ]
    const rp =
      styles.find((n) => get(n, 'latin') || attr(n, 'i') !== undefined) ?? styles.find(Boolean)
    const fallback = ctx.autoPlot ? size * 1.2 : Math.max(size, Math.min(20, size * 1.4))
    const source = (key: string) => styles.find((p) => attr(p, key) !== undefined)
    const n = Math.min(h / 4, Math.max(5, num(source('sz'), 'sz', fallback * 75) / 75))
    const bold = yes(attr(source('b'), 'b') ?? '1')
    const body = get(heading, 'tx', 'rich', 'bodyPr')
    const wrap = (attr(body, 'wrap') ?? attr(get(heading, 'txPr', 'bodyPr'), 'wrap')) !== 'none'
    const automatic = ctx.autoPlot && !source('sz') && !get(heading, 'layout', 'manualLayout')
    // Leave breathing room at each end of an automatic heading. Keep the
    // wider drawing area available for an unbreakable word or authored size.
    const width = w - 2 * margin
    const lines = wrapWords(
      caption,
      automatic ? Math.min(width, w * 0.85) : width,
      wrap ? Math.max(1, Math.min(3, Math.floor(h / (4 * n)))) : 1,
      (s) => ctx.measure(s, n, bold, rp),
    )
    const foreground = color(styles.map((p) => get(p, 'solidFill')).find(Boolean), theme, ink)
    // Leave room for the plotted data even in a short chart. Reduce
    // title padding before reducing its authored type size.
    const block = n * 1.15 * lines.length
    const padding = Math.max(0, Math.min(size, (h / 3 - block) / 1.5))
    const top = ctx.autoPlot ? padding * 0.6 : t
    for (const [i, text] of lines.entries())
      label(text, w / 2, top + n * (0.5 + i * 1.15), width, 'center', n, foreground, bold, rp)
    if (!flag(heading, 'overlay'))
      t = ctx.autoPlot
        ? top + block + padding * 0.9
        : t + n * (1 + (lines.length - 1) * 1.15) + size * 0.85
  }

  return legendBounds(ctx, { l, r, t, b })
}

const lineKey = (g: Group) =>
  lineType(g) && !(g.type === 'radar' && val(g.node, 'radarStyle') === 'filled')
const markerOnly = (g: Group) => g.type === 'scatter' && val(g.node, 'scatterStyle') === 'marker'

function legendBounds(ctx: ChartContext, bounds: Bounds): Bounds {
  let { l, r, t, b } = bounds
  const {
    chart,
    groups,
    category,
    pointColor,
    theme,
    ink,
    textSize,
    space,
    size,
    measure,
    w,
    line,
    marker,
    defaultMarker,
    label,
  } = ctx
  const legend = get(chart, 'legend')
  if (legend && groups.length) {
    const deleted = new Set(
      children(legend, 'legendEntry')
        .filter((n) => flag(n, 'delete'))
        .map((n) => num(get(n, 'idx'), 'val')),
    )
    const pos = val(legend, 'legendPos') ?? 'r'
    const vertical = !['t', 'b'].includes(pos)
    const entries = groups.flatMap((g) => {
      const groupEntries = circular(g)
        ? g.series[0].points.slice(0, 512).map((_, i) => ({
            name: category(i),
            fill: pointColor(g, g.series[0], i),
            g,
            s: g.series[0],
            i,
          }))
        : g.series.map((s, i) => ({ name: s.name, fill: s.color, g, s, i }))
      const visible = groupEntries.filter(
        (entry) => !deleted.has(circular(g) ? entry.i : entry.s.ordinal),
      )
      // Reverse only the entries within a group. Mixed area/column
      // legends retain the area series order and the column stack order.
      const stack =
        vertical &&
        g.stacked &&
        !g.horizontal &&
        (g.type === 'bar' || (g.type === 'area' && !groups.some((other) => other.type === 'bar')))
      const cluster = pos === 'b' && g.type === 'bar' && g.horizontal && !g.stacked
      const axis = cluster ? g.category : g.axis
      if ((stack || cluster) && val(get(axis, 'scaling'), 'orientation') !== 'maxMin')
        visible.reverse()
      return visible
    })
    const rp = get(legend, 'txPr', 'p', 'pPr', 'defRPr') ?? get(legend, 'txPr', 'p', 'endParaRPr')
    const bold = ['1', 'true'].includes(attr(rp, 'b') ?? '')
    const foreground = color(get(rp, 'solidFill'), theme, ink)
    const requested = textSize(legend, textSize(space, Math.min(size, 40 / 3)))
    // Pack by measured label width, then wrap. Never truncate a final
    // incomplete row to make the legend fit an estimated column count.
    function pack(n: number) {
      const gap = n * 0.9,
        pitch = n * 1.25
      const extent = Math.max(n * 2, r - l)
      const lines: {
        span: number
        items: { entry: (typeof entries)[number]; key: number; width: number }[]
      }[] = []
      for (const entry of entries) {
        let key = 1.1 * n
        if (lineKey(entry.g)) {
          const sample = markerOnly(entry.g) ? 0.8 : 1.2
          key = n * (ctx.autoPlot && vertical ? sample : 2.15)
        }
        const width = Math.min(
          measure(entry.name, n, bold, rp) + key,
          extent * (vertical ? 0.38 : 1),
        )
        let current = lines.at(-1)
        if (!current || vertical || current.span + gap + width > extent) {
          current = { span: 0, items: [] }
          lines.push(current)
        }
        current.span += (current.items.length ? gap : 0) + width
        current.items.push({ entry, key, width })
      }
      return {
        lines,
        pitch,
        height: lines.length * pitch,
        span: lines.reduce((m, v) => Math.max(m, v.span), 0),
      }
    }
    let n = requested,
      layout = pack(n)
    const available = (b - t) * (vertical ? 1 : 0.33)
    if (layout.height > available) {
      n *= Math.max(0.75, available / layout.height)
      layout = pack(n)
    }
    const startY = vertical ? (b + t - layout.height) / 2 : pos === 't' ? t : b - layout.height
    for (const [row, items] of layout.lines.entries()) {
      const y = startY + (row + 0.5) * layout.pitch
      let x = vertical ? (pos === 'l' ? l : r - layout.span) : (w - items.span) / 2
      for (const { entry, key, width } of items.items) {
        const { s, g, i } = entry
        if (lineKey(g)) {
          if (g.type === 'radar') {
            ctx.c.beginPath()
            ctx.c.moveTo(x, y)
            ctx.c.lineTo(x + key * 0.85, y)
            radarSeriesStroke(ctx, s)
          } else if (!markerOnly(g))
            line(
              x,
              y,
              x + key * 0.85,
              y,
              s.line,
              Math.max(1.5, px(num(get(s.node, 'spPr', 'ln'), 'w', 24000))),
            )
          marker(s, undefined, x + key * 0.425, y, defaultMarker(g, i), n * 0.4)
        } else {
          ctx.c.fillStyle = entry.fill
          ctx.c.fillRect(x, y - n * 0.35, n * 0.7, n * 0.7)
        }
        label(entry.name, x + key, y, width - key, 'left', n, foreground, bold, rp)
        x += width + n * 0.9
      }
    }
    if (!flag(legend, 'overlay')) {
      if (vertical) {
        const reserve = layout.span + n * (ctx.autoPlot ? 0.85 : 0.5)
        if (pos === 'l') l += reserve
        else r -= reserve
      } else if (pos === 't') t += layout.height + n * 0.6
      else b -= layout.height + n * 0.6
    }
  }

  return { l, r, t, b }
}
