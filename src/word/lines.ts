import { bidiScript, positionBidi } from './bidi.js'
import {
  ascent,
  cellHeight,
  characterBorders,
  dotsPerPixel,
  runCell,
  type TextItem,
} from './characters.js'
import { gbCell } from './fontSlots.js'
import { punctuationMark } from './japanese.js'
import { positionLine } from './justification.js'
import { measureLine, type LineMetrics } from './lineMetrics.js'
import type { CaseSpan, Item, Line } from './model.js'
import type { Font } from './styles.js'
import {
  advanceDots,
  leaderUnitsPerPixel,
  positionDots,
  wordUnits,
  type WordMeasure,
} from './typography.js'
import { columnCell } from './vertical.js'
import { plainText } from './wordBreaks.js'

// Word shares a rule over changes of size and over inline pictures. Raised
// runs use the least raised baseline. Each lowered baseline starts a new rule.
function mixedUnderlines(items: Item[], end: number, baseline: number) {
  const kind = (font: Font) => (font.underline === 'words' ? 'single' : font.underline)
  const snap = (x: number) => Math.round(x * dotsPerPixel) / dotsPerPixel
  const wordGap = (item: Item, space: RegExp) =>
    item.kind === 'text' && item.font.underline === 'words' && space.test(item.text)
  const fonts = items.map((item) => {
    if (item.width <= 0) return
    if (item.kind === 'image') return item.picture?.underline?.font
    if (plainText(item, true) && !item.field && !item.leader) return item.font
  })
  const suppressed = [] as const
  for (let i = 0; i < items.length; ) {
    const start = i,
      first = fonts[i++]
    if (!first?.underlineScope || !first.underline) continue
    let mixed = false
    while (i < items.length) {
      const next = fonts[i],
        prev = items[i - 1]
      if (
        !next ||
        next.underlineScope !== first.underlineScope ||
        kind(next) !== kind(first) ||
        wordGap(prev, /\s$/u) ||
        wordGap(items[i], /^\s/u) ||
        wordUnits(items[i].x - prev.x - prev.width) < 0
      )
        break
      mixed ||=
        items[i].kind !== items[start].kind ||
        next.size !== first.size ||
        next.shift !== first.shift
      i++
    }
    if (!mixed) continue
    for (let j = start; j < i; ) {
      const begin = j,
        lowered = Math.min(0, fonts[j]!.shift)
      let shift = Infinity,
        advance = 0,
        top = 0,
        weight = 0
      // Average the contributing cells' offsets and stroke weights by
      // advance, rounding each metric and then the result in printer dots.
      while (j < i && Math.min(0, fonts[j]!.shift) === lowered) {
        const font = fonts[j]!,
          width = items[j++].width
        if (font.shift > shift) continue
        if (font.shift < shift) {
          advance = top = weight = 0
          shift = font.shift
        }
        advance += width
        top += width * snap((cellHeight(font) - ascent(font)) / 2)
        weight += width * snap(font.size * 0.05)
      }
      const y = baseline - shift + snap(top / advance)
      const pen = Math.max(1 / dotsPerPixel, snap(weight / advance))
      let x = items[begin].x
      for (let n = begin; n < j; n++) {
        const item = items[n],
          font = fonts[n]!
        item.underlineRule = { top: y - item.y, weight: pen }
        // Words keep their own measured spans. Color changes split ink
        // without changing the shared geometry.
        const next = n + 1 < i ? fonts[n + 1] : undefined
        if (font.underline !== 'words') {
          const same =
            next &&
            next.underline === font.underline &&
            (next.underlineColor ?? next.ink) === (font.underlineColor ?? font.ink)
          if (same && n + 1 < j) {
            item.underlineSpans = suppressed
            continue
          }
          const right = Math.min(end, same ? items[n + 1].x : item.x + item.width)
          item.underlineSpans = right > x ? [[x - item.x, right - x]] : suppressed
        }
        if (n + 1 < j) x = items[n + 1].x
      }
    }
  }
}

