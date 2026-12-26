import type { Binary } from '../../container/binary.js'
import { attr, children, get, num, px } from '../../container/package.js'
import type { PaintContext } from '../../render/pages.js'
import type { Theme } from '../../drawing/style.js'
import { text } from '../../drawing/text.js'

// MS-ODRAW tableProperties.fTable and tableRowProperties. The latter is
// an IMsoArray of row minima in the group's original PowerPoint coordinates.
const tables = new WeakMap<Element, number[]>()
export function registerTable(group: Element, data: Binary) {
  const count = data.u16(0)
  if (!count || data.u16(4) !== 4 || 6 + count * 4 > data.length) return
  const minima = Array.from({ length: count }, (_, i) => data.i32(6 + i * 4))
  if (minima.every((n) => n >= 0)) tables.set(group, minima)
}

// Resolve in source units to avoid accumulating half-EMU rounding errors
// at adjacent anchors. One PowerPoint master unit is 1/576 inch.
const units = (emu: number) => Math.round(px(emu) * 6)

export function tableBounds(
  group: Element,
  page: PaintContext,
  theme: Theme,
  scaleX: number,
  scaleY: number,
) {
  const minima = tables.get(group)
  if (!minima) return
  const shapes = []
  const boundaries = new Set<number>()
  for (const shape of children(group)) {
    const pr = get(shape, 'spPr')
    const xf = get(pr, 'xfrm')
    if (!xf) continue
    const top = units(num(get(xf, 'off'), 'y'))
    const bottom = top + units(num(get(xf, 'ext'), 'cy'))
    const cell =
      shape.localName === 'sp' && attr(get(pr, 'prstGeom'), 'prst') === 'rect' && bottom > top
    if (cell) {
      boundaries.add(top)
      boundaries.add(bottom)
    }
    shapes.push({ shape, top, bottom, cell, width: px(num(get(xf, 'ext'), 'cx')) })
  }
  if (!boundaries.size) return
  let edges = [...boundaries].sort((a, b) => a - b)
  // A merge spanning all columns can hide an internal row boundary.
  if (edges.length !== minima.length + 1) {
    const start = edges[0],
      end = edges.at(-1)!
    edges = [start]
    for (const min of minima) edges.push(edges.at(-1)! + min)
    if (edges.at(-1) !== end || new Set(edges).size !== edges.length) return
  }
  const indices = new Map(edges.map((edge, i) => [edge, i]))
  const spans = edges.map(() => [] as { start: number; height: number }[])
  for (const { shape, top, bottom, cell, width } of shapes) {
    const body = get(shape, 'txBody')
    if (!cell || !body) continue
    const start = indices.get(top),
      end = indices.get(bottom)
    if (start == null || end == null) continue
    const measured =
      text(
        page,
        page.canvas,
        theme,
        [body],
        [],
        undefined,
        width * scaleX,
        ((bottom - top) * scaleY) / 6,
        false,
        undefined,
        true,
      ) ?? 0
    spans[end].push({ start, height: measured / scaleY })
  }

  // Each bottom edge must clear the text in every cell ending there,
  // including cells that span several rows. Keep valid larger anchor heights.
  const positions = [edges[0] / 6]
  for (let i = 1; i < edges.length; i++) {
    let y = positions[i - 1] + Math.max(minima[i - 1], edges[i] - edges[i - 1]) / 6
    for (const span of spans[i]) y = Math.max(y, positions[span.start] + span.height)
    positions.push(y)
  }
  const bounds = new Map<Element, { y: number; height: number }>()
  for (const { shape, top, bottom } of shapes) {
    const start = indices.get(top),
      end = indices.get(bottom)
    if (start != null && end != null)
      bounds.set(shape, { y: positions[start], height: positions[end] - positions[start] })
  }
  return bounds
}
