import { bands, extent } from './borderStyles.js'
import { runCell, sameBorder } from './characters.js'
import { get, type NodeRef } from '../container/package.js'
import { enabled, number, property, value, type WordStyles } from './styles.js'
import {
  sides,
  type Side,
  type Edge,
  type Borders,
  type Box,
  type Line,
  type Item,
  type Paragraph,
} from './model.js'

export function shading(styles: WordStyles, layers: NodeRef[]) {
  return styles.shading(property(layers, 'shd'))
}

// Resolve logical names within a layer before moving to inherited properties.
export function sideProperty(group: NodeRef, key: string, rtl = false) {
  const logical =
    key === 'left' ? (rtl ? 'end' : 'start') : key === 'right' ? (rtl ? 'start' : 'end') : undefined
  return (logical && get(group, logical)) ?? get(group, key)
}

// ECMA-376 §17.3.4. Line sizes are eighths of a point, space is in points.
// Keep explicit none/nil in the cascade so inherited rules stay suppressed.
export function edge(
  styles: WordStyles,
  borders: NodeRef[],
  key: string,
  priority = 0,
  rtl = false,
): Edge | undefined {
  for (const group of borders) {
    const n = sideProperty(group, key, rtl)
    if (!n) continue
    const kind = value(n) ?? 'single'
    const width = ['nil', 'none'].includes(kind)
      ? 0
      : Math.min(16, Math.max(0, number(value(n, 'sz'), 4) / 6))
    const space = width ? (Math.min(31, Math.max(0, number(value(n, 'space')))) * 4) / 3 : 0
    return {
      kind,
      width,
      space,
      frame: ['1', 'true', 'on'].includes(value(n, 'frame') ?? ''),
      color: styles.paint(n, 'color') ?? '#000000',
      priority,
    }
  }
}

type ParagraphBorders = Borders & { between?: Edge; bar?: Edge }
type ParagraphRect = Extract<Item, { kind: 'rect' }>
const paragraphSides = [...sides, 'between', 'bar'] as const

// The layout holds the previous paragraph until it measures its neighbor.
// Pass just the pending edge to the next sibling. Resolving its styles
// ahead of time would also advance list numbering.
const pending = new WeakMap<
  Element,
  {
    line: Line
    rect: ParagraphRect
    rules: ParagraphBorders
    after: number
  }
>()

function matches(a: ParagraphBorders, b: ParagraphBorders) {
  for (const side of paragraphSides) {
    const left = a[side],
      right = b[side]
    if (left !== right && (!left || !sameBorder(left, right))) return false
  }
  return true
}

// Paragraph ink projects 1.5 pt beyond each end of the text area.
export const paragraphOverhang = 2

export function paragraphBox(
  styles: WordStyles,
  p: Element,
  props: NodeRef[],
  lines: Line[],
  bounds: Pick<Paragraph, 'before' | 'after' | 'breakBefore'> & {
    left: number
    right: number
    first: number
    gridFit: boolean
  },
) {
  const previous = pending.get(p)
  if (previous) pending.delete(p)
  const groups = props.map((n) => get(n, 'pBdr'))
  const fill = shading(styles, props)
  if (!fill && !groups.some(Boolean)) return
  const rules: ParagraphBorders = {}
  const rtl = enabled(property(props, 'bidi'))
  for (const side of paragraphSides) {
    const rule = edge(styles, groups, side, 0, rtl)
    if (rule) rules[side] = { ...rule, color: rule.color.toLowerCase() }
  }
  const bordered =
    !styles.legacy && (sides.some((side) => rules[side]?.width) || !!rules.between?.width)
  const padding = (rule?: Edge) => (rule ? extent(rule) + rule.space : 0)
  // Horizontal rules in the DOC body and running stories also project
  // beyond the text area. Keep legacy line placement and grouping intact.
  const legacyRule =
    styles.legacy &&
    (rules.top?.width || rules.bottom?.width) &&
    p.parentElement?.matches('body,hdr,ftr')
  const overhang = bordered || legacyRule ? paragraphOverhang : 0
  // A hanging first line can widen the area enclosed by the border.
  const hanging = bordered ? Math.max(0, -bounds.first) : 0
  const x = bounds.left - (rtl ? 0 : hanging) - padding(rules.left) - overhang
  const span = Math.max(0, bounds.right + (rtl ? hanging : 0) + padding(rules.right) + overhang - x)
  const first = lines.find((line) => !line.pageBreak)
  let last = lines.at(-1)
  for (let i = lines.length - 2; last?.pageBreak; i--) last = lines[i]
  // Footnote fragments and text boxes place their lines immediately,
  // so the prior paragraph can no longer be resized in those stories.
  const story =
    bordered && p.closest('*|body,*|tc,*|hdr,*|ftr,*|footnote,*|endnote,*|txbxContent')?.localName
  const contiguous =
    story &&
    story !== 'footnote' &&
    story !== 'txbxContent' &&
    !lines.some((line) => line.pageBreak)
  // ECMA-376 §§17.3.1.5, 17.3.1.24. Equal borders share a perimeter
  // regardless of shading. The between rule has space on both sides.
  const joined =
    contiguous &&
    previous &&
    !bounds.breakBefore &&
    previous.rect.x === x &&
    previous.rect.width === span &&
    matches(previous.rules, rules)
  if (joined) {
    const delta = (rules.between?.space ?? 0) - padding(rules.bottom)
    previous.line.height += delta
    const gap =
      story === 'body' || story === 'tc'
        ? Math.max(previous.after, bounds.before)
        : previous.after + bounds.before
    previous.rect.height += delta + gap
    previous.rect.omitBottom = true
  }
  const borders = joined ? { ...rules, top: rules.between } : rules
  for (const line of lines) {
    if (line.pageBreak) continue
    const top = line === first ? padding(borders.top) : 0
    // The outer top follows the text cell past the grid's leading.
    let y = 0
    if (top && bordered && !joined && bounds.gridFit && line.items.length) {
      y = line.height
      for (const item of line.items)
        y = Math.min(y, item.kind === 'text' ? runCell(item).y : item.y)
      y = Math.max(0, y)
    }
    if (top) for (const item of line.items) item.y += top
    line.height += top + (line === last ? padding(borders.bottom) : 0)
    const rect: ParagraphRect = {
      kind: 'rect',
      x,
      y,
      width: span,
      height: line.height - y,
      fill,
      borders,
      omitTop: line !== first,
      omitBottom: line !== last,
    }
    line.items.unshift(rect)
    if (line === last && contiguous && !get(p, 'pPr', 'sectPr')) {
      const next = p.nextElementSibling
      if (next?.localName === 'p') pending.set(next, { line, rect, rules, after: bounds.after })
    }
  }
}

