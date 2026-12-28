import { attr, children, get, num, px, yes } from '../container/package.js'
import { fillNode, matrix } from '../drawing/style.js'
import { pictureTurn } from '../drawing/shape.js'
import { geometry } from '../drawing/presets.js'
import type { Item, Line } from './model.js'
import type { PaperPage } from './pagination.js'
import type { Layout } from './paragraph.js'
import { blocks } from './runs.js'
import { number } from './styles.js'
import { splitRow, tableRows } from './table.js'

// Wrapped standalone DrawingML frames grow along the page's vertical
// axis. At a quarter turn that is their local width. Nested shapes and
// unwrapped stories have separate size and origin rules.
function fitsRotatedWidth(shape: Element) {
  return (
    shape.parentElement?.localName === 'graphicData' &&
    Math.abs(num(get(shape, 'spPr', 'xfrm'), 'rot') % 10800000) === 5400000 &&
    attr(get(shape, 'bodyPr'), 'wrap') !== 'none'
  )
}

// Header and footer items carry their story's origin. Page anchors use the
// sheet instead, including when the same header repeats on different paper.
export function pageTextBoxes(page: PaperPage) {
  const { size } = page
  for (const story of [page.header, page.vertical?.physical ?? page.items, page.footer]) {
    for (const item of story) {
      if (item.kind !== 'image' || !item.textBox) continue
      const anchor = item.fill.closest('*|anchor')
      const simple = yes(attr(anchor, 'simplePos')) && get(anchor, 'simplePos')
      const axis = (horizontal: boolean, offset: number, room: number) => {
        if (simple) return px(num(simple, horizontal ? 'x' : 'y'))
        const pos = get(anchor, horizontal ? 'positionH' : 'positionV')
        const align = get(pos, 'align')?.textContent
        // The footer can reserve more space than the declared margin.
        const basis = attr(pos, 'relativeFrom')
        if (!horizontal && basis === 'margin' && align === 'bottom') {
          const bottom = page.vertical ? page.vertical.left + page.vertical.width : page.end
          return bottom - item.height
        }
        if (basis !== 'page') return offset
        if (align === 'center') return room / 2
        if (align === (horizontal ? 'right' : 'bottom')) return room
        return px(number(get(pos, 'posOffset')?.textContent ?? ''))
      }
      // At a quarter turn a fitted shape grows along the opposite page axis.
      const extent = get(anchor, 'extent')
      const turn =
        item.fill.localName === 'wsp' && pictureTurn(num(get(item.fill, 'spPr', 'xfrm'), 'rot'))
      const shift =
        turn && extent && !fitsRotatedWidth(item.fill)
          ? (item.height - px(num(extent, 'cy')) - (item.width - px(num(extent, 'cx')))) / 2
          : 0
      item.x = axis(true, item.x, size.width - item.width) + shift
      const y = axis(false, item.y, size.height - item.height) - shift
      if (y !== item.y && (story === page.items || story === page.vertical?.physical)) {
        size.top = Math.max(0, Math.min(size.top, y - 2))
        size.bottom = Math.max(0, Math.min(size.bottom, size.height - y - item.height - 2))
      }
      item.y = y
    }
  }
}

type Frame = Extract<Item, { kind: 'image' }>

function* members(parent: Element, depth = 0): Generator<Element> {
  if (depth > 40) throw Error('Excessive drawing nesting')
  for (const child of children(parent)) {
    if (child.localName === 'AlternateContent') {
      const branch = get(child, 'Choice') ?? get(child, 'Fallback')
      if (branch) yield* members(branch, depth + 1)
    } else if (['wsp', 'pic', 'grpSp', 'wgp', 'graphicFrame'].includes(child.localName)) yield child
  }
}

