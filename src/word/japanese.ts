import { japaneseAdvance, type JapaneseWidths } from '../fonts/japaneseWidths.js'
import { additionalGreek, japaneseSymbols } from './fontSlots.js'
import { printerSpacing, type TextItem } from './characters.js'
import type { Item } from './model.js'

// Proportional Japanese cuts retain full cells for the JIS Greek
// and Cyrillic alphabets. The two kinds of quote have separate
// advances here in a 2048-unit em.
const quoteWidths = new Map<string, [number, number]>([
  ['Yu Gothic', [862, 528]],
  ['Yu Gothic Bold', [971, 571]],
  ['Yu Gothic Light', [745, 451]],
  ['Yu Gothic Medium', [868, 530]],
  ['Yu Mincho', [891, 559]],
  ['Yu Mincho Demibold', [926, 553]],
  ['Yu Mincho Light', [821, 481]],
  ['MS PGothic', [1024, 1024]],
  ['MS PMincho', [1024, 1024]],
])
// The proportional MS cuts use narrower advances beyond that alphabet.
// These values are in 1/256 em steps in additionalGreek order.
const gothicGreek = [
  136, 164, 164, 171, 110, 171, 171, 171, 86, 92, 151, 129, 104, 126, 91, 131, 89, 131, 117, 131,
  161,
]
const minchoGreek = [
  126, 171, 171, 171, 95, 171, 171, 164, 86, 96, 171, 148, 94, 115, 81, 126, 86, 126, 116, 127, 158,
]

// These hinted Japanese letters remain separate even when their
// advances are proportional. Do not split combining sequences.
export function japaneseCell(text: string, font: TextItem['font']) {
  const { family, alias, embedded } = font.identity
  return (
    font.japanese &&
    !!font.markScript &&
    !alias &&
    !embedded &&
    (font.fixedJapanese || (!!family && quoteWidths.has(family))) &&
    japaneseSymbols.test(text)
  )
}

export function wordJapaneseAdvance(ch: string, table: JapaneseWidths, font: TextItem['font']) {
  const units = japaneseAdvance(ch, table)
  if (units || (!font.japanese && !font.chinese) || !japaneseSymbols.test(ch)) return units
  const { family, bold } = font.identity
  const quotes =
    family && quoteWidths.get(family === 'Yu Gothic' && bold ? 'Yu Gothic Bold' : family)
  if (!quotes) return 0
  if (/[‘’“”]/u.test(ch)) return quotes[/[‘’]/u.test(ch) ? 1 : 0] / 8
  const i = additionalGreek.indexOf(ch)
  if (i >= 0) {
    if (family === 'MS PGothic') return gothicGreek[i]
    if (family === 'MS PMincho') return minchoGreek[i]
  }
  return 256
}

// JLREQ cl-01, cl-02, cl-05, cl-06 and cl-07. The full-width forms
// have one half-em bearing or two symmetric quarter-em bearings.
export const leadingMark = /^[（【《「『〈〔［｛]$/u
export const trailingMark = /^[、。，．）」』】〕〉》］｝]$/u
export const middleDot = /^[・：；]$/u
export const kanaMark = /^[ぁ-ゖゝゞァ-ヺー]$/u
export const punctuationMark = (text: string) =>
  leadingMark.test(text) || trailingMark.test(text) || middleDot.test(text)
// MS-OI29500 §2.1.52 limits hanging to a subset of the closing marks.
export const japaneseHang = /^[、。，．）」』】］｝]$/u
// Binary Word only hangs commas and periods.
export const hangable = /^[、。，．]$/u

// A box-drawing line can split between cells. Simplified Chinese
// permits the same split between em dashes. Traditional Chinese
// keeps an em dash sequence with the preceding character.
export const dashRun = /^[─━—]+$/u
export function splitDashRun(text: string, font: TextItem['font']) {
  return (
    text.length > 1 &&
    font.chinese &&
    (/^[─━]+$/u.test(text) || (font.markScript === 'Hans' && /^—+$/u.test(text)))
  )
}

