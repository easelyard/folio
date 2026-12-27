import { extent } from './borderStyles.js'
import { drawingBands } from './drawingWrap.js'
import { besideTables, type FloatingTable, type Exclusion } from './floatingTables.js'
import type { Borders, Edge, Line } from './model.js'
import type { Layout } from './paragraph.js'
import type { TableRow } from './table.js'
import { get, type NodeRef } from '../container/package.js'
import { twips, value } from './styles.js'

interface ChildTable extends FloatingTable {
  cells: TableRow['cells']
}
interface Cell {
  margins: { left: number; right: number }
  borders: Borders
  context: NodeRef[]
}
interface Area extends Exclusion {
  stack: boolean
}

const half = (edge?: Edge) => (edge ? extent(edge) / 2 : 0)
export function innerWidth(width: number, borders: Borders) {
  return width - half(borders.left) - half(borders.right)
}

// An explicit page or margin anchor at the origin remains in flow.
export function cellAnchor(table: Element) {
  const p = get(table, 'tblPr', 'tblpPr')
  const vertical = value(p, 'vertAnchor')
  if (
    (vertical === 'margin' || vertical === 'page') &&
    !value(p, 'tblpXSpec') &&
    !value(p, 'tblpYSpec') &&
    !twips(value(p, 'tblpX')) &&
    !twips(value(p, 'tblpY'))
  )
    return
  return p
}

// Within a cell, page and margin anchors refer to the cell's own
// edges. Include both outside rules when reserving space for text.
function anchor(
  { props, rows, cells }: ChildTable,
  width: number,
  { margins: { left, right }, borders }: Cell,
  mode: number,
  cursor: number,
  areas: Area[],
) {
  const first = cells[0],
    last = cells.at(-1)!
  const start = first.x - half(first.borders.left)
  const size = last.x + last.width + half(last.borders.right) - start
  const low = half(borders.left) - left
  const high = width + right - half(borders.right) - size
  const jc = value(get(props.parentElement, 'jc'))
  const align = value(props, 'tblpXSpec') ?? (jc === 'center' || jc === 'right' ? jc : undefined)
  const origin = value(props, 'horzAnchor') === 'page' ? low : 0
  const requested =
    align === 'center'
      ? (width - size) / 2
      : align === 'right'
        ? width - size
        : align
          ? 0
          : origin + twips(value(props, 'tblpX')) + (mode < 15 ? start : 0)

  const distance = (key: string) => Math.min(31680 / 15, Math.max(0, twips(value(props, key))))
  const height = rows.reduce((sum, line) => sum + line.height, 0)
  const offset = value(props, 'tblpYSpec') ? 0 : distance('tblpY')
  const stack = mode < 15 && !offset
  const leading = Math.max(10 / 15, distance('leftFromText'))
  const trailing = size + distance('rightFromText')
  const above = distance('topFromText'),
    below = distance('bottomFromText')
  let x = Math.max(low, Math.min(high, requested))
  let y = offset + (stack || value(props, 'vertAnchor') === 'text' ? cursor : 0)
  const crosses = (a: Area, at: number) =>
    at + trailing > a.left + 0.001 && at - leading < a.right - 0.001
  // Older zero-offset tables first stack at the same horizontal anchor.
  if (stack)
    for (const a of areas)
      if (a.stack && x + size > a.left + 0.001 && x - 10 / 15 < a.right - 0.001)
        y = Math.max(y, a.bottom)
  // Try the free space to the right, then to the left, before clearing
  // the first obstruction vertically. Each retry leaves a table behind.
  for (let retry = 0; retry < areas.length; retry++) {
    const active = areas
      .filter((a) => y + height + below > a.top + 0.001 && y - above < a.bottom - 0.001)
      .sort((a, b) => a.left - b.left)
    const hit = active.find((a) => crosses(a, x))
    if (!hit) break
    let next = hit.right + leading
    for (const a of active) if (crosses(a, next)) next = a.right + leading
    if (next + trailing <= width + 0.001) {
      x = next
      break
    }
    next = hit.left - trailing
    if (next >= leading - 0.001 && !active.some((a) => crosses(a, next))) {
      x = next
      break
    }
    y = hit.bottom + above
    x = Math.max(leading, x)
  }
  areas.push({
    left: x - distance('leftFromText') - 10 / 15 - (!align && mode < 15 ? start : 0),
    right: x + trailing,
    top: stack ? y : y - above,
    bottom: y + height + below,
    stack,
  })
  if (!stack) rows.at(-1)!.height += below
  return { x: x - start, y }
}

