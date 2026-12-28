import type { Cell, Sheet, Picture } from '../../api.js'
import {
  cellMetrics,
  cellPadding,
  cellIndents,
  cellRotations,
  displayText,
  hiddenZeros,
  gridCell,
  hasFormatSpacing,
  wrappedFill,
  invalidNumber,
  numericDate,
  fitColumnText,
  markerGrid,
  textFill,
  measureBox,
  orientedSize,
  richCells,
  rotationAxes,
  paintCellText,
  sheetMetrics,
  shrinkToFit,
} from '../../spreadsheet/typography.js'
import { offsets } from './axis.js'

export { gridCell, cellRotations, paintCellText, rotationAxes, richCells }
export { diagonalLine, limitIndent } from '../../spreadsheet/typography.js'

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

export function contentWidth(cell: Cell, rotation = 0) {
  const { inset, width } = cellMetrics(cell)
  const advance = width(cell.text)
  if (!rotation) return inset + advance
  // The same projection as column AutoFit, without a live layout
  // probe for each offscreen label bordering a visible gap.
  const { cos, sin } = rotationAxes(rotation)
  let pitch = parseFloat(cell.style?.lineHeight ?? '') || 0
  for (const run of richCells.get(cell) ?? [])
    if (run.style.lineHeight?.endsWith('px'))
      pitch = Math.max(pitch, parseFloat(run.style.lineHeight))
  return inset + advance * cos + pitch * sin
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

export function visibleValue(
  cell: Cell | undefined,
  width: number,
  box?: HTMLElement,
  sheet?: Sheet,
) {
  if (!cell || hiddenZeros.has(cell)) return ''
  cell = gridCell(cell)
  if ((!cell.text || !cell.numberKind) && !hasFormatSpacing(cell)) return displayText(cell.text)
  const invalid = invalidNumber(cell)
  if (cellRotations.has(cell) && !invalid) return displayText(cell.text)
  const metrics = cellMetrics(cell)
  const available = width - metrics.inset
  const fits = (label: string) => metrics.width(label) <= available + 0.5
  const { spacing } = metrics
  if (spacing) {
    if (!cell.numberKind || fits(cell.text)) {
      const { left, right, fill, at = cell.text.length } = spacing
      if (box) {
        if (left) box.style.paddingLeft = cellPadding(cell.style, 'paddingLeft') + left + 'px'
        if (right) box.style.paddingRight = cellPadding(cell.style, 'paddingRight') + right + 'px'
      }
      if (!fill || !Number.isFinite(available)) return cell.text
      if (cell.numberKind) return fillText(cell.text, fill, at, available, metrics.width)
      const target = textFill(cell, sheet, fill, available + left + right - 0.5)
      if (!target) return cell.text
      // A leading fill can disappear entirely. A fill following text
      // uses the same overflow markers as a formatted number.
      if (target === 'overflow')
        return at ? overflowValue(cell, available, metrics, sheet, box) : cell.text
      const repeated = fill.repeat(target.count)
      if (box) {
        const room = Math.min(target.width, Math.max(0, available - metrics.width(cell.text)))
        box.style.setProperty(
          '--folio-fill-spacing',
          (room - metrics.width(repeated)) / target.count + spacing.tracking + 'px',
        )
      }
      return cell.text.slice(0, at) + repeated + cell.text.slice(at)
    }
  } else if (
    !invalid &&
    sheet &&
    Number.isFinite(available) &&
    ((cell.numberKind === 'number' && /^-?[0-9][0-9,.]*$/.test(cell.text)) || numericDate(cell))
  ) {
    // General chooses precision from whole digit positions before
    // indentation. Fit the resulting glyphs on the same grid as markers.
    const { advance, pad } = markerGrid(cell, sheet)
    // Cell borders are painted on the grid. Only the text box
    // loses that space when a numeric label is drawn.
    const interior =
      cell.numberKind === 'number'
        ? width - cellPadding(cell.style, 'paddingLeft') - cellPadding(cell.style, 'paddingRight')
        : available
    let room = interior - 2 * pad - 0.5
    let label: string | undefined = cell.text
    if (cell.general) {
      const full = room + Math.abs(cellIndents.get(cell) ?? 0)
      // Reserve the minus at its own advance, then count whole digits.
      const sign = cell.text.startsWith('-') ? advance('-') / 2 : 0
      const positions = Math.floor((full - sign) / Math.max(1, advance('0') / 2))
      label = fitGeneral(cell.text, positions + (sign ? 1 : 0), () => true)
    }
    if (label) {
      for (const ch of label) {
        room -= advance(ch) / 2
        if (room < 0) break
      }
      if (room >= 0) {
        if (box) {
          const extra = metrics.width(label) - available
          if (extra > 0) box.style.letterSpacing = -extra / label.length + 'px'
        }
        return label
      }
    }
    return overflowValue(cell, interior, metrics, sheet, box)
  } else if (cell.general && !invalid) {
    const positions = Math.floor((available + 0.5) / Math.max(1, metrics.width('0')))
    const compact = fitGeneral(cell.text, positions, fits)
    if (compact) return compact
  } else if (!invalid && fits(cell.text)) return displayText(cell.text)
  return overflowValue(cell, available, metrics, sheet, box)
}

function overflowValue(
  cell: Cell,
  available: number,
  metrics: ReturnType<typeof cellMetrics>,
  sheet?: Sheet,
  box?: HTMLElement,
) {
  const { spacing } = metrics
  // Fit markers are only a visual cue. Copy, search and the value bar use cell.text.
  const { step, pad, spacing: tracking } = markerGrid(cell, sheet)
  // Markers span the column. Undo indentation and format spacers
  // before replacing the default 2px insets.
  const indent = cellIndents.get(cell) ?? 0
  const room =
    available + Math.abs(indent) + (spacing ? spacing.left + spacing.right : 0) - 2 * pad - 0.5
  const count = Math.min(256, Math.max(0, Math.floor(room / step)))
  if (box && count) {
    // The substitute's natural advance can clip the first or last marker.
    box.style.letterSpacing = tracking + step - metrics.width('#') + 'px'
    box.style.paddingLeft =
      Math.max(0, cellPadding(cell.style, 'paddingLeft') + pad - Math.max(0, indent)) + 'px'
    box.style.paddingRight =
      Math.max(0, cellPadding(cell.style, 'paddingRight') + pad + 0.5 + Math.min(0, indent)) + 'px'
  }
  return '#'.repeat(count)
}

// Use the same final face, run widths and insets as column AutoFit. Keep
// the unscaled value for search, the value bar, and subsequent resizes.
export function fittedLabel(cell: Cell | undefined, width: number) {
  if (
    !cell?.text ||
    !shrinkToFit.has(cell) ||
    invalidNumber(cell) ||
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
    for (const { row, col, cell: source } of sheet.entries()) {
      const first = axis === 'row' ? row : col
      const end = first + (axis === 'row' ? (source.rowSpan ?? 1) : (source.colSpan ?? 1))
      if (index < first || index >= end || hiddenZeros.has(source)) continue
      const cell = gridCell(source)
      if (!cell.text) continue
      const width = cols[col + (cell.centerAcross ?? cell.colSpan ?? 1)] - cols[col]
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
        measureBox(
          probe,
          cell,
          width,
          wrappedFill(cell) ? undefined : visibleValue(cell, width, undefined, sheet),
          axis === 'column' ? height : undefined,
        )
        const style = getComputedStyle(probe)
        if (rotation) {
          const extent = floors
            ? orientedSize(style, rotation, cell, floors.grid)
            : orientedSize(style, rotation)
          size = axis === 'row' ? extent.height : extent.width + cellMetrics(cell).inset
        } else size = parseFloat(style.height)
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
