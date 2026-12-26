import type { TextItem } from './characters.js'
import type { Item } from './model.js'

// JLREQ cl-01, cl-02, cl-05, cl-06 and cl-07. The full-width forms
// have one half-em bearing or two symmetric quarter-em bearings.
export const leadingMark = /^[（【《「『〈〔［｛]$/u
export const trailingMark = /^[、。，．）」』】〕〉》］｝]$/u
export const middleDot = /^[・：；]$/u
// MS-OI29500 §2.1.52 limits hanging to a subset of the closing marks.
export const japaneseHang = /^[、。，．）」』】］｝]$/u

export function trimMark(item: TextItem, amount: number, atStart = false) {
  if (amount <= 0) return
  item.width -= amount
  item.shrink = 0
  if (leadingMark.test(item.text)) item.inkOffset = -amount
  else if (!atStart && middleDot.test(item.text)) item.inkOffset = -amount / 2
}

// JLREQ §3.1. Remove just one half-em at an adjacent pair, even on
// a ragged line. A positive value trims the left mark, a negative one
// trims the right mark. Zero remaining shrink keeps the cell separate.
export function pairReduction(left: Item | undefined, right: string, bearing: number) {
  if (left?.kind !== 'text' || left.shrink === undefined || !left.font.japanese) return 0
  if (
    trailingMark.test(left.text) &&
    (trailingMark.test(right) || leadingMark.test(right) || middleDot.test(right))
  )
    return left.shrink
  // Both an opening mark and a centered mark consume the leading
  // bearing of a following opening mark.
  return (leadingMark.test(left.text) || middleDot.test(left.text)) && leadingMark.test(right)
    ? -bearing
    : 0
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
  const closing = tail.font.japanese ? japaneseHang.test(tail.text) : /^[.,]$/.test(tail.text)
  const overhang = hang && closing && excess > capacity + 0.01
  if (!tail.shrink) return { trim: 0, overhang: overhang ? tail.width : 0 }
  const bearing = tail.shrink
  if (middleDot.test(tail.text)) return { trim: Math.min(bearing / 2, excess), overhang: 0 }
  if (!trailingMark.test(tail.text)) return { trim: 0, overhang: 0 }
  // Without hanging, reduce the trailing white space just enough to
  // reach the margin before distributing any remaining excess.
  if (!hang) return { trim: Math.min(bearing, excess), overhang: 0 }
  const keepFull = excess > bearing + 0.01 && excess <= capacity - bearing + 0.01
  return { trim: keepFull ? 0 : bearing, overhang: overhang ? bearing : 0 }
}

// JLREQ §3.8. Resolve the terminal mark before choosing the spacing
// classes. Positive amounts tighten the line. Only justified lines expand.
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
    scripts = 0
  for (let i = start; i < visible; i++) {
    const item = items[i]
    if (item.kind !== 'text') continue
    if (item.text === ' ') {
      spaces += item.shrink ?? 0
      expansion += item.spaceStretch ?? 0
    } else bearings += item.shrink ?? 0
    if (i > start) scripts += item.autoGap ?? 0
  }
  const tail = items[visible - 1]
  const capacity = spaces + bearings + scripts / 2
  const edge = terminalSpacing(tail, excess, capacity, hang && visible > start + 1)
  const terminal = tail.kind === 'text' && trailingMark.test(tail.text) ? (tail.shrink ?? 0) : 0
  // The terminal closing mark is either full or half width. A terminal
  // middle dot can still contribute its other quarter-em bearing.
  bearings -= terminal || edge.trim
  let need = excess - edge.trim - edge.overhang
  function allocate(total: number, stretch: number, shrink: number) {
    if (!total) return 0
    const delta = Math.min(total * shrink, Math.max(justify ? -total * stretch : 0, need))
    need -= delta
    return delta / total
  }
  // Removing the terminal bearing can leave room on a previously
  // overfull line. Choose the word-space budget after that adjustment.
  const expanding = need < 0
  const wordFraction = allocate(expanding ? expansion : spaces, 1, 1)
  const markFraction = allocate(bearings, 0, 1)
  const scriptFraction = allocate(scripts, 1, 0.5)
  // A terminal Western word or the ideograph between Western words may
  // need the last fraction of an em. Keep fitted runs and objects fixed.
  const tracking =
    need > 0.01 &&
    tail.kind === 'text' &&
    (!tail.font.japanese || tail.autoGap) &&
    need <= tail.font.size / 8 + 0.01
      ? need / (visible - start)
      : 0
  let shift = 0
  for (let i = start; i < items.length; i++) {
    const item = items[i]
    if (i > start && i < visible && item.kind === 'text' && item.autoGap)
      shift += item.autoGap * scriptFraction
    item.x -= shift
    if (i >= visible || item.kind !== 'text' || item.fitted) continue
    if (item.text === ' ') {
      const trim = ((expanding ? item.spaceStretch : item.shrink) ?? 0) * wordFraction
      if (trim > 0) trimMark(item, trim)
      shift += trim
    } else if (item.shrink) {
      const trim =
        item === tail
          ? edge.trim + (terminal ? 0 : (item.shrink - edge.trim) * markFraction)
          : item.shrink * markFraction
      if (trim > 0) trimMark(item, trim, i === start)
      shift += trim
    }
    if (tracking && !item.font.vertical && !item.font.border) {
      const amount = Math.min(tracking, item.width / 4)
      item.width -= amount
      item.shrink = 0
      shift += amount
    }
  }
  return Math.max(0, -need)
}
