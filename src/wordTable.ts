import { children, get, type NodeRef } from './package'
import { blocks, type Item, type Layout, type Line } from './wordLayout'
import { enabled, hex, number, twips, value } from './wordStyles'

interface CellLayout {
  x: number
  width: number
  lines: Line[]
  fill?: string
  border?: string
  align?: string
  omitTop?: boolean
  omitBottom?: boolean
}

export interface TableRow {
  cells: CellLayout[]
  height: number
  header: boolean
  together: boolean
}

function measure(node: NodeRef, width: number) {
  const amount = value(node, 'w')
  return value(node, 'type') === 'pct' ? (width * number(amount)) / 5000 : twips(amount)
}

function span(cell: Element) {
  return Math.max(1, Math.min(512, Math.floor(number(value(get(cell, 'tcPr', 'gridSpan')), 1))))
}

interface MergePart {
  cell: CellLayout
  row: TableRow
}

// Keep each physical row independently pageable, but align merged content in
// the combined height and remove the internal horizontal cell borders.
function mergeColumn(parts: MergePart[]) {
  if (parts.length < 2) return
  const owner = parts[0].cell
  const lines = parts.flatMap(({ cell }, i) =>
    i === 0 || cell.lines.some((line) => line.items.length) ? cell.lines : [],
  )
  const content = lines.reduce((sum, line) => sum + line.height, 0)
  const space = parts.reduce((sum, part) => sum + part.row.height, 0)
  const extra = Math.max(0, space - content)
  let offset = owner.align === 'center' ? extra / 2 : owner.align === 'bottom' ? extra : 0
  let index = 0
  for (const [i, { row, cell }] of parts.entries()) {
    cell.fill ??= owner.fill
    cell.omitTop = i !== 0
    cell.omitBottom = i !== parts.length - 1
    cell.align = 'top'
    cell.lines = []
    if (offset >= row.height && cell.omitBottom) {
      offset -= row.height
      continue
    }
    if (offset) cell.lines.push({ items: [], height: offset })
    let used = offset
    while (index < lines.length) {
      const line = lines[index]
      if (used + line.height > row.height && cell.omitBottom) break
      cell.lines.push(line)
      used += line.height
      index++
    }
    row.height = Math.max(row.height, used)
    offset = 0
  }
}

export function tableRows(table: Element, width: number, layout: Layout, depth = 0): TableRow[] {
  if (depth > 8) throw Error('Excessive table nesting')
  const props = get(table, 'tblPr')
  const rows = children(table, 'tr')
  const grid = children(get(table, 'tblGrid'), 'gridCol').map((n) => twips(value(n, 'w')))
  const ind = twips(value(get(props, 'tblInd'), 'w'))
  const total = grid.reduce((a, b) => a + b, 0)
  const requested = measure(get(props, 'tblW'), width)
  const size = Math.max(1, Math.min(width - ind, requested || total || width))
  const align = value(get(props, 'jc'))
  const origin = align === 'center' ? (width - size) / 2 : align === 'right' ? width - size : ind
  const borders = get(props, 'tblBorders')
  const border =
    borders && !children(borders).some(enabled)
      ? undefined
      : (hex(value(get(borders, 'insideH'), 'color')) ?? '#999999')
  const result: TableRow[] = []
  const merges: MergePart[][] = []
  let active = new Map<string, MergePart[]>()
  for (const row of rows) {
    const tr = get(row, 'trPr')
    const cells: CellLayout[] = []
    const current: TableRow = {
      cells,
      height: twips(value(get(tr, 'trHeight'))),
      header: enabled(get(tr, 'tblHeader')),
      together: enabled(get(tr, 'cantSplit')),
    }
    const next = new Map<string, MergePart[]>()
    const nodes = children(row, 'tc')
    const count = grid.length || nodes.reduce((n, tc) => n + span(tc), 0)
    let column = number(value(get(tr, 'gridBefore')))
    let x = origin + (total ? (grid.slice(0, column).reduce((a, b) => a + b, 0) * size) / total : 0)
    for (const node of nodes) {
      const cp = get(node, 'tcPr')
      const columns = span(node)
      const fraction = total
        ? grid.slice(column, column + columns).reduce((a, b) => a + b, 0) / total
        : columns / count
      const w = Math.max(1, size * fraction)
      const margin = (key: string, fallback: number) =>
        twips(value(get(cp, 'tcMar', key) ?? get(props, 'tblCellMar', key), 'w'), fallback)
      const left = margin('left', 7)
      const content = Math.max(1, w - left - margin('right', 7))
      const lines: Line[] = [{ items: [], height: margin('top', 2) }]
      for (const block of blocks(node)) {
        if (block.localName === 'p') {
          const para = layout.paragraph(block, content)
          if (para.before) lines.push({ items: [], height: para.before })
          if (para.floats.length) para.lines[0].items.push(...para.floats)
          lines.push(...para.lines)
          if (para.after) lines.push({ items: [], height: para.after })
        } else if (block.localName === 'tbl') {
          for (const nested of tableRows(block, content, layout, depth + 1))
            lines.push(...splitRow(nested, Infinity))
        }
      }
      for (const line of lines) for (const item of line.items) item.x += left
      lines.push({ items: [], height: margin('bottom', 2) })
      const cell: CellLayout = {
        x,
        width: w,
        lines,
        fill: hex(value(get(cp, 'shd'), 'fill')),
        align: value(get(cp, 'vAlign')),
        border,
      }
      cells.push(cell)
      const merge = get(cp, 'vMerge')
      const key = column + ':' + columns
      if (merge) {
        const previous = value(merge) === 'restart' ? undefined : active.get(key)
        const group = previous ?? []
        if (!previous) merges.push(group)
        group.push({ cell, row: current })
        next.set(key, group)
      }
      current.height = Math.max(
        current.height,
        lines.reduce((a, b) => a + b.height, 0),
      )
      x += w
      column += columns
    }
    active = next
    result.push(current)
  }
  for (const group of merges) mergeColumn(group)
  return result
}

// Each cell breaks independently at a complete line. All fragments of a row
// share one bottom edge, even when one cell spans several paper pages.
export function* splitRow(row: TableRow, capacity: number): Generator<Line, void, number | undefined> {
  const indices = row.cells.map(() => 0)
  let first = true
  do {
    const items: Item[] = []
    const backgrounds: Item[] = []
    const complete = row.height <= capacity && first
    let height = complete ? row.height : 0
    for (const [i, cell] of row.cells.entries()) {
      const unused = complete ? row.height - cell.lines.reduce((sum, line) => sum + line.height, 0) : 0
      let y = cell.align === 'center' ? unused / 2 : cell.align === 'bottom' ? unused : 0
      const start = indices[i]
      while (indices[i] < cell.lines.length) {
        const line = cell.lines[indices[i]]
        if (!complete && y + line.height > capacity && indices[i] !== start) break
        for (const item of line.items) items.push({ ...item, x: cell.x + item.x, y: y + item.y })
        indices[i]++
        y += line.height
      }
      height = Math.max(height, y)
      backgrounds.push({
        kind: 'rect',
        x: cell.x,
        y: 0,
        width: cell.width,
        height: 0,
        fill: cell.fill,
        border: cell.border,
        omitTop: cell.omitTop,
        omitBottom: cell.omitBottom,
      })
    }
    for (const background of backgrounds) background.height = height
    first = false
    capacity = (yield { items: [...backgrounds, ...items], height }) ?? capacity
  } while (row.cells.some((cell, i) => indices[i] < cell.lines.length))
}
