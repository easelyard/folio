import { bands, extent } from './borderStyles.js'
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
} from './model.js'

export function shading(styles: WordStyles, layers: NodeRef[]) {
  const shd = property(layers, 'shd')
  if (!shd || value(shd) === 'nil') return
  return styles.paint(shd, value(shd) === 'solid' ? 'color' : 'fill')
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

export function paragraphBox(
  styles: WordStyles,
  props: NodeRef[],
  lines: Line[],
  width: number,
  left: number,
  right: number,
) {
  const groups = props.map((n) => get(n, 'pBdr'))
  const fill = shading(styles, props)
  if (!fill && !groups.some(Boolean)) return
  const borders: Borders = {}
  const rtl = enabled(property(props, 'bidi'))
  for (const side of sides) borders[side] = edge(styles, groups, side, 0, rtl)
  const padding = (side: Side) => {
    const rule = borders[side]
    return rule ? extent(rule) + rule.space : 0
  }
  const x = left - padding('left')
  const span = Math.max(0, width - right + padding('right') - x)
  const first = lines.find((line) => !line.pageBreak)
  const last = lines
    .slice()
    .reverse()
    .find((line) => !line.pageBreak)
  for (const line of lines) {
    if (line.pageBreak) continue
    const top = line === first ? padding('top') : 0
    if (top) for (const item of line.items) item.y += top
    line.height += top + (line === last ? padding('bottom') : 0)
    line.items.unshift({
      kind: 'rect',
      x,
      y: 0,
      width: span,
      height: line.height,
      fill,
      borders,
      omitTop: line !== first,
      omitBottom: line !== last,
    })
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
  for (const side of sides) {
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
