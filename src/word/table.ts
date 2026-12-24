import type { Item, Line } from './model.js'
import { edge, shading } from './borders.js'
import { sides, type Borders } from './model.js'
import { children, get, type NodeRef } from '../container/package.js'
import { blocks, type Layout } from './paragraph.js'
import { enabled, number, property, twips, value } from './styles.js'

interface CellLayout {
  x: number
  width: number
  lines: Line[]
  fill?: string
  borders: Borders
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

const lineHeight = (lines: Line[]) => lines.reduce((sum, line) => sum + line.height, 0)
const spanHeight = (parts: MergePart[]) => parts.reduce((sum, part) => sum + part.row.height, 0)

// Resolve natural row minima using unmerged cells first, then enforce each
// spanning cell's height once across its rows. Later spans can only add space.
function measureMerge(parts: MergePart[]) {
  const lines = parts.flatMap(({ cell }, i) =>
    i === 0 || cell.lines.some((line) => line.items.length) ? cell.lines : [],
  )
  const content = lineHeight(lines)
  const deficit = Math.max(0, content - spanHeight(parts))
  for (const { row } of parts) row.height += deficit / parts.length
  return { parts, lines, content }
}

function mergeColumn({ parts, lines, content }: ReturnType<typeof measureMerge>) {
  if (parts.length < 2) return
  const owner = parts[0].cell
  const extra = Math.max(0, spanHeight(parts) - content)
  let cursor = owner.align === 'center' ? extra / 2 : owner.align === 'bottom' ? extra : 0
  let index = 0,
    top = 0
  for (const [i, { cell, row }] of parts.entries()) {
    cell.fill ??= owner.fill
    cell.omitTop = i !== 0
    cell.omitBottom = i !== parts.length - 1
    cell.align = 'top'
    cell.lines = []
    const bottom = top + row.height
    // Paint a crossing line with the row containing its bottom. Its ink can
    // extend back into the preceding row without a later cell fill hiding it.
    if (cursor > top && cursor < bottom) cell.lines.push({ items: [], height: cursor - top })
    while (index < lines.length && cursor < bottom) {
      const line = lines[index]
      const end = cursor + line.height
      if (end > bottom + 0.001 && cell.omitBottom) break
      if (cursor < top) {
        const shift = cursor - top
        cell.lines.push({
          height: Math.max(0, end - top),
          items: line.items.map((item) => ({ ...item, y: item.y + shift })),
        })
      } else cell.lines.push(line)
      cursor = end
      index++
    }
    top = bottom
  }
}

export function tableRows(table: Element, width: number, layout: Layout, depth = 0): TableRow[] {
  if (depth > 8) throw Error('Excessive table nesting')
  const props = get(table, 'tblPr')
  const rows = children(table, 'tr')
  const id = value(get(props, 'tblStyle'))
  const styles = layout.styles.table(id)
  const base = [props, ...styles.map((n) => get(n, 'tblPr'))]
  const look = property(base, 'tblLook')
  const flags = parseInt(value(look) ?? '0', 16)
  const enabledRegion = (name: string, mask: number) =>
    value(look, name) != null ? ['1', 'true', 'on'].includes(value(look, name)!) : !!(flags & mask)
  const firstRow = enabledRegion('firstRow', 32)
  const firstCol = enabledRegion('firstColumn', 128)
  const conditions = new Map<string, Element[]>()
  for (const style of styles)
    for (const region of children(style, 'tblStylePr')) {
      const name = value(region, 'type') ?? ''
      if (!conditions.has(name)) conditions.set(name, [])
      const variants = conditions.get(name)!
      if (variants.length < 24) variants.push(region)
    }
  const bandSize = Math.max(1, number(value(property(base, 'tblStyleRowBandSize')), 1))
  const fallback = id === 'TableGrid'
  let previousRow = new Map<string, Borders>()
  function reconcile(
    a: Borders | undefined,
    side: 'bottom' | 'right',
    b: Borders,
    other: 'top' | 'left',
  ) {
    if (!a) return
    const x = a[side],
      y = b[other]
    const winner = !x
      ? y
      : !y
        ? x
        : x.priority !== y.priority
          ? x.priority > y.priority
            ? x
            : y
          : !x.width || !y.width
            ? !x.width
              ? x
              : y
            : x.width >= y.width
              ? x
              : y
    // Each adjoining cell draws its half inside the cell. Fill order cannot
    // erase the adjoining edge or double its visual weight.
    a[side] = b[other] = winner && { ...winner, width: winner.width / 2 }
  }
  const grid = children(get(table, 'tblGrid'), 'gridCol').map((n) => twips(value(n, 'w')))
  // Table direction controls logical alignment independently of the
  // text direction inside individual cells. Left and right are physical.
  const rtl = enabled(property(base, 'bidiVisual'))
  const align = value(property(base, 'jc')) ?? 'start'
  const right = align === 'right' || (align === 'start' && rtl) || (align === 'end' && !rtl)
  const leading = align !== 'center' && right === rtl
  const ind = leading ? twips(value(property(base, 'tblInd'), 'w')) : 0
  const total = grid.reduce((a, b) => a + b, 0)
  const requested = measure(get(props, 'tblW'), width)
  const size = Math.max(1, Math.min(width - ind, requested || total || width))
  const origin = align === 'center' ? (width - size) / 2 : right ? width - size - ind : ind
  const result: TableRow[] = []
  const merges: MergePart[][] = []
  let active = new Map<string, MergePart[]>()
  for (const [i, row] of rows.entries()) {
    const currentRow = new Map<string, Borders>()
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
      const regions = [
        firstRow && i === 0 ? 'firstRow' : '',
        enabledRegion('lastRow', 64) && i === rows.length - 1 ? 'lastRow' : '',
        firstCol && column === 0 ? 'firstCol' : '',
        enabledRegion('lastColumn', 256) && column + columns >= count ? 'lastCol' : '',
        !enabledRegion('noHBand', 512) && i >= Number(firstRow)
          ? Math.floor((i - Number(firstRow)) / bandSize) % 2
            ? 'band2Horz'
            : 'band1Horz'
          : '',
        !enabledRegion('noVBand', 1024) && column >= Number(firstCol)
          ? (column - Number(firstCol)) % 2
            ? 'band2Vert'
            : 'band1Vert'
          : '',
        'wholeTable',
      ].flatMap((name) => (name ? (conditions.get(name) ?? []) : []))
      const context = [...regions, ...styles]
      const cellsProps = context.map((n) => get(n, 'tcPr'))
      const tableProps = [get(row, 'tblPrEx'), props, ...context.map((n) => get(n, 'tblPr'))]
      const cellEdges = cellsProps.map((n) => get(n, 'tcBorders'))
      const explicitEdges = tableProps.slice(0, 2).map((n) => get(n, 'tblBorders'))
      const styleEdges = tableProps.slice(2).map((n) => get(n, 'tblBorders'))
      const borders: Borders = {}
      for (const side of sides) {
        const outer =
          side === 'top'
            ? i === 0
            : side === 'bottom'
              ? i === rows.length - 1
              : side === 'left'
                ? column === 0
                : column + columns >= count
        const key = outer ? side : side === 'left' || side === 'right' ? 'insideV' : 'insideH'
        borders[side] =
          edge(layout.styles, [get(cp, 'tcBorders')], side, 4) ??
          edge(layout.styles, explicitEdges, key, 3) ??
          edge(layout.styles, cellEdges, side, 2) ??
          edge(layout.styles, styleEdges, key, 1) ??
          (fallback
            ? { color: '#000000', width: 2 / 3, kind: 'single', priority: 0, space: 0 }
            : undefined)
      }
      const range = column + ':' + columns
      reconcile(previousRow.get(range), 'bottom', borders, 'top')
      reconcile(cells.at(-1)?.borders, 'right', borders, 'left')
      currentRow.set(range, borders)
      const fraction = total
        ? grid.slice(column, column + columns).reduce((a, b) => a + b, 0) / total
        : columns / count
      const w = Math.max(1, size * fraction)
      const cellMargins = [cp, ...cellsProps].map((n) => get(n, 'tcMar'))
      const tableMargins = tableProps.map((n) => get(n, 'tblCellMar'))
      const margin = (key: (typeof sides)[number], fallback: number) =>
        Math.max(
          borders[key]?.width ?? 0,
          twips(value(property(cellMargins, key) ?? property(tableMargins, key), 'w'), fallback),
        )
      const left = margin('left', 7)
      const content = Math.max(1, w - left - margin('right', 7))
      const lines: Line[] = [{ items: [], height: margin('top', 2) }]
      for (const block of blocks(node)) {
        if (block.localName === 'p') {
          const para = layout.paragraph(block, content, 0, context)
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
        fill: shading(layout.styles, [cp, ...cellsProps, ...tableProps]),
        align: value(property([cp, ...cellsProps], 'vAlign')),
        borders,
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
      if (!merge) current.height = Math.max(current.height, lineHeight(lines))
      x += w
      column += columns
    }
    previousRow = currentRow
    active = next
    result.push(current)
  }
  const measured = merges.map(measureMerge)
  for (const group of measured) mergeColumn(group)
  return result
}

// Each cell breaks independently at a complete line. All fragments of a row
// share one bottom edge, even when one cell spans several paper pages.
export function* splitRow(
  row: TableRow,
  capacity: number,
): Generator<Line, void, number | undefined> {
  const indices = row.cells.map(() => 0)
  let first = true
  do {
    const items: Item[] = []
    const backgrounds: Item[] = []
    const complete = row.height <= capacity && first
    let height = complete ? row.height : 0
    for (const [i, cell] of row.cells.entries()) {
      const unused = complete
        ? row.height - cell.lines.reduce((sum, line) => sum + line.height, 0)
        : 0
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
        borders: cell.borders,
        omitTop: cell.omitTop,
        omitBottom: cell.omitBottom,
      })
    }
    for (const background of backgrounds) background.height = height
    first = false
    capacity = (yield { items: [...backgrounds, ...items], height }) ?? capacity
  } while (row.cells.some((cell, i) => indices[i] < cell.lines.length))
}
