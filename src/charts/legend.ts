import { wrapWords } from './wrapping.js'
import { attr, children, get, num, px } from '../container/package.js'
import { color } from '../drawing/style.js'
import { flag, title, val } from './model.js'
import { circular, lineType, type ChartContext, type Bounds } from './tools.js'

export function chartBounds(ctx: ChartContext): Bounds {
  const { w, h, size, chart, lookup, textSize, label, theme, ink } = ctx
  let l = size,
    r = w - size,
    t = size * 0.4,
    b = h - size * 0.25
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
    const rp = get(rich, 'r', 'rPr') ?? get(rich, 'pPr', 'defRPr')
    const n = Math.min(
      h / 4,
      num(rp, 'sz', textSize(heading, Math.max(size, Math.min(20, size * 1.4))) * 75) / 75,
    )
    const bold = attr(rp, 'b') !== '0'
    const width = w - size * 2
    const lines = wrapWords(
      caption,
      width,
      Math.max(1, Math.min(3, Math.floor(h / (4 * n)))),
      (s) => ctx.measure(s, n, bold, rp),
    )
    const foreground = color(get(rp, 'solidFill'), theme, ink)
    for (const [i, text] of lines.entries())
      label(text, w / 2, t + n * (0.5 + i * 1.15), width, 'center', n, foreground, bold, rp)
    if (!flag(heading, 'overlay')) t += n * (1 + (lines.length - 1) * 1.15) + size * 0.85
  }

  return legendBounds(ctx, { l, r, t, b })
}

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
      // Side legends follow the visible stack, without changing series
      // indices, explicit legend deletions or the order of chart groups.
      if (
        vertical &&
        g.type === 'bar' &&
        g.stacked &&
        !g.horizontal &&
        val(get(g.axis, 'scaling'), 'orientation') !== 'maxMin'
      )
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
        const key = n * (lineType(entry.g) ? 2.15 : 1.1)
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
        if (lineType(g)) {
          if (g.type !== 'scatter' || val(g.node, 'scatterStyle') !== 'marker')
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
        if (pos === 'l') l += layout.span + n * 0.5
        else r -= layout.span + n * 0.5
      } else if (pos === 't') t += layout.height + n * 0.6
      else b -= layout.height + n * 0.6
    }
  }

  return { l, r, t, b }
}
