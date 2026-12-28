import { east } from '../drawing/typography.js'
import { slideColor } from '../drawing/colors.js'
import { radarSeriesStroke } from './radar.js'
import { flatCategoryPlot, wrapWords } from './wrapping.js'
import { attr, children, get, num, px, yes } from '../container/package.js'
import { accent, color } from '../drawing/style.js'
import { flag, title, val, type Group } from './model.js'
import { classicLine, lineType, pt, type ChartContext, type Bounds } from './tools.js'

// Automatic slide charts keep the outer spacing in chart points. Their
// title and legend line cells scale with the effective font.
const edge = 6 * pt
const inset = 11 * pt
const padding = 3 * pt
const legendCell = 2475 / 2048

// Keep Latin words together but allow breaks between East Asian
// graphemes. Opening and closing punctuation follows its base text.
const opening = /^[「『【〔（〈《［｛]/u
const closing = /^[、。，．！？：；）〕］｝〉》」』】々ーぁぃぅぇぉゃゅょっァィゥェォャュョッ・]/u
function wrapTitle(text: string, width: number, maxLines: number, measure: (s: string) => number) {
  if (!east.test(text)) return wrapWords(text, width, maxLines, measure)
  if (maxLines < 2 || text.length > 4096 || measure(text) <= width) return [text]
  text = text.trim()
  const ends: number[] = []
  let previous = ''
  for (const { index, segment } of new Intl.Segmenter().segment(text)) {
    if (
      index &&
      !/^\s/u.test(segment) &&
      (east.test(previous) || east.test(segment) || /\s/u.test(previous)) &&
      !opening.test(previous) &&
      !closing.test(segment)
    )
      ends.push(index)
    previous = segment
  }
  ends.push(text.length)
  const lines: string[] = []
  // A few searches over legal boundaries avoid measuring every long prefix.
  let start = 0,
    lo = 0
  while (lines.length < maxLines - 1 && lo < ends.length) {
    let hi = ends.length
    while (lo + 1 < hi) {
      const mid = Math.floor((lo + hi) / 2)
      if (measure(text.slice(start, ends[mid]).trimEnd()) <= width) lo = mid
      else hi = mid
    }
    const end = ends[lo++]
    lines.push(text.slice(start, end).trim())
    start = end
  }
  if (start < text.length) lines.push(text.slice(start).trim())
  return lines
}

export function chartBounds(ctx: ChartContext): Bounds {
  const { chart, groups, w, h } = ctx
  // An automatic category chart can keep fixed vertical margins even
  // in a short frame. Preserve the compact fallback for narrow charts.
  const scale = ctx.pieInset || ctx.xy ? 4 : 12
  const classic =
    (ctx.classic || ctx.standard || ctx.measuredLayout || ctx.xy) &&
    ctx.autoPlot &&
    inset <= w / scale &&
    inset <= h / (flatCategoryPlot(ctx) ? 4 : scale) &&
    (ctx.measuredLayout || !groups.some((g) => g.node.localName.endsWith('3DChart'))) &&
    !get(chart, 'title', 'layout', 'manualLayout') &&
    !get(chart, 'legend', 'layout', 'manualLayout')
  return arrange(ctx, classic)
}

