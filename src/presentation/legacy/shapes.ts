import { rgb, type LegacyParts } from '../../container/legacy.js'
import { emu } from './text.js'
import { get } from '../../container/package.js'
import { flag, type Rect } from '../../drawing/officeArt.js'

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

// MS-ODRAW §2.2.2. Resolve references to this shape's paint once, including
// theme-dependent defaults. Do not treat unresolved system indices as RGB.
function shadowColor(pr: Element, opts: Map<number, number>, scheme: string[]) {
  const raw = opts.get(513) ?? 0x808080
  let base = raw >>> 24 === 255 ? 0x808080 : raw
  let op = 0
  if (base & 0x10000000) {
    const fill = opts.get(385) ?? 0x08000004
    const line = opts.get(448) ?? 0x08000001
    const sources: Record<number, number> = {
      0xf0: fill,
      0xf1: get(pr, 'ln') ? line : fill,
      0xf2: line,
      0xf5: opts.get(387) ?? 0x08000000,
      0xf6: opts.get(450) ?? 0xffffff,
      0xf7: get(pr, 'noFill') ? line : fill,
    }
    op = (base >>> 8) & 255
    base = sources[base & 255]
    if (base === undefined || op > 2) return
  }
  if (base & 0x11000000) return
  const val = base & 0x08000000 ? scheme[base & 255] : rgb(base)
  if (val) return { val, op, amount: (raw >>> 16) & 255 }
}

// MS-ODRAW §§2.3.13, 2.4.21. Offset shadows stay on the page axes.
// The signed offsets (unlike shape anchors) are already in EMUs.
export function offsetShadow(
  parts: LegacyParts,
  shape: Element,
  pr: Element,
  opts: Map<number, number>,
  scheme: string[],
) {
  if (!flag(opts, 575, 2, false) || opts.get(512)) return
  const opacity = (opts.get(516) ?? 65536) | 0
  if (opacity <= 0) return
  const ink = shadowColor(pr, opts, scheme)
  if (!ink) return
  const add = parts.add.bind(parts)
  let target = pr
  // A transparent text box casts the glyphs' shadow. A painted shape
  // instead casts a single silhouette, even if it also contains text.
  if (get(pr, 'noFill') && !get(pr, 'ln')) {
    const body = get(shape, 'txBody')
    if (!body) return
    target = add(add(add(body, 'lstStyle'), 'defPPr'), 'defRPr')
  }
  const x = (opts.get(517) ?? 25400) | 0,
    y = (opts.get(518) ?? 25400) | 0
  const angle = Math.round((Math.atan2(y, x) * 10800000) / Math.PI)
  const effect = add(add(target, 'effectLst'), 'outerShdw', {
    dist: Math.round(Math.hypot(x, y)),
    dir: (angle + 21600000) % 21600000,
    rotWithShape: 0,
    blurRad: Math.max(0, Math.min(0x1170d8, (opts.get(540) ?? 0) | 0)),
  })
  const color = add(effect, 'srgbClr', { val: ink.val })
  if (ink.op)
    add(color, ink.op === 1 ? 'shade' : 'tint', { val: Math.round((ink.amount * 100000) / 255) })
  if (opacity < 65536) add(color, 'alpha', { val: Math.round((opacity * 100000) / 65536) })
}
