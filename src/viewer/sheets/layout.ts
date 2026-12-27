import type { Cell, Sheet, Picture } from '../../api.js'
import {
  cellMetrics,
  cellPadding,
  cellRotations,
  displayText,
  fitColumnText,
  measureBox,
  paintCellText,
  sheetMetrics,
  shrinkToFit,
} from '../../spreadsheet/typography.js'
import { offsets } from './axis.js'

export { cellRotations, paintCellText }

// Orient only the label. The cell keeps its borders, hit area and pane clips.
export function orientLabel(box: HTMLElement, rotation: number, width: number, height: number) {
  const label = document.createElement('span')
  const horizontal = box.style.textAlign
  const vertical = box.style.verticalAlign
  const wrap = box.style.whiteSpace === 'pre-wrap'
  box.style.gridTemplate = '100% / 100%'
  label.style.justifySelf = horizontal === 'center' || horizontal === 'right' ? horizontal : 'left'
  label.style.alignSelf = vertical === 'top' ? 'start' : vertical === 'middle' ? 'center' : 'end'
  label.style.width = 'max-content'
  if (rotation === 255) {
    // Stack upright graphemes in a single selectable text flow. A fixed
    // height wraps into columns. Hard line breaks also start new columns.
    label.style.writingMode = 'vertical-rl'
    label.style.textOrientation = 'upright'
    label.style.lineBreak = 'anywhere'
    label.style.textAlign = label.style.alignSelf
    label.style.height = wrap ? '100%' : 'max-content'
    label.style.minHeight = '0'
  } else {
    // Values 1..90 turn counterclockwise, 91..180 turn clockwise.
    const angle = rotation <= 90 ? -rotation : rotation - 90
    const theta = (Math.abs(angle) * Math.PI) / 180
    const cos = Math.cos(theta),
      sin = Math.sin(theta)
    // Use the length of a line through the center as an approximate wrap limit.
    if (wrap) label.style.maxWidth = Math.min(width / cos, height / sin) + 'px'
    // A rotated w by h label occupies (w cos + h sin) by (h cos + w sin).
    // Offset its center by half the change along each aligned edge. A
    // quarter turn swaps the percentage axes without forcing DOM layout.
    const x = horizontal === 'center' ? 0 : horizontal === 'right' ? -50 : 50
    const y = vertical === 'middle' ? 0 : vertical === 'top' ? 50 : -50
    label.style.transform =
      `translate(${x * (cos - 1)}%, ${y * (cos - 1)}%) ` +
      `rotate(90deg) translate(${y * sin}%, ${-x * sin}%) rotate(${angle - 90}deg)`
  }
  // The AutoFit probe already contains the formatted runs.
  while (box.firstChild) label.append(box.firstChild)
  box.append(label)
  return label
}

export type Axis = 'row' | 'column'
// A missing entry uses the original picture. A collapsed one has no view.
type Overrides = Record<Axis, Map<number, number>> & { views?: Map<Picture, Picture | null> }

// Prefix sums of the resized cells only. A distant anchor costs one
// binary search regardless of how many cells precede it.
function movement(changes: ReadonlyMap<number, number>, size: (index: number) => number) {
  const indices = Array.from(changes.keys()).sort((a, b) => a - b)
  const sums = offsets(indices.length, (i) => changes.get(indices[i])! - size(indices[i]))
  return (index: number, fraction = 0) => {
    let lo = 0,
      hi = indices.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (indices[mid] < index) lo = mid + 1
      else hi = mid
    }
    return sums[lo] + (indices[lo] === index ? fraction * (sums[lo + 1] - sums[lo]) : 0)
  }
}

