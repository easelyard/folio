import { children, get, type NodeRef } from '../container/package.js'
import { cellHeight, sideInset, sameBorder } from './characters.js'
import { finishLine, fitInterwordSpaces, middleDot, wordStart } from './lines.js'
import type { Item, Line, Note } from './model.js'
import type { paragraphStyle } from './paragraphStyle.js'
import { number, twips, value, type Font } from './styles.js'
import { balancedAdvance, type WordMeasure } from './typography.js'

const closing = /^[，。！？、：；）】》”’…」』〉〕々・゛゜ゝゞヽヾ］｝,.!?:;)]$/u
const opening = /^[（【《“‘「『〈〔［｛(]$/u
const strictClosing = /^[ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶー]$/u
const hangable = /^[、。，．]$/u
// MS-OI29500 §2.1.52, Japanese full-width hanging punctuation.
const japaneseHang = /^[、。，．）」』】］｝]$/u
const leaders = new Map([
  ['dot', '.'],
  ['hyphen', '-'],
  ['middleDot', '·'],
  ['underscore', '_'],
])

function tabStops(props: NodeRef[]) {
  const stops = new Map<number, Element>()
  for (let i = props.length - 1; i >= 0; i--) {
    for (const tab of children(get(props[i], 'tabs'), 'tab')) {
      const pos = number(value(tab, 'pos'))
      const kind = value(tab)
      if (kind === 'clear') {
        const radius = number(value(tab, 'radius'))
        for (const existing of stops.keys())
          if (Math.abs(existing - pos) <= radius) stops.delete(existing)
      } else if (kind === 'bar') stops.delete(pos)
      else if (stops.size < 64 || stops.has(pos)) stops.set(pos, tab)
    }
  }
  return [...stops].sort(([a], [b]) => a - b).map(([, tab]) => tab)
}

export function lineBuilder(style: ReturnType<typeof paragraphStyle>, measurement: WordMeasure) {
  const { left, first, label, metrics, scriptGap } = style
  const { end, align, hangClosing } = metrics
  const { compress, overflow, wrapWords, kinsoku, strictBreaks, balanceWidths } = style.wrapping
  const tabs = tabStops(style.props)
  const lines: Line[] = []
  const cursor = { items: [] as Item[], x: left + (label ? 0 : first), top: 0 }
  let savedAt = -1
  let numberStart = -1
  let breakHint = false
  let capacity = 0,
    middleSpace = 0
  function reserve(item: Item) {
    if (item.kind !== 'text') return
    if (item.text === '\t') middleSpace = capacity = 0
    else if (!item.shrink) return
    else if (middleDot.test(item.text)) middleSpace += item.shrink
    else capacity += item.shrink
  }
  // Right and centre tab stops align the following field, not the cursor.
  // Delay the move until the whole field has been measured.
  let tabField:
    | { index: number; start: number; target: number; align: string; decimal?: number }
    | undefined
  function alignTab() {
    if (!tabField) return
    const { index, start, target, align } = tabField
    const tab = cursor.items[index]
    const anchor =
      tabField.decimal ?? (align === 'center' ? start + (cursor.x - start) / 2 : cursor.x)
    const offset = Math.max(0, Math.min(target - anchor, end - cursor.x))
    if (tab.kind === 'text' && tab.text === '\t') tab.width = offset
    for (let i = index + 1; i < cursor.items.length; i++) cursor.items[i].x += offset
    cursor.x += offset
    tabField = undefined
  }

  let markerFont: Font | undefined
  const finish = (last = false) => {
    const anchored = !!tabField
    alignTab()

    const line = finishLine(cursor.items, cursor.x, last, breakHint, metrics, markerFont, anchored)
    markerFont = undefined
    lines.push(line)
    cursor.top += line.height
    breakHint = false
    savedAt = -1
    numberStart = -1
    capacity = 0
    middleSpace = 0
    cursor.items = []
    cursor.x = left
  }

  function nextTab(x: number, numbering = false, pageRef = false) {
    // A numbering suffix or cached TOC reference can start exactly on
    // a stop. Compare in twips. A typed tab must still advance past it.
    const at = Math.round(x * 15)
    const ahead = (pos: number) =>
      numbering || pageRef ? Math.round(pos * 15) >= at : pos > x + 0.1
    if (pageRef) {
      // Use the first remaining right stop, skipping heading tabs.
      for (const stop of tabs) {
        const next = twips(value(stop, 'pos'))
        if (ahead(next) && ['right', 'end'].includes(value(stop) ?? '')) return { stop, next }
      }
      return { next: end }
    }
    const stop = tabs.find((t) => ahead(twips(value(t, 'pos'))))
    const target = stop ? twips(value(stop, 'pos')) : undefined
    // A hanging indent acts like a custom stop unless disabled by
    // compatibility settings. Automatic stops follow all custom stops.
    if (
      numbering &&
      label?.numberingIndent &&
      first < 0 &&
      ahead(left) &&
      (target === undefined || left < target)
    )
      return { next: left }
    const interval = style.defaultTabTwips
    const multiple = numbering
      ? Math.max(1, Math.ceil(at / interval))
      : Math.floor((x * 15) / interval) + 1
    return { stop, next: target ?? (multiple * interval) / 15 }
  }

  function tab(font: Font, numbering = false, pageRef = false) {
    alignTab()
    const { stop, next } = nextTab(cursor.x, numbering, pageRef)
    const alignment = value(stop) ?? (pageRef ? 'right' : 'left')
    const alignField = ['center', 'end', 'right', 'decimal'].includes(alignment)
    if (!numbering) {
      if (next > end + 0.5 && cursor.items.length && !alignField) return finish()
      // Shrinking punctuation before a tab cannot free space after it.
      if (compress) middleSpace = capacity = 0
      cursor.items.push({
        kind: 'text',
        text: '\t',
        leader: leaders.get(value(stop, 'leader') ?? (pageRef && !stop ? 'dot' : '')),
        font,
        x: cursor.x,
        y: 0,
        width: next - cursor.x,
        height: font.size,
      })
    }
    if (alignField)
      tabField = {
        index: cursor.items.length - 1,
        start: cursor.x,
        target: Math.min(end, next),
        align: alignment,
      }
    else cursor.x = next
  }

  function hint() {
    // The generated list marker precedes the first authored run. Its
    // suffix advances the cursor without adding another item.
    const prefix = label && !lines.length ? 1 : 0
    if (cursor.items.length > prefix) savedAt = cursor.items.length
    else breakHint = true
  }

  function carryFrom(boundary: number) {
    // A saved boundary is a candidate only when this line actually
    // wraps. A stale marker inside a short line adds no whitespace.
    const tail = cursor.items.splice(boundary)
    const last = cursor.items.at(-1)!
    cursor.x = last.x + last.width
    const fromHint = savedAt > 0
    finish()
    breakHint = fromHint
    if (tail.length) {
      const delta = cursor.x - tail[0].x
      for (const item of tail) {
        item.x += delta
        reserve(item)
      }
      cursor.items = tail
      cursor.x = tail.at(-1)!.x + tail.at(-1)!.width
    }
  }

  const add = (
    text: string,
    font: Font,
    field?: string,
    split = true,
    note?: Note,
    length = measurement.measure(text, font),
  ) => {
    const original = font
    if ((font.pgothic ? measurement.fullKana(font) : balanceWidths) && !field && !note)
      ({ font, length } = balancedAdvance(text, font, length))
    const vertical = font.vertical && !field && !note
    const itemHeight = vertical ? length : font.size
    if (vertical) length = cellHeight(font)
    const pad = font.border ? sideInset(font.border) : 0
    const prev = cursor.items.at(-1)
    const joined =
      font.border &&
      prev?.kind === 'text' &&
      prev.text !== '\t' &&
      sameBorder(font.border, prev.font.border)
    const prior =
      prev?.kind === 'text' && !prev.note && !prev.font.shift && !prev.fitted
        ? (prev.text.at(-1) ?? '')
        : ''
    let gap =
      prior && text && !note && !font.shift && prev?.kind === 'text' && prev.font !== label?.font
        ? scriptGap(prior, text[0], prev.font, font)
        : 0
    // MS-OI29500 §2.1.531. Only full-width punctuation has the complete
    // bearings available. A proportional substitute already spent them.
    const centered =
      compress &&
      font.japanese &&
      !vertical &&
      !pad &&
      !field &&
      !note &&
      !font.spacing &&
      middleDot.test(text)
    const shrink =
      compress &&
      (!style.wrapping.legacy || font.japanese) &&
      !(font.pgothic && font !== original) &&
      length > 0 &&
      !font.shift &&
      (centered || /^[、。，．）」』】〕〉》］｝]$/u.test(text)) &&
      Math.abs(length - (font.size + font.spacing) * font.widthScale) < 1 / 64
        ? Math.min(length / 2, (font.size * font.widthScale) / 2)
        : 0
    const japaneseClosing = font.japanese && japaneseHang.test(text)
    // A number following a Japanese middle dot uses the Latin font slot.
    // Keep its starting position across runs with the same advance metrics.
    if (
      middleSpace &&
      split &&
      !tabField &&
      !field &&
      !note &&
      !vertical &&
      !pad &&
      !font.shift &&
      !font.spacing &&
      prev?.kind === 'text' &&
      !prev.fitted &&
      /^\d+$/.test(text)
    ) {
      if (prev.shrink && middleDot.test(prev.text))
        numberStart = cursor.x < end + capacity ? cursor.items.length : -1
      else if (prev.font.face !== font.face || prev.font.widthScale !== font.widthScale)
        numberStart = -1
    } else numberStart = -1
    const available = () => {
      // Complete a character straddling the margin. A long run of dots
      // must not keep pulling ordinary characters from beyond that edge.
      const room = end + capacity
      const hang =
        hangClosing && cursor.items.length && (!font.japanese || japaneseClosing) ? shrink : 0
      const adjust =
        numberStart >= 0 || (font.japanese && (cursor.x + gap < end || hang)) ? middleSpace : 0
      return room + adjust + shrink + hang + 0.01
    }
    const hanging =
      !compress &&
      overflow &&
      cursor.items.length > 0 &&
      cursor.x <= end &&
      (font.japanese ? japaneseClosing : hangable.test(text))
    const exceeds =
      cursor.x + gap + length + (joined ? 0 : 2 * pad) > available() &&
      !hanging &&
      !/^\s+$/.test(text)
    const plain =
      exceeds &&
      split &&
      !field &&
      !note &&
      !vertical &&
      !pad &&
      !font.shift &&
      !tabField &&
      savedAt < 0
    const ordinary = plain && wrapWords
    // On legacy grid lines, fit only a detached closing mark after a
    // Latin word. Keep whole-word wrapping on its existing path.
    const punctuation =
      plain &&
      style.wrapping.legacy &&
      metrics.grid > 0 &&
      !style.bidi &&
      !label &&
      !font.spacing &&
      /^[,.;:!?]$/.test(text) &&
      /\p{Script=Latin}/u.test(prior)
    const fit =
      align === 'both' &&
      (punctuation || (ordinary && (prior === ' ' || /\p{Script=Latin}/u.test(prior)))) &&
      fitInterwordSpaces(cursor.items, text, cursor.x + length - end)
    if (exceeds && !fit) {
      gap = 0
      if (
        split &&
        !vertical &&
        length + 2 * pad > end - left &&
        text.length > 1 &&
        !field &&
        !note
      ) {
        for (const ch of text) add(ch, original, undefined, false)
        return
      }
      let boundary =
        ordinary && /^\p{Script=Latin}/u.test(text)
          ? wordStart(cursor.items, end - left - length)
          : savedAt
      // If the whole number needs a fresh line, move its earlier runs too.
      if (
        numberStart > 0 &&
        numberStart < cursor.items.length &&
        cursor.x + length - cursor.items[numberStart].x <= end - left + 0.01
      )
        boundary = numberStart
      if (boundary > 0 && boundary <= cursor.items.length && !tabField) carryFrom(boundary)
      if (cursor.items.length && cursor.x + length + (joined ? 0 : 2 * pad) > available()) {
        const last = cursor.items.at(-1)!
        if (
          cursor.items.length > 1 &&
          last.kind === 'text' &&
          (note ||
            (kinsoku &&
              (opening.test(last.text) ||
                closing.test(text) ||
                japaneseClosing ||
                (strictBreaks && strictClosing.test(text)))))
        ) {
          cursor.items.pop()
          cursor.x = last.x
          finish()
          last.x = cursor.x
          cursor.items.push(last)
          reserve(last)
          cursor.x += last.width
        } else finish()
      }
    }
    cursor.x += gap + (joined && cursor.items.at(-1) === prev ? -pad : pad)
    if (tabField?.align === 'decimal' && tabField.decimal === undefined) {
      const separator = text.indexOf('.')
      if (separator >= 0)
        tabField.decimal = cursor.x + measurement.advance(text.slice(0, separator), font)
    }
    const item: Item = {
      kind: 'text',
      text,
      font,
      field,
      note,
      shrink: shrink || undefined,
      x: cursor.x,
      y: 0,
      width: length,
      height: itemHeight,
    }
    cursor.items.push(item)
    if (shrink) reserve(item)
    cursor.x += length + pad
  }

  if (label) {
    const { text: marker, font } = label
    if (font.legacyCell && !font.eastAsianCell && !font.shift) markerFont = font
    const markerWidth = measurement.advance(marker, font)
    const { justification, suffix } = label
    const shift =
      justification === 'center'
        ? markerWidth / 2
        : justification === 'right' || justification === 'end'
          ? markerWidth
          : 0
    const start = Math.max(0, left + first) - shift
    cursor.items.push({
      kind: 'text',
      text: marker,
      font,
      x: start,
      y: 0,
      width: markerWidth,
      height: font.size,
    })
    // Suffix advances affect the cursor only, never the searchable text.
    cursor.x = start + markerWidth
    if (suffix === 'space') cursor.x += measurement.advance(' ', font)
    else if (suffix !== 'nothing') tab(font, true)
  }

  return { cursor, lines, add, finish, tab, hint }
}
