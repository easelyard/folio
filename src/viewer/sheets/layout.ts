import type { Cell, Sheet } from '../../api.js'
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

const metrics = document.createElement('canvas').getContext('2d')
export function contentWidth(cell: Cell, text = cell.text) {
  if (!metrics) throw Error('Canvas unavailable')
  const style = cell.style
  metrics.font = [
    style?.fontStyle ?? 'normal',
    style?.fontWeight ?? 'normal',
    style?.fontSize ?? '14px',
    style?.fontFamily ?? 'Arial, "Microsoft YaHei", sans-serif',
  ].join(' ')
  let width = 0
  for (const part of text.split(/\r?\n/)) width = Math.max(width, metrics.measureText(part).width)
  // Match the grid margins, including indent and wide-border adjustments.
  const pad = Number.parseFloat(style?.paddingLeft ?? '2')
  const fontSize = Number.parseFloat(style?.fontSize ?? '14')
  const left = style?.paddingLeft?.endsWith('em')
    ? pad * fontSize * (style.fontSize?.endsWith('pt') ? 4 / 3 : 1)
    : pad
  return (
    width +
    left +
    Number.parseFloat(style?.paddingRight ?? '2') +
    (parseFloat(style?.borderLeft ?? '') || 0) +
    (parseFloat(style?.borderRight ?? '') || 0)
  )
}

// Excel's General format can reduce displayed precision to fit a narrow column.
// Never trim a significant integer digit or round a nonzero amount down to zero.
function fitGeneral(cell: Cell, width: number) {
  const value = Number(cell.text)
  if (!Number.isFinite(value) || !value) return
  const fits = (label: string) => contentWidth(cell, label) <= width + 0.5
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
  if (!cell?.numberKind || !cell.text) return cell?.text ?? ''
  if (cell.numberKind !== 'invalid-date' && contentWidth(cell) <= width + 0.5) return cell.text
  if (cell.general) {
    const compact = fitGeneral(cell, width)
    if (compact) return compact
  }
  // Fit markers are only a visual cue. Copy, search and the value bar use cell.text.
  const hashWidth = contentWidth(cell, '#') - contentWidth(cell, '')
  return '#'.repeat(Math.min(256, Math.max(1, Math.floor((width - 4) / Math.max(1, hashWidth)))))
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
        probe.removeAttribute('style')
        Object.assign(probe.style, cell.style)
        probe.style.width = width + 'px'
        probe.textContent = cell.text
        size = probe.offsetHeight + 1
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
