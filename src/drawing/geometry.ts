import { attr, children, get, num, px, type NodeRef } from '../container/package.js'

export interface GeometryOptions {
  connector?: boolean
  compound?: boolean
  polygon?: boolean
  dashed?: boolean
  trace?: boolean
}
export type Point = [number, number]
export type ShapePath = {
  trace?: Point[][]
  path: Path2D
  strokePath?: Path2D
  fill: boolean
  stroke: boolean
  mode?: string
  bounds?: PathBounds
  vertices?: [number, number][]
  segment?: [number, number, number, number]
}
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

// Adjustments can extend a path beyond its shape frame. Bézier curves
// lie in the hull of their controls, and each arc in its full ellipse.
class PathBounds {
  left = Infinity
  top = Infinity
  right = -Infinity
  bottom = -Infinity

  constructor(readonly closed: boolean) {}

  include(x: number, y: number) {
    this.left = Math.min(this.left, x)
    this.top = Math.min(this.top, y)
    this.right = Math.max(this.right, x)
    this.bottom = Math.max(this.bottom, y)
  }
}

// Offset each edge along its outward normal. Intersecting the
// shifted edges preserves the pen's distance from sloping sides.
export function outsidePolygon(part: ShapePath, distance: number): ShapePath | undefined {
  const pts = part.vertices
  if (!pts || pts.length < 3) return
  const n = pts.length
  let area = 0
  const normals = pts.map(([x, y], i) => {
    const [u, v] = pts[(i + 1) % n]
    area += x * v - y * u
    const len = Math.hypot(u - x, v - y)
    return [(v - y) / len, (x - u) / len]
  })
  if (!area) return
  const signed = distance * Math.sign(area)
  const limit = 8
  const path = new Path2D(),
    bounds = new PathBounds(true)
  for (let i = 0; i < n; i++) {
    const [a, b] = normals[(i + n - 1) % n],
      [c, d] = normals[i]
    const len = Math.hypot(a + c, b + d)
    if (!(len > 0)) return
    // Clipped miters cap the pen center at eight half-widths.
    const s = (signed * Math.min(limit, 2 / len)) / len
    const x = pts[i][0] + s * (a + c),
      y = pts[i][1] + s * (b + d)
    // Beyond that limit the two parallel edges end on a bevel.
    const t = len * limit < 2 ? (signed * (1 - (limit * len) / 2)) / (1 - a * c - b * d) : 0
    const u = t * (a - c),
      v = t * (b - d)
    bounds.include(x + u, y + v)
    if (i) path.lineTo(x + u, y + v)
    else path.moveTo(x + u, y + v)
    if (t) {
      bounds.include(x - u, y - v)
      path.lineTo(x - u, y - v)
    }
  }
  path.closePath()
  return { ...part, path, bounds }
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
  bounds?: PathBounds,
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
  bounds?.include(cx - a, cy - b)
  bounds?.include(cx + a, cy + b)
  const end: [number, number] = [cx + a * Math.cos(to), cy + b * Math.sin(to)]
  if (a && b) path.ellipse(cx, cy, a, b, 0, from, to, sweep < 0)
  else path.lineTo(...end)
  return end
}

const controls: Record<string, number> = { lnTo: 1, quadBezTo: 2, cubicBezTo: 3 }

