import { attr, get, num, px, yes } from '../container/package.js'
import { geometry } from '../drawing/presets.js'
import type { Item, Line } from './model.js'
import type { PaperPage } from './pagination.js'
import type { Layout } from './paragraph.js'
import { blocks } from './runs.js'
import { number } from './styles.js'
import { splitRow, tableRows } from './table.js'

// Header and footer items carry their story's origin. Page anchors use the
// sheet instead, including when the same header repeats on different paper.
export function pageTextBoxes(page: PaperPage) {
  const { size } = page
  for (const story of [page.header, page.items, page.footer]) {
    for (const item of story) {
      if (item.kind !== 'image' || !item.textBox) continue
      const anchor = item.fill.closest('*|anchor')
      const simple = yes(attr(anchor, 'simplePos')) && get(anchor, 'simplePos')
      const axis = (horizontal: boolean, offset: number, room: number) => {
        if (simple) return px(num(simple, horizontal ? 'x' : 'y'))
        const pos = get(anchor, horizontal ? 'positionH' : 'positionV')
        if (attr(pos, 'relativeFrom') !== 'page') return offset
        const align = get(pos, 'align')?.textContent
        if (align === 'center') return room / 2
        if (align === (horizontal ? 'right' : 'bottom')) return room
        return px(number(get(pos, 'posOffset')?.textContent ?? ''))
      }
      item.x = axis(true, item.x, size.width - item.width)
      const y = axis(false, item.y, size.height - item.height)
      if (y !== item.y && story === page.items) {
        size.top = Math.max(0, Math.min(size.top, y - 2))
        size.bottom = Math.max(0, Math.min(size.bottom, size.height - y - item.height - 2))
      }
      item.y = y
    }
  }
}

// Measure the separate Word story before placing the float. The paragraph
// mark stays in the body, and pagination sees the fitted shape extent.
export function layoutTextBox(
  layout: Layout,
  image: Extract<Item, { kind: 'image' }>,
  content: Element,
  grid: number,
) {
  const body = get(image.fill, 'bodyPr')
  const pr = get(image.fill, 'spPr')
  const rect = attr(get(pr, 'prstGeom'), 'prst') === 'rect'
  const [, , w, h] = rect
    ? [0, 0, image.width, image.height]
    : geometry(pr, image.width, image.height).rect
  const left = px(num(body, 'lIns', 91440))
  const top = px(num(body, 'tIns', 45720))
  const bottom = px(num(body, 'bIns', 45720))
  const width = w - left - px(num(body, 'rIns', 91440))
  // A rectangle keeps its wrapping width when resized. Bound growth
  // by the maximum supported page dimension.
  const fit = rect && get(body, 'spAutoFit') && !get(body, 'noAutofit') && !get(body, 'normAutofit')
  const height = (fit ? Math.max(h, 6000) : h) - top - bottom
  const items: Item[] = []
  image.textBox = items
  if (!(width > 0 && height > 0)) return
  let y = 0,
    after = 0
  function append(line: Line) {
    for (const item of line.items) {
      item.x += left
      item.y += y + top
      items.push(item)
    }
    y += line.height
  }
  for (const block of blocks(content)) {
    if (y >= height) break
    if (block.localName === 'p') {
      const p = layout.paragraph(block, width, grid)
      y += Math.max(after, p.before)
      p.lines[0].items.push(...p.floats)
      for (const line of p.lines) {
        if (y >= height) break
        append(line)
      }
      after = p.after
    } else if (block.localName === 'tbl') {
      y += after
      after = 0
      for (const row of tableRows(block, width, layout)) {
        if (y >= height) break
        for (const line of splitRow(row, Infinity)) append(line)
      }
    }
  }
  if (fit && y > 0) {
    image.height = Math.max(1, Math.min(y, height) + top + bottom)
    return
  }
  const anchor = attr(body, 'anchor')
  const extra = Math.max(0, h - top - bottom - y)
  const offset = anchor === 'b' ? extra : anchor === 'ctr' ? extra / 2 : 0
  if (offset) for (const item of items) item.y += offset
}
