import { attr, get, num, yes, type NodeRef } from '../container/package.js'
import type { LegacyParts } from '../container/legacy.js'
import { legacyGradients } from '../drawing/colors.js'

type Add = LegacyParts['add']

export function fraction(text: string) {
  return parseFloat(text) / (text.endsWith('f') ? 65536 : text.endsWith('%') ? 100 : 1)
}

export function style(n: Element) {
  const values = new Map<string, string>()
  for (const part of attr(n, 'style')?.split(';') ?? []) {
    const [name, value] = part.split(':')
    const key = name.trim().toLowerCase()
    if (value) values.set(key, (key === 'font-family' ? value : value.toLowerCase()).trim())
  }
  return (key: string) => values.get(key) ?? ''
}

export function length(value: string) {
  const match = /^([-+]?(?:\d+\.?\d*|\.\d+))(pt|in|px|pc|cm|mm)?$/i.exec(value)
  return match
    ? Number(match[1]) *
        ({ pt: 4 / 3, in: 96, px: 1, pc: 16, cm: 96 / 2.54, mm: 96 / 25.4 }[
          match[2]?.toLowerCase()
        ] ?? 1)
    : 0
}

export const disabled = (value?: string) =>
  ['0', 'f', 'false', 'off'].includes(value?.toLowerCase() ?? '')

export function opacity(node: Element) {
  const fill = get(node, 'fill')
  if (disabled(attr(node, 'filled')) || disabled(attr(fill, 'on'))) return 0
  const value = attr(fill, 'opacity')?.toLowerCase() ?? '1'
  return Math.min(1, fraction(value))
}

export function degrees(value: string) {
  return (parseFloat(value) || 0) / (value.endsWith('fd') ? 65536 : 1)
}

export function coordinates(node: Element) {
  const props = style(node)
  if (node.localName !== 'line') return props
  const [x, y] = (attr(node, 'from') ?? '0,0').split(',').map((v) => length(v.trim()))
  const [u, v] = (attr(node, 'to') ?? '0,0').split(',').map((v) => length(v.trim()))
  const box = new Map([
    ['left', String(Math.min(x, u) + length(props('margin-left') || props('left')))],
    ['top', String(Math.min(y, v) + length(props('margin-top') || props('top')))],
    ['margin-left', ''],
    ['margin-top', ''],
    ['width', String(Math.abs(u - x))],
    ['height', String(Math.abs(v - y))],
    [
      'flip',
      (u < x !== props('flip').includes('x') ? 'x' : '') +
        (v < y !== props('flip').includes('y') ? 'y' : ''),
    ],
  ])
  return (key: string) => box.get(key) ?? props(key)
}

const patterns = new Map([
  ['dash', 'dash'],
  ['dot', 'dot'],
  ['dashdot', 'dashDot'],
  ['longdash', 'lgDash'],
  ['longdashdot', 'lgDashDot'],
  ['longdashdotdot', 'lgDashDotDot'],
  ['shortdash', 'sysDash'],
  ['shortdot', 'sysDot'],
  ['shortdashdot', 'sysDashDot'],
  ['shortdashdotdot', 'sysDashDotDot'],
])

// VML supports the sixteen original HTML color names.
const named =
  /^(aqua|black|blue|fuchsia|gray|green|lime|maroon|navy|olive|purple|red|silver|teal|white|yellow)$/i
function color(add: Add, parent: Element, raw: string, opacity: number, fallback = 'black') {
  const val = raw.trim().split(/\s/)[0]
  const hex = /^#([a-f0-9]{3}|[a-f0-9]{6})$/i.exec(val)?.[1]
  const ink = hex
    ? add(parent, 'srgbClr', { val: hex.length === 3 ? hex.replace(/./g, '$&$&') : hex })
    : add(parent, 'prstClr', { val: named.test(val) ? val : fallback })
  if (opacity >= 0 && opacity < 1) add(ink, 'alpha', { val: Math.round(opacity * 100000) })
}

