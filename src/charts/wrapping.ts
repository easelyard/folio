import { east } from '../drawing/typography.js'
import { attr, get, num, yes, type NodeRef } from '../container/package.js'
import { color } from '../drawing/style.js'
import { pt, type Bounds, type ChartContext } from './tools.js'

const labelClearance = 0.45 // em at the default label offset

// lblOffset is a percentage of the default distance. Outward tick
// marks consume their own space before the text block begins.
function labelOffset(axis: NodeRef) {
  const value = attr(get(axis, 'lblOffset'), 'val')?.replace(/%$/, '')
  const amount = Number(value)
  return Number.isFinite(amount) ? Math.max(0, Math.min(10, amount / 100)) : 1
}

function outsideTick(ctx: ChartContext, axis: NodeRef) {
  const mark = attr(get(axis, 'majorTickMark'), 'val') ?? 'out'
  return mark === 'out' || mark === 'cross' ? ctx.size * 0.22 : 0
}

export function labelGap(ctx: ChartContext, axis: NodeRef, size: number) {
  if (!ctx.autoPlot) return size * 0.35
  return size * labelClearance * labelOffset(axis) + outsideTick(ctx, axis)
}

// The font belongs to the axis. Only the spacing and the classic
// weight default depend on the chart layout.
export function tickText(ctx: ChartContext, axis: NodeRef, size: number, classic = false) {
  const props = get(axis, 'txPr')
  const rp = get(props, 'p', 'pPr', 'defRPr') ?? get(props, 'p', 'endParaRPr')
  const defaults = classic ? undefined : ctx.defaults
  const bold = yes(attr(rp, 'b') ?? attr(defaults, 'b'))
  const ink = color(get(rp, 'solidFill'), ctx.theme, ctx.ink)
  const hidden = !!get(rp, 'noFill') || (!get(rp, 'solidFill') && !!get(defaults, 'noFill'))
  return {
    rp,
    bold,
    ink,
    hidden,
    size,
    cell: size,
    measure: (s: string) => ctx.measure(s, size, bold, rp),
  }
}

// The label offset scales with the font cell, but part of the box can
// extend into the fixed outer plot margin. Only debit the remainder.
export function classicTicks(ctx: ChartContext, axis: NodeRef, size: number) {
  const text = tickText(ctx, axis, size, ctx.classic)
  const { leading, ascent } = ctx.lineCell(size, text.bold, text.rp)
  const cell = size * leading
  // The default vertical clearance is two thirds of the ascent.
  // Side labels are inset by half the full cell and clearance.
  const offset = labelOffset(axis)
  const clearance = (size * ascent * 2) / 3
  const tick = outsideTick(ctx, axis)
  // Category offsets adjust either orientation by a quarter cell per
  // hundred percent. Preserve the axis-specific default clearance.
  const category = ctx.measuredLayout && axis?.localName === 'catAx'
  const shift = ((offset - 1) * cell) / 4
  const gap = Math.max(tick, category ? clearance + shift : offset * clearance)
  const half = (cell + clearance) / 2
  const side = Math.max(tick, category ? half + shift : offset * half)
  const allowance = 4.5 * pt
  return {
    ...text,
    cell,
    pitch:
      ctx.worksheet && category ? size * ctx.lineCell(size, text.bold, text.rp, {}).leading : cell,
    // A rounded CSS font size can add a whole extra glyph at the
    // wrap threshold. Measure long Asian captions at an integral em.
    captionWidth: (textValue: string) =>
      (ctx.measure(textValue, 512, text.bold, text.rp) * size) / 512,
    asianPitch:
      ctx.worksheet && category
        ? size * ctx.lineCell(size, text.bold, text.rp, { eastAsian: true }).leading
        : cell,
    baseline: size * ascent - cell / 2,
    gap,
    side,
    depth: (height = cell) => Math.max(0, height + gap - allowance),
    sideSpace: side - allowance,
  }
}

