import type { Item, Line } from './model.js'
import { edge, shading, sideProperty } from './borders.js'
import { sides, type Borders, type Edge } from './model.js'
import { children, get, type NodeRef } from '../container/package.js'
import type { Layout } from './paragraph.js'
import { blocks } from './runs.js'
import { enabled, number, property, twips, value } from './styles.js'

interface CellLayout {
  x: number
  width: number
  lines: Line[]
  fill?: string
  borders: Borders
  align?: string
  seams?: { x: number; width: number; borders: Borders }[]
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
    // Continuations inherit the owning cell's declared perimeter unless
    // they carry a more specific border, including explicit nil.
    for (const side of ['left', 'right', 'bottom'] as const) {
      const inherited = owner.borders[side]
      if (
        inherited &&
        inherited.priority >= 2 &&
        inherited.priority > (cell.borders[side]?.priority ?? 0)
      )
        cell.borders[side] = inherited
    }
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

function sharedEdge(a?: Edge, b?: Edge) {
  let winner = a
  if (
    !a ||
    (b &&
      (b.priority > a.priority ||
        (b.priority === a.priority && (!b.width || (a.width && b.width > a.width)))))
  )
    winner = b
  return winner && { ...winner, width: winner.width / 2 }
}

// Sweep adjacent rows in visual order. A gridSpan can meet several cells,
// each with a different winning edge. Keep unshared portions at full width.
function joinRows(upper: CellLayout[], lower: CellLayout[]) {
  let i = 0,
    j = 0
  const finish = (
    cell: CellLayout,
    side: 'top' | 'bottom',
    start: number,
    end: number,
    rule?: Edge,
  ) => {
    if (rule?.width && end > start)
      (cell.seams ??= []).push({ x: start, width: end - start, borders: { [side]: rule } })
  }
  let top = upper[0]?.x,
    bottom = lower[0]?.x
  while (i < upper.length || j < lower.length) {
    const a = upper[i],
      b = lower[j]
    const ax = a ? a.x + a.width : Infinity,
      bx = b ? b.x + b.width : Infinity
    const end = Math.min(ax, bx)
    const start = Math.max(top ?? Infinity, bottom ?? Infinity)
    if (a && !a.omitBottom) finish(a, 'bottom', top, Math.min(start, end), a.borders.bottom)
    if (b && !b.omitTop) finish(b, 'top', bottom, Math.min(start, end), b.borders.top)
    if (start < end && !a.omitBottom && !b.omitTop) {
      const edge = sharedEdge(a.borders.bottom, b.borders.top)
      finish(a, 'bottom', start, end, edge)
      finish(b, 'top', start, end, edge)
    }
    if (ax === end) {
      delete a.borders.bottom
      top = upper[++i]?.x
    } else if (a) top = Math.max(top, end)
    if (bx === end) {
      delete b.borders.top
      bottom = lower[++j]?.x
    } else if (b) bottom = Math.max(bottom, end)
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
  const grid = children(get(table, 'tblGrid'), 'gridCol').map((n) => twips(value(n, 'w')))
  // Table direction controls logical alignment independently of the
  // text direction inside individual cells. Left and right are physical.
  const rtl = enabled(property(base, 'bidiVisual'))
  const align = value(property(base, 'jc')) ?? 'start'
  const right = align === 'right' || (align === 'start' && rtl) || (align === 'end' && !rtl)
  const leading = align !== 'center' && right === rtl
  const indent = property(base, 'tblInd')
  const ind = leading && (value(indent, 'type') ?? 'dxa') === 'dxa' ? twips(value(indent, 'w')) : 0
  const total = grid.reduce((a, b) => a + b, 0)
  const requested = measure(get(props, 'tblW'), width)
  const size = Math.max(1, Math.min(width - ind, requested || total || width))
  let origin = align === 'center' ? (width - size) / 2 : right ? width - size - ind : ind
  const result: TableRow[] = []
  const merges: MergePart[][] = []
  let active = new Map<string, MergePart[]>()
  for (const [i, row] of rows.entries()) {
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
              : (side === 'left') !== rtl
                ? column === 0
                : column + columns >= count
        const key = outer ? side : side === 'left' || side === 'right' ? 'insideV' : 'insideH'
        borders[side] =
          edge(layout.styles, [get(cp, 'tcBorders')], side, 4, rtl) ??
          edge(layout.styles, explicitEdges, key, 3, rtl) ??
          edge(layout.styles, cellEdges, side, 2, rtl) ??
          edge(layout.styles, styleEdges, key, 1, rtl) ??
          (fallback
            ? { color: '#000000', width: 2 / 3, kind: 'single', priority: 0, space: 0 }
            : undefined)
      }
      const fraction = total
        ? grid.slice(column, column + columns).reduce((a, b) => a + b, 0) / total
        : columns / count
      const w = Math.max(1, size * fraction)
      const cellMargins = [cp, ...cellsProps].map((n) => get(n, 'tcMar'))
      const tableMargins = tableProps.map((n) => get(n, 'tblCellMar'))
      const margins = [...cellMargins, ...tableMargins]
      const padding = (key: string, fallback: number) => {
        const n = margins.map((layer) => sideProperty(layer, key, rtl)).find(Boolean)
        return value(n, 'type') === 'nil' ? 0 : twips(value(n, 'w'), fallback)
      }
      // Word compatibility before mode 15 aligns the leading cell text
      // with the indent. Only offset by an authored cell margin.
      const mode = layout.styles.compatibilityMode
      if (i === 0 && column === 0 && leading && !depth && mode >= 11 && mode < 15) {
        const inset = padding(rtl ? 'right' : 'left', 0)
        const delta = rtl ? inset : -inset
        origin += delta
        x += delta
      }
      const margin = (key: (typeof sides)[number], fallback: number) =>
        Math.max(borders[key]?.width ?? 0, padding(key, fallback))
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
        x: rtl ? origin + size - (x - origin) - w : x,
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
    if (rtl) cells.reverse()
    active = next
    result.push(current)
  }
  const measured = merges.map(measureMerge)
  for (const group of measured) mergeColumn(group)
  for (const [i, { cells }] of result.entries()) {
    for (let k = 1; k < cells.length; k++) {
      const a = cells[k - 1].borders,
        b = cells[k].borders
      a.right = b.left = sharedEdge(a.right, b.left)
    }
    if (i) joinRows(result[i - 1].cells, cells)
  }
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
    const seams: Item[] = []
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
      for (const segment of cell.seams ?? [])
        seams.push({ kind: 'rect', ...segment, y: 0, height: 0 })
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
    for (const seam of seams) seam.height = height
    first = false
    capacity = (yield { items: [...backgrounds, ...seams, ...items], height }) ?? capacity
  } while (row.cells.some((cell, i) => indices[i] < cell.lines.length))
}
