import { attr, get } from '../container/package.js'
import type { Extended } from './extended.js'
import type { Bounds, ChartContext } from './tools.js'

type Point = Extended['points'][number]
type Tile = { weight: number; name: string; children: Map<string, Tile>; points: Point[] }
type Box = { x: number; y: number; w: number; h: number }

// Split each level into strips. Measure the worst departure of width /
// height from one. Keep that order for both rows and columns, since
// swapping the ratio also changes when the strip should end.
function tile<T>(
  items: T[],
  weight: (item: T) => number,
  box: Box,
  draw: (item: T, box: Box) => void,
) {
  let { x, y, w, h } = box
  items.sort((a, b) => weight(b) - weight(a))
  let total = items.reduce((n, item) => n + weight(item), 0)
  for (let i = 0; i < items.length && total > 0 && w > 0 && h > 0; ) {
    const column = w >= h
    const side = column ? h : w
    const first = weight(items[i])
    const length = column ? w : h
    let sum = 0,
      stop = i,
      score = Infinity
    for (; stop < items.length; stop++) {
      const last = weight(items[stop])
      const next = sum + last
      // Sorted weights put the widest and narrowest tiles at the ends.
      const span = length * (next / total)
      const firstSide = side * (first / next)
      const lastSide = side * (last / next)
      const narrow = column ? span / firstSide : lastSide / span
      const wide = column ? span / lastSide : firstSide / span
      const error = Math.max(1 - narrow, wide - 1)
      if (error > score) break
      score = error
      sum = next
    }
    const span = length * Math.min(1, sum / total)
    let edge = 0
    for (; i < stop; i++) {
      const u = items[i]
      const part = side * (weight(u) / sum)
      draw(u, column ? { x, y: y + edge, w: span, h: part } : { x: x + edge, y, w: part, h: span })
      edge += part
    }
    if (column) {
      x += span
      w -= span
    } else {
      y += span
      h -= span
    }
    total -= sum
  }
}

export function treeMap(
  ctx: ChartContext,
  plot: Extended,
  bounds: Bounds,
  bar: (p: Point, index: number, x: number, y: number, w: number, h: number) => void,
  label: (p: Point, x: number, y: number, width: number, height: number, inner: boolean) => void,
) {
  const { c, size } = ctx
  const mode = attr(get(plot.props, 'parentLabelLayout'), 'val') ?? 'none'
  const branch = (name: string): Tile => ({ name, weight: 0, children: new Map(), points: [] })
  const root = branch('')
  for (const p of plot.points) {
    if (p.raw <= 0) continue
    let node = root
    node.weight += p.raw
    for (const key of p.path.slice(0, -1)) {
      if (!key) continue
      const child = node.children.get(key) ?? branch(key)
      node.children.set(key, child)
      child.weight += p.raw
      node = child
    }
    node.points.push(p)
  }
  function render(node: Tile, box: Box) {
    const list = [...node.children.values(), ...node.points]
    const banner = mode === 'banner' && node !== root && box.h > size * 2
    if (banner) {
      ctx.label(node.name, box.x + 3, box.y + size * 0.65, box.w - 6, 'left', size)
      box = { ...box, y: box.y + size * 1.3, h: box.h - size * 1.3 }
    }
    tile(
      list,
      (item) => ('weight' in item ? item.weight : item.raw),
      box,
      (item, rect) => {
        if ('children' in item) render(item, rect)
        else {
          const { x, y, w, h } = rect
          if (w < 1 || h < 1) return
          bar(item, item.group, x + 0.5, y + 0.5, w - 1, h - 1)
          label(item, x + w / 2, y + h / 2, w - 3, h - 3, true)
        }
      },
    )
    if (mode === 'overlapping' && node !== root && box.h > size * 2 && box.w > size * 2) {
      c.save()
      c.globalAlpha *= 0.75
      ctx.label(
        node.name,
        box.x + box.w / 2,
        box.y + box.h / 2,
        box.w - 4,
        'center',
        size * 1.3,
        '#fff',
        true,
      )
      c.restore()
    }
  }
  const { l, r, t, b } = bounds
  render(root, { x: l, y: t, w: r - l, h: b - t })
}
