import { get } from '../container/package.js'
import { paragraphOverhang } from './borders.js'
import type { Box, Item } from './model.js'
import type { Layout } from './paragraph.js'
import type { PaperPage, Sheet } from './pagination.js'
import { twips, value } from './styles.js'

export interface TextFrame extends Box {
  turn: number
  vertical: boolean
  items: Item[]
  clip: Box
}

interface Group {
  frame: Element
  direction: string
  paragraphs: Element[]
}

// ECMA-376 §17.3.1.11. Adjacent matching paragraphs share a frame.
// Keep drop caps, nested anchors and note references in normal flow.
export function paragraphFrames(content: Element[]) {
  const starts = new Map<number, Group>()
  let prior: Group | undefined
  for (const [i, p] of content.entries()) {
    const props = get(p, 'pPr')
    const frame = get(props, 'framePr')
    if (
      !frame ||
      (value(frame, 'dropCap') ?? 'none') !== 'none' ||
      p.querySelector('*|anchor,*|pict,*|footnoteReference,*|endnoteReference')
    ) {
      prior = undefined
      continue
    }
    const direction = value(get(props, 'textDirection')) ?? 'lrTb'
    if (prior?.direction === direction && frame.isEqualNode(prior.frame)) prior.paragraphs.push(p)
    else {
      prior = { frame, direction, paragraphs: [p] }
      starts.set(i, prior)
    }
  }
  return starts
}

// Word first sizes a frame on its physical width. For rotated text
// the resulting height becomes the available length of every column.
// Layout.columnStyles preserves list numbers across these two passes.
function measureFrame({ frame, direction, paragraphs }: Group, layout: Layout, sheet: Sheet) {
  const vertical = direction === 'tbRlV' || direction === 'tbLrV'
  const turn = direction === 'btLr' ? -1 : vertical || direction === 'tbRl' ? 1 : 0
  let width = Math.min(6000, Math.max(0, twips(value(frame, 'w'))))
  const rule = value(frame, 'hRule')
  const h = rule === 'auto' ? 0 : Math.min(6000, Math.max(0, twips(value(frame, 'h'))))
  const items: Item[] = []
  let lastLine = 0
  function measure(length: number) {
    let block = 0,
      after = 0,
      used = 0,
      first = 0
    items.length = 0
    // A following paragraph can close the preceding border and
    // change its line height. Resolve those joins before positioning.
    const measured = paragraphs.map((p) => {
      // Sideways frames use the vertical pitch but retain the ordinary
      // baseline for exact line spacing. Only the V modes turn CJK upright.
      const exact = value(get(p, 'pPr', 'spacing'), 'lineRule') === 'exact'
      return layout.paragraph(p, length, 0, [], undefined, {
        vertical: !vertical && turn && !exact ? 'sideways' : vertical,
      })
    })
    for (const para of measured) {
      block += Math.max(after, para.before)
      for (const line of para.lines) {
        lastLine = items.length
        first ||= line.height
        const center = line.baseline ?? line.height / 2
        const y = direction === 'tbLrV' ? width - block - 2 * center : block
        for (const item of line.items) {
          used = Math.max(used, item.x + item.width)
          items.push({ ...item, y: y + item.y })
        }
        block += line.height
      }
      after = para.after
    }
    return { depth: block + after, used, first }
  }
  const autoWidth = !width
  let height = h
  if (!width || rule !== 'exact' || !height || !turn) {
    const { depth, used, first } = measure(width || sheet.content)
    if (!width) {
      width = Math.min(6000, Math.max(1, turn ? first : used))
      if (turn) height = used
    }
    if (rule !== 'exact' || !height) height = Math.max(height, depth)
  }
  height = Math.max(1, Math.min(6000, height))
  if (turn) measure(autoWidth ? width : height)

  // Paragraph borders may project beyond both ends of the inline
  // measure. Keep overflow clipped in the direction the lines stack.
  const length = turn ? height : width
  let start = 0,
    end = 0
  for (const item of items) {
    if (item.kind !== 'rect' || !item.borders) continue
    // Unbordered shading also extends into the indents. Apply it
    // after measurement so it cannot widen an auto-sized frame.
    if (
      !layout.styles.legacy &&
      item.fill &&
      !Object.values(item.borders).some((rule) => rule?.width)
    ) {
      item.x -= paragraphOverhang
      item.width += 2 * paragraphOverhang
    }
    if (item.borders.left?.width) start = Math.max(start, -item.x)
    if (item.borders.right?.width) end = Math.max(end, item.x + item.width - length)
  }
  // The last paragraph fills the remaining depth of the frame.
  const last = items[lastLine]
  if (last?.kind === 'rect') last.height = Math.max(last.height, (turn ? width : height) - last.y)
  return { width, height, turn, vertical, items, start, end }
}

function align(side: string | undefined, room: number, even: boolean) {
  if (side === 'center') return room / 2
  if (side === 'right' || side === 'bottom' || side === (even ? 'inside' : 'outside')) return room
  return 0
}

// Resolve offsets in paper space, even inside a vertical section.
export function placeFrame(
  group: Group,
  layout: Layout,
  sheet: Sheet,
  page: PaperPage,
  cursor: number,
) {
  const { start, end, ...box } = measureFrame(group, layout, sheet)
  const { width, height, turn } = box
  const prop = (key: string) => value(group.frame, key)
  const horizontal = prop('hAnchor') ?? 'text'
  const vertical = prop('vAnchor')
  const room = (horizontal === 'page' ? sheet.width : sheet.content) - width
  const offset = twips(prop('x'), align(prop('xAlign'), room, page.even))
  let x = offset
  if (horizontal !== 'page') {
    if (!page.vertical) x += sheet.left
    else if (horizontal === 'text') x = sheet.width - cursor - width - offset
    else x += page.start - cursor
  }
  const inline = prop('y') === undefined && !prop('yAlign')
  const span =
    (vertical === 'page' ? sheet.height : sheet.height - sheet.top - sheet.bottom) - height
  const top = inline
    ? cursor
    : vertical === 'page'
      ? 0
      : vertical === 'text'
        ? (page.vertical?.left ?? cursor)
        : sheet.top
  const side = prop('yAlign')
  // Inside and outside page alignment reserve the minimum print margin.
  const edge = vertical === 'page' && (side === 'inside' || side === 'outside') ? 8 : 0
  const dy = vertical === 'text' ? 0 : edge + align(side, span - 2 * edge, page.even)
  const y = Math.max(0, Math.min(sheet.height - height, top + twips(prop('y'), dy)))
  x = Math.max(0, x)
  const clip = turn
    ? { x, y: y - (turn > 0 ? start : end), width, height: height + start + end }
    : { x: x - start, y, width: width + start + end, height }
  ;(page.frames ??= []).push({ ...box, x, y, clip })
  page.size.top = Math.max(0, Math.min(page.size.top, clip.y - 2))
  page.size.bottom = Math.max(
    0,
    Math.min(page.size.bottom, sheet.height - clip.y - clip.height - 2),
  )
  const count = 1 + box.items.length
  if (prop('wrap') === 'none') return { count }
  const dx = twips(prop('hSpace')),
    gap = twips(prop('vSpace'))
  const full = prop('wrap') === 'notBeside'
  const area = {
    left: full ? -Infinity : x - start - dx,
    right: full ? Infinity : x + width + end + dx,
    top: y - gap,
    bottom: y + height + gap,
  }
  return { count, area }
}