interface Part {
  line: Line
  x: number
  y: number
}
const end = ({ line, y }: Part) => y + line.height

// Older compatibility modes reconsider a line when an exclusion
// ends and another starts within the line. A bounded gap resumes
// at the first bottom edge, where more room may be available.
function linePosition(line: Line, y: number, width: number, areas: Area[], mode: number) {
  const { x, y: top } = besideTables(line, y, width, areas)
  if (mode >= 15 || top !== y || areas.length < 2) return { x, y: top }
  let start = Infinity,
    bottom = Infinity,
    right = Infinity
  for (const a of areas) {
    if (a.top > y + 0.001) start = Math.min(start, a.top)
    else if (a.bottom > y + 0.001) {
      bottom = Math.min(bottom, a.bottom)
      if (a.left > x + 0.001) right = Math.min(right, a.left)
    }
  }
  if (
    start < y + line.height - 0.001 &&
    bottom <= y + line.height + 0.001 &&
    (bottom < start - 0.001 || right < width)
  )
    return besideTables(line, bottom, width, areas)
  return { x, y: top }
}

// Preserve row boundaries for pagination. Assign each text line to the
// row containing its bottom, then resume normal flow below the grids.
function merge(lines: Line[], rows: Part[], text: Part[]) {
  let bottom = 0,
    index = 0
  function append(part: Part) {
    const target = part.line
    const limit = end(part)
    function move({ line, x, y }: Part) {
      for (const item of line.items) {
        item.x += x
        item.y += y - bottom
        if (line !== target) target.items.push(item)
      }
    }
    move(part)
    while (text[index] && end(text[index]) <= limit + 0.001) move(text[index++])
    target.height = limit - bottom
    lines.push(target)
    bottom = limit
  }
  for (const row of rows.sort((a, b) => end(a) - end(b))) append(row)
  while (index < text.length) append(text[index++])
}

export function cellTables(layout: Layout, width: number, grid: number, cell: Cell, mode: number) {
  const tables: ChildTable[] = []
  const paragraphs = new Map<Line, { block: Element; lines: Line[] }>()
  // Reuse resolved paragraph styles during wrapping, including list numbers.
  layout.columnStyles ??= new WeakMap()
  function record(block: Element, lines: Line[], before: number, after: number) {
    const first = lines[0]
    if (!first || before || after) return
    if (
      lines.every(
        (line) => !line.pageBreak && line.items.every((item) => item.kind === 'text' && !item.note),
      ) &&
      (lines.length > 1 ||
        first.items.some((item) => item.kind === 'text' && item.text.includes(' ')))
    )
      paragraphs.set(first, { block, lines })
  }
  function place(lines: Line[]) {
    const areas: Area[] = []
    const rows: Part[] = [],
      flow: Part[] = []
    const first = tables.some((t) => value(t.props, 'vertAnchor') !== 'text') ? 1 : tables[0].at
    const text = lines.splice(first)
    let cursor = 0,
      index = 0
    // A text anchor follows the intervening paragraphs. Floating tables
    // reserve space alongside the story without advancing its cursor.
    for (const t of tables) {
      while (index < t.at - first) {
        const line = text[index++]
        cursor = besideTables(line, cursor, width, areas).y + line.height
      }
      let { x, y } = anchor(t, width, cell, mode, cursor, areas)
      for (const line of t.rows) {
        rows.push({ line, x, y })
        y += line.height
      }
    }
    // A page anchor or an upper text gutter can reach earlier paragraphs.
    cursor = 0
    for (let i = 0; i < text.length; i++) {
      const line = text[i]
      const p = tables.length > 1 && paragraphs.get(line)
      if (p) {
        // Share the paragraph wrapper when words can occupy several gaps.
        const bands = drawingBands(areas, cursor, Infinity, p.lines)
        if (bands) {
          const para = layout.paragraph(p.block, width, grid, cell.context, undefined, { bands })
          for (const part of para.lines) {
            flow.push({ line: part, x: 0, y: cursor })
            cursor += part.height
          }
          i += p.lines.length - 1
          continue
        }
      }
      const position = linePosition(line, cursor, width, areas, mode)
      const item = line.items[0]
      if (position.x && item?.kind === 'rect') position.x += half(item.borders?.left)
      flow.push({ line, ...position })
      cursor = position.y + line.height
    }
    merge(lines, rows, flow)
  }
  return { tables, record, place }
}
