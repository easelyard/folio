import { attr, children, get, num, px, type NodeRef } from '../container/package.js'

export type ShapePath = { path: Path2D; fill: boolean; stroke: boolean; mode?: string }
export type TextRect = [number, number, number, number]
export interface Geometry {
  paths: ShapePath[]
  rect: TextRect
}
const rad = Math.PI / 10800000
// Guides are evaluated in declaration order. Some presets intentionally
// re-use a name after the previous value has been consumed.
function guides(geom: Element, width: number, height: number, overrides: NodeRef) {
  const w = width * 9525,
    h = height * 9525,
    ss = Math.min(w, h)
  const vars = new Map(
    Object.entries({
      w,
      h,
      ss,
      l: 0,
      t: 0,
      r: w,
      b: h,
      hc: w / 2,
      vc: h / 2,
      ls: Math.max(w, h),
      cd2: 10800000,
      cd4: 5400000,
      cd8: 2700000,
      '3cd4': 16200000,
      '3cd8': 8100000,
      '5cd8': 13500000,
      '7cd8': 18900000,
    }),
  )
  for (const d of [2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 32]) {
    vars.set('wd' + d, w / d)
    vars.set('hd' + d, h / d)
    vars.set('ssd' + d, ss / d)
  }
  const value = (s = '') => vars.get(s) ?? (Number(s) || 0)
  const local = new Map(children(overrides, 'gd').map((gd) => [attr(gd, 'name'), gd]))
  const adjustments = children(get(geom, 'avLst'), 'gd').map(
    (gd) => local.get(attr(gd, 'name')) ?? gd,
  )
  for (const gd of [...adjustments, ...children(get(geom, 'gdLst'), 'gd')]) {
    const [op, a, b, c] = (attr(gd, 'fmla') ?? '').trim().split(/\s+/)
    const x = value(a),
      y = value(b),
      z = value(c)
    const result = (() => {
      switch (op) {
        case 'val':
          return x
        case '*/':
          return (x * y) / z
        case '+-':
          return x + y - z
        case '+/':
          return (x + y) / z
        case '?:':
          return x > 0 ? y : z
        case 'pin':
          return Math.min(z, Math.max(x, y))
        case 'abs':
          return Math.abs(x)
        case 'sqrt':
          return Math.sqrt(x)
        case 'max':
          return Math.max(x, y)
        case 'min':
          return Math.min(x, y)
        case 'mod':
          return Math.hypot(x, y, z)
        case 'cos':
          return x * Math.cos(y * rad)
        case 'sin':
          return x * Math.sin(y * rad)
        case 'tan':
          return x * Math.tan(y * rad)
        case 'at2':
          return Math.atan2(y, x) / rad
        case 'cat2':
          return x * Math.cos(Math.atan2(z, y))
        case 'sat2':
          return x * Math.sin(Math.atan2(z, y))
        default:
          return x
      }
    })()
    vars.set(attr(gd, 'name') ?? '', Number.isFinite(result) ? result : 0)
  }
  return value
}

function textBounds(
  node: NodeRef,
  value: ReturnType<typeof guides>,
  width: number,
  height: number,
): TextRect {
  if (node) {
    const left = px(value(attr(node, 'l'))),
      top = px(value(attr(node, 't')))
    const right = px(value(attr(node, 'r'))),
      bottom = px(value(attr(node, 'b')))
    if (right > left && bottom > top) return [left, top, right - left, bottom - top]
  }
  return [0, 0, width, height]
}

// DrawingML defines arc angles by rays in the path's coordinate system.
// Canvas ellipse() expects the angle of the corresponding unit-circle point.
// Scale afterwards: a fixed-space path (e.g. a cloud) can be stretched.
function arc(
  path: Path2D,
  cmd: Element,
  value: ReturnType<typeof guides>,
  sx: number,
  sy: number,
  x: number,
  y: number,
) {
  const rx = Math.abs(value(attr(cmd, 'wR'))),
    ry = Math.abs(value(attr(cmd, 'hR')))
  const angle = (a: number) => Math.atan2(rx * Math.sin(a), ry * Math.cos(a))
  const start = value(attr(cmd, 'stAng')) * rad
  const sweep = value(attr(cmd, 'swAng')) * rad
  const from = angle(start)
  const to =
    Math.abs(sweep) >= 2 * Math.PI ? from + Math.sign(sweep) * 2 * Math.PI : angle(start + sweep)
  const a = rx * sx,
    b = ry * sy
  const cx = x - a * Math.cos(from),
    cy = y - b * Math.sin(from)
  const end: [number, number] = [cx + a * Math.cos(to), cy + b * Math.sin(to)]
  if (a && b) path.ellipse(cx, cy, a, b, 0, from, to, sweep < 0)
  else path.lineTo(...end)
  return end
}

export function evaluate(
  geom: Element,
  width: number,
  height: number,
  overrides?: NodeRef,
): Geometry {
  const value = guides(geom, width, height, overrides)
  const paths = children(get(geom, 'pathLst'), 'path').map((n) => {
    const path = new Path2D()
    const sx = width / (num(n, 'w') || width * 9525 || 1)
    const sy = height / (num(n, 'h') || height * 9525 || 1)
    let x = 0,
      y = 0,
      startX = 0,
      startY = 0
    for (const cmd of children(n)) {
      const points = children(cmd, 'pt').map((pt) => [
        value(attr(pt, 'x')) * sx,
        value(attr(pt, 'y')) * sy,
      ])
      const [[a, b] = [], [d, e] = [], [f, g] = []] = points
      switch (cmd.localName) {
        case 'moveTo':
          startX = a
          startY = b
          path.moveTo(a, b)
          break
        case 'lnTo':
          path.lineTo(a, b)
          break
        case 'quadBezTo':
          path.quadraticCurveTo(a, b, d, e)
          break
        case 'cubicBezTo':
          path.bezierCurveTo(a, b, d, e, f, g)
          break
        case 'close':
          path.closePath()
          x = startX
          y = startY
          break
        case 'arcTo':
          ;[x, y] = arc(path, cmd, value, sx, sy, x, y)
          break
      }
      if (points.length) [x, y] = points.at(-1)!
    }
    const mode = attr(n, 'fill')
    return {
      path,
      mode,
      fill: mode !== 'none',
      stroke: !['0', 'false'].includes(attr(n, 'stroke') ?? ''),
    }
  })
  return { paths, rect: textBounds(get(geom, 'rect'), value, width, height) }
}