// Map child frames into the parent's final size before rotating them.
// Text sizes, insets and outlines stay in physical units at every level.
function layoutGroup(
  layout: Layout,
  image: Frame,
  grid: number,
  parent = new DOMMatrix(),
  depth = 0,
) {
  if (depth > 40) throw Error('Excessive drawing nesting')
  const items: Frame[] = []
  image.textBox = items
  const xf = get(image.fill, 'grpSpPr', 'xfrm')
  const origin = get(xf, 'chOff')
  const space = get(xf, 'chExt') ?? get(xf, 'ext')
  const sx = image.width / num(space, 'cx'),
    sy = image.height / num(space, 'cy')
  if (!(sx > 0 && sy > 0 && Number.isFinite(sx + sy))) return
  const local = new DOMMatrix()
    .rotate(num(xf, 'rot') / 60000)
    .scale(yes(attr(xf, 'flipH')) ? -1 : 1, yes(attr(xf, 'flipV')) ? -1 : 1)
  const axes = parent.multiply(local)
  let fitted = false
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity
  for (const fill of members(image.fill)) {
    const group = fill.localName === 'grpSp' || fill.localName === 'wgp'
    if (yes(attr(get(fill, 'cNvPr') ?? get(fill, 'nvPicPr', 'cNvPr'), 'hidden'))) continue
    const graphic = fill.localName === 'graphicFrame'
    const transform = get(graphic ? fill : get(fill, group ? 'grpSpPr' : 'spPr'), 'xfrm')
    const pos = get(transform, 'off'),
      size = get(transform, 'ext')
    // A quarter turn exchanges the scale axes, preserving the centre.
    const turn = pictureTurn(num(transform, 'rot'))
    const w = num(size, 'cx'),
      h = num(size, 'cy')
    const width = w * (turn ? sy : sx),
      height = h * (turn ? sx : sy)
    const x = (num(pos, 'x') - num(origin, 'x') + w / 2) * sx - width / 2
    const y = (num(pos, 'y') - num(origin, 'y') + h / 2) * sy - height / 2
    if (width < 0 || height < 0 || !(width + height) || !Number.isFinite(x + y + width + height))
      continue
    const data = graphic ? get(fill, 'graphic', 'graphicData') : undefined
    const drawing = graphic ? (get(data, 'chart') ?? get(data, 'relIds')) : fill
    if (!drawing) continue
    const child: Frame = { kind: 'image', fill: drawing, x, y, width, height, behind: false }
    if (group) layoutGroup(layout, child, grid, axes, depth + 1)
    else {
      const story = get(fill, 'txbx', 'txbxContent')
      if (story) layoutTextBox(layout, child, story, grid)
    }
    if (
      Math.abs(child.width - width) > 0.01 ||
      Math.abs(child.height - height) > 0.01 ||
      Math.abs(child.x - x) > 0.01 ||
      Math.abs(child.y - y) > 0.01
    ) {
      if (!group) {
        const dx = (child.width - width) / 2,
          dy = (child.height - height) / 2
        // A fitted text box grows from its page-space top left. Move the
        // new centre back into its parent's rotated local coordinates.
        const delta = axes.inverse().transformPoint({ x: dx, y: dy })
        child.x += delta.x - dx
        child.y += delta.y - dy
        // After a sibling has resized the group, Word retains the
        // measured story origin on the axis that did not change size.
        if (fitted && child.textBox) {
          const x = child.width === width ? -delta.x : 0
          const y = child.height === height ? -delta.y : 0
          if (x || y) child.textOffset = { x, y }
        }
      }
      fitted = true
    }
    items.push(child)
    // Bounds use the nearest quarter turn, just like the scale axes.
    const shift = turn ? (child.width - child.height) / 2 : 0
    left = Math.min(left, child.x + shift)
    top = Math.min(top, child.y - shift)
    right = Math.max(right, child.x + child.width - shift)
    bottom = Math.max(bottom, child.y + child.height + shift)
  }
  if (fitted) {
    // Preserve the page-space centre of each descendant when a nested
    // group takes its children's bounds. Only the root retains its anchor.
    if (depth) {
      const delta = local.transformPoint({
        x: (left + right - image.width) / 2,
        y: (top + bottom - image.height) / 2,
      })
      image.x += delta.x + (image.width - right + left) / 2
      image.y += delta.y + (image.height - bottom + top) / 2
    }
    image.width = right - left
    image.height = bottom - top
    for (const child of items) {
      child.x -= left
      child.y -= top
    }
  }
}

