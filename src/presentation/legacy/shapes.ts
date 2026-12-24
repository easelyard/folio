import { LegacyParts } from '../../container/legacy.js'
import { propertyArrays, type ArtRecord } from '../../container/officeArt.js'
import { emu } from './text.js'
import type { Rect } from '../../drawing/officeArt.js'

export function freeform(
  parts: LegacyParts,
  pr: Element,
  group: ArtRecord[],
  opts: Map<number, number>,
) {
  const arrays = propertyArrays(group)
  const vertices = arrays.get(325),
    segments = arrays.get(326)
  if (!vertices) return false
  const stride = vertices.u16(4) === 0xfff0 ? 4 : vertices.u16(4)
  const count = vertices.u16(0)
  if (![4, 8].includes(stride) || count < 2 || 6 + count * stride > vertices.length) return false
  const left = (opts.get(320) ?? 0) | 0,
    top = (opts.get(321) ?? 0) | 0
  const w = ((opts.get(322) ?? 21600) | 0) - left,
    h = ((opts.get(323) ?? 21600) | 0) - top
  const path = parts.add(parts.add(parts.add(pr, 'custGeom'), 'pathLst'), 'path', { w, h })
  let index = 0
  const point = (at: number) => (stride === 4 ? vertices.i16(at) : vertices.i32(at))
  function command(name: string, n: number) {
    const node = parts.add(path, name)
    for (let i = 0; i < n; i++) {
      const at = 6 + stride * index++
      parts.add(node, 'pt', { x: point(at) - left, y: point(at + stride / 2) - top })
    }
  }
  if (segments) {
    for (let i = 0; i < segments.u16(0) && 8 + i * 2 <= segments.length; i++) {
      const code = segments.u16(6 + i * 2),
        kind = code >>> 13
      if (kind === 4) break
      if (kind === 3) {
        command('close', 0)
        continue
      }
      if (kind > 4) {
        const escape = (code >>> 8) & 31
        if (escape === 10) path.setAttribute('fill', 'none')
        if (escape === 11) path.setAttribute('stroke', '0')
        continue
      }
      const points = kind === 1 ? 3 : 1
      const repeat = kind === 2 ? 1 : code & 8191 || 1
      for (let j = 0; j < repeat && index + points <= count; j++)
        command(['lnTo', 'cubicBezTo', 'moveTo'][kind], points)
    }
  }
  while (index < count) command(index ? 'lnTo' : 'moveTo', 1)
  if (!segments && opts.get(324) === 1) command('close', 0)
  return true
}

export function transform(
  parts: LegacyParts,
  pr: Element,
  box: Rect,
  shapeFlags: number,
  opts: Map<number, number>,
) {
  const add = parts.add.bind(parts)
  const rotation = (opts.get(4) ?? 0) | 0
  let { x, y, w, h } = box
  if (Math.abs(Math.round(rotation / 65536 / 90)) % 2) {
    x += (w - h) / 2
    y += (h - w) / 2
    ;[w, h] = [h, w]
  }
  const xf = add(pr, 'xfrm', {
    rot: Math.round((rotation * 60000) / 65536),
    flipH: !!(shapeFlags & 64) !== w < 0 ? 1 : 0,
    flipV: !!(shapeFlags & 128) !== h < 0 ? 1 : 0,
  })
  add(xf, 'off', { x: emu(Math.min(x, x + w)), y: emu(Math.min(y, y + h)) })
  add(xf, 'ext', { cx: emu(Math.abs(w)), cy: emu(Math.abs(h)) })
  return xf
}
