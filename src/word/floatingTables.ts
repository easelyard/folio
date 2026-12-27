import type { Item, Line } from './model.js'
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
  header: number
  footer: number
}

// A whole line can stay to either side of the table. Otherwise clear
// its bottom. Keep indent and alignment when the original line fits.
export function besideTables(line: Line, y: number, width: number, areas: Exclusion[]) {
  let x = 0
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
  const fits = (room: number) => Math.floor(room * 15) > needed
  for (const box of areas) {
    if (y >= box.bottom - 0.001 || y + line.height <= box.top + 0.001) continue
    if (box.left >= width || box.right <= 0) continue
    if (fits(box.left)) {
      if (right + x > box.left && left + x < box.right) x = box.left - right
    } else if (fits(width - box.right)) {
      x = Math.max(x, box.right - left)
    } else {
      y = box.bottom
      x = 0
    }
  }
  return { x, y }
}

export function floatingStory(
  lines: Line[],
  tables: FloatingTable[],
  sheet: Sheet,
  header: boolean,
  wrap: boolean,
) {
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
    // Word includes an outer pixel in the horizontal wrapping frame.
    const page = value(props, 'horzAnchor') === 'page'
    const room = (page ? sheet.width : sheet.content) - (right - left + 1)
    const align = value(props, 'tblpXSpec')
    const x =
      (page ? -sheet.left : 0) -
      left +
      (align === 'center'
        ? room / 2
        : align === 'right'
          ? room
          : align === 'left'
            ? 0
            : twips(value(props, 'tblpX'), left))
    const anchor = value(props, 'vertAnchor')
    const offset = twips(value(props, 'tblpY'))
    const nominal = starts[at] + offset
    const box = {
      left: left + x - twips(value(props, 'leftFromText')),
      right: right + x + 1 + twips(value(props, 'rightFromText')),
      top: 0,
      bottom: 0,
    }
    return { props, rows, x, height, box, anchor, nominal, offset, at, y: 0 }
  })
  // Before Word 2013 the decoration can overprint its surrounding text.
  const areas = wrap ? positions.map((p) => p.box) : []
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
      position.y =
        origin === undefined ? y : Math.max(-origin, Math.min(y, sheet.height - origin - height))
      box.top = position.y - twips(value(props, 'topFromText'))
      box.bottom = position.y + height + twips(value(props, 'bottomFromText'))
    }
    areas.sort((a, b) => a.top - b.top)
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
      const { x, y } = besideTables(line, height, sheet.content, areas)
      if (origin !== undefined)
        for (const item of line.items) items.push({ ...item, x: item.x + x, y: item.y + y })
      height = y + line.height
    }
    return { items, height }
  }
  // Footers are bottom-aligned using their in-flow text, before limiting
  // floating tables to the paper. Recheck clearance at that final position.
  const depth = header ? 0 : flow().height
  const origin = header ? sheet.header : sheet.height - sheet.footer - depth
  const { items, height } = flow(origin)
  for (const area of areas) {
    area.top += origin
    area.bottom += origin
  }
  return { items, height: header ? height : depth, areas }
}