// Size overrides are scoped to the opened workbook. Keep the parsed Sheet immutable.
export function sheetLayout() {
  const changes = new Map<Sheet, Overrides>()
  function picture(sheet: Sheet, item: Picture) {
    const view = changes.get(sheet)?.views?.get(item)
    return view === null ? undefined : (view ?? item)
  }
  return {
    picture,
    sizes(sheet: Sheet) {
      const current = changes.get(sheet)
      const rows = offsets(sheet.rows, (i) => current?.row.get(i) ?? sheet.rowHeight(i))
      const cols = offsets(sheet.columns, (i) => current?.column.get(i) ?? sheet.columnWidth(i))
      let width = cols[sheet.columns],
        height = rows[sheet.rows]
      let pictures = sheet.pictures
      if (current && pictures.length) {
        const anchors = sheetMetrics.get(sheet)?.anchors
        if (anchors?.size && !current.views) {
          const x = movement(current.column, (i) => sheet.columnWidth(i)),
            y = movement(current.row, (i) => sheet.rowHeight(i))
          current.views = new Map()
          for (const [item, place] of anchors) {
            const view = place(x, y)
            if (view !== item) current.views.set(item, view ?? null)
          }
        }
        // A fixed picture can extend past the last cell after shrinking.
        pictures = []
        for (const item of sheet.pictures) {
          const view = picture(sheet, item)
          if (!view) continue
          pictures.push(view)
          const right = cols[view.col] + view.x + view.width,
            bottom = rows[view.row] + view.y + view.height
          if (right > width) width = right
          if (bottom > height) height = bottom
        }
      }
      return { rows, cols, width, height, pictures }
    },
    resize(sheet: Sheet, axis: Axis, index: number, value: number) {
      const current: Overrides = changes.get(sheet) ?? {
        row: new Map<number, number>(),
        column: new Map<number, number>(),
      }
      current.views = undefined
      const original = axis === 'row' ? sheet.rowHeight(index) : sheet.columnWidth(index)
      if (Math.abs(value - original) < 0.01) current[axis].delete(index)
      else current[axis].set(index, value)
      if (current.row.size + current.column.size === 0) changes.delete(sheet)
      else changes.set(sheet, current)
    },
    get changed() {
      return changes.size > 0
    },
    reset: () => changes.clear(),
  }
}

export function contentWidth(cell: Cell, text = cell.text) {
  const { inset, width } = cellMetrics(cell)
  return inset + width(text)
}

// General has eleven positions including the decimal point. The leading
// minus uses space in the column, but does not reduce that precision cap.
// Decimal rounding here avoids binary toFixed errors at half-way values.
const decimals: Intl.NumberFormat[] = []

function fitGeneral(text: string, positions: number, fits: (label: string) => boolean) {
  const value = Number(text)
  if (!Number.isFinite(value)) return
  const magnitude = Math.abs(value)
  const sign = value < 0 ? 1 : 0
  const limit = Math.min(11, positions - sign)
  if (text.length <= limit + sign && !/[eE]/.test(text) && fits(text)) return text
  const digits = String(Math.trunc(magnitude)).length
  if (magnitude < 1e11 && digits <= limit) {
    for (let n = Math.max(0, limit - digits - 1); n >= 0; n--) {
      const formatter = (decimals[n] ??= new Intl.NumberFormat('en-US', {
        maximumFractionDigits: n,
        useGrouping: false,
      }))
      const label = formatter.format(value)
      const rounded = Number(label)
      // Very small decimals switch to scientific if a digit would be lost.
      if ((magnitude < 1e-4 && rounded !== value) || (value && !rounded)) break
      if (label.length <= limit + sign && fits(label)) return label
    }
  }
  if (!value || limit < 5) return
  for (let n = Math.max(0, limit - 6); n >= 0; n--) {
    const [mantissa, exponent] = value.toExponential(n).split('e')
    const label = Number(mantissa) + 'E' + exponent[0] + exponent.slice(1).padStart(2, '0')
    if (label.length <= limit + sign && fits(label)) return label
  }
}