function shade(add: Add, pr: Element, source: Element, raw: string, width: number, height: number) {
  const gradient = add(pr, 'gradFill')
  const list = add(gradient, 'gsLst')
  const angle = degrees(attr(source, 'angle') ?? '0')
  const reverse = angle < 0 || angle >= 360
  const focus = fraction(attr(source, 'focus') ?? '0')
  const positive = focus > 0
  const f = Math.abs(focus)
  const back = attr(source, 'color2') ?? 'white'
  const opacity1 = fraction(attr(source, 'opacity') ?? '1')
  const opacity2 = fraction(
    Array.from(source.attributes).find((a) => a.localName === 'opacity2')?.value ?? '1',
  )
  const stops = (attr(source, 'colors') ?? '')
    .slice(0, 8192)
    .split(';', 128)
    .flatMap((value) => {
      const [position, ink] = value.trim().split(/\s+/)
      const p = fraction(position)
      return ink && p >= 0 && p <= 1 ? [{ p, ink }] : []
    })
  function stop(p: number, ink: string, alpha: number) {
    const gs = add(list, 'gs', { pos: Math.round(p * 100000) })
    color(add, gs, alpha === 0 ? 'black' : ink, alpha, 'white')
  }
  function endpoint(p: number, front: boolean) {
    stop(p, front ? raw : back, front ? opacity1 : opacity2)
  }
  const mirror = f === 0.5 && stops.length < 2
  if (stops.length >= 2) {
    for (const { p, ink } of stops)
      stop(f === 1 ? p : 1 - p, ink, opacity1 + (opacity2 - opacity1) * p)
  } else if (mirror) {
    const startsFront = positive !== reverse
    endpoint(0, startsFront)
    endpoint(0.5, !startsFront)
    endpoint(1, startsFront)
  } else if (f > 0 && f < 1) {
    // Off-center focus splits a repeated two-color ramp at the
    // same fraction within each of its two spans.
    const p = reverse ? 1 - f : f
    const positions = positive
      ? [0, p * p, p, 1 - p * (1 - p), 1]
      : [0, p * (1 - p), 1 - p, 1 - p * p, 1]
    positions.forEach((t, i) => endpoint(t, i % 2 ? !positive : positive))
  } else {
    endpoint(0, f === 1)
    endpoint(1, f !== 1)
  }
  // VML angles are measured from the vertical in a unit square.
  // A page-relative brush spans the enclosing rotated rectangle.
  // Pull its direction back through the shape transform for painting.
  const xf = get(pr, 'xfrm')
  const rotate = attr(source, 'rotate') === 't' || yes(attr(source, 'rotate'))
  const rot = rotate ? 0 : (num(xf, 'rot') * Math.PI) / 10800000
  const flip = !rotate && yes(attr(xf, 'flipV')) ? -1 : 1
  const a = Number.isFinite(angle) ? (((angle % 360) + (reverse ? 180 : 0)) * Math.PI) / 180 : 0
  const c = Math.cos(rot),
    s = Math.sin(rot)
  const w = Math.abs(width * c) + Math.abs(height * s)
  const h = Math.abs(width * s) + Math.abs(height * c)
  const x = Math.sin(a) / w
  const y = Math.cos(a) / h
  const theta = Math.atan2(flip * (c * y - s * x), c * x + s * y)
  const radius = (Math.abs(x * w) + Math.abs(y * h)) / (2 * Math.hypot(x, y))
  if (Number.isFinite(radius))
    legacyGradients.set(gradient, { radius, mirror, method: attr(source, 'method')?.toLowerCase() })
  add(gradient, 'lin', { ang: Math.round((theta * 10800000) / Math.PI) })
}

// Translate VML brushes and pens once for both shape kinds.
// A standalone drawing defaults to a one-pixel pen, a text box to one point.
export function vmlPaint(
  add: Add,
  pr: Element,
  node: Element,
  type: NodeRef,
  width: number,
  height: number,
  kind?: string,
) {
  const option = (key: string) => attr(node, key) ?? attr(type, key)
  for (const line of [false, true]) {
    const tag = line ? 'stroke' : 'fill'
    const source = get(node, tag) ?? get(type, tag)
    const key = line ? 'stroked' : 'filled'
    const enabled =
      !disabled(attr(source, 'on')) && !disabled(option(key)) && (line || kind !== 'line')
    let pen = 0
    if (line && enabled) {
      pen = length(attr(source, 'weight') ?? option('strokeweight') ?? (kind ? '1px' : '1pt'))
      // Word exports very thin and zero-width VML strokes as 0.14 pt hairlines.
      if (kind) pen = pen < 0 ? 1 : Math.max(pen, length('.14pt'))
    }
    const parent = line ? add(pr, 'ln', { w: pen * 9525 }) : pr
    const defaultInk = line ? 'black' : 'white'
    const raw = attr(source, 'color') ?? option(tag + 'color') ?? defaultInk
    if (!enabled || raw === 'none' || raw === 'transparent') add(parent, 'noFill')
    else if (
      !line &&
      source &&
      width > 0 &&
      height > 0 &&
      attr(source, 'type')?.toLowerCase() === 'gradient'
    )
      shade(add, pr, source, raw, width, height)
    else {
      const alpha = fraction(attr(source, 'opacity') ?? '1')
      color(add, add(parent, 'solidFill'), raw, alpha, defaultInk)
    }
    const dash = line && patterns.get(attr(source, 'dashstyle')?.toLowerCase() ?? '')
    if (dash) add(parent, 'prstDash', { val: dash })
  }
  const shadow = get(node, 'shadow')
  const on = attr(shadow, 'on')
  if (
    shadow &&
    (on === 't' || yes(on)) &&
    (!attr(shadow, 'type') || attr(shadow, 'type') === 'single')
  ) {
    const [x, y] = (attr(shadow, 'offset') ?? '2pt,2pt').split(',').map((v) => length(v.trim()))
    if (!Number.isFinite(x + y)) return
    const effect = add(add(pr, 'effectLst'), 'outerShdw', {
      dir: Math.round((Math.atan2(y, x) * 10800000) / Math.PI),
      dist: Math.round(Math.hypot(x, y) * 9525),
    })
    color(add, effect, attr(shadow, 'color') ?? '#808080', fraction(attr(shadow, 'opacity') ?? '1'))
  }
}
