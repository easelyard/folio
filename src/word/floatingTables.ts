import type { Item, Line } from './model.js'
import type { TableRow } from './table.js'
import { twips, value } from './styles.js'

export interface FloatingTable {
  props: Element
  at: number
  rows: Line[]
}
export interface Exclusion {
  left: number
  right: number
  top: number
  bottom: number
}
interface Sheet {
  width: number
  height: number
  left: number
  content: number
  top: number
  footer: number
}

// A whole line can stay to either side of the table. Otherwise clear
// its bottom. Keep indent and alignment when the original line fits.
export function besideTables(line: Line, y: number, width: number, areas: Exclusion[]) {
  const intersects = (box: Exclusion) =>
    y < box.bottom - 0.001 &&
    y + line.height > box.top + 0.001 &&
    box.left < width &&
    box.right > 0 &&
    box.left < box.right
  if (!areas.some(intersects)) return { x: 0, y }
  let left = Infinity,
    right = -Infinity
  for (const item of line.items) {
    left = Math.min(left, item.x)
    right = Math.max(right, item.x + item.width)
  }
  // Even an empty paragraph needs at least a quarter inch of room.
  // Round the laid-out span to twips; an exact fit leaves no
  // clearance to the wrapping edge.
  const needed = Math.max(360, Math.round((right - left) * 15))
  const order = areas.length < 2 ? areas : areas.slice().sort((a, b) => a.left - b.left)
  for (;;) {
    let bottom = Infinity,
      start = 0
    let shift: number | undefined
    // A line must clear every table it intersects. Prefer its original
    // position, then the first sufficiently wide gap in the union.
    function gap(end: number) {
      if (Math.floor((end - start) * 15) <= needed) return
      if (left >= start && right <= end) shift = 0
      else shift ??= Math.max(start - left, Math.min(0, end - right))
    }
    for (const box of order) {
      if (!intersects(box)) continue
      gap(box.left)
      start = Math.max(start, box.right)
      bottom = Math.min(bottom, box.bottom)
    }
    if (bottom === Infinity) return { x: 0, y }
    gap(width)
    if (shift !== undefined) return { x: shift, y }
    // Retry at the first bottom edge. A new table may begin there.
    y = bottom
  }
}

function floatingBounds(
  props: Element,
  left: number,
  right: number,
  sheet: Sheet,
  wrap = true,
  body?: TableRow['float'],
) {
  const page = value(props, 'horzAnchor') === 'page'
  // Older decorations align their outside text margins, while the
  // body still avoids the full table, including those margins.
  const inset = wrap ? 0 : Math.max(0, -left)
  const align = body?.align ?? value(props, 'tblpXSpec')
  const low = body?.start ?? -inset
  const high =
    (page ? sheet.width : sheet.content) - (right - left) + (body?.end ?? (wrap ? -1 : inset))
  const position =
    align === 'center'
      ? (low + high) / 2
      : align === 'right'
        ? high
        : align === 'left' || (body && align)
          ? low
          : low + twips(value(props, 'tblpX'), body ? 0 : left + inset)
  const x = (page ? -sheet.left : 0) - left + position
  // A visible outside rule supplies the edge of the wrapping frame.
  // Without a trailing rule Word reserves one pixel.
  const box = {
    left: left + x - (body?.left ?? 0) - twips(value(props, 'leftFromText')),
    // Even a zero right gutter leaves half a point before the text.
    right: right + x + (body?.right ?? 1) + Math.max(10 / 15, twips(value(props, 'rightFromText'))),
    top: 0,
    bottom: 0,
  }
  return { x, box }
}