function arrange(ctx: ChartContext, classic: boolean): Bounds {
  const { w, h, size, chart, lookup, label, theme, ink } = ctx
  const margin = classic
    ? inset
    : ctx.pieInset || (ctx.autoPlot ? Math.min(size * 0.7, w / 12, h / 12) : size)
  let t = classic
    ? inset
    : ctx.pieInset || (ctx.autoPlot ? Math.min(size * 0.875, h / 8) : size * 0.4)
  let drawTitle: (() => void) | undefined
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
    // Inherit each property separately. A run may override italic or
    // weight while retaining the paragraph's theme face and language.
    const styles = [
      get(rich, 'r', 'rPr'),
      get(rich, 'pPr', 'defRPr'),
      get(props, 'pPr', 'defRPr'),
      get(props, 'endParaRPr'),
    ]
    const rp = styles.find((n) => attr(get(n, 'latin'), 'typeface')) ?? styles.find(Boolean)
    const fallback = ctx.autoPlot ? size * 1.2 : Math.max(size, Math.min(20, size * 1.4))
    const source = (key: string) => styles.find((p) => attr(p, key) !== undefined)
    const property = (key: string) => attr(source(key), key)
    // An unstyled rich title has its own default run size, independent
    // of the chart's tick and legend size.
    const plain = classic && !ctx.worksheet && !ctx.classic && !!rich
    const family = plain && !rp ? 'Arial' : undefined
    const flat = classic && flatCategoryPlot(ctx)
    const n = Math.min(
      h / (flat ? 2 : 4),
      Math.max(5, num(source('sz'), 'sz', plain ? 1800 : fallback * 75) / 75),
    )
    const bold = yes(property('b') ?? (plain && !(ctx.measuredLayout && rp) ? '0' : '1'))
    const body = get(heading, 'tx', 'rich', 'bodyPr')
    const wrap = (attr(body, 'wrap') ?? attr(get(heading, 'txPr', 'bodyPr'), 'wrap')) !== 'none'
    const automatic = ctx.autoPlot && !source('sz') && !get(heading, 'layout', 'manualLayout')
    // Leave breathing room at each end of an automatic heading. Keep the
    // wider drawing area available for an unbreakable word or authored size.
    const width = w - 2 * margin
    // A slide title leaves a tenth of the width on each side, then
    // reserves its horizontal text padding even at an authored size.
    const fitted =
      classic && ctx.measuredLayout
        ? Math.max(n, w * 0.8 - 2 * padding)
        : automatic
          ? Math.min(width, w * 0.85)
          : width
    const titleFont = {
      eastAsian: ctx.worksheet && east.test(caption),
      family,
      italic: yes(property('i')),
      lang: property('lang'),
      altLang: property('altLang'),
    }
    const split = classic && ctx.measuredLayout ? wrapTitle : wrapWords
    const lines = split(
      caption,
      fitted,
      wrap ? Math.max(1, Math.min(3, Math.floor(h / (4 * n)))) : 1,
      (s) => ctx.measure(s, n, bold, rp, titleFont),
    )
    const foreground = color(styles.map((p) => get(p, 'solidFill')).find(Boolean), theme, ink)
    // The classic title has one padded block, irrespective of line count.
    let pitch = n * (classic && !family ? classicLine : 1.15)
    let baseline: number | undefined
    if (classic && ctx.measuredLayout && !family) {
      const { ascent, leading, externalLeading = 0 } = ctx.lineCell(n, bold, rp, titleFont)
      pitch = n * (leading + externalLeading)
      baseline = n * (ascent + externalLeading) - pitch / 2
    }
    // A shallow 2-D frame caps the title's reservation at half its height
    // while retaining the requested line cell for painting.
    const natural = pitch * lines.length + (classic ? padding : 0)
    const block = flat ? Math.min(natural, h / 2) : natural
    if (classic && !flat && !ctx.xy && edge + block + inset > (ctx.measuredLayout ? h / 2 : h / 3))
      return arrange(ctx, false)
    const space = Math.max(0, Math.min(size, (h / 3 - block) / 1.5))
    const top = classic ? edge : ctx.autoPlot ? space * 0.6 : t
    const center = top + (classic ? (pitch + padding) / 2 : n / 2)
    drawTitle = () => {
      for (const [i, text] of lines.entries())
        label(
          text,
          w / 2,
          center + i * pitch,
          width,
          'center',
          n,
          foreground,
          bold,
          rp,
          titleFont,
          baseline,
        )
    }
    if (!flag(heading, 'overlay'))
      t = ctx.autoPlot
        ? top + block + (classic ? inset : space * 0.9)
        : t + n * (1 + (lines.length - 1) * 1.15) + size * 0.85
  }

  const bounds = { l: margin, r: w - margin, t, b: h - (ctx.autoPlot ? margin : size * 0.25) }
  // Plan both elements before drawing. A crowded legend or title needs
  // the compact fitting rules for the whole chart.
  const legend = legendLayout(ctx, bounds, classic)
  if (!legend && classic) return arrange(ctx, false)
  drawTitle?.()
  legend?.draw?.()
  return { ...(legend?.bounds ?? bounds), classic }
}