// Chart label rotation is limited to ±90 degrees. Office can write an
// out-of-range value for automatic orientation, not a literal angle.
export function axisAngle(axis: NodeRef) {
  const angle = num(get(axis, 'txPr', 'bodyPr'), 'rot', NaN)
  return Number.isInteger(angle) && Math.abs(angle) <= 5400000
    ? (angle * Math.PI) / 10800000
    : undefined
}

// Keep the last line intact when the available line count is exhausted.
export function wrapWords(
  text: string,
  width: number,
  maxLines: number,
  measure: (s: string) => number,
) {
  if (maxLines < 2 || text.length > 4096 || measure(text) <= width) return [text]
  const words = text.trim().split(/\s+/u)
  const lines: string[] = []
  let line = ''
  for (const [i, word] of words.entries()) {
    const next = line ? line + ' ' + word : word
    if (line && measure(next) > width) {
      lines.push(line)
      if (lines.length === maxLines - 1) return [...lines, words.slice(i).join(' ')]
      line = word
    } else line = next
  }
  return [...lines, line]
}

// Keep Latin words together but allow breaks between East Asian
// graphemes. Opening and closing punctuation follows its base text.
const opening = /^[「『【〔（〈《［｛]/u
const closing = /^[、。，．！？：；）〕］｝〉》」』】々ーぁぃぅぇぉゃゅょっァィゥェォャュョッ・]/u
export function wrapCaption(
  text: string,
  width: number,
  maxLines: number,
  measure: (s: string) => number,
  breakWord = false,
) {
  const anywhere = breakWord && !/\s/u.test(text)
  if (!anywhere && !east.test(text)) return wrapWords(text, width, maxLines, measure)
  return captionLines(text, width, maxLines, measure, anywhere).map((line) => line.text)
}

// Keep the original offsets so a soft break can split a styled run,
// including repeated words and whitespace between identical spans.
export function captionLines(
  text: string,
  width: number,
  maxLines: number,
  measure: (s: string, start: number) => number,
  anywhere = false,
) {
  if (maxLines < 2 || text.length > 4096 || measure(text, 0) <= width) return [{ text, start: 0 }]
  const offset = text.length - text.trimStart().length
  text = text.trim()
  const ends: number[] = []
  let previous = ''
  for (const { index, segment } of new Intl.Segmenter().segment(text)) {
    if (
      index &&
      !/^\s/u.test(segment) &&
      (anywhere || east.test(previous) || east.test(segment) || /\s/u.test(previous)) &&
      !opening.test(previous) &&
      !closing.test(segment)
    )
      ends.push(index)
    previous = segment
  }
  ends.push(text.length)
  const lines: { text: string; start: number }[] = []
  // A few searches over legal boundaries avoid measuring every long prefix.
  let start = 0,
    lo = 0
  while (lines.length < maxLines - 1 && lo < ends.length) {
    let hi = ends.length
    while (lo + 1 < hi) {
      const mid = Math.floor((lo + hi) / 2)
      if (measure(text.slice(start, ends[mid]).trimEnd(), offset + start) <= width) lo = mid
      else hi = mid
    }
    const end = ends[lo++]
    lines.push({ text: text.slice(start, end).trimEnd(), start: offset + start })
    start = end
  }
  if (start < text.length) lines.push({ text: text.slice(start), start: offset + start })
  return lines
}

