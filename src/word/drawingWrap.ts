import { attr, get, num, px } from '../container/package.js'
import { pictureTurn } from '../drawing/shape.js'
import type { Exclusion } from './floatingTables.js'
import type { Item, Line, Paragraph } from './model.js'
import type { Layout } from './paragraph.js'
import type { PaperPage, Sheet } from './pagination.js'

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
  // As for the inline advance, a near-vertical picture turns the
  // wrapping box by a quarter turn about the original center.
  const turn =
    image.kind === 'image' &&
    image.fill.localName === 'pic' &&
    pictureTurn(num(get(image.fill, 'spPr', 'xfrm'), 'rot'))
  const shift = turn ? (image.width - image.height) / 2 : 0
  const top = y + image.y - edge('t') - shift
  const bottom = y + image.y + image.height + edge('b') + shift
  const left = x + image.x - edge('l') + shift
  const right = x + image.x + image.width + edge('r') - shift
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
  return (
    index: number,
    top: number,
    left: number,
    right: number,
    minimum = 0,
    cell?: { rtl: boolean; start: number },
  ) => {
    const height = (lines[index] ?? lines.at(-1))?.height ?? 0
    const start = y + top
    if (start + height > bottom + 0.01) return
    let at = start
    while (at + height <= bottom + 0.01) {
      let next = Infinity,
        x = left
      const spans: Range[] = []
      const gap = (end: number) => {
        // A cell gap must exceed a quarter inch before indentation.
        // The first word must still fit after applying the indent.
        const room = end - x
        const inset = cell && (cell.rtl ? end === right : x === left) ? Math.max(0, cell.start) : 0
        const usable = cell ? room + inset > 24 + 0.001 : room >= 24 - 0.001
        if (usable && room >= minimum - 0.001) spans.push({ left: x, right: end })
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

// A top-and-bottom wrap needs room for the anchor line as well as
// the drawing, even when an offset puts that line above the picture.
export function drawingDepth(
  image: Extract<Item, { kind: 'image' }>,
  pageHeight: number,
  opening: number,
) {
  if (image.height > pageHeight) return pageHeight
  const line = image.wrap?.localName === 'wrapTopAndBottom' ? opening : 0
  return Math.min(pageHeight, image.height + Math.min(0, image.y) + line)
}

function plainText(line: Line) {
  return (
    !line.pageBreak &&
    !line.breakHint &&
    line.items.every((item) => item.kind === 'text' && !item.note)
  )
}

interface Printed {
  page: PaperPage
  index: number
  first: number
  top: number
  end: number
  lines: Line[]
}

// Resolve a drawing against its original anchor, then wrap preceding
// text around that fixed rectangle. Only retain a same-page run of
// complete paragraphs. Each can be remeasured once, never recursively.
export function precedingText(
  layout: Layout,
  sheet: Sheet,
  blocks: Element[],
  place: (page: PaperPage, items: Item[], x: number, y: number) => void,
) {
  const { left, content, pitch } = sheet
  const run: Printed[] = []
  function record(entry: Printed, p: Paragraph) {
    const { page, index } = entry
    const last = run.at(-1)
    if (last && (last.page !== page || last.index + 1 !== index)) {
      for (const prior of run) layout.columnStyles?.delete(blocks[prior.index])
      run.length = 0
    }
    if (
      page.drawings ||
      page.exclusions ||
      page.notes.length ||
      p.floats.length ||
      p.fallbackReserve ||
      !p.lines.every(plainText)
    )
      return false
    // Keep the same bounded window as the drawing exclusions. Leave
    // list styles cached until the corresponding paragraphs leave it.
    if (run.length === 96) {
      const first = run.shift()!
      layout.columnStyles?.delete(blocks[first.index])
    }
    run.push(entry)
    return true
  }
  function reflow(
    page: PaperPage,
    index: number,
    y: number,
    area: Exclusion,
    minimum: number,
    opening: Line[],
  ) {
    const last = run.at(-1)
    if (
      !last ||
      last.page !== page ||
      last.index + 1 !== index ||
      area.top >= last.end ||
      area.left >= content ||
      area.right <= 0 ||
      !opening.every(plainText)
    )
      return y
    const moved: { lines: Line[]; top: number }[] = []
    let delta = 0,
      first = page.items.length
    for (const entry of run) {
      const top = entry.top + delta
      const bands = drawingBands([area], top, page.end, entry.lines)
      if (!bands && !moved.length) continue
      let lines = entry.lines
      if (bands) {
        const block = blocks[entry.index]
        if (!layout.columnStyles?.has(block)) return y
        lines = layout.paragraph(block, content, pitch, [], undefined, {
          wrapBody: true,
          bands,
        }).lines
        if (lines.some((line) => line.pageBreak)) return
        delta = lines.reduce((end, line) => end + line.height, top) - entry.end
      }
      first = Math.min(first, entry.first)
      moved.push({ lines, top })
    }
    // Commit only if the anchor will stay on this page.
    if (!moved.length) return y
    if (y + delta + minimum > page.end + 0.01) return
    page.items.length = first
    for (const entry of moved) {
      let top = entry.top
      for (const line of entry.lines) {
        place(page, line.items, left, top)
        top += line.height
      }
    }
    return y + delta
  }
  return { record, reflow }
}
