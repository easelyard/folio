import { get, num } from '../container/package.js'
import { gbCell } from './fontSlots.js'
import { columnCell, verticalPitch } from './vertical.js'
import { sourceMetrics } from '../fonts/metrics.js'
import {
  ascent as cellAscent,
  cellHeight,
  characterBorders,
  runCell,
  selectionBaseline,
  verticalInset,
  type TextItem,
} from './characters.js'
import {
  adjustJapaneseLine,
  fitsGroup,
  hangable,
  hangingMark,
  leadingMark,
  punctuationMark,
} from './japanese.js'
import type { CaseSpan, Item, Line } from './model.js'
import { markerAscent, twips, number, type Font } from './styles.js'
import { east, wordUnits, type WordMeasure } from './typography.js'

interface LineMetrics {
  vertical?: boolean
  sideways?: boolean
  base: Font
  footnote?: boolean
  westernLayout?: boolean
  latinWords?: boolean
  legacy?: boolean
  balanceWidths?: boolean
  mixedWords?: boolean
  classicWords?: boolean
  wordSpacing?: 'classic' | 'modern'
  rule: string
  grid: number
  spacing: string | undefined
  end: number
  align: string | undefined
  hangClosing: boolean
  compress: boolean
}

function plainText(item: Item): item is TextItem {
  return (
    item.kind === 'text' &&
    !item.note &&
    !item.fitted &&
    (!item.shrink || item.text === ' ') &&
    !item.font.vertical &&
    !item.font.border &&
    !item.font.shift
  )
}