// A repeated run can kern or form ligatures. Check the estimate against
// the whole label, with a bound for wide merges and tiny characters.
function fillText(
  text: string,
  fill: string,
  at: number,
  available: number,
  width: (s: string) => number,
) {
  const step = width(fill)
  if (!(step > 0)) return text
  const label = (n: number) => text.slice(0, at) + fill.repeat(n) + text.slice(at)
  const fits = (n: number) => width(label(n)) <= available
  let high = 1025,
    low = Math.min(high - 1, Math.max(0, Math.floor((available - width(text)) / step)))
  if (!fits(low)) {
    high = low
    low = 0
  } else if (low === high - 1 || !fits(low + 1)) return label(low)
  while (low + 1 < high) {
    const n = Math.floor((low + high) / 2)
    if (fits(n)) low = n
    else high = n
  }
  return label(low)
}

export function visibleValue(cell: Cell | undefined, width: number, box?: HTMLElement) {
  if (!cell?.text) return ''
  if (!cell.numberKind || (cellRotations.has(cell) && cell.numberKind !== 'invalid-date'))
    return displayText(cell.text)
  const metrics = cellMetrics(cell)
  const available = width - metrics.inset
  const fits = (label: string) => metrics.width(label) <= available + 0.5
  const { spacing } = metrics
  if (spacing) {
    if (fits(cell.text)) {
      const { left, right, fill, at = cell.text.length } = spacing
      if (box) {
        if (left) box.style.paddingLeft = cellPadding(cell.style, 'paddingLeft') + left + 'px'
        if (right) box.style.paddingRight = cellPadding(cell.style, 'paddingRight') + right + 'px'
      }
      return fill && Number.isFinite(available)
        ? fillText(cell.text, fill, at, available, metrics.width)
        : cell.text
    }
  } else if (cell.general && cell.numberKind !== 'invalid-date') {
    const positions = Math.floor((available + 0.5) / Math.max(1, metrics.width('0')))
    const compact = fitGeneral(cell.text, positions, fits)
    if (compact) return compact
  } else if (cell.numberKind !== 'invalid-date' && fits(cell.text)) return displayText(cell.text)
  // Fit markers are only a visual cue. Copy, search and the value bar use cell.text.
  const hashWidth = metrics.width('#')
  const room = available + (spacing ? spacing.left + spacing.right : 0)
  return '#'.repeat(Math.min(256, Math.max(1, Math.floor(room / Math.max(1, hashWidth)))))
}

// Use the same final face, run widths and insets as column AutoFit. Keep
// the unscaled value for search, the value bar, and subsequent resizes.
export function fittedLabel(cell: Cell | undefined, width: number) {
  if (
    !cell?.text ||
    !shrinkToFit.has(cell) ||
    cell.numberKind === 'invalid-date' ||
    cell.style?.color === 'transparent' ||
    cell.style?.whiteSpace === 'pre-wrap' ||
    /[\r\n]/.test(cell.text)
  )
    return
  const metrics = cellMetrics(cell)
  const available = width - metrics.inset
  if (available <= 0) return { text: '' }
  const text = cell.general ? visibleValue(cell, Infinity) : cell.text
  const natural = metrics.width(text)
  const scale = natural > available ? available / natural : undefined
  // The ordinary number painter also sets edge padding and expands fills.
  return { scale, text: metrics.spacing ? undefined : text }
}

// Excel draws horizontal rules inside the line pitch. If only the rules
// make the line too tall, share the lost leading across both edges.
// Keep the last line in that track even when earlier lines overflow.
export function fitLeading(box: HTMLElement, style: Cell['style'], height: number) {
  if (
    !style?.lineHeight?.endsWith('px') ||
    (!style.borderTop && !style.borderBottom) ||
    (style.verticalAlign && style.verticalAlign !== 'bottom')
  )
    return
  const room = height - parseFloat(style.paddingTop ?? '1') - parseFloat(style.paddingBottom ?? '1')
  const rules = parseFloat(style.borderTop ?? '0') + parseFloat(style.borderBottom ?? '0')
  const pitch = parseFloat(style.lineHeight)
  if (room >= pitch && room - rules < pitch) {
    box.style.gridTemplateRows = style.lineHeight
    box.style.alignContent = 'center'
    box.style.alignItems = 'unsafe end'
  }
}

