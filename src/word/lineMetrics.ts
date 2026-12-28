import { get, num } from '../container/package.js'
import { sourceMetrics } from '../fonts/metrics.js'
import { ascent as cellAscent, cellHeight, selectionBaseline, verticalInset } from './characters.js'
import type { Item } from './model.js'
import { markerAscent, twips, number, type Font } from './styles.js'
import { snapWordLength } from './typography.js'
import { verticalPitch } from './vertical.js'
import { plainText } from './wordBreaks.js'

export interface LineMetrics {
  vertical?: boolean
  exactRuby?: boolean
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

function raisedLabel(items: Item[], marker: Font, metrics: LineMetrics) {
  const { rule, grid } = metrics
  // An ASCII number may share the East Asian body family under a
  // localized name. Its larger CHPX size needs separate top clearance.
  return (
    marker.legacyCell &&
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
  )
}

function labelAscent(items: Item[], marker: Font, metrics: LineMetrics) {
  const { rule, grid } = metrics
  const minimum = rule === 'atLeast' && !metrics.legacy
  if (
    metrics.vertical ||
    marker.shift ||
    (!minimum && rule !== 'auto') ||
    items.length < 2 ||
    items[0].kind !== 'text' ||
    items[0].font !== marker
  )
    return
  // The label can raise the shared baseline, but the body supplies
  // the descent. A measured body cell is needed for grid and minimum
  // spacing, and for East Asian text outside the legacy layout.
  let measured = false,
    asian = false
  for (const [i, item] of items.entries()) {
    if (item.kind !== 'text' || item.font.vertical) return
    if (item.font.eastAsianCell || item.font.japanese) asian = true
    if (!measured && i && item.font.ascent !== undefined && item.text.trim()) measured = true
  }
  if (!grid && metrics.legacy && asian) return
  if ((grid || minimum || asian) && !measured) return
  return markerAscent(marker)
}

export function measureLine(
  items: Item[],
  metrics: LineMetrics,
  last: boolean,
  marker?: Font,
  breakFont?: Font,
) {
  const { base, rule, grid, spacing } = metrics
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
  const raisedMarker = marker && raisedLabel(items, marker, metrics)
  const labelTop = marker && labelAscent(items, marker, metrics)
  let dominant: Font | undefined
  let columnAbove = 0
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
        if (item.ruby?.column) columnAbove = Math.max(columnAbove, item.ruby.column.above)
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
  // The reading sits to the right of the common center of a vertical
  // line. Reserve its overhang on that side only, before grid snapping.
  const overhang = Math.max(0, columnAbove - tallestCell / 2)
  if (overhang) natural = Math.max(natural, tallestCell + overhang)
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
      ? snapWordLength(twips(spacing, natural), metrics.legacy)
      : rule === 'atLeast'
        ? Math.max(natural, snapWordLength(twips(spacing), metrics.legacy))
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
      height = Math.max(1, snapped, grid ? line : snapWordLength(twips(spacing), metrics.legacy))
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
    baseline = metrics.exactRuby ? height * 0.8 : (occupied + extra + overhang) / 2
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
  return {
    height,
    baseline,
    centerColumn,
    pictureBottom,
    inline,
    hasPicture,
    start,
    underlined,
    decorated,
  }
}

export type LineBox = ReturnType<typeof measureLine>

export function placeAtBaseline(item: Item, box: LineBox, metrics: LineMetrics) {
  const { height, baseline, centerColumn, pictureBottom, inline } = box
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
        height: metrics.rule === 'exact' || metrics.legacy ? height : undefined,
      }
    else if (inline && item.fill.namespaceURI && item.height > baseline)
      item.clipTop = item.height - baseline
  }
}