// Leave room for authored breaks. If automatic wrapping exhausts
// the available rows, end the last one at a legal grapheme break.
export function sideLines(
  text: string,
  width: number,
  height: number,
  ticks: ReturnType<typeof classicTicks>,
) {
  const asian = east.test(text)
  const measure = asian ? ticks.captionWidth : ticks.measure
  const pitch = asian ? ticks.asianPitch : ticks.pitch
  const max = Math.max(1, Math.min(64, Math.floor(height / pitch)))
  const authored = text.split(/\r\n?|\n/, max + 1)
  let extra = max - authored.length
  const lines = authored.flatMap((line) => {
    const rows = wrapCaption(line, width, extra + 1, measure, true)
    extra -= rows.length - 1
    return rows
  })
  const last = Math.min(max, lines.length) - 1
  const trim = lines.length > max || measure(lines[last]) > width
  if (trim) {
    const tail = lines[last]
    lines.length = last + 1
    const span = width - (asian ? ticks.size : measure('…'))
    lines[last] = (span > 0 ? wrapCaption(tail, span, 2, measure, true)[0] : '') + '…'
  }
  const widest = Math.max(...lines.map(measure))
  // A single clipped row can extend its ellipsis into the gap.
  if (trim && lines.length === 1) {
    const body = measure(lines[0].slice(0, -1))
    return { lines, pitch, anchor: 2 * body - widest, width: body }
  }
  const anchor = trim ? measure(lines[0]) : widest
  return { lines, pitch, anchor, width: (widest + anchor) / 2 }
}

// A projected 3-D plot reserves additional camera and depth-axis margins.
export function flatCategoryPlot(ctx: ChartContext) {
  return ctx.categoryPlot && ctx.groups[0]?.node.localName !== 'bar3DChart'
}

export function categoryInterval(axis: NodeRef, count: number) {
  const manual = Math.max(0, Math.min(count, Math.floor(num(get(axis, 'tickLblSkip'), 'val'))))
  return {
    manual,
    fit: (across: number, cell: number) =>
      manual || Math.ceil(count / Math.max(1, Math.floor(across / cell))),
  }
}

