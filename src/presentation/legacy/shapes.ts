import { LegacyParts } from '../../container/legacy.js'
import { emu } from './text.js'
import type { Rect } from '../../drawing/officeArt.js'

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
