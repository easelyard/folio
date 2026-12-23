import { attr, children, get, num, type NodeRef } from './package'
import { clamp, type Context } from './style'

type ShapePath = { path: Path2D; fill: boolean; stroke: boolean }
const rad = Math.PI / 10800000

// Preset text rectangles are smaller than their surrounding transform boxes.
export function textRect(pr: NodeRef, w: number, h: number): [number, number, number, number] {
  const kind = attr(get(pr, 'prstGeom'), 'prst')
  const s = Math.min(w, h)
  let x = 0,
    y = 0,
    right = 0,
    bottom = 0
  switch (kind) {
    case 'ellipse':
      x = right = (w * (1 - Math.SQRT1_2)) / 2
      y = bottom = (h * (1 - Math.SQRT1_2)) / 2
      break
    case 'diamond':
      x = right = w / 4
      y = bottom = h / 4
      break
    case 'triangle':
      x = right = w / 4
      y = h / 2
      break
    case 'roundRect':
      x = y = right = bottom = s * Math.min(0.5, clamp(adjustment(pr, 'adj', 16667))) * (1 - Math.SQRT1_2)
      break
    case 'hexagon':
      x = right = Math.min(w / 4, (s * adjustment(pr, 'adj', 25000)) / 2)
      break
    case 'parallelogram':
      x = right = Math.min(w / 2, s * adjustment(pr, 'adj', 25000))
      break
    case 'chevron':
    case 'homePlate':
      right = Math.min(w / 2, s * adjustment(pr, 'adj', 50000))
      if (kind === 'chevron') x = right
      break
  }
  return [x, y, w - x - right, h - y - bottom]
}