// East Asian layout uses the run language for the compressible
// bearing, regardless of the font selected through the theme.
export function bearingSide(text: string, font: TextItem['font']) {
  const script = font.markScript
  if (leadingMark.test(text)) return 'left'
  if (script === 'Hant' && /^[，。、．：；]$/u.test(text)) return 'center'
  if (trailingMark.test(text)) return 'right'
  if (!script) return middleDot.test(text) ? 'center' : undefined
  if (script === 'Hant') return
  if (/^[“‘]$/u.test(text)) return 'left'
  if (/^[”’]$/u.test(text)) return 'right'
  if (script === 'Hans') {
    if (text === '〖') return 'left'
    if (/^[！〗·：；]$/u.test(text)) return 'right'
    if (text === '・') return 'center'
  } else if (middleDot.test(text) || text === '·') return 'center'
}

export function hangingMark(text: string, font: TextItem['font'], terminal = false) {
  if (!font.markScript)
    return (
      japaneseHang.test(text) || (!!font.chinese && !!font.chineseLanguage && /^[”’]$/u.test(text))
    )
  if (!font.chinese) return japaneseHang.test(text) || /^[”’]$/u.test(text)
  return (
    /^[、。，；：！？”’）」』】〕〉》］｝]$/u.test(text) ||
    (font.markScript === 'Hans' ? text === '〗' || (terminal && text === '．') : text === '．')
  )
}

export function trimMark(item: TextItem, amount: number, atStart = false) {
  if (amount <= 0) return
  item.naturalWidth ??= item.width
  item.width -= amount
  item.shrink = undefined
  // Trimming the leading bearing moves the ink within its layout
  // cell even when the document omits its run defaults.
  const side = bearingSide(item.text, item.font)
  if (side === 'left') item.inkOffset = -amount
  else if (!atStart && side === 'center') item.inkOffset = -amount / 2
}

// A classic centered stop first gives up its right bearing. For a
// deeper cut Word shares the excess across all marks. If this leaves
// part of the right bearing unused it is spread in printer dots,
// including one interval for the stop itself.
export function balanceCenteredStop(
  items: Item[],
  tail: TextItem,
  excess: number,
  total: number,
  modernHang?: boolean,
) {
  if (
    !tail.shrink ||
    total < tail.shrink ||
    items.length < 2 ||
    excess > total + 0.01 ||
    items.some(
      (item) =>
        item.kind !== 'text' || item.fitted || item.field || item.note || /^\s+$/.test(item.text),
    )
  )
    return 0
  const right = tail.shrink / 2
  if (modernHang !== undefined) {
    // In modern Traditional Chinese only the leading quarter-em
    // shares the pressure with internal marks. The trailing quarter
    // stays intact when those bearings can cover a larger excess.
    const keep = excess > right + 0.01 && excess <= total - right + 0.01
    const trailing = modernHang ? (keep ? 0 : right) : Math.min(right, excess)
    const leading = Math.min(right, (Math.max(0, excess - trailing) * right) / (total - right))
    trimMark(tail, trailing + leading, true)
    if (leading) tail.inkOffset = -leading
    if (trailing > excess) {
      const spread = printerSpacing(trailing - excess, items.length - 1)
      for (let i = 1; i < items.length; i++) items[i].x += spread(i)
    }
    return Math.min(excess, trailing + leading)
  }
  if (excess <= right + 0.01) {
    trimMark(tail, excess, true)
    return excess
  }
  const share = Math.min(tail.shrink, (excess * tail.shrink) / total)
  let cut = share
  if (share < right) {
    const spread = printerSpacing(right - share, items.length)
    for (let i = 1; i < items.length; i++) items[i].x += spread(i)
    cut += spread(items.length - 1)
  }
  trimMark(tail, cut, true)
  if (share > right) tail.inkOffset = right - share
  return share
}