const lineKey = (g: Group) =>
  lineType(g) && !(g.type === 'radar' && val(g.node, 'radarStyle') === 'filled')
const markerOnly = (g: Group) => g.type === 'scatter' && val(g.node, 'scatterStyle') === 'marker'

function legendLayout(ctx: ChartContext, bounds: Bounds, classic: boolean) {
  let { l, r, t, b } = bounds
  const {
    chart,
    groups,
    category,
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
  if (!legend || !groups.length) return { bounds }
  const deleted = new Set(
    children(legend, 'legendEntry')
      .filter((n) => flag(n, 'delete'))
      .map((n) => num(get(n, 'idx'), 'val')),
  )
  const pos = val(legend, 'legendPos') ?? 'r'
  const vertical = !['t', 'b'].includes(pos)
  const entries = groups.flatMap((g) => {
    const points = ctx.pointKeys(g)
    const groupEntries = points
      ? g.series[0].points.slice(0, 512).map((_, i) => ({
          name: category(i),
          points,
          g,
          s: g.series[0],
          i,
        }))
      : g.series.map((s, i) => ({ name: s.name, g, s, i, points }))
    const visible = groupEntries.filter((entry) => !deleted.has(points ? entry.i : entry.s.ordinal))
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
  // Slide legends inherit the theme text color unless the chart
  // or the legend specifies its own foreground.
  const automatic = classic && ctx.measuredLabels && !get(ctx.defaults, 'solidFill')
  const foreground = color(get(rp, 'solidFill'), theme, automatic ? slideColor(theme, 'tx1') : ink)
  if (classic && !entries.length) return { bounds }
  const requested = textSize(legend, classic ? size : textSize(space, Math.min(size, 40 / 3)))
  // In slide charts the square key consumes 90% of a line cell. A line
  // sample reserves 24 pt independent of the label font. Horizontal rows
  // distribute another 20% of their total measured width between entries.
  const cell =
    classic && ctx.measuredLabels ? ctx.lineCell(requested, bold, rp).leading * requested : 0
  // Scatter entries share one key width. A marker-only style still
  // reserves a line sample unless every visible series has no line.
  const scatterLine =
    cell && entries.some(({ g, s }) => g.type === 'scatter' && s.line !== 'transparent')
  const inline = !!cell && !vertical
  function pack(n: number) {
    const pitch = classic ? (cell ? cell * 0.99 : n * legendCell) + 2 * padding : n * 1.25
    const extent = inline ? w * 0.9 : Math.max(n * 2, r - l)
    const items = entries.map((entry) => {
      let key = 1.1 * n
      if (cell) {
        const sample = entry.g.type === 'scatter' ? scatterLine : lineKey(entry.g)
        key = sample ? 24 * pt : 0.9 * cell
      } else if (lineKey(entry.g)) {
        const sample = markerOnly(entry.g) ? 0.8 : 1.2
        key = n * (ctx.autoPlot && vertical ? sample : 2.15)
      }
      const width = Math.min(measure(entry.name, n, bold, rp) + key, extent * (vertical ? 0.38 : 1))
      return { entry, key, width }
    })
    // Use the natural widths on a single row. A wrapping slide legend
    // balances the rows and gives every entry the widest measured column.
    const total = inline ? items.reduce((s, v) => s + v.width, 0) : 0
    const widest = total > extent ? items.reduce((m, v) => Math.max(m, v.width), 0) : 0
    const rows = widest ? Math.ceil(items.length / Math.max(1, Math.floor(extent / widest))) : 1
    const columns = Math.ceil(items.length / rows)
    // Distribute a single row's spare width evenly before, between
    // and after the entries. The outer two gaps disappear on centering.
    const gap =
      total && !widest
        ? Math.min(total * 0.2, extent - total) / (items.length + 1)
        : cell
          ? 0
          : n * 0.9
    const lines: { span: number; items: typeof items }[] = []
    for (const item of items) {
      if (widest) item.width = widest
      let current = lines.at(-1)
      if (
        !current ||
        vertical ||
        (inline ? current.items.length >= columns : current.span + gap + item.width > extent)
      ) {
        current = { span: 0, items: [] }
        lines.push(current)
      }
      current.span += (current.items.length ? gap : 0) + item.width
      current.items.push(item)
    }
    const overlap = widest ? padding / 2 : 0
    return {
      lines,
      pitch,
      overlap,
      gap,
      height: lines.length * pitch - (rows - 1) * overlap,
      span: lines.reduce((m, v) => Math.max(m, v.span), 0),
    }
  }
  let n = requested,
    layout = pack(n)
  const available = (b - t) * (vertical ? 1 : 0.33)
  // A single measured row retains its cell when the plot gets shorter.
  const row =
    inline && flatCategoryPlot(ctx) && layout.lines.length === 1 && layout.height <= ctx.h / 2
  if (layout.height > available && !ctx.xy && !row) {
    if (classic) return
    n *= Math.max(0.75, available / layout.height)
    layout = pack(n)
  }
  // The legend's outer edge sits nearer the frame than the bare plot.
  const outset = classic ? inset - edge : 0
  const pad = classic ? padding : 0
  const startY = vertical
    ? (b + t - layout.height) / 2
    : pos === 't'
      ? t - outset
      : b + outset - layout.height
  const startX = pos === 'l' ? l - outset + pad : r + outset - pad - layout.span
  const draw = () => {
    for (const [row, items] of layout.lines.entries()) {
      const y = startY + (row + 0.5) * layout.pitch - row * layout.overlap
      let x = vertical ? startX : (w - items.span) / 2
      for (const { entry, key, width } of items.items) {
        const { s, g, i } = entry
        // Slide legends offset each symbol from the slot midpoint
        // by a quarter of the padding, toward the text in a row.
        const center = x + key / 2 + (vertical ? -padding : padding) / 4
        if (lineKey(g)) {
          const half = key * 0.425
          const cx = cell ? center : x + half
          if (g.type === 'radar') {
            ctx.c.beginPath()
            ctx.c.moveTo(cx - half, y)
            ctx.c.lineTo(cx + half, y)
            radarSeriesStroke(ctx, s)
          } else if (!markerOnly(g))
            line(
              cx - half,
              y,
              cx + half,
              y,
              g === ctx.variedLine ? ctx.lineColor(s, i) : s.line,
              Math.max(1.5, px(num(get(s.node, 'spPr', 'ln'), 'w', 24000))),
            )
          const varied = g === ctx.variedLine
          const symbol = defaultMarker(g, g.type === 'line' && !varied ? s.ordinal : i)
          marker(
            s,
            varied ? s.points[i] : undefined,
            cx,
            y,
            symbol,
            n * 0.4,
            6,
            varied ? accent(theme, i) : undefined,
          )
        } else {
          ctx.c.fillStyle = ctx.dataFill(g, s, entry.points ? i : undefined)
          const side = cell ? key / 2 : n * (classic ? 0.55 : 0.7)
          const left = cell ? center - side / 2 : x + (classic ? (n - side) / 2 : 0)
          ctx.c.fillRect(left, y - side / 2, side, side)
        }
        // In a slide's side legend the text begins one point inside
        // the key slot. Keep the swatch and reserved width fixed.
        const textX = x + key - (cell && vertical ? pt : 0)
        label(entry.name, textX, y, width - key, 'left', n, foreground, bold, rp)
        x += width + layout.gap
      }
    }
  }
  if (!flag(legend, 'overlay')) {
    // A legend replaces the chart edge as the origin of the 11 pt plot inset.
    if (vertical) {
      const reserve =
        layout.span + (classic ? 2 * pad + inset - outset : n * (ctx.autoPlot ? 0.85 : 0.5))
      if (pos === 'l') l += reserve
      else r -= reserve
    } else {
      const reserve = layout.height + (classic ? inset - outset : n * 0.6)
      if (pos === 't') t += reserve
      else b -= reserve
    }
  }
  return { bounds: { l, r, t, b }, draw }
}