function custom(geom: Element, width: number, height: number): ShapePath[] {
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
    }),
  )
  for (const d of [2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 32]) {
    vars.set('wd' + d, w / d)
    vars.set('hd' + d, h / d)
    vars.set('ssd' + d, ss / d)
  }
  const value = (s = '') => vars.get(s) ?? (Number(s) || 0)
  for (const gd of [...children(get(geom, 'avLst')), ...children(get(geom, 'gdLst'))]) {
    const [op, a, b, c] = (attr(gd, 'fmla') ?? '').split(/\s+/)
    const x = value(a),
      y = value(b),
      z = value(c)
    const result = (() => {
      switch (op) {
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
  return children(get(geom, 'pathLst'), 'path').map((n) => {
    const path = new Path2D()
    const sx = width / (num(n, 'w') || w || 1),
      sy = height / (num(n, 'h') || h || 1)
    let x = 0,
      y = 0
    for (const cmd of children(n)) {
      const points = children(cmd, 'pt').map((pt) => [value(attr(pt, 'x')) * sx, value(attr(pt, 'y')) * sy])
      const [[a, b] = [], [d, e] = [], [f, g] = []] = points
      switch (cmd.localName) {
        case 'moveTo':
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
          break
        case 'arcTo': {
          const rx = Math.abs(value(attr(cmd, 'wR'))),
            ry = Math.abs(value(attr(cmd, 'hR')))
          const start = value(attr(cmd, 'stAng')) * rad,
            sweep = value(attr(cmd, 'swAng')) * rad
          const angle = (a: number) => Math.atan2(rx * Math.sin(a), ry * Math.cos(a))
          const s = angle(start),
            t = Math.abs(sweep) >= 2 * Math.PI ? s + Math.sign(sweep) * 2 * Math.PI : angle(start + sweep)
          const cx = x - rx * sx * Math.cos(s),
            cy = y - ry * sy * Math.sin(s)
          path.ellipse(cx, cy, rx * sx, ry * sy, 0, s, t, sweep < 0)
          x = cx + rx * sx * Math.cos(t)
          y = cy + ry * sy * Math.sin(t)
        }
      }
      if (points.length) [x, y] = points.at(-1)!
    }
    return {
      path,
      fill: attr(n, 'fill') !== 'none',
      stroke: !['0', 'false'].includes(attr(n, 'stroke') ?? ''),
    }
  })
}

export function adjustment(pr: NodeRef, name: string, fallback: number) {
  const gd = children(get(pr, 'prstGeom', 'avLst')).find((n) => attr(n, 'name') === name)
  return Number(attr(gd, 'fmla')?.split(/\s+/)[1] ?? fallback) / 100000
}

export function paths(pr: NodeRef, w: number, h: number, connector: boolean): ShapePath[] {
  const geom = get(pr, 'custGeom')
  if (geom) return custom(geom, w, h)
  const kind = attr(get(pr, 'prstGeom'), 'prst') ?? (connector ? 'line' : 'rect')
  const p = new Path2D(),
    s = Math.min(w, h),
    x = w / 2,
    y = h / 2
  const adj = (v: number, name = 'adj') => adjustment(pr, name, v)
  const poly = (...pts: number[]) => {
    p.moveTo(pts[0], pts[1])
    for (let i = 2; i < pts.length; i += 2) p.lineTo(pts[i], pts[i + 1])
    p.closePath()
  }
  let fill = true
  if (/^(line$|straightConnector|bentConnector|curvedConnector)/.test(kind)) {
    fill = false
    p.moveTo(0, 0)
    const mid = w * adj(50000, 'adj1')
    if (kind === 'bentConnector2') p.lineTo(w, 0)
    else if (kind.startsWith('bent')) {
      p.lineTo(mid, 0)
      p.lineTo(mid, h)
    } else if (kind.startsWith('curved')) p.bezierCurveTo(mid, 0, mid, h, w, h)
    p.lineTo(w, h)
  } else
    switch (kind) {
      case 'lineInv':
        fill = false
        p.moveTo(0, h)
        p.lineTo(w, 0)
        break
      case 'ellipse':
        p.ellipse(x, y, x, y, 0, 0, 2 * Math.PI)
        break
      case 'roundRect':
      case 'flowChartTerminator':
      case 'round1Rect':
      case 'round2SameRect': {
        const r =
          s *
          Math.min(
            0.5,
            clamp(kind === 'flowChartTerminator' ? 0.5 : adj(16667, kind === 'roundRect' ? 'adj' : 'adj1')),
          )
        p.roundRect(
          0,
          0,
          w,
          h,
          kind === 'round1Rect' ? [0, r, 0, 0] : kind === 'round2SameRect' ? [r, r, 0, 0] : r,
        )
        break
      }
      case 'pie':
      case 'pieWedge':
      case 'arc':
      case 'chord':
      case 'blockArc': {
        const start =
          adj(kind === 'pie' ? 0 : kind === 'pieWedge' ? 10800000 : 16200000, 'adj1') * 100000 * rad
        const end = adj(kind === 'pie' ? 16200000 : kind === 'pieWedge' ? 16200000 : 0, 'adj2') * 100000 * rad
        const angle = (a: number) => Math.atan2(x * Math.sin(a), y * Math.cos(a))
        const a = angle(start),
          b = angle(end)
        if (kind === 'pie' || kind === 'pieWedge') p.moveTo(x, y)
        p.ellipse(x, y, x, y, 0, a, b)
        if (kind === 'blockArc') {
          const d = s * Math.min(0.5, clamp(adj(25000, 'adj3')))
          p.ellipse(x, y, x - d, y - d, 0, b, a, true)
        }
        if (kind === 'arc') fill = false
        else p.closePath()
        break
      }
      case 'donut': {
        const d = s * Math.min(0.5, clamp(adj(25000)))
        p.ellipse(x, y, x, y, 0, 0, 2 * Math.PI)
        p.moveTo(w - d, y)
        p.ellipse(x, y, x - d, y - d, 0, 0, -2 * Math.PI, true)
        break
      }
      case 'plus': {
        const d = s * Math.min(0.5, clamp(adj(25000)))
        poly(
          0,
          d,
          d,
          d,
          d,
          0,
          w - d,
          0,
          w - d,
          d,
          w,
          d,
          w,
          h - d,
          w - d,
          h - d,
          w - d,
          h,
          d,
          h,
          d,
          h - d,
          0,
          h - d,
        )
        break
      }
      case 'octagon': {
        const d = s * Math.min(0.5, clamp(adj(29289)))
        poly(d, 0, w - d, 0, w, d, w, h - d, w - d, h, d, h, 0, h - d, 0, d)
        break
      }
      case 'triangle':
        poly(w * clamp(adj(50000)), 0, w, h, 0, h)
        break
      case 'rtTriangle':
        poly(0, 0, w, h, 0, h)
        break
      case 'diamond':
      case 'flowChartDecision':
        poly(x, 0, w, y, x, h, 0, y)
        break
      case 'parallelogram':
      case 'flowChartInputOutput': {
        const d = s * adj(25000)
        poly(d, 0, w, 0, w - d, h, 0, h)
        break
      }
      case 'trapezoid': {
        const d = s * adj(25000)
        poly(d, 0, w - d, 0, w, h, 0, h)
        break
      }
      case 'hexagon': {
        const d = s * adj(25000)
        poly(0, y, d, 0, w - d, 0, w, y, w - d, h, d, h)
        break
      }
      case 'chevron':
      case 'homePlate': {
        const d = Math.min(w, s * adj(50000))
        poly(0, 0, w - d, 0, w, y, w - d, h, 0, h, kind === 'chevron' ? d : 0, y)
        break
      }
      case 'leftArrow':
      case 'rightArrow':
      case 'upArrow':
      case 'downArrow':
      case 'leftRightArrow': {
        const vertical = kind === 'upArrow' || kind === 'downArrow'
        const a = vertical ? h : w,
          b = vertical ? w : h,
          d = Math.min(a, s * adj(50000, 'adj2')),
          j = (b * (1 - clamp(adj(50000, 'adj1')))) / 2
        const both = kind === 'leftRightArrow',
          k = both ? d : 0
        const pts = [
          [k, j],
          [a - d, j],
          [a - d, 0],
          [a, b / 2],
          [a - d, b],
          [a - d, b - j],
          [k, b - j],
        ]
        if (both) pts.push([d, b], [0, b / 2], [d, 0])
        poly(
          ...pts.flatMap(([u, v]) =>
            vertical ? [v, kind === 'upArrow' ? a - u : u] : [kind === 'leftArrow' ? a - u : u, v],
          ),
        )
        break
      }
      default: {
        const count = Number(kind.match(/^star(4|5|6|7|8|10|12|16|24|32)$/)?.[1])
        if (count) {
          const pts = []
          for (let i = 0; i < 2 * count; i++) {
            const a = (i * Math.PI) / count - Math.PI / 2,
              r = i % 2 ? adj(19098) * 2 : 1
            pts.push(x + x * r * Math.cos(a), y + y * r * Math.sin(a))
          }
          poly(...pts)
        } else p.rect(0, 0, w, h)
      }
    }
  return [{ path: p, fill, stroke: true }]
}

export function arrow(c: Context, end: NodeRef, x: number, y: number, angle: number) {
  const type = attr(end, 'type')
  if (!type || type === 'none') return
  const size = (key: string) =>
    Math.max(2, c.lineWidth) * (attr(end, key) === 'sm' ? 2 : attr(end, key) === 'lg' ? 5 : 3)
  const w = size('len'),
    h = size('w') / 2
  c.save()
  c.translate(x, y)
  c.rotate(angle)
  c.setLineDash([])
  c.fillStyle = c.strokeStyle
  c.beginPath()
  if (type === 'oval') c.ellipse(-w / 2, 0, w / 2, h, 0, 0, 2 * Math.PI)
  else {
    const left = type === 'diamond' ? -w / 2 : -w
    c.moveTo(left, -h)
    c.lineTo(0, 0)
    c.lineTo(left, h)
    if (type === 'diamond' || type === 'stealth') c.lineTo(type === 'diamond' ? -w : -0.65 * w, 0)
  }
  if (type === 'arrow') c.stroke()
  else c.fill()
  c.restore()
}