// Use final positions inside a single line fragment. Automatic script
// spacing and justification advance the next cell without widening
// the text or its selection. Paint one rule after its last run.
function underlineRuns(items: Item[], end: number) {
  const suppressed = [] as const
  const eligible = (item: Item): item is TextItem =>
    plainText(item) &&
    !item.underlineRule &&
    item.font.underline !== 'words' &&
    !!item.font.underlineScope &&
    !bidiScript.test(item.text) &&
    item.text !== '\t' &&
    !item.field &&
    item.width > 0
  for (let i = 0; i < items.length; ) {
    const start = i
    const first = items[i++]
    if (!eligible(first)) continue
    const font = first.font
    let last = first,
      spaced = false
    while (i < items.length) {
      const next = items[i]
      if (!eligible(next) || next.y !== first.y || next.height !== first.height) break
      const gap = wordUnits(next.x - last.x - last.width)
      if (gap < 0) break
      const run = next.font
      if (
        run.underlineScope !== font.underlineScope ||
        run.underline !== font.underline ||
        run.underlineColor !== font.underlineColor ||
        run.ink !== font.ink ||
        run.background !== font.background ||
        run.strike !== font.strike ||
        run.caps !== font.caps ||
        run.size !== font.size ||
        run.identity.bold !== font.identity.bold ||
        run.identity.italic !== font.identity.italic
      )
        break
      spaced ||= gap > 0
      last = next
      i++
    }
    // A new stroke resets the dash or wave phase even between touching runs.
    const join = last !== first && (spaced || /dash|dotted|wav/i.test(font.underline ?? ''))
    const clipped = last.x + last.width > end
    if (!join && !clipped) continue
    for (let j = start; j < i - 1; j++) {
      const part = items[j]
      if (part.kind === 'text') part.underlineSpans = suppressed
    }
    const width = clipped ? end - first.x : last.x - first.x + last.width
    last.underlineSpans = width > 0 ? [[first.x - last.x, width]] : suppressed
  }
}

// Grid pitch is an advance (§17.6.5). Only unused space below the
// final visible text cell may extend past the body boundary.
export function gridTail(line: Line, marker?: Font) {
  let bottom = 0
  let visible = false
  for (const item of line.items) {
    if (
      item.kind !== 'text' ||
      item.note ||
      item.field ||
      (item.fitted && !item.ruby) ||
      item.font.vertical ||
      item.font.border ||
      item.text === '\t'
    )
      return 0
    // A list marker shares the baseline but its descent does not
    // determine the occupied space below the body text.
    if (item === line.items[0] && item.font === marker && !marker.shift) continue
    if (item.text.trim()) visible = true
    const cell = runCell(item)
    bottom = Math.max(bottom, item.y + item.height, cell.y + cell.height)
  }
  return visible ? Math.max(0, line.height - bottom) : 0
}

// Keep selections in CSS pixels. Before coalescing runs, round the indent
// and each span of up to 1,024 printer dots independently. A right tab
// subtracts the rounded field width from the rounded stop.
function leaderPositions(items: Item[]) {
  let origin = items[0].x
  let dots = positionDots(origin)
  for (const item of items) {
    if (item.kind === 'text' && item.text === '\t') {
      const field = item.leaderField ?? 0
      const end = positionDots(item.x + item.width + field) - positionDots(field)
      if (item.leader)
        item.leaderPrint = { x: item.x, start: dots + advanceDots(item.x - origin), end }
      origin = item.x + item.width
      dots = end
    } else if ((item.x + item.width - origin) * leaderUnitsPerPixel > 1024) {
      dots += advanceDots(item.x - origin)
      origin = item.x
    }
  }
}