export function evaluate(
  geom: Element,
  width: number,
  height: number,
  overrides?: NodeRef,
  { compound, polygon, dashed, trace }: GeometryOptions = {},
): Geometry {
  const value = guides(geom, width, height, overrides)
  const paths = children(get(geom, 'pathLst'), 'path').map((n): ShapePath => {
    const path = new Path2D()
    const sx = width / (num(n, 'w') || width * 9525 || 1)
    const sy = height / (num(n, 'h') || height * 9525 || 1)
    let x = 0,
      y = 0,
      startX = 0,
      startY = 0
    const commands = children(n)
    // Only a single open contour of lines and Béziers supports marker cuts.
    let segments: Point[][] | undefined =
      trace && commands.length > 1 && commands[0].localName === 'moveTo' ? [] : undefined
    // PowerPoint starts each closed contour on its closing edge. Keep
    // the fill path and the geometry used for bounds in authored order.
    const strokes =
      dashed && commands.some((cmd) => cmd.localName === 'close') ? new Path2D() : undefined
    const pending: (() => void)[] = []
    let lastLine: [number, number] | undefined
    function flush(closed = false) {
      if (!strokes || !pending.length) return
      if (closed) {
        // An explicit line back to the start already closes the contour.
        const joined = x === startX && y === startY ? lastLine : undefined
        if (joined) pending.pop()
        const [u, v] = joined ?? [x, y]
        strokes.moveTo(u, v)
        if (u !== startX || v !== startY) strokes.lineTo(startX, startY)
      } else strokes.moveTo(startX, startY)
      for (const draw of pending) draw()
      if (closed) strokes.closePath()
      pending.length = 0
    }
    const bounds = compound ? new PathBounds(commands.at(-1)?.localName === 'close') : undefined
    const vertices: ShapePath['vertices'] =
      polygon &&
      commands.length >= 4 &&
      commands.every(
        (cmd, i) =>
          cmd.localName === (i === 0 ? 'moveTo' : i === commands.length - 1 ? 'close' : 'lnTo'),
      )
        ? []
        : undefined
    for (const cmd of commands) {
      const points = children(cmd, 'pt').map(
        (pt): Point => [value(attr(pt, 'x')) * sx, value(attr(pt, 'y')) * sy],
      )
      if (segments) {
        if (points.length !== (cmd === commands[0] ? 1 : controls[cmd.localName]))
          segments = undefined
        else if (cmd !== commands[0]) segments.push([[x, y], ...points])
      }
      if (bounds) for (const [x, y] of points) bounds.include(x, y)
      const [[a, b] = [], [d, e] = [], [f, g] = []]: number[][] = points
      if (vertices && points.length && (!vertices.length || a !== x || b !== y))
        vertices.push([a, b])
      switch (cmd.localName) {
        case 'moveTo':
          flush()
          startX = a
          startY = b
          path.moveTo(a, b)
          break
        case 'lnTo':
          path.lineTo(a, b)
          if (strokes) {
            lastLine = [x, y]
            pending.push(() => strokes.lineTo(a, b))
          }
          break
        case 'quadBezTo':
          path.quadraticCurveTo(a, b, d, e)
          if (strokes) pending.push(() => strokes.quadraticCurveTo(a, b, d, e))
          break
        case 'cubicBezTo':
          path.bezierCurveTo(a, b, d, e, f, g)
          if (strokes) pending.push(() => strokes.bezierCurveTo(a, b, d, e, f, g))
          break
        case 'close':
          flush(true)
          path.closePath()
          x = startX
          y = startY
          break
        case 'arcTo':
          if (strokes) {
            const u = x,
              v = y
            pending.push(() => arc(strokes, cmd, value, sx, sy, u, v))
          }
          ;[x, y] = arc(path, cmd, value, sx, sy, x, y, bounds)
          break
      }
      if (cmd.localName !== 'lnTo') lastLine = undefined
      if (points.length) [x, y] = points.at(-1)!
    }
    flush()
    const last = vertices?.at(-1)
    if (vertices && last && last[0] === startX && last[1] === startY) vertices.pop()
    const mode = attr(n, 'fill')
    return {
      path,
      strokePath: strokes,
      trace: segments,
      mode,
      vertices,
      bounds,
      segment:
        compound &&
        commands.length === 2 &&
        commands[0].localName === 'moveTo' &&
        commands[1].localName === 'lnTo'
          ? [startX, startY, x, y]
          : undefined,
      fill: mode !== 'none',
      stroke: !['0', 'false'].includes(attr(n, 'stroke') ?? ''),
    }
  })
  return { paths, rect: textBounds(get(geom, 'rect'), value, width, height) }
}
