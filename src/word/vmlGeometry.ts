import { attr, get, type NodeRef } from '../container/package.js'
import type { LegacyParts } from '../container/legacy.js'
import { fraction } from './vmlStyle.js'
import { presets } from '../drawing/officeArt.js'

type Add = LegacyParts['add']

export function pair(node: Element, key: string, fallback: string) {
  return (attr(node, key) ?? fallback)
    .trim()
    .split(/[\s,]+/)
    .map(Number)
}

export function shapeType(node: NodeRef) {
  return node && Array.from(node.attributes).find((a) => a.localName === 'spt')?.value
}

// Convert only literal VML coordinates. Formula references and unknown
// commands must not turn an unsupported drawing into a filled rectangle.
function freeform(add: Add, pr: Element, node: Element) {
  const data = attr(node, 'path') ?? attr(get(node, 'path'), 'v')
  if (!data || data.length > 65536) return false
  const [w, h] = pair(node, 'coordsize', '21600,21600')
  const [ox, oy] = pair(node, 'coordorigin', '0,0')
  if (!(w >= 1 && h >= 1 && Number.isFinite(w + h + ox + oy))) return false
  const paths = add(add(pr, 'custGeom'), 'pathLst')
  const command = /\s*(nf|ns|hf|ha|[mlrtcvxe])([\s,\d.+-]*)/iy
  let path: Element | undefined
  let x = ox,
    y = oy,
    startX = x,
    startY = y,
    drawn = false
  while (command.lastIndex < data.length) {
    const match = command.exec(data)
    if (!match) return false
    const op = match[1].toLowerCase(),
      args = match[2].trim()
    if (op.length > 1 || op === 'e' || op === 'x') {
      if (args || !path) return false
      // These hints between consecutive curves introduce no geometry.
      if (op === 'hf' || op === 'ha') continue
      if (op === 'e') path = undefined
      else if (op === 'x') {
        add(path, 'close')
        x = startX
        y = startY
      } else if (op === 'nf') path.setAttribute('fill', 'none')
      else path.setAttribute('stroke', '0')
      continue
    }
    const move = op === 'm' || op === 't'
    const cubic = op === 'c' || op === 'v'
    const relative = op === 't' || op === 'r' || op === 'v'
    if (!path && !move) return false
    path ??= add(paths, 'path', { w, h })
    // In VML an omitted comma-delimited coordinate is zero.
    const values = args.split(',').flatMap((s) => s.trim().split(/\s+/).map(Number))
    const stride = cubic ? 6 : 2
    if (values.length % stride) return false
    for (let j = 0; j < values.length; j += stride) {
      const first = move && j === 0
      const segment = add(path, first ? 'moveTo' : cubic ? 'cubicBezTo' : 'lnTo')
      const left = relative ? x : 0,
        top = relative ? y : 0
      for (let k = j; k < j + stride; k += 2) {
        x = left + values[k]
        y = top + values[k + 1]
        if (!(Math.max(Math.abs(x - ox), Math.abs(y - oy)) < 1e8)) return false
        add(segment, 'pt', { x: x - ox, y: y - oy })
      }
      if (first) {
        startX = x
        startY = y
      } else drawn = true
    }
  }
  return drawn
}

export function decoration(
  add: Add,
  pr: Element,
  node: Element,
  type: NodeRef,
  width: number,
  height: number,
) {
  const tag = node.localName
  let preset = tag === 'oval' ? 'ellipse' : tag === 'roundrect' ? 'roundRect' : tag
  if (tag === 'shape') {
    const id =
      shapeType(node) ?? shapeType(type) ?? /^#_x0000_t(\d+)$/.exec(attr(node, 'type') ?? '')?.[1]
    if (!id && !attr(node, 'type'))
      return width && height && freeform(add, pr, node) ? 'custom' : undefined
    if (!id || !presets[Number(id)] || Number(id) === 75) return
    preset = presets[Number(id)]
  } else if (!['rect', 'oval', 'roundrect', 'line'].includes(tag)) return
  if (preset !== 'line' && !(width && height)) return
  const geom = add(pr, 'prstGeom', { prst: preset })
  const adjust = (value: number) => {
    if (Number.isFinite(value))
      add(add(geom, 'avLst'), 'gd', { name: 'adj', fmla: 'val ' + Math.round(value * 100000) })
  }
  if (preset === 'chevron') {
    const raw = attr(node, 'adj') ?? attr(type, 'adj') ?? '16200'
    adjust(((1 - Number(raw.split(',')[0]) / 21600) * width) / Math.min(width, height))
  } else if (preset === 'roundRect') adjust(fraction(attr(node, 'arcsize') ?? '.2'))
  return preset
}