export function scaledLabel(box: HTMLElement, ratio: number) {
  const label = document.createElement('span')
  const align = box.style.textAlign
  const x = align === 'center' || align === 'right' ? align : 'left'
  const y = box.style.verticalAlign || 'bottom'
  // Align the unscaled grid track first, preserving that edge as the
  // transform origin even when the track overflows the cell.
  box.style.gridTemplateColumns = 'max-content'
  box.style.justifyContent = 'unsafe ' + x
  label.style.display = 'grid'
  label.style.transform = 'scale(' + ratio + ')'
  label.style.transformOrigin = x + ' ' + (y === 'top' || y === 'bottom' ? y : 'center')
  box.replaceChildren(label)
  return label
}

export function autoFit(
  sheet: Sheet,
  axis: Axis,
  index: number,
  rows: Float64Array,
  cols: Float64Array,
) {
  const floors = axis === 'row' && sheetMetrics.get(sheet)
  let required = floors ? (floors.exceptions?.get(index) ?? floors.standard ?? 0) : 0
  // Bind the temporary measurement box only for rows and oriented labels.
  const probe = document.createElement('div')
  probe.className = 'cell'
  const host = document.createElement('div')
  host.className = 'grid measure'
  host.append(probe)
  try {
    for (const { row, col, cell } of sheet.entries()) {
      const first = axis === 'row' ? row : col
      const end = first + (axis === 'row' ? (cell.rowSpan ?? 1) : (cell.colSpan ?? 1))
      if (index < first || index >= end || !cell.text) continue
      const width = cols[col + (cell.colSpan ?? 1)] - cols[col]
      const height = rows[row + (cell.rowSpan ?? 1)] - rows[row]
      if (!width || !height) continue
      const sizes = axis === 'row' ? rows : cols
      // Only assign the part of a merged cell that the other rows/columns do not cover.
      const occupied = sizes[end] - sizes[first] - (sizes[index + 1] - sizes[index])
      let size
      const rotation = cellRotations.get(cell)
      if (axis === 'column' && !rotation) {
        const metrics = cellMetrics(cell)
        const label = cell.general ? visibleValue(cell, Infinity) : cell.text
        // A decimal point or minus may be narrower than the General
        // positions reserved for it. Leave room for both width tests.
        const positions = cell.general ? label.length * Math.max(1, metrics.width('0')) : 0
        size = metrics.inset + fitColumnText(cell, Math.max(positions, metrics.width(label)))
      } else {
        if (!host.isConnected) document.body.append(host)
        measureBox(probe, cell, width, visibleValue(cell, width))
        if (rotation) {
          // For stacked column fitting keep the current row height.
          // Otherwise size to the rotated bounds of the natural lines.
          if (rotation === 255 && axis === 'column') probe.style.height = height + 'px'
          else probe.style.whiteSpace = 'pre'
          const label = orientLabel(probe, rotation, width, height)
          const rect = label.getBoundingClientRect()
          size =
            axis === 'column'
              ? rect.width + cellMetrics(cell).inset
              : rect.height +
                parseFloat(probe.style.paddingTop) +
                parseFloat(probe.style.paddingBottom)
        } else size = probe.getBoundingClientRect().height
      }
      required = Math.max(required, size - occupied)
    }
  } finally {
    host.remove()
  }
  if (floors) required += floors.extra?.get(index) ?? 0
  return required
    ? Math.ceil(required * 2) / 2
    : axis === 'row'
      ? sheet.rowHeight(index)
      : sheet.columnWidth(index)
}
