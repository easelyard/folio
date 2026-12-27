import { attr, get, num, px } from '../container/package.js'
import type { Exclusion } from './floatingTables.js'
import type { Item, Line } from './model.js'

// ECMA-376 §20.4.2. The wrapping rectangle includes picture effects
// and the distance to text. Use the bounding box for polygonal wraps.
export function drawingArea(
  image: Item,
  wrap: Element,
  x: number,
  y: number,
  width: number,
): Exclusion {
  const anchor = wrap.parentElement
  const effects = get(anchor, 'effectExtent')
  // Word defaults to 1/8 inch on either side when distL/R is absent.
  const edge = (side: string) =>
    px(
      num(effects, side) +
        num(anchor, 'dist' + side.toUpperCase(), side === 'l' || side === 'r' ? 114300 : 0),
    )
  const top = y + image.y - edge('t')
  const bottom = y + image.y + image.height + edge('b')
  const left = x + image.x - edge('l')
  const right = x + image.x + image.width + edge('r')
  const side = attr(wrap, 'wrapText')
  const full = wrap.localName === 'wrapTopAndBottom'
  const useLeft = side === 'left' || (side === 'largest' && left >= width - right)
  const useRight = side === 'right' || (side === 'largest' && !useLeft)
  // A tight contour includes its bottom edge. Count one more twip.
  const contour = wrap.localName === 'wrapTight' || wrap.localName === 'wrapThrough'
  return {
    left: full || useRight ? -Infinity : left,
    right: full || useLeft ? Infinity : right,
    top,
    bottom: bottom + (contour ? 1 / 15 : 0),
  }
}

interface Range {
  left: number
  right: number
}

// Subtract the union of intersecting frames in horizontal order.
// When no range fits, each retry clears at least one more frame.
export function drawingBands(areas: Exclusion[], y: number, bottom: number, lines: Line[]) {
  let end = y
  for (const line of lines) {
    if (line.pageBreak || end >= bottom) break
    end += line.height
  }
  const boxes = areas.filter((a) => a.bottom > y && a.top < bottom).sort((a, b) => a.left - b.left)
  if (!boxes.some((a) => a.top < end)) return
  return (index: number, top: number, left: number, right: number, minimum = 0) => {
    const height = (lines[index] ?? lines.at(-1))?.height ?? 0
    const start = y + top
    if (start + height > bottom + 0.01) return
    let at = start
    while (at + height <= bottom + 0.01) {
      let next = Infinity,
        x = left
      const spans: Range[] = []
      const gap = (end: number) => {
        // A range needs at least a quarter inch of space and enough
        // clearance to keep the first word intact.
        if (end - x >= 24 - 0.001 && end - x >= minimum - 0.001) spans.push({ left: x, right: end })
      }
      for (const box of boxes) {
        if (
          box.bottom <= at + 0.001 ||
          box.top >= at + height - 0.001 ||
          box.left >= right ||
          box.right <= left
        )
          continue
        gap(box.left)
        next = Math.min(next, box.bottom)
        x = Math.max(x, box.right)
      }
      if (next === Infinity) {
        if (at === start) return
        spans.push({ left, right })
      } else gap(right)
      if (spans.length) return { spans, clearance: at - start }
      at = next
    }
    return { spans: [], clearance: 0 }
  }
}

export type DrawingBands = NonNullable<ReturnType<typeof drawingBands>>
