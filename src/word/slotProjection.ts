import { wordSymbolCandidate } from '../fonts/wordSymbols.js'
import { ascent, cellHeight } from './characters.js'
import { fontParts } from './fontSlots.js'
import type { Item, Line } from './model.js'
import type { paragraphStyle } from './paragraphStyle.js'
import type { Inline } from './runs.js'
import type { Font } from './styles.js'
import { east, type WordMeasure } from './typography.js'
import type { lineBuilder } from './wrapping.js'

const lookahead = 12

// Estimate a third scan only when the first scan still reaches line
// three, allowing a trailing space. Inspect the two completed lines once.
function thirdBoundary(
  text: string,
  lines: Line[],
  limit: number,
  edge: number,
  start: number,
  earlyRestart: boolean,
) {
  if (lines.length < 2) return
  let count = 0
  for (let i = 0; i < 2; i++) {
    for (const item of lines[i].items) {
      if (item.kind !== 'text') return
      count += item.text.length
    }
  }
  if (count > limit + 1) return

  // Scan past a space and an isolated letter bordering a buffer.
  const space = (index: number) => text[index] === ' '
  const single = (i: number) => Number((space(i - 1) && space(i + 1)) || (space(i) && space(i + 2)))
  const first = single(limit)
  const origin = start + Number(space(limit)) + first

  // An overlap extending into the fixed lookahead adds one position.
  // Carry that adjustment from the earlier scan if both restarted.
  edge += Number(earlyRestart && start < limit) + first
  const second = single(edge)
  const offset = Number(space(edge) || space(edge - 1)) + second
  const overlap = edge + Number(space(edge)) + second - origin
  return origin + limit + offset + Number(overlap > limit - lookahead)
}

// Modern Word can break a carried substitution at an intermediate
// buffer boundary, then restore the complete cluster for painting.
// Estimate the early buffers of plain fixed-pitch body text only.
export function projectSymbols(
  { latin, slot, text: content }: Extract<Inline, { kind: 'content' }>,
  { left, first, bidi, label, metrics }: ReturnType<typeof paragraphStyle>,
  { cursor, lines }: ReturnType<typeof lineBuilder>,
  measure: WordMeasure['measure'],
) {
  if (
    !slot ||
    latin.identity.family !== 'Lucida Sans Typewriter' ||
    latin.identity.alias ||
    latin.identity.embedded ||
    latin.shift ||
    latin.spacing ||
    latin.caps ||
    latin.border ||
    latin.widthScale !== 1 ||
    latin.kerning !== 'none'
  )
    return
  const { end, align, rule, spacing } = metrics
  if (
    lines.length ||
    cursor.items.length ||
    first ||
    label ||
    bidi ||
    align !== 'left' ||
    rule !== 'auto' ||
    (spacing && spacing !== '240') ||
    content.length <= lookahead ||
    !wordSymbolCandidate(content) ||
    east.test(content) ||
    /[\p{Mark}\u{10000}-\u{10ffff}]/u.test(content)
  )
    return

  // Observed lookahead is one sixteenth of the available cells plus
  // twelve characters. Compute this at the run size before rounding.
  const width = end - left
  const limit = Math.floor((17 * width) / (16 * measure('0', latin))) + lookahead
  if (!(limit > 0 && limit < content.length)) return
  let restart = 0
  let stop = false
  let resume = limit
  let earlyRestart = false
  return (index: number, text: string, font: Font) => {
    if (!font.wordSymbol || text.length > 128 || (stop && index > limit)) return
    const length = measure(text, font)
    if (!(length > 0 && length <= width)) return
    // A substitute on a continuation may start the next buffer. Count
    // intervening font boundaries. A line made entirely of substitutes
    // leaves the next starting position ambiguous.
    if (index < limit && !stop) {
      const wraps = length + cursor.x > end + 0.01
      if (!restart && (lines.length || wraps)) {
        restart = index + Number(content[limit] === ' ' || content[limit - 1] === ' ')
        earlyRestart = index + 1 < lookahead
      } else if (
        restart &&
        wraps &&
        cursor.items.every(
          (item) => item.kind === 'text' && (item.text === ' ' || !!item.font.wordSymbol),
        )
      )
        stop = true
      else if (restart) restart++
      if (lines.length + Number(wraps) >= 2) resume = Math.min(resume, index)
    }
    // The scan can include a leading space and an isolated letter.
    const slack = content[index - 2] !== ' ' && content[index - 3] === ' ' ? 3 : 1
    let edge =
      index <= limit + slack ? limit : limit + (restart || limit + Number(content[limit] === ' '))
    // Only the first substitute past the initial scan has a known origin.
    if (index >= limit && resume) {
      if (index > edge + slack)
        edge = thirdBoundary(content, lines, limit, edge, resume, earlyRestart) ?? edge
      resume = 0
    }
    const split = Math.max(1, edge - index)
    if (index > edge + slack || split >= text.length) return

    const suffix = text.slice(split)
    const next = slot(suffix)
    if (!next.wordSymbol || next.identity.name === font.identity.name) return
    let delta = -measure(suffix, font)
    for (const part of fontParts(suffix, slot)) delta += measure(part.text, part.font)
    if (!(length + delta > 0 && length + delta <= width)) return
    const extra = cellHeight(next) - ascent(next) - cellHeight(font) + ascent(font)
    return { delta, descent: Math.max(0, extra) }
  }
}

// Restoring a carried fallback face can make a measured line too wide.
// First tighten its interior spaces by up to one quarter, then distribute
// any excess as tracking. A trailing space keeps its original advance.
export function fitSubstitutes(items: Item[], excess: number) {
  let count = items.length
  while (count) {
    const last = items[count - 1]
    if (last.kind !== 'text' || last.text !== ' ') break
    excess -= last.width
    count--
  }
  if (excess <= 0 || !count) return 0
  let space = 0,
    letters = 0
  for (let i = 0; i < count; i++) {
    const item = items[i]
    if (item.kind !== 'text') return 0
    if (item.text === ' ') space += item.width / 4
    letters += item.text.length
  }
  const fraction = space ? Math.min(1, excess / space) : 0
  const tracking = Math.max(0, excess - space) / letters
  let shift = 0
  for (const [i, item] of items.entries()) {
    item.x -= shift
    if (i >= count || item.kind !== 'text') continue
    const spacing = (item.text === ' ' ? (fraction * item.width) / 4 : 0) + tracking
    if (!spacing) continue
    const original = item.font
    item.font = { ...original, spacing: -spacing }
    // Keep a trailing word space in the same selectable run, with
    // its original advance. Only the interior glyphs are tightened.
    if (i + 1 === count && count + 1 === items.length) {
      const tail = items[count]
      if (tail.kind === 'text' && tail.font === original) tail.font = item.font
    }
    item.width -= spacing * item.text.length
    shift += spacing * item.text.length
  }
  return shift
}