const dashes = new Map([
  ['dotted', [1, 1]],
  ['dashed', [4, 2]],
  ['dotDash', [4, 2, 1, 2]],
  ['dotDotDash', [4, 2, 1, 2, 1, 2]],
  ['dashSmallGap', [3, 1]],
  ['dashDotStroked', [4, 2, 1, 2]],
])

export function drawBorders(
  c: CanvasRenderingContext2D,
  box: Box & { borders?: Borders; omitTop?: boolean; omitBottom?: boolean },
  order: readonly Side[] = sides,
) {
  if (!box.borders) return
  const { x, y, width, height } = box
  const active = (side: Side) =>
    (side === 'top' && box.omitTop) || (side === 'bottom' && box.omitBottom)
      ? undefined
      : box.borders?.[side]
  const depth = (side: Side) => {
    const rule = active(side)
    if (!rule?.width || rule.shared) return 0
    return Math.min(extent(rule), side === 'top' || side === 'bottom' ? height : width)
  }
  for (const side of order) {
    const rule = active(side)
    if (!rule?.width) continue
    const horizontal = side === 'top' || side === 'bottom'
    const far = side === 'right' || side === 'bottom'
    const length = horizontal ? width : height
    const room = horizontal ? height : width
    if (length <= 0 || room <= 0) continue
    // Local x runs along the edge; positive y always points into the box.
    c.save()
    c.translate(side === 'right' ? x + width : x, side === 'bottom' ? y + height : y)
    if (!horizontal) c.transform(0, 1, 1, 0, 0, 0)
    if (far) c.scale(1, -1)
    const pattern = bands(rule)
    if (pattern) {
      const total = pattern.reduce((a, b) => a + b, 0)
      const weight = Math.min(total, room * (rule.shared ? 2 : 1))
      const scale = weight / total
      const ownerFar = rule.shared ? rule.shared === 'before' : far
      if (ownerFar && rule.frame) pattern.reverse()
      if (ownerFar !== far) pattern.reverse()
      // Adjacent cells paint complementary halves, even if their shading
      // is drawn at different times. Never scale a whole pattern into each half.
      let d = rule.shared ? -weight / 2 : 0
      const start = rule.shared ? 0 : depth(horizontal ? 'left' : 'top') / weight
      const end = rule.shared ? 0 : depth(horizontal ? 'right' : 'bottom') / weight
      c.fillStyle = rule.color
      c.beginPath()
      for (const [i, part] of pattern.entries()) {
        const a = Math.max(0, d)
        d += part * scale
        if (i % 2 || d <= a) continue
        c.moveTo(a * start, a)
        c.lineTo(length - a * end, a)
        c.lineTo(length - d * end, d)
        c.lineTo(d * start, d)
        c.closePath()
      }
      c.fill()
    } else {
      const w = rule.width
      const weight = Math.min(rule.shared ? w / 2 : w, room)
      c.strokeStyle = rule.color
      c.lineWidth = weight
      const dash = dashes.get(rule.kind)
      c.setLineDash(dash ? dash.map((n) => n * w) : [])
      c.beginPath()
      c.moveTo(0, weight / 2)
      c.lineTo(length, weight / 2)
      c.stroke()
    }
    c.restore()
  }
}

// Page borders are decorations. Their offset is measured inward from the
// paper edge or outward from the text rectangle (ECMA-376 §17.6.10).
export function pageBorder(
  styles: WordStyles,
  node: NodeRef,
  paper: {
    width: number
    height: number
    left: number
    right: number
    top: number
    bottom: number
  },
  first: boolean,
): Item | undefined {
  if (!node) return
  const display = value(node, 'display')
  if ((first && display === 'notFirstPage') || (!first && display === 'firstPage')) return
  const fromText = value(node, 'offsetFrom') !== 'page'
  const borders: Borders = {}
  const inset = (side: Side) => {
    const rule = edge(styles, [node], side)
    if (rule?.width) borders[side] = rule
    const space = rule?.space ?? 0
    return fromText ? Math.max(0, paper[side] - space - (rule ? extent(rule) : 0)) : space
  }
  const x = inset('left'),
    y = inset('top')
  const width = paper.width - x - inset('right'),
    height = paper.height - y - inset('bottom')
  if (width > 0 && height > 0 && Object.keys(borders).length)
    return { kind: 'rect', x, y, width, height, borders }
}