// Use final positions inside a single line fragment. Automatic script
// spacing and justification advance the next cell without widening
// the text or its selection. Paint one rule after its last run.
function underlineRuns(items: Item[], end: number) {
  const bidi =
    /[\p{Bidi_Control}\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefe\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u
  const suppressed = [] as const
  const eligible = (item: Item): item is TextItem =>
    plainText(item) &&
    !!item.font.underlineScope &&
    !bidi.test(item.text) &&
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

const joinedAscii = (left: string, right: string) =>
  /[a-z0-9]$/i.test(left) && /^[a-z0-9]/i.test(right)

// An ASCII decimal point can be part of either fragment or a run
// of its own. Keep other punctuation and script boundaries separate.
function joinedWestern(items: Item[], i: number, left: string, right: string) {
  if (joinedAscii(left, right)) return true
  const extendsNumber = (item: Item | undefined, digit: RegExp) =>
    item && plainText(item) && item.font.japaneseLatin && digit.test(item.text)
  return (
    (/\d$/.test(left) &&
      (/^\.\d/.test(right) || (right === '.' && extendsNumber(items[i + 2], /^\d/)))) ||
    (/^\d/.test(right) &&
      (/\d\.$/.test(left) || (left === '.' && extendsNumber(items[i - 1], /\d$/))))
  )
}

function afterSpaces(items: Item[], index = 0) {
  for (; index < items.length; index++) {
    const item = items[index]
    if (!plainText(item) || item.text !== ' ') break
  }
  return index
}

function startsWithNote(items: Item[]) {
  return items[0]?.kind === 'text' && items[0].font.noteMark
}

// A space-delimited word can span Hangul cells, Latin fragments,
// slashes and formatting boundaries. Move it before splitting it.
export const westernWord = /^[\x21-\x7e\p{Script=Latin}\p{M}’”…‑‐–—]+$/u
const mixedWord = /^[\x21-\x7e\p{Script=Latin}\p{M}’”…‑‐–—\uac00-\ud7a3]+$/u

// A fallback Han cell shares its Western word even on a line
// with an explicit Asian face. The font slot determines the boundary.
function wordFragment(item: TextItem, latinWords?: boolean) {
  return (
    westernWord.test(item.text) ||
    (latinWords && item.font.latinOnly && /^\p{Script=Han}$/u.test(item.text))
  )
}

// A Western prefix can continue into the Latin-only slot. A genuine
// Asian cell instead switches the line to Asian justification.
function fallbackField(items: Item[], first: number) {
  let found = false
  for (let i = first; i < items.length; i++) {
    const item = items[i]
    if (item.kind !== 'text') return false
    if (item.font.latinOnly) found ||= east.test(item.text)
    else if (!westernWord.test(item.text)) return false
  }
  return found
}

export function wholeWordStart(
  items: Item[],
  text: string,
  room: number,
  wordEnd: RegExp,
  hangul: boolean,
  latinOnly = false,
) {
  // In the Latin-only slot a fallback ideograph remains part of
  // its space-delimited word, even across a change of typeface.
  const wordPart = latinOnly
    ? /^[\x21-\x7e\p{Script=Latin}\p{M}’”…‑‐–—\u2e80-\u9fff\uac00-\ud7ff\uf900-\ufaff\uff00-\uffef]+$/u
    : hangul
      ? mixedWord
      : westernWord
  if (!wordPart.test(text)) return -1
  let fallback = latinOnly && east.test(text)
  let start = items.length
  while (start) {
    const item = items[start - 1]
    if (!plainText(item)) return -1
    // A fallback word can leave even its leading spaces on the
    // previous line. Narrow and nonbreaking spaces stay attached.
    if (latinOnly && fallback && /^[ \u2002\u2003\u200b\u3000]$/u.test(item.text)) return start
    if (item.text === ' ') return start === afterSpaces(items) ? 0 : start
    // A Latin word can start directly after a Chinese character.
    if (
      (!latinOnly || !item.font.latinOnly) &&
      !item.font.koreanLanguage &&
      /^\p{Script=Han}$/u.test(item.text)
    )
      break
    if (
      !wordPart.test(item.text) ||
      (latinOnly && !item.font.latinOnly && !westernWord.test(item.text))
    )
      return -1
    if (wordEnd.test(item.text)) break
    if (latinOnly && !fallback && east.test(item.text)) fallback = true
    // A hanging indent can make the following line narrower.
    room -= item.width
    if (room < -0.01) return -1
    start--
  }
  return start
}

// §17.3.1.45: retain styled fragments of a space-delimited word together.
// Hyphens and slashes still give the following fragment a break opportunity.
export const latinToken = /^[\p{Script=Latin}\p{M}0-9.,…;:!?'‘’“”"()/‑-]+$/u
// Greek words in proportional faces have the same interword
// spacing opportunities as Latin words on justified lines.
export const greekWord = /^\p{Script=Greek}+$/u
export const interwordToken = (text: string) => latinToken.test(text) || greekWord.test(text)
export function wordStart(items: Item[], room: number, next: string, ordinary: boolean) {
  let start = items.length
  let joined = next.includes('‑')
  while (start) {
    const part = items[start - 1]
    if (!plainText(part)) break
    if (/[ /-]$/.test(part.text)) return (ordinary || joined) && start < items.length ? start : -1
    if (!latinToken.test(part.text)) {
      // East Asian letters are individual tokens. Keep the letter
      // immediately before a nonbreaking hyphen in the same group.
      if (next.startsWith('‑') && /^\p{L}$/u.test(part.text) && part.width <= room) start--
      break
    }
    next = part.text
    joined ||= next.includes('‑')
    room -= part.width
    if (room < 0) return -1
    start--
  }
  // A joined word may also begin after a tab or an ideograph.
  return joined && start < items.length ? start : -1
}

// ECMA-376 §17.18.44: "both" adjusts interword space, not letters.
export function fitInterwordSpaces(
  items: Item[],
  next: string,
  excess: number,
  classicAverage?: (font: Font) => number | undefined,
  kern = 0,
  end?: number,
  hanging = 0,
) {
  if (!interwordToken(next)) return
  let letters = /[\p{Script=Latin}\p{Script=Greek}]/u.test(next)
  let available = 0
  let word = false
  let boundary = 0,
    stretch = 0
  // Only spaces between actual words can shrink. The reference and
  // indent still count towards the occupied width.
  const start = classicAverage ? 0 : afterSpaces(items, startsWithNote(items) ? 1 : 0)
  function allowance(item: TextItem) {
    if (!classicAverage) return item.width / 4
    const { font } = item
    // Word 2003–2010 stops at half the selected face's average advance.
    const average = classicAverage(font)
    // The pair with the incoming word is committed only if it fits.
    const width = item.width + (item === items.at(-1) ? kern : 0)
    return average ? Math.max(0, width - (font.size * average) / 2) : 0
  }
  for (let i = start; i < items.length; i++) {
    const item = items[i]
    // An inline picture keeps its advance. In a justified line the
    // spaces between words can still contract around it.
    if (end !== undefined && item.kind === 'image' && item.picture) {
      word = true
      continue
    }
    if (!plainText(item)) return
    if (classicAverage && (item.font.spacing || item.font.widthScale !== 1)) return
    if (item.text === ' ') {
      if (!word || item.width <= 0 || item.font.spacing) return
      // The shorter line ends before this space. Its previous spaces
      // can expand by half, twice the amount they can contract.
      if (end !== undefined) {
        stretch = 2 * available
        boundary = i
      }
      available += allowance(item)
      word = false
    } else {
      if (!interwordToken(item.text)) return
      // A suffix split across runs has the same break after a hyphen
      // or slash as one supplied in a single text run.
      if (end !== undefined && /[-/]$/.test(item.text)) boundary = -1
      letters ||= /[\p{Script=Latin}\p{Script=Greek}]/u.test(item.text)
      word = true
    }
  }
  const need = excess - hanging
  if (!letters || boundary < 0 || wordUnits(need - available) > 0) return
  if (end !== undefined && stretch > 0) {
    // Limit both alternatives to their full budget at the same precision.
    // A hanging Western quote still needs the space that precedes its word.
    const room =
      end -
      items[boundary].x -
      (hanging && /[”’]$/u.test(next) && !classicAverage ? items[boundary].width : 0)
    const shorter = { index: boundary, room: Math.min(room, stretch), stretch }
    if (!fitsGroup(shorter, need, available)) return
  }
  for (let i = start; i < items.length; i++) {
    const item = items[i]
    if (item.kind === 'text' && item.text === ' ') item.shrink = allowance(item) || undefined
  }
  return excess > available + 0.01 ? hanging : 0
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

// Before Word 2013 a picture has no text cell of its own. In a
// line without visible text, spaces can supply the cell. Whitespace
// immediately before the paragraph mark or break is ignored.
function blankPictureCell(items: Item[], mark?: Font) {
  let trailing = !!mark,
    height = 0
  for (let i = items.length - 1; i >= 0; i--) {
    const part = items[i]
    if (part.kind !== 'text') trailing = false
    else if (!trailing && part.text !== '\u200b') height = Math.max(height, cellHeight(part.font))
  }
  return height || (mark ? cellHeight(mark) : 0)
}

function distributable(item: Item): item is TextItem {
  return (
    plainText(item) &&
    !item.field &&
    !item.font.noteMark &&
    (item.text === ' ' || westernWord.test(item.text))
  )
}

export function finishLine(
  items: Item[],
  x: number,
  last: boolean,
  breakHint: boolean,
  metrics: LineMetrics,
  marker?: Font,
  alignedTab = false,
  breakFont?: Font,
  measurement?: WordMeasure,
  distribute = false,
): Line & { baseline: number } {
  const { base, rule, grid, spacing, end, align } = metrics
  let size = base.size,
    imageHeight = 0,
    pictureAbove = 0,
    pictureBelow = 0,
    above = 0,
    below = 0
  let pictureCell = 0,
    mathSize = 0
  let hasPicture: boolean | undefined
  let decorated = false,
    underlined = false,
    runAbove = 0,
    runBelow = 0
  // An ASCII number may share the East Asian body family under a
  // localized name. Its larger CHPX size needs separate top clearance.
  const raisedMarker =
    marker?.legacyCell &&
    rule === 'auto' &&
    !grid &&
    !marker.eastAsianCell &&
    !marker.shift &&
    items.some(
      (item) =>
        item.kind === 'text' &&
        item.font.eastAsianCell &&
        item.font.legacyCell === marker.legacyCell &&
        marker.size > item.font.size &&
        item.text.trim(),
    )
  // Keep the marker's em out of the automatic body pitch. The marker
  // shares the first baseline and can require additional room above it.
  const labelTop =
    !metrics.vertical &&
    marker &&
    !marker.shift &&
    rule === 'auto' &&
    items.length > 1 &&
    items[0].kind === 'text' &&
    items[0].font === marker &&
    items.every(
      (item) =>
        item.kind === 'text' &&
        !item.font.vertical &&
        (grid > 0 || (!item.font.eastAsianCell && !item.font.japanese)),
    ) &&
    (!grid ||
      items.some(
        (item, i) =>
          i > 0 && item.kind === 'text' && item.font.ascent !== undefined && item.text.trim(),
      ))
      ? markerAscent(marker)
      : undefined
  let dominant: Font | undefined
  let spacedBorder = false,
    tallestCell = 0
  // A sideways frame turns a whole text line, sharing one baseline.
  // Upright columns still center each run separately.
  const sideways =
    !!metrics.sideways &&
    !grid &&
    rule !== 'exact' &&
    !marker &&
    items.every(
      (part) =>
        plainText(part) &&
        part.font.ascent !== undefined &&
        !part.font.identity.alias &&
        !part.font.identity.embedded,
    )
  let useRunCells = false
  let plainLine: boolean | undefined
  // Only the field after the last typed tab can absorb spacing adjustments.
  let start = 0
  let ascent = 0,
    descent = 0
  for (let i = 0; i < items.length; i++) {
    const item = items[i]
    if (item.kind === 'text') {
      if (i === 0 && labelTop !== undefined) continue
      if (item.text === '\t') start = i + 1
      const font = item.font
      if (font.underlineScope) underlined = true
      // A border beginning with an ordinary space contributes no extra
      // line height. A nonbreaking space retains the border clearance.
      if (font.border && !metrics.legacy) {
        const prior = items[i - 1]
        if (prior?.kind !== 'text' || prior.font !== font) spacedBorder = item.text.startsWith(' ')
      }
      size = Math.max(size, font.referenceSize ?? font.size + Math.abs(font.shift))
      let visible = !!item.text.trim()
      // A nonbreaking space reserves a descender beside a picture.
      // A zero-width break opportunity has no cell.
      if (item.text === '\u00a0' || item.text === '\u200b') {
        hasPicture ??= items.some((part) => part.kind === 'image' && !!part.picture)
        if (hasPicture) visible = item.text === '\u00a0'
      }
      if (visible) {
        if (!dominant || font.leading > dominant.leading) dominant = font
        // In automatic text lines the visible runs supply the ascent and
        // descent. An empty line still uses its paragraph mark.
        const cell = font.legacyTextCell
        if (
          cell &&
          rule === 'auto' &&
          !grid &&
          !marker &&
          !font.shift &&
          !font.vertical &&
          !font.border &&
          (plainLine ??= items.every((part) => part.kind === 'text'))
        ) {
          useRunCells = true
          ascent = Math.max(ascent, font.size * cell.ascent)
          descent = Math.max(descent, font.size * (cell.leading - cell.ascent))
          continue
        }
        if (
          font.eastAsianCell ||
          ((!grid || metrics.footnote) && rule === 'auto' && font.ascent !== undefined)
        )
          useRunCells = true
        if (raisedMarker && font === marker) continue
        const top =
          font.referenceSize && font.ascent !== undefined
            ? font.referenceSize * font.ascent
            : cellAscent(font) + font.shift
        const cellPitch = cellHeight(font, font.referenceSize)
        const pad = font.border && !spacedBorder ? verticalInset(font.border) : 0
        const step = metrics.vertical ? verticalPitch(font, sideways) : cellPitch
        const clearance = sideways ? (step - cellPitch) / 2 : 0
        tallestCell = Math.max(tallestCell, step + 2 * pad)
        if (font.border || font.vertical) {
          decorated ||= !!font.border
          runAbove = Math.max(runAbove, top + pad)
          runBelow = Math.max(runBelow, (font.vertical ? item.height : cellPitch) - top + pad)
        }
        ascent = Math.max(ascent, top + clearance)
        descent = Math.max(descent, cellPitch - top + clearance)
      }
    } else if (item.kind === 'formula') {
      mathSize = Math.max(mathSize, item.box.displaySize ?? 0)
      above = Math.max(above, item.box.above * item.scale)
      below = Math.max(below, item.box.below * item.scale)
    } else {
      imageHeight = Math.max(imageHeight, item.height)
      if (item.kind === 'image' && item.picture) {
        hasPicture = true
        pictureCell = Math.max(pictureCell, item.picture.cell ?? 0)
        // An underline reserves the drawing run's descender below the baseline.
        if (item.picture.underline) descent = Math.max(descent, item.picture.underline.descent)
      } else if (!metrics.vertical && item.kind === 'image' && rule === 'auto' && grid > 0) {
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
  // Equations contribute their control cell alongside visible text.
  // Neither argument sizes nor the paragraph mark set the line minimum.
  const math = sourceMetrics['Cambria Math']
  if (mathSize) {
    size = mathSize
    above = Math.max(above, ascent, size * math.ascent)
    below = Math.max(below, descent, size * (math.leading - math.ascent))
  } else if (above || below) {
    // Keep text descenders and a tall inline equation in the same box.
    above = Math.max(above, selectionBaseline(size))
    below = Math.max(below, size * 0.2)
  }
  const textOnly = !above && !below && !imageHeight
  const font = dominant ?? base
  // Reserve the complete visible cell before applying a paragraph minimum
  // or line multiple. A border may set the descent even on a smaller run.
  const measureCells =
    textOnly &&
    !metrics.legacy &&
    dominant?.ascent !== undefined &&
    (rule === 'atLeast' || (decorated && rule === 'auto'))
  if (measureCells) {
    useRunCells = true
    ascent = Math.max(ascent, runAbove)
    descent = Math.max(descent, runBelow)
    runAbove = runBelow = 0
  }
  // On the grid the marker can raise the ascent before snapping. Only
  // the body contributes descent, even when the marker is larger.
  if (grid && labelTop !== undefined) {
    ascent = Math.max(ascent, labelTop)
    useRunCells = true
  }
  // Combine actual run extents. A smaller East Asian run must not
  // lend its larger line-spacing ratio to a larger Latin neighbour.
  const useCells = textOnly && useRunCells
  // For minimum or grid spacing, don't scale the body font's metrics to
  // a different run's size (for instance, an oversized symbol marker).
  const useFont =
    textOnly && ((rule === 'auto' && !grid) || (font.ascent !== undefined && font.size === size))
  const pitch = useCells
    ? ascent + descent
    : useFont
      ? cellHeight(font, size)
      : size * (mathSize ? math.leading : 1.2)
  const centerColumn = metrics.vertical && !(sideways && useCells)
  let natural = centerColumn
    ? Math.max(tallestCell || verticalPitch(font), above + below, imageHeight)
    : Math.max(pitch, above + below)
  if (grid > 0) natural = Math.ceil((natural - 0.01) / grid) * grid
  // Auto spacing applies to the text line. An equation enlarges its
  // minimum extents, without multiplying the entire expression's height.
  const autoHeight = !metrics.vertical && !grid && (above || below) ? pitch : natural
  // Additional lines use the tallest individual cell, even if the
  // maximum ascent and descent belong to different runs.
  const multiple = number(spacing, 240)
  // On a WordprocessingML grid the line multiple applies to a single
  // grid pitch. Tall text still needs enough whole bands for its cell.
  const line =
    rule === 'exact'
      ? twips(spacing, natural)
      : rule === 'atLeast'
        ? Math.max(natural, twips(spacing))
        : grid > 0 && textOnly && !metrics.legacy
          ? Math.max(natural, (grid * multiple) / 240)
          : measureCells && multiple > 240
            ? autoHeight + ((multiple - 240) * tallestCell) / 240
            : (autoHeight * multiple) / 240
  // Word rounds the combined extent to twips before counting grid lines.
  // Icons that already fit in the text line keep their normal placement.
  const pictureTwips = Math.round((pictureAbove + pictureBelow) * 15)
  const snapPicture = !hasPicture && pictureAbove > 0 && pictureTwips > Math.round(line * 15)
  if (snapPicture) imageHeight = Math.ceil(pictureTwips / Math.max(1, Math.round(grid * 15))) * grid
  let height = Math.max(1, line, imageHeight, above + below)
  // Exact spacing sets its own baseline. A grid centers the natural
  // cell, whereas a minimum height puts the spare space above it.
  const textAscent = useCells
    ? ascent
    : useFont && font.ascent !== undefined
      ? size * font.ascent
      : undefined
  let baseline: number
  const inline =
    !metrics.vertical &&
    imageHeight > 0 &&
    !above &&
    !below &&
    (hasPicture ||
      (rule === 'auto' &&
        !grid &&
        items.some((item) => item.kind === 'image' && item.fill.closest('*|inline'))))
  if (inline) {
    // A picture sits on the text baseline. With no visible text it uses
    // the whole line cell and leaves no separate descent.
    if (rule === 'exact') {
      height = Math.max(1, line)
      baseline = height * 0.8
    } else if (grid || rule === 'atLeast') {
      // Align the complete inline cell, including visible text descenders.
      // Minimum spacing adds room above the last occupied grid band.
      // Without text or an underline the grid centers the picture alone.
      const cell = Math.max(imageHeight, ascent) + descent
      const snapped = grid
        ? Math.ceil(Math.round(cell * 15) / Math.max(1, Math.round(grid * 15))) * grid
        : cell
      height = Math.max(1, snapped, grid ? line : twips(spacing))
      baseline = height - descent - ((rule === 'auto' ? height : snapped) - cell) / 2
    } else {
      if (!pictureCell && !dominant)
        pictureCell = hasPicture
          ? blankPictureCell(items, last ? (breakFont ?? base) : undefined)
          : cellHeight(base)
      const factor = Math.max(0, number(spacing, 240) / 240)
      // Space only the font cell. The part of the picture above the
      // ascent contributes its full height at any line spacing.
      const top = Math.max(ascent, pictureCell - descent)
      const excess = Math.max(0, imageHeight - top)
      baseline = excess + top * Math.min(1, factor)
      height = Math.max(1, excess + (top + descent) * factor)
    }
  } else if (centerColumn) {
    // Share the column center even when an exact width forces
    // different-sized runs to protrude into neighboring columns.
    const extra = rule === 'atLeast' ? height - natural : 0
    const occupied = rule === 'auto' && !grid ? Math.min(height, natural) : height
    baseline = (occupied + extra) / 2
  } else if (textOnly && rule === 'exact') baseline = height * 0.8
  else if (textOnly && textAscent !== undefined) {
    if (grid) {
      // Word centers text inside the occupied bands. A larger minimum
      // adds the remaining space above those bands.
      const extra = !metrics.legacy && rule === 'atLeast' ? height - natural : 0
      baseline = textAscent + (height - pitch + extra) / 2
    } else if (rule === 'atLeast') baseline = textAscent + height - pitch
    else baseline = textAscent * Math.min(1, height / pitch)
  } else {
    const center = imageHeight > line ? height - size * 0.14 : height / 2 + size * 0.36
    baseline = Math.max(above, Math.min(height - below, center))
  }
  const snappedBottom = snapPicture ? (height + pictureAbove - pictureBelow) / 2 : height
  if (snapPicture)
    baseline = Math.max(above, Math.min(snappedBottom, height - Math.max(descent, below)))
  // Move the baseline and bottom together after spacing the body. Legacy
  // East Asian markers also reserve room for the actual marker descent.
  const legacyCell = useCells && raisedMarker ? marker?.legacyCell : undefined
  const top = legacyCell && marker ? marker.size * legacyCell.ascent : labelTop
  if (!grid && top !== undefined) {
    const extra = Math.max(0, top - baseline)
    baseline += extra
    height += extra
    if (legacyCell && marker) height = Math.max(height, baseline + marker.size * legacyCell.descent)
  }
  if (!metrics.vertical && rule !== 'exact' && (runAbove || runBelow)) {
    baseline = Math.max(baseline, runAbove)
    height = Math.max(height, baseline + runBelow)
  }
  const pictureBottom = inline ? baseline : snappedBottom
  let used = x,
    visible = items.length
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]
    if (item.kind !== 'text' || item.fitted || !/^\s+$/.test(item.text)) break
    // Beside a picture, a nonbreaking space also counts toward alignment.
    if (hasPicture && item.text === '\u00a0') break
    used -= item.width
    visible--
  }
  const terminalWord = items[visible - 1]
  if (terminalWord?.kind === 'text' && terminalWord.overhang) used -= terminalWord.overhang
  // Use the same hanging set as the line fitter. In binary Word
  // a bracket gives up its own bearing before other marks tighten.
  const mark =
    terminalWord?.kind === 'text' && terminalWord.font.japanese ? terminalWord : undefined
  const hang = metrics.hangClosing && (!metrics.legacy || !mark || hangable.test(mark.text))
  // A closing mark can free half a cell on an overfull final line.
  // Distribute that room as on a wrapped line.
  const compressedEnd =
    hang && used > end + 0.01 && !!mark?.shrink && hangingMark(mark.text, mark.font)
  // Ignore the list label and indentation in a Latin-only field.
  // Wrapped fallback ideographs justify at interior word spaces.
  // With wordWrap off, letters also share the extra room.
  const first = marker ? 1 : 0
  const fallback =
    !start &&
    !last &&
    align === 'both' &&
    !metrics.vertical &&
    metrics.latinWords !== undefined &&
    fallbackField(items, first)
  if (fallback) start = afterSpaces(items, first)
  const letters = fallback && !metrics.latinWords
  const gap = (text: string) => (fallback ? text === ' ' || text === '\u00a0' : /^\s+$/.test(text))
  // Stretching a field after it was aligned would move its tab anchor.
  const justify =
    !alignedTab &&
    (align === 'distribute' ||
      ((!last || compressedEnd) &&
        align === 'both' &&
        (fallback ||
          !items.every(
            (item) => item.kind === 'text' && item.font.latinOnly && item.text !== ' ',
          )))) &&
    !items.some((item) => item.kind === 'text' && item.fitted)
  // Leading balanced spaces are indentation. A space following a
  // reference, like an interword space, stays in the justified field.
  if (justify && metrics.balanceWidths && align === 'both' && !start) start = afterSpaces(items)
  // Classic justification treats a full-width space as an ordinary
  // ideographic cell. Hinted alphabetic cells and quotes also share
  // each interval. Initial Western spaces are indentation.
  const classic =
    metrics.classicWords &&
    justify &&
    used < end &&
    !start &&
    items.some(
      (item, i) =>
        i < visible &&
        plainText(item) &&
        (item.font.chinese || item.font.japanese) &&
        (/\p{Script=Han}/u.test(item.text) || gbCell(item.text, item.font)),
    )
  if (classic) start = afterSpaces(items)
  const japanese =
    classic ||
    (metrics.compress &&
      visible > start &&
      items.some(
        (item, i) =>
          i >= start &&
          i < visible &&
          item.kind === 'text' &&
          (item.font.japanese || item.font.chinese),
      ))
  let extra = Math.max(0, end - used)
  // Balanced distribution expands spaces before letters. Allow this
  // even on a Western line, after the breaker has chosen whole words.
  const mode =
    distribute &&
    justify &&
    metrics.compress &&
    metrics.balanceWidths &&
    !start &&
    extra > 0.001 &&
    metrics.wordSpacing
  const western =
    mode &&
    !japanese &&
    visible > 0 &&
    items.every((item) => distributable(item) && !item.font.spacing)
  // Without width balancing, modern distribution uses word
  // boundaries even on the last line. Keep initial spaces as indentation.
  const spaced =
    distribute &&
    metrics.mixedWords &&
    justify &&
    !start &&
    visible > 0 &&
    items.every(
      (item) =>
        plainText(item) &&
        !item.field &&
        !item.font.noteMark &&
        (item.font.chinese || item.font.japanese || distributable(item)),
    )
  const balanced = spaced && metrics.balanceWidths
  const words = spaced && !balanced
  const mixed = japanese && metrics.mixedWords && (!distribute || spaced)
  if (spaced) start = afterSpaces(items)
  if (classic || (mode && (western || japanese))) {
    for (let i = start; i < visible; i++) {
      const item = items[i]
      if (item.kind === 'text' && item.text === ' ' && distributable(item) && !item.font.spacing) {
        // Classic proportional spaces expand to the face's average
        // advance. Fixed Asian and balanced spaces use half a cell.
        const average =
          classic && !item.font.eastAsianCell
            ? (measurement?.scriptAverage(item.font, true) ?? 0)
            : 0.5
        item.spaceStretch ??=
          mode === 'modern' && item.width < item.font.size / 2
            ? item.width / 2
            : Math.max(0, item.font.size * average - item.width)
      }
    }
  }
  // A Western prefix can tighten once the line includes Asian text.
  const balancedPrefix =
    japanese &&
    metrics.balanceWidths &&
    metrics.wordSpacing === 'modern' &&
    (align === 'both' || align === 'distribute')
  if ((mixed || balancedPrefix) && used > end) {
    for (let i = start; i < visible; i++) {
      const item = items[i]
      if (item.kind === 'text' && item.text === ' ' && item.spaceStretch)
        item.shrink ??= item.spaceStretch / 2
    }
  }
  if ((japanese || western) && (used > end || (extra && justify))) {
    extra = adjustJapaneseLine(items, start, visible, used - end, hang, justify)
  } else if (
    used > end &&
    visible > start &&
    (align === 'both' ||
      align === 'distribute' ||
      items.some((item) => item.kind === 'text' && item.text === ' ' && item.shrink))
  ) {
    // Latin interword spacing and non-Japanese punctuation.
    const tail = items[visible - 1]
    const terminal = tail.kind === 'text' ? (tail.shrink ?? 0) : 0
    let capacity = 0
    for (let i = start; i < visible - 1; i++) {
      const item = items[i]
      if (item.kind === 'text') capacity += item.shrink ?? 0
    }
    const excess = used - end - terminal
    const hang = metrics.hangClosing && visible > 1 && excess > capacity + 0.01 ? terminal : 0
    const fraction = capacity ? Math.min(1, Math.max(0, excess - hang) / capacity) : 0
    let shift = 0
    for (let i = start; i < items.length; i++) {
      const item = items[i]
      item.x -= shift
      if (item.kind !== 'text' || !item.shrink) continue
      const removed = item.shrink * (item === tail ? 1 : fraction)
      item.width -= removed
      shift += removed
    }
    extra = Math.max(0, end - used + shift)
  }
  let offset = align === 'center' ? extra / 2 : align === 'right' || align === 'end' ? extra : 0
  let gaps = 0,
    preferred = 0
  // Interword spaces stretch first. Relative to an ordinary 1/64-em
  // gap, their preferred extra room is half a space less that allowance.
  // Any remaining surplus is shared with the space after the note mark.
  const noteStart =
    metrics.footnote && !start && align === 'both' && startsWithNote(items)
      ? afterSpaces(items, 1)
      : 0
  const stretch = (i: number, item: TextItem) => {
    // With wordWrap off, expand the word spaces to the face's
    // average advance before sharing the rest between letters.
    if (letters && gap(item.text))
      return Math.max(
        0,
        item.font.size * (measurement?.scriptAverage(item.font, true) ?? 0) - item.width,
      )
    if (balanced || mixed) {
      const next = items[i + 1]
      // A balanced letter boundary has the same initial allowance
      // as adjacent Asian cells, except at an already expanded gap.
      if (balanced)
        return !item.spaceStretch && plainText(next) && !next.autoGap ? next.font.size / 64 : 0
      return (item.font.japanese || item.font.chinese) &&
        plainText(next) &&
        (next.font.japanese || next.font.chinese) &&
        !next.autoGap
        ? next.font.size / 64
        : 0
    }
    return noteStart > 1 && i > noteStart && item.text === ' ' && !item.font.spacing
      ? Math.max(0, item.width / 2 - item.font.size / 64)
      : 0
  }
  let hanSpaces = false
  if (justify && !japanese && !western) {
    let asian = false,
      han = false,
      spaces = 0
    for (let i = start; i < visible; i++) {
      const item = items[i]
      if (item.kind !== 'text') continue
      if (gap(item.text)) {
        if (!letters) gaps++
        if (i && item.text === ' ' && plainText(item) && plainText(items[i - 1])) spaces++
        preferred += stretch(i, item)
      } else if (metrics.westernLayout && (item.font.chinese || item.font.japanese)) asian = true
      else if (
        !han &&
        (metrics.legacy
          ? item.font.chinese && item.font.markScript
          : item.font.chinese || item.font.japanese) &&
        /\p{Script=Han}/u.test(item.text)
      )
        han = true
    }
    // On an uncompressed line with Han text an interior word space shares
    // one interval with its preceding word. Keep indentation, trailing
    // spaces, notes and list labels on their own spacing rules.
    hanSpaces =
      han &&
      spaces > 0 &&
      spaces === gaps &&
      !start &&
      !marker &&
      !noteStart &&
      !metrics.vertical &&
      visible === items.length
    // Western justification stretches spaces. Unspaced ideographs
    // keep their natural advances unless distribution was requested.
    if ((asian || (fallback && !letters)) && !gaps && align === 'both') extra = 0
  }
  // Split Latin fragments into clusters only for interletter spacing.
  if (justify && (distribute || letters) && !words && measurement && !gaps && extra > 0.001) {
    let single = (western || spaced) && visible - start === 1
    const expanded: Item[] = []
    for (let i = 0; i < items.length; i++) {
      const item = items[i]
      if (
        i >= start &&
        i < visible &&
        (i || !marker) &&
        distributable(item) &&
        item.text.length > 1
      ) {
        const index = expanded.length
        const count = measurement.splitWord(item, expanded)
        // Only the first cluster inherits a preceding DE/DN gap.
        const first = expanded[index]
        if (balanced && item.autoGap && first?.kind === 'text') first.autoGap = item.autoGap
        single &&= count === 1
      } else expanded.push(item)
    }
    // A lone grapheme or ligature has no interval to stretch.
    if (single) offset = extra / 2
    visible += expanded.length - items.length
    items = expanded
  }
  // Formatting does not add justification opportunities inside
  // Western words, or after a Chinese opening quote.
  const latinWords = !distribute && metrics.latinWords
  let joined: Set<number> | undefined
  if (letters) {
    // A zero-width break creates no additional interval.
    for (let i = start; i + 1 < visible; i++) {
      const item = items[i]
      if (item.kind === 'text' && item.text === '\u200b') (joined ??= new Set()).add(i)
    }
  }
  if (justify && extra && (spaced || ((japanese || hanSpaces) && align === 'both'))) {
    if (hanSpaces) gaps = 0
    for (let i = start; i + 1 < visible; i++) {
      const word = items[i + 1]
      const prior = items[i]
      if (!plainText(prior) || !plainText(word)) continue
      if (classic) {
        // The first separator shares one interval with its Western
        // word. Subsequent spaces participate independently.
        if (
          wordFragment(prior, latinWords) &&
          !gbCell(prior.text, prior.font) &&
          (word.text === ' ' || (wordFragment(word, latinWords) && !gbCell(word.text, word.font)))
        )
          (joined ??= new Set()).add(i)
        continue
      }
      if (mixed || spaced) {
        // Automatic script gaps and spaces are already expanded.
        // Give adjacent Asian cells their 1/64-em allowance before
        // sharing any remaining surplus across all open intervals.
        if (
          !balanced &&
          !word.autoGap &&
          prior.text !== ' ' &&
          (word.text === ' ' || wordFragment(prior, latinWords) || wordFragment(word, latinWords))
        )
          (joined ??= new Set()).add(i)
        else preferred += stretch(i, prior)
        continue
      }
      if (
        hanSpaces
          ? word.text === ' ' || joinedAscii(prior.text, word.text)
          : (prior.font.chineseLanguage &&
              word.font.chineseLanguage &&
              /^[“‘]$/u.test(prior.text) &&
              /^[a-z0-9]/i.test(word.text)) ||
            (metrics.wordSpacing === 'modern' &&
              prior.font.japaneseLatin &&
              word.font.japaneseLatin &&
              joinedWestern(items, i, prior.text, word.text))
      )
        (joined ??= new Set()).add(i)
    }
  }
  const intervals = visible - start - 1 - (joined?.size ?? 0)
  // A word can span runs. Center it only after joining all its parts.
  if (words && !gaps && !intervals) offset = extra / 2
  const fraction = preferred ? Math.min(1, extra / preferred) : 0
  const share = Math.max(0, extra - preferred) / Math.max(1, gaps || intervals)
  for (let i = 0; i < items.length; i++) {
    const item = items[i]
    item.x += offset
    // Classic Japanese placement shortens the preceding advance. Do this
    // only after pair kerning and justification have shared the bearings,
    // keeping both marks selectable even under full compression.
    const prior = items[i - 1],
      next = items[i + 1]
    if (
      item.kind === 'text' &&
      item.inkOffset &&
      !item.font.openTypePairs &&
      leadingMark.test(item.text) &&
      i > start &&
      prior?.kind === 'text' &&
      prior.font.japanese &&
      prior.text !== '\t' &&
      !prior.fitted &&
      (leadingMark.test(prior.text) || (next?.kind === 'text' && leadingMark.test(next.text))) &&
      prior.width > -item.inkOffset
    ) {
      prior.naturalWidth ??= prior.width
      prior.width += item.inkOffset
      item.x += item.inkOffset
      item.width -= item.inkOffset
      item.inkOffset = undefined
    }
    item.y =
      item.kind === 'text'
        ? baseline +
          (centerColumn ? cellAscent(item.font) - cellHeight(item.font) / 2 : 0) -
          (item.font.vertical ? cellAscent(item.font) : selectionBaseline(item.font.size)) -
          item.font.shift
        : metrics.vertical
          ? baseline - item.height / 2
          : item.kind === 'formula'
            ? baseline - item.box.above * item.scale
            : pictureBottom - item.height
    if (item.kind === 'image') {
      // Rotated ink can descend below an automatic line. Exact
      // spacing and legacy picture cells still constrain both edges.
      if (item.picture && !metrics.vertical)
        item.picture.clip = {
          y: -item.y,
          height: rule === 'exact' || metrics.legacy ? height : undefined,
        }
      else if (inline && item.fill.namespaceURI && item.height > baseline)
        item.clipTop = item.height - baseline
    }
    if (justify && i >= start && ((!japanese && !distribute) || i + 1 < visible)) {
      if (gaps === 0 && intervals > 0 && !joined?.has(i))
        offset +=
          share +
          ((mixed || balanced || letters) && fraction && plainText(item)
            ? fraction * stretch(i, item)
            : 0)
      else if (gaps && item.kind === 'text' && gap(item.text))
        offset += share + fraction * stretch(i, item)
    }
  }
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
      Math.abs(prev.x + prev.width - item.x) < 0.001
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
          (font.chinese && (punctuation(left) || punctuation(right) || gbCell(right, font)))) &&
        measurement?.cellProfile(font)?.substitute
      ) {
        spans ??= [{ start: 0, end: start, x: 0, font }]
        spans.push({ start, end: start + text.length, x: prev.width, font })
        prev.caseSpans = spans
      } else if (spans) spans[spans.length - 1].end += text.length
      prev.text += item.text
      prev.width += item.width
    } else {
      spans = undefined
      compact.push(item)
    }
    previousAdjusted = adjusted
  }

  if (underlined && !metrics.vertical && (compact.length > 1 || underlineEnd < Infinity))
    underlineRuns(compact, underlineEnd)
  if (decorated) characterBorders(compact)
  return { items: compact, height, breakHint, baseline }
}
