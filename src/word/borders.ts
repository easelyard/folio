import { get, type NodeRef } from '../container/package.js'
import { number, property, value, type WordStyles } from './styles.js'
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
    return { kind, width, space, color: styles.paint(n, 'color') ?? '#000000', priority }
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
  for (const side of sides) borders[side] = edge(styles, groups, side)
  const padding = (side: Side) => {
    const rule = borders[side]
    return rule ? rule.width + rule.space : 0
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

export function drawBorders(
  c: CanvasRenderingContext2D,
  box: Box & { borders?: Borders; omitTop?: boolean; omitBottom?: boolean },
) {
  if (!box.borders) return
  const { x, y, width, height } = box
  c.save()
  for (const side of sides) {
    const rule = box.borders[side]
    if (!rule?.width || (side === 'top' && box.omitTop) || (side === 'bottom' && box.omitBottom))
      continue
    const horizontal = side === 'top' || side === 'bottom'
    const weight = Math.min(rule.width, horizontal ? height : width)
    if (weight <= 0) continue
    const double = rule.kind === 'double'
    c.strokeStyle = rule.color
    c.lineWidth = double ? weight / 3 : weight
    c.setLineDash(
      rule.kind === 'dotted'
        ? [weight, weight]
        : /dash/i.test(rule.kind)
          ? [weight * 4, weight * 2]
          : [],
    )
    c.beginPath()
    for (const d of double ? [weight / 6, (weight * 5) / 6] : [weight / 2]) {
      const a = side === 'top' ? y + d : y + height - d
      const b = side === 'left' ? x + d : x + width - d
      if (horizontal) {
        c.moveTo(x, a)
        c.lineTo(x + width, a)
      } else {
        c.moveTo(b, y)
        c.lineTo(b, y + height)
      }
    }
    c.stroke()
  }
  c.restore()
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
  const fromText = value(node, 'offsetFrom') === 'text'
  const borders: Borders = {}
  const inset = (side: Side) => {
    const rule = edge(styles, [node], side)
    if (rule?.width) borders[side] = rule
    const space = rule?.space ?? 0
    return fromText ? Math.max(0, paper[side] - space - (rule?.width ?? 0)) : space
  }
  const x = inset('left'),
    y = inset('top')
  const width = paper.width - x - inset('right'),
    height = paper.height - y - inset('bottom')
  if (width > 0 && height > 0 && Object.keys(borders).length)
    return { kind: 'rect', x, y, width, height, borders }
}
