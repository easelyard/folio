import { attr, children, get, num, px, type NodeRef } from '../container/package.js'

export interface GeometryOptions {
  connector?: boolean
  compound?: boolean
  polygon?: boolean
  dashTransform?: DOMMatrixReadOnly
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
  return { end, cx, cy, a, b, from, to, sweep }
}

function drawArc(path: Path2D, segment: ReturnType<typeof arc>, until = segment.to) {
  const { cx, cy, a, b, from, sweep, end } = segment
  if (a && b) path.ellipse(cx, cy, a, b, 0, from, until, sweep < 0)
  else path.lineTo(...end)
}

// Use the scaled ellipse derivative for the control points. Preserve
// the direction of sweeps across the angle discontinuity.
function arcCurve({ cx, cy, a, b, from, to, sweep }: ReturnType<typeof arc>) {
  const direction = Math.sign(sweep),
    turn = 2 * Math.PI
  const span = Math.abs(sweep) >= turn ? turn : ((to - from) * direction + turn) % turn
  const point = (t: number, f = 0): Point => [
    cx + a * (Math.cos(t) - f * Math.sin(t)),
    cy + b * (Math.sin(t) + f * Math.cos(t)),
  ]
  return { direction, span, point }
}

// Only the trimmed shaft needs cubics. Leave the original ellipse
// intact for the fill, bounds and unmarked strokes.
function traceArc(trace: Point[][], segment: ReturnType<typeof arc>, start: Point) {
  const { a, b, from, end } = segment
  if (!a || !b) {
    trace.push([start, end])
    return
  }
  const { direction, span, point } = arcCurve(segment)
  const count = Math.ceil(span / (Math.PI / 4))
  if (!count) return
  const step = (direction * span) / count
  const k = (4 / 3) * Math.tan(step / 4)
  for (let i = 0; i < count; i++) {
    const t = from + i * step,
      next = from + (i + 1) * step
    trace.push([
      i ? point(t) : start,
      point(t, k),
      point(next, -k),
      i + 1 === count ? end : point(next),
    ])
  }
}

function closingArc(segment: ReturnType<typeof arc>, closing: DOMMatrixReadOnly) {
  const { cx, cy, a, b, to, sweep, end } = segment
  if (!a || !b || !sweep) return
  // Approximate the last quadrant with a cubic to find the split,
  // then project it back onto the ellipse for the stroke.
  const { direction, span, point } = arcCurve(segment)
  const delta = direction * Math.min(span, Math.PI / 2)
  const begin = to - delta,
    k = (4 / 3) * Math.tan(delta / 4)
  const { p, t } = dashEnd(closing, point(begin), point(begin, k), point(to, -k), end)
  const stop = Math.atan2((p[1] - cy) / b, (p[0] - cx) / a)
  return t || span > Math.PI / 2 + 1e-9 ? { join: point(stop), stop } : undefined
}

const mix = (p: Point, q: Point, t = 0.5): Point => [
  p[0] + (q[0] - p[0]) * t,
  p[1] + (q[1] - p[1]) * t,
]

// When the flattened cubic misses the start, even by one subpixel,
// dashes start at the short closing line. Estimate this on a 1/16 px
// grid with 13 extra bits for the three forward differences.
function extraClosingEdge(
  m: DOMMatrixReadOnly,
  start: Point,
  first: Point,
  second: Point,
  end: Point,
) {
  const unit = 2 ** 13
  function axis(a: number, b: number, c: number) {
    const [p, q, r, s] = [start, first, second, end].map(
      ([x, y]) => Math.floor((a * x + b * y + c) * 16) * unit,
    )
    return {
      offset: p - s,
      first: s - p,
      second: 6 * (s - 2 * r + q),
      third: 6 * (s - 3 * r + 3 * q - p),
    }
  }
  const axes = [axis(m.a, m.c, m.e), axis(m.b, m.d, m.f)]
  // Second differences vary linearly and are six times the control
  // polygon differences. Advance all steps within tolerance at once.
  const limit = (6 * 16 * unit) / 4
  let left = 1
  for (let depth = 0; depth <= 8; depth++) {
    let n = left
    for (const { second: r, third: s } of axes) {
      if (Math.max(Math.abs(r), Math.abs(r - s)) > limit) n = 0
      else if (s) n = Math.min(n, 1 + Math.floor((limit - Math.sign(s) * r) / Math.abs(s)))
    }
    const pairs = (n * (n - 1)) / 2,
      triples = (pairs * (n - 2)) / 3
    for (const a of axes) {
      a.offset += n * a.first + pairs * a.second + triples * a.third
      a.first += n * a.second + pairs * a.third
      a.second += n * a.third
      // Reduce the step only when needed. Two integer steps already
      // give the same sum as one doubled step if the curve flattens.
      a.third = Math.floor(a.third / 8)
      a.second = Math.floor(a.second / 4) - a.third
      a.first = Math.floor((a.first - a.second) / 2)
    }
    left = (left - n) * 2
    if (!left) return axes.some((a) => Math.round(a.offset / unit) !== 0)
  }
  return false
}

