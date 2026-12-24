import { attr, get, num, yes, type NodeRef } from '../container/package.js'
import { color } from '../drawing/style.js'
import type { ChartContext } from './tools.js'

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
) {
  const { count, category, c, label } = ctx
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
  for (let i = 0; i < count; i += stride) {
    const text = category(i)
    longest = Math.max(longest, measure(text))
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
  const limit = dates
    ? longest
    : horizontal
      ? Math.min(width, longest)
      : angle
        ? Math.min(longest, Math.max(size * 2, (height * 0.36 - size * cos) / Math.max(sin, 0.01)))
        : fittedWidth
  const depth = angle ? limit * sin + size * cos : size * (1 + (rows - 1) * 1.15)
  const pitch = horizontal
    ? angle
      ? Math.min(depth, size / Math.max(0.01, cos))
      : size * 1.2
    : angle
      ? Math.min(limit * cos + size * sin + gap, (size + gap) / Math.max(sin, 0.01))
      : fittedWidth + gap
  const skip = manual > 0 ? manual : Math.max(1, Math.ceil(pitch / spacing))
  const overhang = Math.max(0, (limit * cos + size * sin - (between ? spacing : 0)) / 2)
  function draw(i: number, x: number, y: number, sign: number) {
    const text = category(i)
    if (horizontal && !angle) {
      label(text, x, y, limit, sign === 1 ? 'right' : 'left', size, ink, bold, rp)
    } else if (angle) {
      // Use one common centerline so shorter tilted labels cannot
      // intersect their neighbours when the category widths differ.
      const dx = (limit * cos + size * sin) / 2
      const dy = depth / 2
      c.save()
      c.translate(
        Math.max(dx, Math.min(ctx.w - dx, horizontal ? x - sign * dx : x)),
        Math.max(dy, Math.min(ctx.h - dy, horizontal ? y : y + sign * (size * 0.35 + dy))),
      )
      c.rotate(angle)
      label(text, 0, 0, limit, 'center', size, ink, bold, rp)
      c.restore()
    } else {
      for (const [j, line] of wrap(text).entries())
        label(
          line,
          x,
          y + sign * size * (0.85 + j * 1.15),
          dates ? measure(line) : Math.min(spacing * skip, limit),
          'center',
          size,
          ink,
          bold,
          rp,
        )
    }
  }
  return { draw, skip, overhang, depth: depth + size * 0.5 }
}