export function categoryLayout(
  ctx: ChartContext,
  axis: NodeRef,
  size: number,
  width: number,
  height: number,
  between: boolean,
  horizontal = false,
  bounds?: Bounds & { sideCaptions?: ReadonlyMap<number, ReturnType<typeof sideLines>> },
  verticalDates = false,
) {
  const { count, category, c, label } = ctx
  const classic = bounds?.classic ? classicTicks(ctx, axis, size) : undefined
  const inset = classic?.gap ?? labelGap(ctx, axis, size)
  const cell = classic?.cell ?? size
  // The normal plot margin already accommodates the default label gap.
  const extra = ctx.autoPlot ? Math.max(0, labelOffset(axis) - 1) * size * labelClearance : 0
  const { rp, bold, ink, hidden, measure } = classic ?? tickText(ctx, axis, size)
  const rotation = axisAngle(axis)
  const intervalPlan = categoryInterval(axis, count)
  const { manual } = intervalPlan
  const slots = Math.max(1, between ? count : count - 1)
  const spacing = (horizontal ? height : width) / slots
  const slot = spacing * Math.max(1, manual)
  // Dates are atomic labels. Reserve whitespace between them instead
  // of using the modest fitting allowance for ordinary category words.
  const dates = !horizontal && (axis?.localName === 'dateAx' || ctx.dateCategories)
  const gap = dates ? size * 0.5 : 0
  const textAxis = classic && ctx.categoryPlot && !horizontal && !dates
  // Even when the end categories sit directly on the plot edges, each
  // label gets one equal share of the width for the fit decision.
  const available = horizontal
    ? width
    : textAxis
      ? (width * Math.max(1, manual)) / Math.max(1, count)
      : Math.max(size, slot - (dates ? gap : size * 0.25))
  const budget = Math.max(1, Math.min(3, Math.floor((height * 0.3) / (size * 1.2))))
  const fit = textAxis ? available : available * 1.1
  const wrap = (text: string) => {
    // Keep a short final word with its predecessor. A small width
    // adjustment is preferable to isolating a number on a second line.
    if (dates || measure(text) <= fit) return [text]
    const lines = wrapWords(text, available, budget, measure)
    if (lines.length > 1 && /^\S$/u.test(lines.at(-1)!)) {
      const last = lines.pop()!
      lines[lines.length - 1] += ' ' + last
    }
    return lines
  }
  let widest = 0,
    longest = 0,
    rows = 1
  const interval = Math.max(1, manual)
  const stride = interval * Math.max(1, Math.ceil(count / (1000 * interval)))
  const lengths: number[] = []
  for (let i = 0; i < count; i += stride) {
    const text = category(i)
    const length = measure(text)
    lengths.push(length)
    longest = Math.max(longest, length)
    if (horizontal || rotation) continue
    const lines = wrap(text)
    rows = Math.max(rows, lines.length)
    for (const line of lines) widest = Math.max(widest, measure(line))
  }
  // Parallel tilted labels need only a line height of perpendicular
  // separation. Their projected width instead governs the outer margins.
  const crowded = dates ? longest + gap > slot : widest > fit
  const diagonal = (longest + cell) * Math.SQRT1_2
  const canTilt = !dates || (classic?.depth(diagonal) ?? diagonal + size * 0.5) < height - size * 2
  const autoAngle = verticalDates
    ? -Math.PI / 2
    : !horizontal && crowded && canTilt
      ? textAxis && available < cell * Math.SQRT2
        ? -Math.PI / 2
        : -Math.PI / 4
      : 0
  const angle = rotation ?? autoAngle
  const fittedWidth = dates || crowded ? widest : Math.min(widest, available)
  const sin = Math.abs(Math.sin(angle)),
    cos = Math.abs(Math.cos(angle))
  const tilted = !!angle && !horizontal && ctx.autoPlot
  // Upright text centers on its tick without a diagonal corner inset.
  const upright = textAxis && Math.abs(angle) === Math.PI / 2
  // Fit whole rows before choosing the displayed category interval.
  const across = horizontal && classic && ctx.categoryPlot && !angle ? height : upright ? width : 0
  const intervalFit = across ? intervalPlan.fit(across, cell) : 0
  if (upright && !manual && intervalFit > 1 && stride === 1)
    longest = lengths.reduce((m, length, i) => (i % intervalFit ? m : Math.max(m, length)), 0)
  const corner = tilted && !verticalDates && !upright
  const left = corner && bounds ? bounds.l : 0
  const right = corner && bounds ? bounds.r : ctx.w
  const naturalLimit = dates
    ? longest
    : horizontal
      ? ctx.categoryPlot && angle
        ? longest
        : Math.min(width, longest)
      : angle
        ? Math.min(longest, Math.max(size * 2, (height * 0.36 - size * cos) / Math.max(sin, 0.01)))
        : fittedWidth
  // Keep a long projected baseline inside the space left by the legend.
  const limit =
    tilted && cos > 0
      ? Math.min(naturalLimit, Math.max(0, right - left - cell * sin) / cos)
      : naturalLimit
  const linePitch = classic ? cell : size * 1.15
  let depth = angle ? limit * sin + cell * cos : cell + (rows - 1) * linePitch
  // A flat row reserves at most half the available height, less the
  // half-cell overhang already taken by the end labels outside the plot.
  if (textAxis && flatCategoryPlot(ctx) && !angle && rows === 1) {
    const excess = Math.max(0, cell / 2 - 6 * pt)
    depth = Math.min(cell, Math.max(0, height / 2 - excess))
  }
  // Compare perpendicular separation with a full font cell plus the
  // normal label clearance. Explicit angles keep their authored layout.
  const autoDate = dates && rotation === undefined ? classic : undefined
  const thickness = autoDate ? cell : size
  const separation = autoDate ? size * labelClearance : gap
  const clearance = thickness + separation
  // Fit tilted category labels against the authored height using their
  // full line cell even when the plot margins were set manually.
  const row = horizontal && angle && ctx.fixedCategory ? classicTicks(ctx, axis, size).cell : size
  const pitch = horizontal
    ? angle
      ? Math.min(depth, row / Math.max(0.01, cos))
      : size * 1.2
    : angle
      ? Math.min(limit * cos + thickness * sin + separation, clearance / Math.max(sin, 0.01))
      : fittedWidth + gap
  function preferVertical(diagonalWidth: number, fullWidth: number) {
    return (
      !!autoDate &&
      count > interval &&
      longest > cell &&
      diagonalWidth * interval < slots * pitch &&
      fullWidth * interval >= slots * clearance &&
      autoDate.depth(longest) < height - size * 2
    )
  }
  const skip = manual || intervalFit || Math.max(1, Math.ceil(pitch / spacing))
  // The plot reserves the full projected corner. A diagonal date aligns
  // the near end of the text with the tick, as on a numeric X axis.
  const direction = Math.sign(angle)
  const lengthAt = (i: number) =>
    Math.min(limit, i % stride ? measure(category(i)) : lengths[i / stride])
  const short = cell * sin * (classic ? 1 : 0.5)
  const diagonalDate =
    corner && ctx.categoryPlot && axis?.localName === 'dateAx' ? autoDate : undefined
  // Shift the entire row into the shared outer margin. A side legend
  // consumes only one side, so keep its extra inset intact.
  const shift = diagonalDate ? Math.min(short / 2, left, ctx.w - right) : 0
  const reach = (i: number) => lengthAt(i) * cos + cell * sin - short
  const overhang = (last: boolean) => {
    if (upright) return 0
    const ends = classic && (dates || textAxis) && !angle
    const skipped = ends && last ? (count - 1) % skip : 0
    const index = last ? count - 1 - skipped : 0
    // Only the longest visible line at that end extends beyond the tick.
    const extent =
      ends && rows > 1
        ? Math.max(...wrap(category(index)).map(measure))
        : ends
          ? lengthAt(index)
          : limit
    const offset = (dates ? skipped : 0) + (between || (ends && count === 1) ? 0.5 : 0)
    return Math.max(0, (extent * cos + cell * sin) / 2 - offset * spacing)
  }
  function draw(i: number, x: number, y: number, sign: number) {
    if (hidden) return
    const text = category(i)
    if (horizontal && !angle) {
      const caption =
        bounds?.sideCaptions?.get(i) ??
        (ctx.worksheet && classic && ctx.fixedCategory
          ? sideLines(text, width, spacing * skip, classic)
          : undefined)
      if (!caption)
        return label(text, x, y, limit, sign === 1 ? 'right' : 'left', size, ink, bold, rp)
      const { lines, pitch, anchor } = caption
      for (const [j, line] of lines.entries())
        label(
          line,
          x - (sign * anchor) / 2,
          y + (j - (lines.length - 1) / 2) * pitch,
          limit,
          'center',
          size,
          ink,
          bold,
          rp,
        )
    } else if (angle) {
      const length = tilted ? lengthAt(i) : limit
      const dx = (length * cos + cell * sin) / 2
      const dy = (length * sin + cell * cos) / 2
      const center = horizontal ? x - sign * dx : corner ? x + direction * sign * (dx - short) : x
      c.save()
      c.translate(
        Math.max(left + dx, Math.min(right - dx, center)) + direction * sign * shift,
        Math.max(dy, Math.min(ctx.h - dy, horizontal ? y : y + sign * (inset + dy))),
      )
      c.rotate(angle)
      label(text, 0, 0, limit, 'center', size, ink, bold, rp, undefined, diagonalDate?.baseline)
      c.restore()
    } else {
      for (const [j, line] of wrap(text).entries())
        label(
          line,
          x,
          y + sign * (inset + cell / 2 + j * linePitch),
          dates ? measure(line) : Math.min(spacing * skip, limit),
          'center',
          size,
          ink,
          bold,
          rp,
        )
    }
  }
  return {
    draw,
    skip,
    overhang,
    tilt: tilted && !upright ? { direction, reach, short, preferVertical } : undefined,
    depth: classic?.depth(depth) ?? depth + size * 0.5 + extra,
  }
}
