import type { TextItem } from './characters.js'
import type { Item } from './model.js'
import type { Font } from './styles.js'
import type { WordMeasure } from './typography.js'
import { bidiWord, plainText } from './wordBreaks.js'

export const bidiScript =
  /[\p{Bidi_Control}\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefe\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u

// Core Arabic joining types. A right-joining letter such as alef can
// connect to its predecessor but cannot join the letter after it.
function arabicJoin(left: string, right: string) {
  return (
    /^[\u0622-\u063a\u0640-\u064a]/u.test(right) &&
    /[\u0626\u0628\u062a-\u062e\u0633-\u063a\u0640-\u0647\u0649\u064a]\p{M}*$/u.test(left)
  )
}

// Keep the contextual forms across formatting changes without adding
// either joiner to the document text or to selection offsets.
export function joinRuns(
  previous: TextItem,
  text: string,
  font: Font,
  length: number,
  measurement: WordMeasure,
) {
  if (
    !plainText(previous) ||
    previous.field ||
    previous.ruby ||
    previous.font.spacing ||
    previous.font.rtl !== font.rtl ||
    !arabicJoin(previous.text, text)
  )
    return
  // A lam-alef ligature inherits the lam's ink, even across a
  // color change. Keep the whole cluster in one selection box.
  const ligature =
    previous.text.endsWith('\u0644') &&
    /^[\u0622\u0623\u0625\u0627](?!\p{M})/u.test(text) &&
    previous.font.face === font.face &&
    previous.font.widthScale === font.widthScale
  const left = (previous.joinedText ?? previous.text) + (ligature ? text[0] : '\u200d')
  const right = ligature ? text.slice(1) : '\u200d' + text
  const before = measurement.joinedAdvance(left, previous.font) - previous.width
  const after = right ? measurement.joinedAdvance(right, font) : 0
  return { left, right, before, after, ligature, adjustment: before + after - length }
}

// Reverse a range of advances about its own center. Only the physical
// origins change. Painting and selection still visit the logical strings.
function mirror(items: Item[], start: number, end: number) {
  const last = items[end - 1]
  const first = items[start]
  const axis = first.x < last.x ? first.x + last.x + last.width : last.x + first.x + first.width
  for (let i = start; i < end; i++) {
    const item = items[i]
    item.x = axis - item.x - item.width
  }
}

// A number and a touching sign may land on opposite sides of the
// line. A single span's left bound cannot express both positions.
// Split only measured clusters, after the line break has been chosen.
function separateNumbers(items: Item[], start: number, end: number, measurement: WordMeasure) {
  for (let i = start; i < end && items.length <= 256; i++) {
    const item = items[i]
    if (
      !plainText(item) ||
      item.field ||
      item.ruby ||
      item.text.length > 64 ||
      !/^(?=.*\p{Nd})[\p{Nd}\p{P}\p{Sc}\p{Sm}]{2,}$/u.test(item.text) ||
      /^\p{Nd}.*\p{Nd}$/u.test(item.text)
    )
      continue
    const parts: Item[] = []
    const count = measurement.splitWord(item, parts)
    if (count <= 1) continue
    items.splice(i, 1, ...parts)
    end += count - 1
    i += count - 1
  }
  return end
}

// The browser can resolve mixed scripts, embedding controls and neutral
// punctuation across style changes. Only relative order comes from the
// isolated line. Advances and spacing still come from Word layout.
function nativeOrder(words: TextItem[], rtl: boolean, measurement?: WordMeasure) {
  if (!measurement || words.length > 256) return
  const size = words.reduce((sum, item) => sum + item.text.length, 0)
  if (size > 4096) return
  const root = measurement.bidiRoot(128 + size + words.length * 8)
  if (!root) return
  const line = document.createElement('div')
  try {
    line.style.cssText =
      'all:initial;display:block;width:max-content;white-space:pre;writing-mode:horizontal-tb;unicode-bidi:isolate;font:16px monospace'
    line.style.direction = rtl ? 'rtl' : 'ltr'
    const cells = words.map((item, i) => {
      const span = document.createElement('span')
      span.textContent = item.text
      line.appendChild(span)
      const gap = i ? item.x - words[i - 1].x - words[i - 1].width : 0
      return { span, item, gap, x: 0 }
    })
    root.appendChild(line)
    const edge = line.getBoundingClientRect()
    if (!edge.width || !edge.height) return
    for (const cell of cells) cell.x = cell.span.getBoundingClientRect().left
    let x = words[0].x
    cells.sort((a, b) => a.x - b.x)
    for (const { item, gap } of cells) {
      const ch = item.text.match(/[\p{L}\p{N}]/u)?.[0]
      item.rtl = ch ? bidiScript.test(ch) && !/\p{N}/u.test(ch) : rtl
      item.x = x + (rtl ? 0 : gap)
      x += gap + item.width
    }
    return true
  } catch {
    return false
  } finally {
    line.remove()
  }
}

// A style change interrupts Canvas shaping. Resolve the boundaries of
// adjacent words using the implicit levels of UAX #9. The browser handles
// the actual glyphs, joining, paired punctuation and controls inside a run.
function words(items: Item[], start: number, end: number, rtl: boolean) {
  const base = rtl ? 1 : 0
  let arabic = false
  let strong = base,
    previous = base,
    pending = start
  const levels = new Uint8Array(end - start)
  for (let i = start; i <= end; i++) {
    let level = base
    if (i < end) {
      const { text } = items[i] as TextItem
      const letter = text.match(/[\p{L}\p{N}\u200e\u200f\u061c]/u)?.[0]
      if (!letter) {
        // W2 precedes W5. Arabic letters convert European digits
        // to AN, so adjacent currency and percent signs stay neutral.
        const next = i + 1 < end ? (items[i + 1] as TextItem).text : ''
        if (
          !arabic &&
          /^[%#‰‱\p{Sc}]$/u.test(text) &&
          ((i > start && /\d$/.test((items[i - 1] as TextItem).text)) || /^\d/.test(next))
        )
          level = strong || base ? 2 : 0
        else if (
          i > start &&
          levels[i - 1 - start] === 2 &&
          /^[.,:/\u066b\u066c]$/u.test(text) &&
          /^\p{N}/u.test(next)
        )
          level = 2
        else continue
      } else if (/\p{N}/u.test(letter)) {
        level = strong || base || bidiScript.test(letter) ? 2 : 0
      } else {
        arabic = /[\p{Script=Arabic}\u061c]/u.test(letter)
        strong = bidiScript.test(letter) && letter !== '\u200e' ? 1 : 0
        level = strong || base * 2
      }
    }
    // Numbers in a right-to-left context behave like R for adjacent
    // neutral spaces. European digits after Latin letters behave like L.
    const adjacent = strong && level === 2 ? 1 : level
    if (pending < i)
      levels.fill(previous === adjacent ? previous : base, pending - start, i - start)
    if (i < end) levels[i - start] = level
    previous = adjacent
    pending = i + 1
  }
  // Each odd-level sequence changes direction, as do the left-to-right
  // numbers and words nested inside it (L2).
  for (let i = start; i < end; i++) {
    const item = items[i] as TextItem
    item.rtl = levels[i - start] === 1
  }
  for (let depth = 1; depth <= 2; depth++) {
    for (let i = start; i < end; ) {
      if (levels[i - start] < depth) {
        i++
        continue
      }
      const first = i++
      while (i < end && levels[i - start] >= depth) i++
      if (i > first + 1) mirror(items, first, i)
    }
  }
}

// w:bidi determines the paragraph origin. Within it each contiguous
// group of matching w:rtl runs has its own base direction. A tab, list
// label or drawing separates groups and follows the paragraph instead.
export function positionBidi(
  items: Item[],
  visible: number,
  width?: number,
  marker?: Font,
  measurement?: WordMeasure,
) {
  const text = (item: Item): item is TextItem =>
    item.kind === 'text' && item.text !== '\t' && item.font !== marker
  for (let i = 0; i < items.length; ) {
    const start = i
    const first = items[i++]
    if (!text(first)) {
      if (width !== undefined) first.x = width - first.x - first.width
      continue
    }
    const { rtl } = first.font
    let multiple = false
    while (i < items.length) {
      const next = items[i]
      if (!text(next) || next.font.rtl !== rtl) break
      multiple ||=
        !!next.joinedText ||
        !!next.shrink ||
        next.font !== first.font ||
        Math.abs(items[i - 1].x + items[i - 1].width - next.x) > 0.001
      i++
    }
    // A soft wrap leaves the separator outside the measure on the
    // left, even when the paragraph or run has an LTR base direction.
    if (
      !start &&
      i === items.length &&
      visible > 0 &&
      visible < i &&
      items.every((item) => item.kind === 'text' && (item.text === ' ' || bidiWord.test(item.text)))
    ) {
      const axis = width ?? first.x + items[visible].x
      for (const item of items as TextItem[]) {
        item.x = axis - item.x - item.width
        item.rtl = true
      }
      return
    }
    const last = items[i - 1]
    const shift = width === undefined ? 0 : width - first.x - last.x - last.width
    if (multiple) {
      let group = items.slice(start, i) as TextItem[]
      const right = group.some((item) => bidiScript.test(item.text))
      const mixed =
        right &&
        group.some(
          (item) =>
            /[\p{N}\p{Bidi_Control}]/u.test(item.text) ||
            (!bidiScript.test(item.text) && /\p{L}/u.test(item.text)),
        )
      if (mixed && measurement) {
        i = separateNumbers(items, start, i, measurement)
        if (i - start !== group.length) group = items.slice(start, i) as TextItem[]
      }
      if ((rtl || right) && !(mixed && nativeOrder(group, !!rtl, measurement)))
        words(items, start, i, !!rtl)
    }
    if (shift) for (let j = start; j < i; j++) items[j].x += shift
  }
}