export function finishLine(
  input: Item[],
  x: number,
  last: boolean,
  breakHint: boolean,
  metrics: LineMetrics,
  marker?: Font,
  alignedTab = false,
  breakFont?: Font,
  measurement?: WordMeasure,
  distribute = false,
  rtlWidth?: number,
): Line & { baseline: number } {
  const box = measureLine(input, metrics, last, marker, breakFont)
  const { height, baseline, underlined, decorated } = box
  const { items, visible, japanese } = positionLine(
    input,
    x,
    last,
    metrics,
    box,
    alignedTab,
    distribute,
    marker,
    measurement,
  )
  // A soft wrap leaves separator spaces selectable but outside the rule.
  // Capture the preceding edge before compaction absorbs their advances.
  let underlineEnd = Infinity
  if (underlined && !metrics.vertical && !last) {
    for (let i = items.length - 1; i >= visible; i--) {
      const item = items[i]
      if (!plainText(item) || item.field || item.text !== ' ') break
      const prior = items[i - 1]
      underlineEnd = prior ? prior.x + prior.width : item.x
    }
  }
  const bidi =
    !metrics.vertical &&
    (rtlWidth !== undefined ||
      items.some((item) => item.kind === 'text' && (item.font.rtl || bidiScript.test(item.text))))
  if (bidi) positionBidi(items, visible, rtlWidth, marker, measurement)
  else if (!metrics.vertical && box.start) leaderPositions(items)
  // Coalesce contiguous fragments with identical typography. Preserve real
  // spaces; gaps introduced by justification or tabs remain positional.
  const compact: Item[] = []
  let previousAdjusted = false
  let spans: CaseSpan[] | undefined
  const punctuation = (ch: string) => ch > '~' && /[\p{P}\u3000]/u.test(ch)
  for (const item of items) {
    // Only a cell whose advance actually changed needs to stay separate.
    // Discard temporary spacing budgets before retaining the painted line.
    const adjusted =
      item.kind === 'text' && item.naturalWidth !== undefined && item.naturalWidth !== item.width
    if (item.kind === 'text' && (item.font.japanese || japanese)) {
      item.autoGap = undefined
      if (!adjusted) item.naturalWidth = undefined
      item.shrink = undefined
      item.spaceStretch = undefined
    }
    const prev = compact.at(-1)
    if (
      item.kind === 'text' &&
      prev?.kind === 'text' &&
      item.font === prev.font &&
      item.rtl === prev.rtl &&
      !item.joinedText &&
      !prev.joinedText &&
      !(metrics.vertical && (columnCell.test(item.text) || columnCell.test(prev.text))) &&
      !item.font.vertical &&
      !adjusted &&
      !previousAdjusted &&
      !item.shrink &&
      !prev.shrink &&
      !item.fitted &&
      !prev.fitted &&
      !item.note &&
      !prev.note &&
      !item.field &&
      !prev.field &&
      item.text !== '\t' &&
      prev.text !== '\t' &&
      ((item.rtl !== true && Math.abs(prev.x + prev.width - item.x) < 0.001) ||
        (bidi && item.rtl !== false && Math.abs(item.x + item.width - prev.x) < 0.001))
    ) {
      // Fallback punctuation may be proportional or acquire contextual
      // half-width forms. Preserve measured origins inside the selection.
      const { font, text } = item
      const start = prev.text.length
      const left = prev.text[start - 1],
        right = text[0]
      // Fixed Japanese substitutes also shorten the bearing of an
      // opening mark after an ideographic space. Preserve adjacent
      // punctuation cuts when retaining the measured origins.
      const japanesePair =
        font.japanese &&
        font.fixedJapanese &&
        (left === '\u3000'
          ? /\p{Ps}/u.test(right)
          : punctuationMark(left) && (right === '\u3000' || punctuationMark(right)))
      if (
        !font.caps &&
        // A quoted alphabetic run also needs an origin between two
        // full cells. Its fallback ink can have proportional letters.
        (japanesePair ||
          (font.chinese && (punctuation(left) || punctuation(right) || gbCell(right, font))) ||
          (font.japanese && (gbCell(left, font) || gbCell(right, font)))) &&
        measurement?.cellProfile(font)?.substitute
      ) {
        spans ??= [{ start: 0, end: start, x: 0, font }]
        spans.push({ start, end: start + text.length, x: prev.width, font })
        prev.caseSpans = spans
      } else if (spans) spans[spans.length - 1].end += text.length
      if (bidi) prev.x = Math.min(prev.x, item.x)
      prev.text += item.text
      prev.width += item.width
    } else {
      spans = undefined
      compact.push(item)
    }
    previousAdjusted = adjusted
  }

  if (underlined && !metrics.vertical && (compact.length > 1 || underlineEnd < Infinity)) {
    if (!bidi) mixedUnderlines(compact, underlineEnd, baseline)
    underlineRuns(compact, underlineEnd)
  }
  if (decorated) characterBorders(compact)
  return { items: compact, height, breakHint, baseline }
}