// A closing curve starts the dash cycle at its final flattened chord.
// Follow only the last half until the cubic control polygon's second
// differences fit a quarter device pixel. Keep the rest as one curve.
function dashEnd(m: DOMMatrixReadOnly, start: Point, first: Point, second: Point, end: Point) {
  function curved(p: Point, q: Point, r: Point) {
    const x = p[0] - 2 * q[0] + r[0],
      y = p[1] - 2 * q[1] + r[1]
    return Math.max(Math.abs(m.a * x + m.c * y), Math.abs(m.b * x + m.d * y)) > 0.25 + 1e-9
  }
  let p = start,
    q = first,
    r = second,
    t = 0
  for (let i = 0; i < 16 && (curved(p, q, r) || curved(q, r, end)); i++) {
    const a = mix(p, q),
      b = mix(q, r)
    r = mix(r, end)
    q = mix(b, r)
    p = mix(mix(a, b), q)
    t = (1 + t) / 2
  }
  const a = mix(start, first, t),
    b = mix(a, mix(first, second, t), t)
  return { a, b, p, t }
}

const controls: Record<string, number> = { lnTo: 1, quadBezTo: 2, cubicBezTo: 3 }

export function evaluate(
  geom: Element,
  width: number,
  height: number,
  overrides?: NodeRef,
  { compound, polygon, dashTransform, trace }: GeometryOptions = {},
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
    const stroke = !['0', 'false'].includes(attr(n, 'stroke') ?? '')
    // Only an open, stroked contour has ends for markers.
    let segments: Point[][] | undefined =
      trace &&
      stroke &&
      commands.length > 1 &&
      commands[0].localName === 'moveTo' &&
      commands.at(-1)?.localName !== 'close'
        ? []
        : undefined
    // PowerPoint starts each closed contour on its closing edge. Keep
    // the fill path and the geometry used for bounds in authored order.
    const strokes =
      dashTransform && commands.some((cmd) => cmd.localName === 'close') ? new Path2D() : undefined
    const pending: (() => void)[] = []
    let join: Point | undefined
    function closingCurve(m: DOMMatrixReadOnly, first: Point, second: Point) {
      if (!strokes) return
      const { a, b, p, t } = dashEnd(m, [x, y], first, second, [startX, startY])
      if (t) pending.push(() => strokes.bezierCurveTo(...a, ...b, ...p))
      join = p
    }
    function flush(closed = false) {
      if (!strokes || (!pending.length && !join)) return
      if (closed) {
        const [u, v] = join ?? [x, y]
        join = undefined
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
    for (const [index, cmd] of commands.entries()) {
      const closing = commands[index + 1]?.localName === 'close' ? dashTransform : undefined
      const points = children(cmd, 'pt').map(
        (pt): Point => [value(attr(pt, 'x')) * sx, value(attr(pt, 'y')) * sy],
      )
      if (segments && cmd.localName !== 'arcTo') {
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
            if (closing && a === startX && b === startY) join = [x, y]
            else pending.push(() => strokes.lineTo(a, b))
          }
          break
        case 'quadBezTo':
          path.quadraticCurveTo(a, b, d, e)
          if (strokes) {
            if (closing && d === startX && e === startY)
              closingCurve(closing, mix([x, y], [a, b], 2 / 3), mix([d, e], [a, b], 2 / 3))
            else pending.push(() => strokes.quadraticCurveTo(a, b, d, e))
          }
          break
        case 'cubicBezTo':
          path.bezierCurveTo(a, b, d, e, f, g)
          if (strokes) {
            if (
              closing &&
              f === startX &&
              g === startY &&
              !extraClosingEdge(closing, [x, y], [a, b], [d, e], [f, g])
            )
              closingCurve(closing, [a, b], [d, e])
            else pending.push(() => strokes.bezierCurveTo(a, b, d, e, f, g))
          }
          break
        case 'close':
          flush(true)
          path.closePath()
          x = startX
          y = startY
          break
        case 'arcTo': {
          const segment = arc(cmd, value, sx, sy, x, y, bounds)
          drawArc(path, segment)
          if (segments) traceArc(segments, segment, [x, y])
          if (strokes) {
            const [u, v] = segment.end
            if (closing && Math.abs(u - startX) < 1e-8 && Math.abs(v - startY) < 1e-8) {
              const split = closingArc(segment, closing)
              join = split?.join ?? [x, y]
              if (split) pending.push(() => drawArc(strokes, segment, split.stop))
            } else pending.push(() => drawArc(strokes, segment))
          }
          ;[x, y] = segment.end
          break
        }
      }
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
      stroke,
    }
  })
  return { paths, rect: textBounds(get(geom, 'rect'), value, width, height) }
}
