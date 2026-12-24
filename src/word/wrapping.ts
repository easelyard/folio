import { children, get, type NodeRef } from '../container/package.js'
import { cellHeight, sideInset, sameBorder } from './characters.js'
import { finishLine, fitInterwordSpaces, wordStart } from './lines.js'
import type { Item, Line, Note } from './model.js'
import type { paragraphStyle } from './paragraphStyle.js'
import { number, twips, value, type Font } from './styles.js'
import { balancedAdvance, type WordMeasure } from './typography.js'

const closing = /^[，。！？、：；）】》”’…」』〉〕々・゛゜ゝゞヽヾ］｝,.!?:;)]$/u
const opening = /^[（【《“‘「『〈〔［｛(]$/u
const strictClosing = /^[ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶー]$/u
const hangable = /^[、。，．]$/u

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
  let breakHint = false
  let capacity = 0
  // Right and centre tab stops align the following field, not the cursor.
  // Delay the move until the whole field has been measured.
  let tabField: { index: number; target: number; align: string; decimal?: number } | undefined
  function alignTab() {
    if (!tabField) return
    const { index, target, align } = tabField
    const tab = cursor.items[index]
    const length = cursor.x - tab.x
    const anchor = tabField.decimal ?? (align === 'center' ? tab.x + length / 2 : cursor.x)
    const offset = Math.max(0, Math.min(target - anchor, end - cursor.x))
    tab.width = offset
    for (let i = index + 1; i < cursor.items.length; i++) cursor.items[i].x += offset
    cursor.x += offset
    tabField = undefined
  }

  let markerFont: Font | undefined
  const finish = (last = false) => {
    alignTab()

    const line = finishLine(cursor.items, cursor.x, last, breakHint, metrics, markerFont)
    markerFont = undefined
    lines.push(line)
    cursor.top += line.height
    breakHint = false
    savedAt = -1
    capacity = 0
    cursor.items = []
    cursor.x = left
  }

  function tab(font: Font) {
    alignTab()
    const stop = tabs.find((t) => twips(value(t, 'pos')) > cursor.x + 0.1)
    const next = stop ? twips(value(stop, 'pos')) : (Math.floor(cursor.x / 48) + 1) * 48
    const alignment = value(stop) ?? 'left'
    const alignField = ['center', 'end', 'right', 'decimal'].includes(alignment)
    if (next > end + 0.5 && cursor.items.length && !alignField) finish()
    else {
      cursor.items.push({
        kind: 'text',
        text: '\t',
        leader: value(stop, 'leader'),
        font,
        x: cursor.x,
        y: 0,
        width: next - cursor.x,
        height: font.size,
      })
      if (alignField)
        tabField = { index: cursor.items.length - 1, target: Math.min(end, next), align: alignment }
      else cursor.x = next
    }
  }

  function hint() {
    if (cursor.items.length) savedAt = cursor.items.length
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
        if (item.kind === 'text') capacity += item.shrink ?? 0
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
    if ((font.pgothic ? measurement.fullKana : balanceWidths) && !field && !note)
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
      prior && text && !note && !font.shift && prev?.kind === 'text'
        ? scriptGap(prior, text[0], prev.font, font)
        : 0
    // Closing punctuation has a trailing half-cell of whitespace in
    // full-width fonts. A proportional substitute already spent it.
    const shrink =
      compress &&
      !(font.pgothic && font !== original) &&
      length > 0 &&
      !font.shift &&
      /^[、。，．）」』】〕〉》］｝]$/u.test(text) &&
      Math.abs(length - (font.size + font.spacing) * font.widthScale) < 1 / 64
        ? Math.min(length / 2, (font.size * font.widthScale) / 2)
        : 0
    // A terminal half-cell can hang, but cannot contribute extra
    // capacity to any subsequent character.
    const available = () =>
      end + capacity + shrink + (hangClosing && cursor.items.length ? shrink : 0) + 0.01
    const hanging =
      !compress && overflow && cursor.items.length > 0 && cursor.x <= end && hangable.test(text)
    const exceeds =
      cursor.x + gap + length + (joined ? 0 : 2 * pad) > available() &&
      !hanging &&
      !/^\s+$/.test(text)
    const ordinary =
      exceeds &&
      wrapWords &&
      split &&
      !field &&
      !note &&
      !vertical &&
      !pad &&
      !font.shift &&
      !tabField &&
      savedAt < 0
    const fit =
      ordinary &&
      align === 'both' &&
      (prior === ' ' || /\p{Script=Latin}/u.test(prior)) &&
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
      const boundary =
        ordinary && /^\p{Script=Latin}/u.test(text)
          ? wordStart(cursor.items, end - left - length)
          : savedAt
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
                (strictBreaks && strictClosing.test(text)))))
        ) {
          cursor.items.pop()
          cursor.x = last.x
          finish()
          last.x = cursor.x
          cursor.items.push(last)
          capacity = last.shrink ?? 0
          cursor.x += last.width
        } else finish()
      }
    }
    cursor.x += gap + (joined && cursor.items.at(-1) === prev ? -pad : pad)
    if (tabField?.align === 'decimal' && tabField.decimal === undefined) {
      const separator = text.indexOf('.')
      if (separator >= 0)
        tabField.decimal = cursor.x + measurement.decimalOffset(text.slice(0, separator), font)
    }
    cursor.items.push({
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
    })
    capacity += shrink
    cursor.x += length + pad
  }

  if (label) {
    const { text: marker, font } = label
    if (font.legacyCell && !font.eastAsianCell && !font.shift) markerFont = font
    const markerWidth = measurement.markerWidth(marker, font)
    const start = Math.max(0, left + first)
    cursor.items.push({
      kind: 'text',
      text: marker,
      font,
      x: start,
      y: 0,
      width: markerWidth,
      height: font.size,
    })
    cursor.x = Math.max(left, start + markerWidth + font.size * 0.35)
  }

  return { cursor, lines, add, finish, tab, hint }
}