// JLREQ §3.1. Remove just one half-em at an adjacent pair, even on
// a ragged line. A positive value trims the left mark, a negative one
// trims the right mark. A full cell can have zero optional compression.
export function pairReduction(
  left: Item | undefined,
  right: string,
  bearing: number,
  font: TextItem['font'],
) {
  if (left?.kind !== 'text' || left.naturalWidth === undefined) return 0
  // A full-width curly quote in Japanese uses the same leading
  // and trailing bearings as in Simplified Chinese.
  if (
    left.font.markScript &&
    (left.font.chinese ||
      (left.font.japanese && (/^[“”‘’]$/u.test(left.text) || /^[“”‘’]$/u.test(right))))
  ) {
    const side = bearingSide(left.text, left.font)
    if (side === 'right') return left.naturalWidth / 2
    return side && bearingSide(right, font) === 'left' ? -bearing : 0
  }
  if (!left.font.japanese) return 0
  if (trailingMark.test(left.text) && punctuationMark(right)) return left.naturalWidth / 2
  // Both an opening mark and a centered mark consume the leading
  // bearing of a following opening mark.
  return (leadingMark.test(left.text) || middleDot.test(left.text)) && leadingMark.test(right)
    ? -bearing
    : 0
}

// Classic layout compares the shorter line before an opening mark.
// Traditional Chinese counts half of a removed trailing bearing,
// or all of the opening mark's own removed leading bearing.
export function openingAllowance(text: string, font: TextItem['font'], pair: number) {
  if (!pair || !leadingMark.test(text)) return 0
  if (font.markScript === 'Hant') return pair > 0 ? pair / 2 : -pair
  return Math.max(0, pair)
}

// A genuine word space may shrink by a quarter or grow by half.
// Unlike a space between ideographs, it is absent at the shorter break.
export function interwordSpace(items: Item[]) {
  const space = items.at(-1)
  const word = items.at(-2)
  if (space?.kind !== 'text' || space.text !== ' ' || space.fitted || space.font.spacing) return 0
  return word?.kind === 'text' && /[a-z0-9]$/i.test(word.text) ? space.width : 0
}

// Compare the fraction of each budget used at adjacent legal breaks.
// Word's measured thresholds agree to one part in a thousand. Prefer
// completing a character when the costs are indistinguishable.
export function fitsGroup(
  group: { index: number; room: number; stretch: number } | undefined,
  need: number,
  budget: number,
  classicJapanese = false,
) {
  if (need <= 0.01) return true
  if (need > budget + 0.01) return false
  if (!group?.index || group.stretch <= 0) return true
  if (group.room <= 0) return false
  // Word 97–2010 chooses the closer legal break once the line can fit.
  // Additional punctuation increases capacity without moving the midpoint.
  if (classicJapanese) return need <= group.room + 0.01
  return Math.floor((1000 * need) / budget) <= Math.floor((1000 * group.room) / group.stretch)
}

// A closing mark occupies a full or half cell. Only spend its trailing
// bearing when that alone fits the line, or when tightening the interior
// is insufficient. A centered mark has only a quarter em at the edge.
function terminalSpacing(tail: Item, excess: number, capacity: number, hang: boolean) {
  if (excess <= 0.01 || tail.kind !== 'text') return { trim: 0, overhang: 0 }
  const closing =
    tail.font.japanese || tail.font.chinese
      ? hangingMark(tail.text, tail.font)
      : /^[.,]$/.test(tail.text)
  const overhang = hang && closing && excess > capacity + 0.01
  if (!tail.shrink) return { trim: 0, overhang: overhang ? tail.width : 0 }
  const bearing = tail.shrink
  if (!closing && middleDot.test(tail.text))
    return { trim: Math.min(bearing / 2, excess), overhang: 0 }
  if (!closing && !trailingMark.test(tail.text)) return { trim: 0, overhang: 0 }
  // Without hanging, reduce the trailing white space just enough to
  // reach the margin before distributing any remaining excess.
  if (!hang) return { trim: Math.min(bearing, excess), overhang: 0 }
  const keepFull = excess > bearing + 0.01 && excess <= capacity - bearing + 0.01
  return { trim: keepFull ? 0 : bearing, overhang: overhang ? bearing : 0 }
}

