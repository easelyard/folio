import { lineAscent, lineHeight } from '../fonts/metrics.js'
import { extent } from './borderStyles.js'
import type { Edge, Item } from './model.js'
import type { Font } from './styles.js'

export type TextItem = Extract<Item, { kind: 'text' }>
export const ascent = (font: Font) => lineAscent(font, font.leading / 2 + 0.36)
export const cellHeight = lineHeight
export const selectionBaseline = (size: number) => size * 0.86

// Word distributes whole 600 dpi printer dots first and assigns
// the remainder to the rightmost intervals.
export const dotsPerPixel = 600 / 96
export function printerSpacing(total: number, count: number) {
  const step = Math.floor((total * dotsPerPixel) / count) / dotsPerPixel
  return (i: number) => Math.max(step * i, total - (count - i) * (step + 1 / dotsPerPixel))
}

export function sameBorder(a: Edge, b?: Edge) {
  return (
    b &&
    a.kind === b.kind &&
    a.width === b.width &&
    a.color === b.color &&
    a.space === b.space &&
    a.frame === b.frame
  )
}
export const sideInset = (rule: Edge) => rule.space + extent(rule) / 2
export const verticalInset = (rule: Edge) => rule.space + extent(rule)

// Item.y normally addresses a selection em, not the full font cell.
export function runCell(item: TextItem) {
  const { x, y, width, height, font } = item
  if (font.vertical) return { x, y, width, height }
  return { x, y: y + selectionBaseline(font.size) - ascent(font), width, height: cellHeight(font) }
}

// ECMA-376 §17.3.2.4. Adjacent runs with matching borders share a
// perimeter. Work on final line coordinates, after tabs and justification.
export function characterBorders(items: Item[]) {
  const count = items.length
  for (let i = 0; i < count; ) {
    const start = items[i++]
    if (start.kind !== 'text' || !start.font.border || start.text === '\t') continue
    const rule = start.font.border
    const first = runCell(start)
    let left = first.x,
      right = first.x + first.width,
      top = first.y,
      bottom = first.y + first.height
    let visible = !!start.text.trim()
    while (i < count) {
      const next = items[i]
      if (next.kind !== 'text' || next.text === '\t' || !sameBorder(rule, next.font.border)) break
      const box = runCell(next)
      top = Math.min(top, box.y)
      bottom = Math.max(bottom, box.y + box.height)
      left = Math.min(left, box.x)
      right = Math.max(right, box.x + box.width)
      visible ||= !!next.text.trim()
      i++
    }
    if (!visible) continue
    const pad = sideInset(rule),
      gap = verticalInset(rule)
    items.push({
      kind: 'rect',
      x: left - pad,
      y: top - gap,
      width: right - left + 2 * pad,
      height: bottom - top + 2 * gap,
      borders: { top: rule, bottom: rule, left: rule, right: rule },
    })
  }
}
