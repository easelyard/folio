import { get, num } from '../container/package.js'
import {
  ascent as cellAscent,
  cellHeight,
  characterBorders,
  runCell,
  selectionBaseline,
  verticalInset,
} from './characters.js'
import type { Item, Line } from './model.js'
import { twips, number, type Font } from './styles.js'

// JLREQ cl-05, full-width forms. These have a quarter em on each side.
export const middleDot = /^[・：；]$/u

interface LineMetrics {
  base: Font
  rule: string
  grid: number
  spacing: string | undefined
  end: number
  align: string | undefined
  hangClosing: boolean
}

function plainText(item: Item): item is Extract<Item, { kind: 'text' }> {
  return (
    item.kind === 'text' &&
    !item.field &&
    !item.note &&
    !item.fitted &&
    !item.shrink &&
    !item.font.vertical &&
    !item.font.border &&
    !item.font.shift
  )
}

// §17.3.1.45: retain styled fragments of a space-delimited word together.
export function wordStart(items: Item[], room: number) {
  let start = items.length
  while (start) {
    const part = items[start - 1]
    if (part.kind === 'text' && part.text === ' ') return start < items.length ? start : -1
    if (!plainText(part) || !/^\p{Script=Latin}+$/u.test(part.text)) break
    room -= part.width
    if (room < 0) break
    start--
  }
  return -1
}

