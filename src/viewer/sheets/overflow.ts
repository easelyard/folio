import type { Cell, Sheet } from '../../api.js'
import { cellRotations, contentWidth, rotationAxes, richCells } from './layout.js'

type Gap = [number, number]

function unoccupied(cell?: Cell) {
  return !cell || cell.blank
}

// A diagonal can cross the ordinary text in the neighboring column.
// Preserve the existing clipping of other rotations and merges.
function plain(cell?: Cell) {
  return (
    cell?.text &&
    !cell.numberKind &&
    !cellRotations.has(cell) &&
    !richCells.has(cell) &&
    !cell.colSpan &&
    !cell.rowSpan &&
    !cell.covered &&
    cell.style?.whiteSpace !== 'pre-wrap' &&
    !/[\r\n]/.test(cell.text)
  )
}

// A visible blank can contain part of a label that begins offscreen.
// Remember the two edge gaps for each visible row so a scroll across sparse
// columns does not repeatedly walk back to the start or end of a sheet.
export function overflowColumns(sheet: Sheet, cols: Float64Array) {
  let cache = new Map<number, Gap[]>()
  return (columns: number[], frozen: number) => {
    const previous = cache
    cache = new Map()
    const start = columns.find((i) => i >= frozen) ?? sheet.columns
    const end = columns.at(-1) ?? frozen - 1
    return (row: number) => {
      const gaps: Gap[] = []
      const blank = (i: number) => cols[i] === cols[i + 1] || unoccupied(sheet.cell(row, i))
      function neighbor(edge: number, left: boolean) {
        if (edge < frozen || (!left && edge === sheet.columns - 1)) return []
        if (left && edge === frozen) return []
        // The first visible value may contain a diagonal from an
        // offscreen neighbor. Reuse the same sparse gap if needed.
        if (edge !== sheet.columns && plain(sheet.cell(row, edge))) {
          edge += left ? -1 : 1
          if (cols[edge] === cols[edge + 1]) return []
          const source = sheet.cell(row, edge)
          if (source && cellRotations.has(source)) return [edge]
        }
        const contains = ([a, b]: Gap) => a < edge && edge < b
        let gap = gaps.find(contains) ?? previous.get(row)?.find(contains)
        if (!gap) {
          if (edge !== sheet.columns && !blank(edge)) return []
          let a = edge - 1,
            b = edge + 1
          while (a >= 0 && blank(a)) a--
          while (b < sheet.columns && blank(b)) b++
          gap = [a, b]
        }
        gaps.push(gap)
        const i = gap[left ? 0 : 1]
        return i >= frozen && i < sheet.columns && cols[i] < cols[i + 1] ? [i] : []
      }
      const before = neighbor(start, true)
      const after = neighbor(end, false)
      if (gaps.length) cache.set(row, gaps)
      return before.length || after.length ? [...before, ...columns, ...after] : columns
    }
  }
}

// Only the text may extend past a cell. Keep the source cell's box,
// selection and hit area independent of its neighbors.
export function textOverflow(
  sheet: Sheet,
  row: number,
  col: number,
  cols: Float64Array,
  frozen: number,
  occupied: number,
  cell?: Cell,
  rotation?: number,
  projected?: number,
) {
  if (
    !cell?.text ||
    rotation === 255 ||
    cell.numberKind ||
    cell.colSpan ||
    cell.rowSpan ||
    (!projected && (cell.style?.whiteSpace === 'pre-wrap' || /[\r\n]/.test(cell.text)))
  )
    return
  const align = cell.style?.textAlign || 'left'
  if (!['left', 'right', 'center'].includes(align)) return
  const width = projected ?? contentWidth(cell, rotation)
  const extra = width - (cols[col + 1] - cols[col])
  if (extra <= 0.5) return
  const need = Math.ceil(align === 'center' ? extra / 2 : extra)
  // A diagonal crosses the baseline of its neighbor. For shallow
  // turns that travel less than one pitch, keep ordinary clipping.
  const pitch = parseFloat(cell.style?.lineHeight ?? '')
  const cross =
    rotation &&
    !projected &&
    rotation !== 90 &&
    rotation !== 180 &&
    width * rotationAxes(rotation).sin >= pitch
  const start = col < frozen ? 0 : frozen
  const end = col < frozen ? frozen : Infinity
  const room = (step: 1 | -1) => {
    let space = 0
    for (let i = col + step; space < need && i >= start && i < end; i += step) {
      // The sparse model ends at the last used column, even when the
      // worksheet has room for a longer label to its right.
      if (i >= sheet.columns) return need
      if (cols[i + 1] === cols[i]) break
      const next = sheet.cell(row, i)
      if (!unoccupied(next)) {
        if (cross && plain(next)) space += cols[i + 1] - cols[i]
        break
      }
      space += cols[i + 1] - cols[i]
    }
    return Math.min(space, need)
  }
  // Return the space before and after this column in sheet order.
  let before =
    align === (sheet.rightToLeft ? 'right' : 'left')
      ? 0
      : Math.min(room(-1), Math.max(0, cols[col] - occupied))
  let after = align === (sheet.rightToLeft ? 'left' : 'right') ? 0 : room(1)
  if (!rotation && align === 'center') before = after = Math.min(before, after)
  if (before || after) return { before, after, align }
}
