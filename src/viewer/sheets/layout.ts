import type { Cell, Sheet } from '../../api.js'
import { cellMetrics, displayText, measureBox } from '../../spreadsheet/typography.js'
import { offsets } from './axis.js'

export type Axis = 'row' | 'column'
type Overrides = Record<Axis, Map<number, number>>

// Size overrides are scoped to the opened workbook. Keep the parsed Sheet immutable.
export function sheetLayout() {
  const changes = new Map<Sheet, Overrides>()
  return {
    sizes(sheet: Sheet) {
      const current = changes.get(sheet)
      return {
        rows: offsets(sheet.rows, (i) => current?.row.get(i) ?? sheet.rowHeight(i)),
        cols: offsets(sheet.columns, (i) => current?.column.get(i) ?? sheet.columnWidth(i)),
      }
    },
    resize(sheet: Sheet, axis: Axis, index: number, value: number) {
      const current = changes.get(sheet) ?? {
        row: new Map<number, number>(),
        column: new Map<number, number>(),
      }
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

// Excel's General format can reduce displayed precision to fit a narrow column.
// Never trim a significant integer digit or round a nonzero amount down to zero.
function fitGeneral(cell: Cell, fits: (label: string) => boolean) {
  const value = Number(cell.text)
  if (!Number.isFinite(value) || !value) return
  if (!Number.isInteger(value) && Math.abs(value) < 1e11) {
    const places = cell.text.split('.')[1]?.length ?? 0
    for (let n = Math.min(14, places - 1); n >= 0; n--) {
      const rounded = Number(value.toFixed(n))
      if (!rounded) break
      const label = String(rounded)
      if (!label.includes('e') && fits(label)) return label
    }
  }
  for (let n = 9; n >= 0; n--) {
    const [mantissa, exponent] = value.toExponential(n).split('e')
    const label = Number(mantissa) + 'E' + exponent[0] + exponent.slice(1).padStart(2, '0')
    if (fits(label)) return label
  }
}

export function visibleValue(cell: Cell | undefined, width: number) {
  if (!cell?.text) return ''
  if (!cell.numberKind) return displayText(cell.text)
  const metrics = cellMetrics(cell)
  const available = width - metrics.inset
  const fits = (label: string) => metrics.width(label) <= available + 0.5
  if (cell.numberKind !== 'invalid-date' && fits(cell.text)) return displayText(cell.text)
  if (cell.general) {
    const compact = fitGeneral(cell, fits)
    if (compact) return compact
  }
  // Fit markers are only a visual cue. Copy, search and the value bar use cell.text.
  const hashWidth = metrics.width('#')
  return '#'.repeat(Math.min(256, Math.max(1, Math.floor(available / Math.max(1, hashWidth)))))
}

export function autoFit(
  sheet: Sheet,
  axis: Axis,
  index: number,
  rows: Float64Array,
  cols: Float64Array,
) {
  let required = 0
  // A single temporary cell measures browser line breaks, including East Asian
  // text and explicit newlines. Column fitting only needs the longest line.
  const probe = document.createElement('div')
  probe.className = 'cell'
  const host = document.createElement('div')
  if (axis === 'row') {
    host.className = 'grid measure'
    host.append(probe)
    document.body.append(host)
  }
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
      if (axis === 'column') size = contentWidth(cell) + 3
      else {
        measureBox(probe, cell, width, visibleValue(cell, width))
        size = probe.getBoundingClientRect().height
      }
      required = Math.max(required, size - occupied)
    }
  } finally {
    host.remove()
  }
  return required
    ? Math.ceil(required)
    : axis === 'row'
      ? sheet.rowHeight(index)
      : sheet.columnWidth(index)
}
