import { attr, get, num, yes, type NodeRef } from '../container/package.js'
import { color } from '../drawing/style.js'
import type { Bounds, ChartContext } from './tools.js'

// lblOffset is a percentage of the default distance. Outward tick
// marks consume their own space before the text block begins.
function labelOffset(axis: NodeRef) {
  const value = attr(get(axis, 'lblOffset'), 'val')?.replace(/%$/, '')
  const amount = Number(value)
  return Number.isFinite(amount) ? Math.max(0, Math.min(10, amount / 100)) : 1
}

export function labelGap(ctx: ChartContext, axis: NodeRef, size: number) {
  if (!ctx.autoPlot) return size * 0.35
  const mark = attr(get(axis, 'majorTickMark'), 'val') ?? 'out'
  const tick = mark === 'out' || mark === 'cross' ? ctx.size * 0.22 : 0
  return size * 0.45 * labelOffset(axis) + tick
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

export function categoryLayout(
  ctx: ChartContext,
  axis: NodeRef,
  size: number,
  width: number,
  height: number,
  between: boolean,
  horizontal = false,
  bounds?: Bounds,
) {
  const { count, category, c, label } = ctx
  const inset = labelGap(ctx, axis, size)
  // The normal plot margin already accommodates the default label gap.
  const extra = ctx.autoPlot ? Math.max(0, labelOffset(axis) - 1) * size * 0.45 : 0
  const props = get(axis, 'txPr')
  const rp = get(props, 'p', 'pPr', 'defRPr') ?? get(props, 'p', 'endParaRPr')
  const bold = yes(attr(rp, 'b'))
  const ink = color(get(rp, 'solidFill'), ctx.theme, ctx.ink)
  const measure = (text: string) => ctx.measure(text, size, bold, rp)
  const rotation = axisAngle(axis)
  const manual = Math.max(0, Math.min(count, Math.floor(num(get(axis, 'tickLblSkip'), 'val'))))
  const spacing = (horizontal ? height : width) / Math.max(1, between ? count : count - 1)
  const slot = spacing * Math.max(1, manual)
  // Dates are atomic labels. Reserve whitespace between them instead
  // of using the modest fitting allowance for ordinary category words.
  const dates = !horizontal && (axis?.localName === 'dateAx' || ctx.dateCategories)
  const gap = dates ? size * 0.5 : 0
  const available = horizontal ? width : Math.max(size, slot - (dates ? gap : size * 0.25))
  const budget = Math.max(1, Math.min(3, Math.floor((height * 0.3) / (size * 1.2))))
  const wrap = (text: string) => {
    // Keep a short final word with its predecessor. A small width
    // adjustment is preferable to isolating a number on a second line.
    if (dates || measure(text) <= available * 1.1) return [text]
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
  const crowded = dates ? longest + gap > slot : widest > available * 1.1
  const canTilt = !dates || (longest + size) * Math.SQRT1_2 + size * 0.5 < height - size * 2
  const angle = rotation ?? (!horizontal && crowded && canTilt ? -Math.PI / 4 : 0)
  const fittedWidth = dates || crowded ? widest : Math.min(widest, available)
  const sin = Math.abs(Math.sin(angle)),
    cos = Math.abs(Math.cos(angle))
  const tilted = !!angle && !horizontal && ctx.autoPlot
  const left = tilted && bounds ? bounds.l : 0
  const right = tilted && bounds ? bounds.r : ctx.w
  const naturalLimit = dates
    ? longest
    : horizontal
      ? Math.min(width, longest)
      : angle
        ? Math.min(longest, Math.max(size * 2, (height * 0.36 - size * cos) / Math.max(sin, 0.01)))
        : fittedWidth
  // Keep a long projected baseline inside the space left by the legend.
  const limit =
    tilted && cos > 0
      ? Math.min(naturalLimit, Math.max(0, right - left - size * sin) / cos)
      : naturalLimit
  const depth = angle ? limit * sin + size * cos : size * (1 + (rows - 1) * 1.15)
  const pitch = horizontal
    ? angle
      ? Math.min(depth, size / Math.max(0.01, cos))
      : size * 1.2
    : angle
      ? Math.min(limit * cos + size * sin + gap, (size + gap) / Math.max(sin, 0.01))
      : fittedWidth + gap
  const skip = manual > 0 ? manual : Math.max(1, Math.ceil(pitch / spacing))
  // The endpoint nearest the axis sits over the tick. Its half-height
  // projects to both sides, but the baseline extends only to one side.
  const direction = Math.sign(angle)
  const lengthAt = (i: number) =>
    Math.min(limit, i % stride ? measure(category(i)) : lengths[i / stride])
  const reach = (i: number) => lengthAt(i) * cos
  const overhang = Math.max(0, (limit * cos + size * sin - (between ? spacing : 0)) / 2)
  function draw(i: number, x: number, y: number, sign: number) {
    const text = category(i)
    if (horizontal && !angle) {
      label(text, x, y, limit, sign === 1 ? 'right' : 'left', size, ink, bold, rp)
    } else if (angle) {
      const length = tilted ? lengthAt(i) : limit
      const dx = (length * cos + size * sin) / 2
      const dy = (length * sin + size * cos) / 2
      const center = horizontal
        ? x - sign * dx
        : tilted
          ? x + (direction * sign * length * cos) / 2
          : x
      c.save()
      c.translate(
        Math.max(left + dx, Math.min(right - dx, center)),
        Math.max(dy, Math.min(ctx.h - dy, horizontal ? y : y + sign * (inset + dy))),
      )
      c.rotate(angle)
      label(text, 0, 0, limit, 'center', size, ink, bold, rp)
      c.restore()
    } else {
      for (const [j, line] of wrap(text).entries())
        label(
          line,
          x,
          y + sign * (inset + size * (0.5 + j * 1.15)),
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
    tilt: tilted ? { direction, reach, half: (size * sin) / 2 } : undefined,
    depth: depth + size * 0.5 + extra,
  }
}
