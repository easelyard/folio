import { wordSymbolCandidate } from '../fonts/wordSymbols.js'
import { ascent, cellHeight } from './characters.js'
import { fontParts } from './fontSlots.js'
import type { Item } from './model.js'
import type { paragraphStyle } from './paragraphStyle.js'
import type { Inline } from './runs.js'
import type { Font } from './styles.js'
import { east, type WordMeasure } from './typography.js'
import type { lineBuilder } from './wrapping.js'

const lookahead = 12

function isolatedLetters(text: string, index: number, step: 2 | -2) {
  let count = 0
  while (text[index - 1] === ' ' && text[index + 1] === ' ' && /[a-z]/i.test(text[index])) {
    count++
    index += step
  }
  return count
}

// Modern Word can break a carried substitution at an intermediate
// buffer boundary, then restore the complete cluster for painting.
// Estimate these boundaries for plain fixed-pitch body text only.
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
  const span = (17 * width) / (16 * measure('0', latin)) + lookahead
  const limit = Math.floor(span)
  if (!(limit > 0 && limit < content.length)) return
  const space = (index: number) => Number(content[index] === ' ')
  const singles = (i: number) => isolatedLetters(content, i + space(i), 2)
  const substitutions: { index: number; end: number }[] = []
  const scans = [limit]
  let edge = limit,
    start = 0,
    line = 0
  return (index: number, text: string, font: Font) => {
    if (!scans.length || !font.wordSymbol || text.length > 128) return
    const length = measure(text, font)
    if (!(length > 0 && length <= width)) return
    const slack = 1 + 2 * isolatedLetters(content, index - 2, -2)
    // Each completed line can start one more scan at the first
    // unconsumed boundary. It may be a previous buffer edge or
    // a change of substitute face inside that buffer.
    while (index > edge + slack && line < lines.length) {
      for (const item of lines[line++].items) {
        if (item.kind !== 'text') return
        start += item.text.length
      }
      while (scans.length && start > scans[0] + 1 + 2 * singles(scans[0])) scans.shift()
      let consumed = 0
      while (substitutions[consumed]?.index < start) consumed++
      if (consumed) substitutions.splice(0, consumed)
      if (!scans.length) return
      const boundary = scans[0]
      const letters = singles(boundary)
      const first = substitutions[0]?.index
      const symbol = first < boundary
      let origin = (symbol ? first : boundary) + space(boundary)
      if (line === 1) {
        // A substitute interrupts the first scan. Count intervening
        // face changes and retain a position inside the lookahead.
        // The saved start and the current exclusive end differ by one.
        edge = origin + limit
        if (symbol) {
          edge += space(boundary - 1)
          for (let i = 1; i < substitutions.length && substitutions[i].index < boundary; i++) edge++
        }
        // An uninterrupted scan retains the trailing word separator.
        scans.push(edge + letters + (symbol ? Number(first < lookahead) : space(edge - 1)))
        if (symbol && first + 1 < lookahead) edge++
        if (index > edge + slack) edge += letters
        continue
      }
      if (boundary === scans.at(-1) && !symbol) edge = origin + limit
      else {
        origin += letters
        if (symbol) origin = Math.max(origin, edge - limit)
        // At a separator after a full scan the carry threshold is the
        // fraction used for lookahead, including a continued word.
        const carry =
          edge === origin + limit &&
          space(edge) &&
          span - limit >= lookahead / (limit + 1 - space(boundary - 1))
        const second = carry ? 1 : singles(edge)
        const next =
          letters && start > origin
            ? start + 1 - space(boundary)
            : origin + (space(edge) || space(edge - 1)) + second
        const overlap = edge + space(edge) + second - origin
        const previous = edge
        edge = next + limit + Number(overlap > limit - lookahead)
        // Count only complete intervening substitutions in the overlap.
        for (
          let i = Number(symbol);
          i < substitutions.length && substitutions[i].end <= previous;
          i++
        )
          if (substitutions[i].index >= origin) edge++
      }
      scans.push(edge)
    }
    substitutions.push({ index, end: index + text.length })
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