// JLREQ §3.8. Resolve the terminal mark before choosing the spacing
// classes. Positive amounts tighten the line.
export function adjustJapaneseLine(
  items: Item[],
  start: number,
  visible: number,
  excess: number,
  hang: boolean,
  justify: boolean,
) {
  let spaces = 0,
    expansion = 0,
    bearings = 0,
    kana = 0,
    scripts = 0
  for (let i = start; i < visible; i++) {
    const item = items[i]
    if (item.kind !== 'text') continue
    if (item.text === ' ' || item.text === '\u3000') {
      spaces += item.shrink ?? 0
      expansion += item.spaceStretch ?? 0
    } else if (item.shrink && kanaMark.test(item.text)) kana += item.shrink
    else bearings += item.shrink ?? 0
    if (i > start) scripts += item.autoGap ?? 0
  }
  const tail = items[visible - 1]
  const capacity = spaces + bearings + kana + scripts / 2
  const edge = terminalSpacing(tail, excess, capacity, hang && visible > start + 1)
  const terminal =
    tail.kind === 'text' && (trailingMark.test(tail.text) || hangingMark(tail.text, tail.font))
      ? (tail.shrink ?? 0)
      : 0
  // The terminal closing mark is either full or half width. A terminal
  // middle dot can still contribute its other quarter-em bearing.
  bearings -= terminal || edge.trim
  let need = excess - edge.trim - edge.overhang
  // Trimming a closing mark can free part of a cell even on the
  // last line. Use the remaining room for automatic script gaps.
  const fillGaps = justify || (!!edge.trim && !edge.overhang)
  function allocate(total: number, stretch: number, shrink: number, expand = justify) {
    if (!total) return 0
    const delta = Math.min(total * shrink, Math.max(expand ? -total * stretch : 0, need))
    need -= delta
    return delta / total
  }
  // Removing the terminal bearing can leave room on a previously
  // overfull line. Choose the word-space budget after that adjustment.
  const expanding = need < 0
  const wordFraction = allocate(expanding ? expansion : spaces, 1, 1)
  const markFraction = allocate(bearings, 0, 1)
  // Kana tighten only after the punctuation bearings are spent.
  const kanaFraction = allocate(kana, 0, 1)
  const scriptFraction = allocate(scripts, 1, 0.5, fillGaps)
  // A terminal Western word or the ideograph between Western words may
  // need the last fraction of an em. Keep fitted runs and objects fixed.
  // With a centered Chinese stop kept at full width the leading
  // quarter em can be shared across the line.
  const centered =
    tail.kind === 'text' &&
    tail.shrink === 0 &&
    tail.font.chinese &&
    bearingSide(tail.text, tail.font) === 'center'
  const previous = items[visible - 2]
  const afterSpace = previous?.kind === 'text' && previous.text === ' '
  const tracking =
    need > 0.01 &&
    tail.kind === 'text' &&
    (!tail.font.japanese || tail.autoGap || afterSpace) &&
    need <= tail.font.size / (centered ? 4 : 8) + 0.01
      ? need / (visible - start)
      : 0
  // With a full centered stop, share the remaining compression in
  // printer dots once the automatic script gaps have tightened.
  const tighten =
    tracking && centered && scripts ? printerSpacing(need, visible - start) : undefined
  let shift = 0
  for (let i = start; i < items.length; i++) {
    const item = items[i]
    if (i > start && i < visible && item.kind === 'text' && item.autoGap)
      shift += item.autoGap * scriptFraction
    item.x -= shift
    if (i >= visible || item.kind !== 'text' || item.fitted) continue
    if (item.text === ' ' || item.text === '\u3000') {
      const trim = ((expanding ? item.spaceStretch : item.shrink) ?? 0) * wordFraction
      if (trim > 0) trimMark(item, trim)
      shift += trim
    } else if (item.shrink) {
      const fraction = kanaMark.test(item.text) ? kanaFraction : markFraction
      const trim =
        item === tail
          ? edge.trim + (terminal ? 0 : (item.shrink - edge.trim) * fraction)
          : item.shrink * fraction
      if (trim > 0) {
        // Only the portion taken from the left bearing moves the ink.
        const dot = middleDot.test(item.text)
        const endDot = item === tail && item.font.japanese && dot
        trimMark(item, trim, (item === tail && !!edge.overhang) || (dot && i === start) || endDot)
        if (endDot && trim > edge.trim) item.inkOffset = edge.trim - trim
      }
      shift += trim
    }
    if (tracking && !item.font.vertical && !item.font.border) {
      const share = tighten ? tighten(i + 1 - start) - tighten(i - start) : tracking
      if (!share) continue
      const amount = Math.min(share, item.width / 4)
      item.naturalWidth ??= item.width
      item.width -= amount
      item.shrink = undefined
      shift += amount
    }
  }
  return Math.max(0, -need)
}