// ECMA-376 §17.18.44: "both" adjusts interword space, not letters.
// Reserve at most a quarter of each plain space on a Latin line. This
// is a conservative fitting allowance, not a prescribed Word cutoff.
export function fitInterwordSpaces(items: Item[], next: string, excess: number) {
  const token = /^[\p{Script=Latin}\p{M}0-9.,;:!?'’“”"()/-]+$/u
  if (!token.test(next)) return false
  let latin = /\p{Script=Latin}/u.test(next)
  let available = 0
  let word = false
  for (const item of items) {
    if (!plainText(item)) return false
    if (item.text === ' ') {
      if (!word || item.width <= 0 || item.font.spacing) return false
      available += item.width / 4
      word = false
    } else {
      if (!token.test(item.text)) return false
      latin ||= /\p{Script=Latin}/u.test(item.text)
      word = true
    }
  }
  if (!latin || available < excess) return false
  for (const item of items) {
    if (item.kind === 'text' && item.text === ' ') item.shrink = item.width / 4
  }
  return true
}

// Grid pitch is an advance (§17.6.5). Only unused space below the
// final visible text cell may extend past the body boundary.
export function gridTail(line: Line) {
  let bottom = 0
  let visible = false
  for (const item of line.items) {
    if (
      item.kind !== 'text' ||
      item.note ||
      item.field ||
      item.fitted ||
      item.font.vertical ||
      item.font.border ||
      item.text === '\t'
    )
      return 0
    if (item.text.trim()) visible = true
    const cell = runCell(item)
    bottom = Math.max(bottom, item.y + item.height, cell.y + cell.height)
  }
  return visible ? Math.max(0, line.height - bottom) : 0
}

export function finishLine(
  items: Item[],
  x: number,
  last: boolean,
  breakHint: boolean,
  metrics: LineMetrics,
  marker?: Font,
  alignedTab = false,
): Line {
  const { base, rule, grid, spacing, end, align } = metrics
  let size = base.size,
    imageHeight = 0,
    pictureAbove = 0,
    pictureBelow = 0,
    above = 0,
    below = 0
  let decorated = false,
    runAbove = 0,
    runBelow = 0
  // An ASCII number may share the East Asian body family under a
  // localized name. Its larger CHPX size needs separate top clearance.
  const raisedMarker =
    marker?.legacyCell &&
    items.some(
      (item) =>
        item.kind === 'text' &&
        item.font.eastAsianCell &&
        item.font.legacyCell === marker.legacyCell &&
        marker.size > item.font.size &&
        item.text.trim(),
    )
  let dominant: Font | undefined
  let hasEastAsianCell = false
  // Only the field after the last typed tab can absorb spacing adjustments.
  let start = 0
  let ascent = 0,
    descent = 0
  for (let i = 0; i < items.length; i++) {
    const item = items[i]
    if (item.kind === 'text') {
      if (item.text === '\t') start = i + 1
      size = Math.max(size, item.font.size + Math.abs(item.font.shift))
      if (item.text.trim()) {
        const font = item.font
        if (!dominant || font.leading > dominant.leading) dominant = font
        if (font.eastAsianCell) hasEastAsianCell = true
        if (raisedMarker && font === marker) continue
        const top = cellAscent(font) + font.shift
        if (font.border || font.vertical) {
          const pad = font.border ? verticalInset(font.border) : 0
          decorated ||= !!font.border
          runAbove = Math.max(runAbove, top + pad)
          runBelow = Math.max(
            runBelow,
            (font.vertical ? item.height : cellHeight(font)) - top + pad,
          )
        }
        ascent = Math.max(ascent, top)
        descent = Math.max(descent, cellHeight(font) - top)
      }
    } else if (item.kind === 'formula') {
      above = Math.max(above, item.box.above * item.scale)
      below = Math.max(below, item.box.below * item.scale)
    } else {
      imageHeight = Math.max(imageHeight, item.height)
      if (item.kind === 'image' && rule === 'auto' && grid > 0) {
        const inline = item.fill.closest('*|inline')
        if (inline) {
          // Include wp:effectExtent at the same scale as the drawing.
          // Pictures on one line share a bottom edge.
          const effects = get(inline, 'effectExtent')
          const cy = num(get(inline, 'extent'), 'cy')
          const scale = cy > 0 ? item.height / cy : 0
          pictureAbove = Math.max(pictureAbove, item.height + num(effects, 't') * scale)
          pictureBelow = Math.max(pictureBelow, num(effects, 'b') * scale)
        }
      }
    }
  }
  // Keep both descenders and a tall inline equation within the same
  // baseline box. Snap the resulting advance to the document line grid.
  if (above || below) {
    above = Math.max(above, selectionBaseline(size))
    below = Math.max(below, size * 0.2)
  }
  const auto = rule === 'auto' && !grid && !above && !below && !imageHeight
  const font = dominant ?? base
  // Combine actual run extents. A smaller East Asian run must not
  // lend its larger line-spacing ratio to a larger Latin neighbour.
  const useCells = auto && hasEastAsianCell
  let natural = useCells
    ? ascent + descent
    : Math.max(auto ? cellHeight(font, size) : size * 1.2, above + below)
  if (grid > 0) natural = Math.ceil((natural - 0.01) / grid) * grid
  // Auto spacing applies to the text line. An equation enlarges its
  // minimum extents, without multiplying the entire expression's height.
  const autoHeight = !grid && (above || below) ? size * 1.2 : natural
  const line =
    rule === 'exact'
      ? twips(spacing, natural)
      : rule === 'atLeast'
        ? Math.max(natural, twips(spacing))
        : (autoHeight * number(spacing, 240)) / 240
  // Word rounds the combined extent to twips before counting grid lines.
  // Icons that already fit in the text line keep their normal placement.
  const pictureTwips = Math.round((pictureAbove + pictureBelow) * 15)
  const snapPicture = pictureAbove > 0 && pictureTwips > Math.round(line * 15)
  if (snapPicture) imageHeight = Math.ceil(pictureTwips / Math.max(1, Math.round(grid * 15))) * grid
  let height = Math.max(1, line, imageHeight, above + below)
  // Automatic spacing changes the distance to the next line, while the
  // first baseline stays at the font's cell ascent.
  let baseline = useCells
    ? ascent
    : auto && font.ascent !== undefined
      ? size * font.ascent
      : Math.max(
          above,
          Math.min(
            height - below,
            imageHeight > line ? height - size * 0.14 : height / 2 + size * 0.36,
          ),
        )
  const pictureBottom = snapPicture ? (height + pictureAbove - pictureBelow) / 2 : height
  if (snapPicture)
    baseline = Math.max(above, Math.min(pictureBottom, height - Math.max(descent, below)))
  // Apply automatic line spacing to the body only. Move its baseline
  // and bottom together, retaining room for the marker's actual descent.
  if (useCells && raisedMarker && marker?.legacyCell) {
    const extra = Math.max(0, marker.size * marker.legacyCell.ascent - baseline)
    baseline += extra
    height = Math.max(height + extra, baseline + marker.size * marker.legacyCell.descent)
  }
  if (rule !== 'exact' && (runAbove || runBelow)) {
    baseline = Math.max(baseline, runAbove)
    height = Math.max(height, baseline + runBelow)
  }
  let used = x,
    visible = items.length
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]
    if (item.kind !== 'text' || item.fitted || !/^\s+$/.test(item.text)) break
    used -= item.width
    visible--
  }
  // Resolve only the excess actually needed. A closing mark at the
  // justified edge sheds its trailing side bearing before distribution.
  if (used > end && visible > start) {
    const tail = items[visible - 1]
    const terminal = tail.kind === 'text' && !middleDot.test(tail.text) ? (tail.shrink ?? 0) : 0
    let capacity = 0,
      centered = 0
    for (let i = start; i < visible; i++) {
      const item = items[i]
      if (item.kind !== 'text' || !item.shrink) continue
      if (middleDot.test(item.text)) centered += item.shrink
      else if (item !== tail) capacity += item.shrink
    }
    // When the terminal mark must hang, fit the preceding content
    // to the margin independently. Its half-cell remains in the text box.
    const excess = used - end - terminal
    const hang =
      metrics.hangClosing && visible > 1 && excess > capacity + centered + 0.01 ? terminal : 0
    // JLREQ §3.8. Reduce middle-dot side bearings proportionally before
    // tightening interior closing marks. Glyphs retain their original size.
    const need = Math.max(0, excess - hang)
    const middle = centered ? Math.min(1, need / centered) : 0
    const fraction = capacity ? Math.min(1, Math.max(0, need - centered) / capacity) : 0
    let shift = 0
    for (let i = start; i < items.length; i++) {
      const item = items[i]
      item.x -= shift
      if (item.kind === 'text' && item.shrink) {
        const symmetric = middleDot.test(item.text)
        const removed = item.shrink * (symmetric ? middle : item === tail ? 1 : fraction)
        if (symmetric) item.inkOffset = -removed / 2
        item.width -= removed
        shift += removed
      }
    }
    used -= shift
  }
  const extra = Math.max(0, end - used)
  let offset = align === 'center' ? extra / 2 : align === 'right' || align === 'end' ? extra : 0
  // Stretching a field after it was aligned would move its tab anchor.
  const justify =
    !alignedTab &&
    (align === 'distribute' || (!last && align === 'both')) &&
    !items.some((item) => item.kind === 'text' && item.fitted)
  let gaps = 0
  if (justify) {
    for (let i = start; i < visible; i++) {
      const item = items[i]
      if (item.kind === 'text' && /^\s+$/.test(item.text)) gaps++
    }
  }
  for (let i = 0; i < items.length; i++) {
    const item = items[i]
    item.x += offset
    item.y =
      item.kind === 'text'
        ? baseline -
          (item.font.vertical ? cellAscent(item.font) : selectionBaseline(item.font.size)) -
          item.font.shift
        : item.kind === 'formula'
          ? baseline - item.box.above * item.scale
          : pictureBottom - item.height
    if (justify && i >= start) {
      if (gaps === 0 && visible - start > 1) offset += extra / (visible - start - 1)
      else if (gaps && item.kind === 'text' && /^\s+$/.test(item.text)) offset += extra / gaps
    }
  }
  // Coalesce contiguous fragments with identical typography. Preserve real
  // spaces; gaps introduced by justification or tabs remain positional.
  const compact: Item[] = []
  for (const item of items) {
    if (item.kind === 'text' && item.shrink && !item.inkOffset && middleDot.test(item.text))
      item.shrink = undefined
    const prev = compact.at(-1)
    if (
      item.kind === 'text' &&
      prev?.kind === 'text' &&
      item.font === prev.font &&
      !item.font.vertical &&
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
      Math.abs(prev.x + prev.width - item.x) < 0.001
    ) {
      prev.text += item.text
      prev.width += item.width
    } else compact.push(item)
  }

  if (decorated) characterBorders(compact)
  return { items: compact, height, breakHint }
}