// Measure the separate Word story before placing the float. The paragraph
// mark stays in the body, and pagination sees the fitted shape extent.
export function layoutTextBox(
  layout: Layout,
  image: Frame,
  content: Element,
  grid: number,
  verticalVML = false,
) {
  if (content.localName === 'wgp') return layoutGroup(layout, image, grid)
  const body = get(image.fill, 'bodyPr')
  const pr = get(image.fill, 'spPr')
  const rect = attr(get(pr, 'prstGeom'), 'prst') === 'rect'
  const [, , w, h] = rect
    ? [0, 0, image.width, image.height]
    : geometry(pr, image.width, image.height).rect
  // Reserve the nominal pen even for a transparent outline. An explicit
  // width overrides the theme reference, including when it is zero.
  const line = get(pr, 'ln')
  const ref = get(image.fill, 'style', 'lnRef')
  const themeLine = ref && matrix({ root: layout.styles.theme, map: undefined }, ref, true)
  // The default Office line styles are 1, 1.5 and 2 pt.
  const fallback = [0, 12700, 19050, 25400][num(ref, 'idx')] ?? 0
  const pen = Math.max(0, px(num(line, 'w', num(themeLine, 'w', fallback))))
  const inside = (attr(line, 'algn') ?? attr(themeLine, 'algn')) === 'in'
  const edge = inside ? pen : pen / 2
  // A rectangular inset outline moves the path centre under the pen.
  // Keep the text origin fixed in the original frame.
  if (inside && rect) {
    const fill = fillNode(line) ?? fillNode(themeLine)
    if (fill && fill.localName !== 'noFill') image.penInset = pen / 2
  }
  const left = edge + px(num(body, 'lIns', 91440))
  const top = edge + px(num(body, 'tIns', 45720))
  const bottom = edge + px(num(body, 'bIns', 45720))
  const right = edge + px(num(body, 'rIns', 91440))
  const width = w - left - right
  const nowrap = rect && attr(body, 'wrap') === 'none' && !get(content, 'tbl')
  let natural = 0
  const alignments: { items: Item[]; end: number; ratio: number }[] = []
  function measure(items: Item[], end: number, ratio: number) {
    natural = Math.max(natural, end)
    if (ratio) alignments.push({ items: [...items], end, ratio })
  }
  // Bound horizontal and vertical growth by the maximum supported
  // page dimension.
  const fit = rect && get(body, 'spAutoFit') && !get(body, 'noAutofit') && !get(body, 'normAutofit')
  const height = (fit ? Math.max(h, 6000) : h) - top - bottom
  const items: Item[] = []
  image.textBox = items
  if (!((width > 0 || nowrap) && height > 0)) return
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
      const p = nowrap
        ? layout.paragraph(block, 6000, grid, [], measure)
        : layout.paragraph(block, width, grid)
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
  if (nowrap && natural > 0) {
    image.width = Math.min(natural, 6000) + left + right
    for (const { items, end, ratio } of alignments) {
      for (const item of items) item.x += (natural - end) * ratio
    }
  }
  // The last paragraph's after spacing is part of the story's height
  // for both automatic sizing and alignment within a fixed frame.
  y += after
  if (fit && y > 0) {
    const fitted = Math.max(1, Math.min(y, height) + top + bottom)
    if (!fitsRotatedWidth(image.fill)) {
      image.height = fitted
      return
    }
    // Use the authored height for alignment. The clip must include
    // both bottom-aligned short stories and the last line of taller ones.
    image.width = Math.max(1, Math.min(6000, w + fitted - h))
    image.textBottom = Math.max(h - bottom, fitted)
  } else image.textBottom = h - bottom
  const anchor = attr(body, 'anchor')
  // Vertical VML aligns the full story even if the last paragraph's
  // trailing space extends beyond the inset rectangle.
  const space = h - top - bottom - y
  const extra = verticalVML ? space : Math.max(0, space)
  let offset = anchor === 'b' ? extra : anchor === 'ctr' ? extra / 2 : 0
  if (offset < 0) {
    // Clip overflow at the top inset as well as the bottom one.
    // The story and its clip share the translated origin.
    image.textOffset = { x: 0, y: top }
    image.textBottom = height
    offset -= top
  }
  if (offset) for (const item of items) item.y += offset
}
