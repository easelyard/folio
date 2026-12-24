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
    case 'flowChartConnector':
    case 'wedgeEllipseCallout':
    case 'ellipse':
      x = right = (w * (1 - Math.SQRT1_2)) / 2
      y = bottom = (h * (1 - Math.SQRT1_2)) / 2
      break
    case 'flowChartDecision':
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
  const extra: ShapePath[] = []
  const detail = new Path2D()
  let decorated = false
  function segment(...pts: number[]) {
    decorated = true
    detail.moveTo(pts[0], pts[1])
    for (let i = 2; i < pts.length; i += 2) detail.lineTo(pts[i], pts[i + 1])
  }
  let fill = true
  if (/^(line$|straightConnector|bentConnector|curvedConnector)/.test(kind)) {
    fill = false
    p.moveTo(0, 0)
    const mid = w * adj(50000, 'adj1'),
      bend = h * adj(50000, 'adj2'),
      tail = w * adj(75000, 'adj3')
    const count = Number(kind.at(-1))
    if (kind.startsWith('bent')) {
      if (count === 2) p.lineTo(w, 0)
      else {
        p.lineTo(mid, 0)
        p.lineTo(mid, count === 3 ? h : bend)
        if (count === 4) p.lineTo(w, bend)
        if (count === 5) {
          p.lineTo(tail, bend)
          p.lineTo(tail, h)
        }
      }
    } else if (kind.startsWith('curved')) {
      if (count === 2) p.quadraticCurveTo(w, 0, w, h)
      else if (count === 3) p.bezierCurveTo(mid, 0, mid, h, w, h)
      else {
        const dx = count === 4 ? w : tail
        p.bezierCurveTo(mid, 0, 0, bend, mid, bend)
        p.bezierCurveTo(dx, bend, dx, h, w, h)
      }
    }
    p.lineTo(w, h)
  } else
    switch (kind) {
      case 'lineInv':
        fill = false
        p.moveTo(0, h)
        p.lineTo(w, 0)
        break
      case 'flowChartConnector':
      case 'flowChartOr':
      case 'flowChartSummingJunction':
      case 'ellipse':
        if (kind === 'flowChartOr') {
          segment(x, 0, x, h)
          segment(0, y, w, y)
        }
        if (kind === 'flowChartSummingJunction') {
          const dx = x * Math.SQRT1_2,
            dy = y * Math.SQRT1_2
          segment(x - dx, y - dy, x + dx, y + dy)
          segment(x - dx, y + dy, x + dx, y - dy)
        }
        p.ellipse(x, y, x, y, 0, 0, 2 * Math.PI)
        break
      case 'flowChartAlternateProcess':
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
      case 'flowChartMerge':
        poly(0, 0, w, 0, x, h)
        break
      case 'flowChartExtract':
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
      case 'flowChartManualOperation':
        poly(0, 0, w, 0, w * 0.8, h, w * 0.2, h)
        break
      case 'trapezoid': {
        const d = s * adj(25000)
        poly(d, 0, w - d, 0, w, h, 0, h)
        break
      }
      case 'flowChartPreparation':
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
      case 'flowChartOffpageConnector':
        poly(0, 0, w, 0, w, h * 0.75, x, h, 0, h * 0.75)
        break
      case 'flowChartManualInput':
        poly(0, h * 0.2, w, 0, w, h, 0, h)
        break
      case 'flowChartPunchedCard':
        poly(s * 0.2, 0, w, 0, w, h, 0, h, 0, s * 0.2)
        break
      case 'flowChartCollate':
        poly(0, 0, w, 0, 0, h, w, h)
        break
      case 'flowChartSort':
        poly(x, 0, w, y, x, h, 0, y)
        segment(0, y, w, y)
        break
      case 'flowChartPredefinedProcess':
        p.rect(0, 0, w, h)
        segment(w * 0.12, 0, w * 0.12, h)
        segment(w * 0.88, 0, w * 0.88, h)
        break
      case 'flowChartInternalStorage':
        p.rect(0, 0, w, h)
        segment(w * 0.12, 0, w * 0.12, h)
        segment(0, h * 0.15, w, h * 0.15)
        break
      case 'flowChartDocument':
      case 'flowChartMultidocument':
      case 'flowChartPunchedTape': {
        const multi = kind === 'flowChartMultidocument'
        const a = multi ? w * 0.86 : w,
          d = multi ? h * 0.15 : 0
        if (multi) {
          for (const f of [1, 0.5]) {
            const sheet = new Path2D()
            sheet.rect((w - a) * f, d * (1 - f), a, h * 0.72)
            extra.push({ path: sheet, fill: true, stroke: true })
          }
        }
        if (kind === 'flowChartPunchedTape') {
          p.moveTo(0, h * 0.12)
          p.bezierCurveTo(x, h * 0.42, x, -h * 0.18, w, h * 0.12)
        } else {
          p.moveTo(0, d)
          p.lineTo(a, d)
        }
        p.lineTo(a, h * 0.85)
        p.bezierCurveTo(a * 0.55, h * 0.5, a * 0.45, h * 1.22, 0, h * 0.85)
        p.closePath()
        break
      }
      case 'can':
      case 'flowChartMagneticDisk':
      case 'flowChartOnlineStorage': {
        const d = Math.min(y * 0.75, s * clamp(adj(18000)))
        p.ellipse(x, d, x, d, 0, Math.PI, 2 * Math.PI)
        p.lineTo(w, h - d)
        p.ellipse(x, h - d, x, d, 0, 0, Math.PI)
        p.closePath()
        decorated = true
        detail.ellipse(x, d, x, d, 0, 0, Math.PI)
        break
      }
      case 'flowChartDelay':
        p.moveTo(0, 0)
        p.lineTo(x, 0)
        p.ellipse(x, y, x, y, 0, -Math.PI / 2, Math.PI / 2)
        p.lineTo(0, h)
        p.closePath()
        break
      case 'flowChartDisplay':
        p.moveTo(s * 0.2, 0)
        p.lineTo(w - s * 0.2, 0)
        p.quadraticCurveTo(w + s * 0.2, y, w - s * 0.2, h)
        p.lineTo(s * 0.2, h)
        p.lineTo(0, y)
        p.closePath()
        break
      case 'pentagon':
      case 'heptagon':
      case 'decagon':
      case 'dodecagon': {
        const count = kind === 'pentagon' ? 5 : kind === 'heptagon' ? 7 : kind === 'decagon' ? 10 : 12
        poly(
          ...Array.from({ length: count }, (_, i) => [
            x + x * Math.sin((i * 2 * Math.PI) / count),
            y - y * Math.cos((i * 2 * Math.PI) / count),
          ]).flat(),
        )
        break
      }
      case 'wedgeEllipseCallout':
      case 'wedgeRectCallout':
      case 'wedgeRoundRectCallout': {
        const dx = adj(-20833, 'adj1'),
          dy = adj(62500, 'adj2'),
          tx = x + w * dx,
          ty = y + h * dy
        if (kind === 'wedgeEllipseCallout') {
          const angle = Math.atan2(dy, dx)
          p.ellipse(x, y, x, y, 0, angle + 0.19, angle + Math.PI * 2 - 0.19)
          p.lineTo(tx, ty)
          p.closePath()
        } else {
          const radius = kind === 'wedgeRoundRectCallout' ? s * Math.min(0.3, clamp(adj(16667, 'adj3'))) : 0
          const side = Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 3 : 1) : dy < 0 ? 0 : 2
          const corners = [
            [0, 0],
            [w, 0],
            [w, h],
            [0, h],
          ]
          p.moveTo(radius, 0)
          for (let i = 0; i < 4; i++) {
            const [a, b] = corners[i],
              [u, v] = corners[(i + 1) % 4],
              [m, n] = corners[(i + 2) % 4]
            if (i === side) {
              const center = (i % 2 ? dy : dx) * (i < 2 ? 1 : -1) < 0 ? 0.27 : 0.73
              p.lineTo(a + (u - a) * (center - 0.09), b + (v - b) * (center - 0.09))
              p.lineTo(tx, ty)
              p.lineTo(a + (u - a) * (center + 0.09), b + (v - b) * (center + 0.09))
            }
            p.arcTo(u, v, m, n, radius)
          }
          p.closePath()
        }
        break
      }
      default: {
        const count = Number(kind.match(/^star(4|5|6|7|8|10|12|16|24|32)$/)?.[1])
        if (/^(?:accent|border|accentBorder)?callout[123]$/i.test(kind)) {
          p.rect(0, 0, w, h)
          const points = []
          for (let i = 0; i <= Number(kind.at(-1)); i++) {
            points.push(
              w * adj(i ? -38333 : -8333, 'adj' + (2 * i + 2)),
              h * adj(i ? 112500 : 18750, 'adj' + (2 * i + 1)),
            )
          }
          segment(...points)
          if (kind.startsWith('accent')) segment(points[0], 0, points[0], h)
        } else if (kind.startsWith('actionButton')) {
          p.rect(0, 0, w, h)
          const d = s * 0.3
          if (/Forward|Next|End|Movie|Back|Previous|Beginning/.test(kind)) {
            const a = /Back|Previous|Beginning/.test(kind) ? -d : d
            segment(x - a, y - d, x + a, y, x - a, y + d, x - a, y - d)
            if (/End|Beginning/.test(kind)) segment(x + a, y - d, x + a, y + d)
          } else if (kind.endsWith('Home'))
            segment(
              x - d,
              y,
              x,
              y - d,
              x + d,
              y,
              x + d * 0.65,
              y,
              x + d * 0.65,
              y + d,
              x - d * 0.65,
              y + d,
              x - d * 0.65,
              y,
              x - d,
              y,
            )
          else if (kind.endsWith('Document'))
            segment(
              x - d * 0.7,
              y - d,
              x + d * 0.3,
              y - d,
              x + d * 0.7,
              y - d * 0.6,
              x + d * 0.7,
              y + d,
              x - d * 0.7,
              y + d,
              x - d * 0.7,
              y - d,
            )
          else if (kind.endsWith('Sound'))
            segment(
              x - d,
              y - d * 0.35,
              x - d * 0.45,
              y - d * 0.35,
              x + d * 0.3,
              y - d,
              x + d * 0.3,
              y + d,
              x - d * 0.45,
              y + d * 0.35,
              x - d,
              y + d * 0.35,
              x - d,
              y - d * 0.35,
            )
          else if (kind.endsWith('Information')) {
            segment(x, y - d * 0.2, x, y + d * 0.65)
            segment(x, y - d * 0.65, x, y - d * 0.5)
            detail.moveTo(x + d, y)
            detail.arc(x, y, d, 0, Math.PI * 2)
          } else if (kind.endsWith('Help')) {
            segment(x, y + d * 0.7, x, y + d)
            detail.moveTo(x - d * 0.6, y - d * 0.5)
            detail.bezierCurveTo(x - d * 0.6, y - d * 1.3, x + d * 0.9, y - d, x + d * 0.55, y - d * 0.2)
            detail.lineTo(x, y + d * 0.3)
          }
        } else if (count) {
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
  extra.push({ path: p, fill, stroke: !/^callout[123]$/i.test(kind) })
  if (decorated) extra.push({ path: detail, fill: false, stroke: true })
  return extra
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