// Keep the same horizontal position for all fragments. A row may
// skip some grid columns, so use the union of the outer cells.
export function floatingFrame(props: Element, rows: TableRow[], sheet: Sheet) {
  let left = Infinity,
    right = -Infinity
  for (const row of rows) {
    const first = row.cells[0],
      last = row.cells.at(-1)
    if (first && last) {
      left = Math.min(left, first.x)
      right = Math.max(right, last.x + last.width)
    }
  }
  if (right <= left) return
  const { box, x } = floatingBounds(props, left, right, sheet, true, rows[0].float)
  if (box.right <= 0 || box.left >= sheet.content) return
  const anchor = value(props, 'vertAnchor'),
    offset = twips(value(props, 'tblpY'))
  const top = (cursor: number) =>
    (anchor === 'page' ? 0 : anchor === 'margin' ? sheet.top : cursor) + offset
  const finish = (start: number, end: number) => {
    box.top = start - twips(value(props, 'topFromText'))
    box.bottom = end + twips(value(props, 'bottomFromText'))
    return box
  }
  return { x, top, finish }
}

export function floatingStory(
  lines: Line[],
  tables: FloatingTable[],
  sheet: Sheet,
  top?: number,
  mode = 15,
) {
  const wrap = mode >= 15
  const starts = [0]
  for (const line of lines) starts.push(starts.at(-1)! + line.height)
  const positions = tables.map(({ props, rows, at }) => {
    let left = Infinity,
      right = -Infinity,
      height = 0
    for (const row of rows) {
      for (const item of row.items)
        if (item.kind === 'rect') {
          left = Math.min(left, item.x)
          right = Math.max(right, item.x + item.width)
        }
      height += row.height
    }
    if (right < left) left = right = 0
    const { x, box } = floatingBounds(props, left, right, sheet, wrap)
    const anchor = value(props, 'vertAnchor')
    const offset = twips(value(props, 'tblpY'))
    const nominal = starts[at] + offset
    return { props, rows, x, height, box, anchor, nominal, offset, at, y: 0 }
  })
  // Before Word 2013 the decoration can overprint its surrounding text.
  const areas = positions.map((p) => p.box)
  const local = wrap ? areas : []
  function flow(origin?: number) {
    const items: Item[] = []
    for (const position of positions) {
      const { props, height, box, anchor, nominal, offset } = position
      // Page- and margin-relative floats have no text-relative anchor.
      const base = origin ?? sheet.height - sheet.footer
      const y =
        anchor === 'page'
          ? offset - base
          : anchor === 'margin'
            ? sheet.top + offset - base
            : nominal
      // A zero text offset stays at the old footer paragraph. For
      // displaced tables Word 2003 reserves the in-flow footer too.
      const reserve = top === undefined && mode === 11 ? starts.at(-1)! : 0
      position.y =
        origin === undefined || (top === undefined && !wrap && !offset && anchor === 'text')
          ? y
          : Math.max(-origin, Math.min(y, sheet.height - origin - height - reserve))
      box.top = position.y - twips(value(props, 'topFromText'))
      box.bottom = position.y + height + twips(value(props, 'bottomFromText'))
    }
    let height = 0,
      index = 0
    // Keep the source order for text extraction, even when a relative
    // offset puts the table above the preceding paragraph.
    for (let i = 0; i <= lines.length; i++) {
      while (positions[index]?.at === i) {
        const { rows, x, y } = positions[index++]
        let top = y
        if (origin !== undefined)
          for (const row of rows) {
            for (const item of row.items) items.push({ ...item, x: item.x + x, y: item.y + top })
            top += row.height
          }
      }
      const line = lines[i]
      if (!line) break
      const { x, y } = besideTables(line, height, sheet.content, local)
      if (origin !== undefined)
        for (const item of line.items) items.push({ ...item, x: item.x + x, y: item.y + y })
      height = y + line.height
    }
    return { items, height }
  }
  // Footers are bottom-aligned using their in-flow text, before limiting
  // floating tables to the paper. Recheck clearance at that final position.
  const depth = top === undefined ? flow().height : 0
  const origin = top ?? sheet.height - sheet.footer - depth
  const { items, height } = flow(origin)
  for (const area of areas) {
    area.top += origin
    area.bottom += origin
  }
  return { items, height: top === undefined ? depth : height, areas }
}
