import { attr, children, get, num, px, type NodeRef } from './package'

export type Context = CanvasRenderingContext2D
export type Theme = { root: NodeRef; map: NodeRef }
export const clamp = (v: number) => Math.min(1, Math.max(0, v))
const defaults: Record<string, string> = {
  dk1: '000000',
  lt1: 'ffffff',
  dk2: '1f497d',
  lt2: 'eeece1',
  accent1: '4f81bd',
  accent2: 'c0504d',
  accent3: '9bbb59',
  accent4: '8064a2',
  accent5: '4bacc6',
  accent6: 'f79646',
}

function luminance(rgb: number[], mod: number, offset: number, sat: number) {
  const max = Math.max(...rgb),
    min = Math.min(...rgb),
    l = (max + min) / 2
  const next = clamp(l * mod + offset)
  const scale = Math.min(sat / (Math.min(l, 1 - l) || 1), 2 / (max - min || 1)) * Math.min(next, 1 - next)
  return rgb.map((x) => next + (x - l) * scale)
}

export function color(parent: NodeRef, theme: Theme, fallback = '#000000'): string {
  const n = children(parent).find((c) => c.localName.endsWith('Clr'))
  if (!n) return fallback
  const v = attr(n, 'val') ?? ''
  let hex = attr(n, 'lastClr') ?? v
  if (n.localName === 'schemeClr') {
    const key = attr(theme.map, v) ?? v.replace(/^tx/, 'dk').replace(/^bg/, 'lt')
    const base = children(get(theme.root, 'clrScheme', key))[0]
    hex = key === 'phClr' ? fallback : (attr(base, 'lastClr') ?? attr(base, 'val') ?? defaults[key] ?? '')
  }
  if (n.localName === 'prstClr' && /^[a-z]+$/i.test(v)) return v
  hex = hex.replace(/^#/, '')
  if (!/^[\da-f]{6}([\da-f]{2})?$/i.test(hex)) return fallback
  let rgb = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  let alpha = hex.length === 8 ? parseInt(hex.slice(6), 16) / 255 : 1
  for (const tr of children(n)) {
    const f = num(tr, 'val') / 100000
    switch (tr.localName) {
      case 'tint':
        rgb = rgb.map((x) => 1 - (1 - x) * f)
        break
      case 'shade':
        rgb = rgb.map((x) => x * f)
        break
      case 'alpha':
        alpha = f
        break
      case 'alphaMod':
        alpha *= f
        break
      case 'lumMod':
        rgb = luminance(rgb, f, 0, 1)
        break
      case 'lumOff':
        rgb = luminance(rgb, 1, f, 1)
        break
      case 'satMod':
        rgb = luminance(rgb, 1, 0, f)
        break
    }
  }
  return (
    '#' +
    [...rgb, alpha]
      .map((x) =>
        Math.round(clamp(x) * 255)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  )
}

export const fillNode = (n: NodeRef) => children(n).find((e) => e.localName.endsWith('Fill'))
export function matrix(theme: Theme, ref: NodeRef, line = false) {
  const idx = num(ref, 'idx')
  const list = line ? 'lnStyleLst' : idx > 1000 ? 'bgFillStyleLst' : 'fillStyleLst'
  return children(get(theme.root, 'fmtScheme', list))[idx - (idx > 1000 ? 1001 : 1)]
}

export function paint(c: Context, theme: Theme, fill: NodeRef, w: number, h: number, base?: string) {
  if (!fill || fill.localName === 'noFill' || fill.localName === 'blipFill') return
  if (fill.localName === 'gradFill') {
    const a = (num(get(fill, 'lin'), 'ang') * Math.PI) / 10800000
    const x = Math.cos(a),
      y = Math.sin(a),
      r = (Math.abs(w * x) + Math.abs(h * y)) / 2
    const g = get(fill, 'path')
      ? c.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.hypot(w, h) / 2)
      : c.createLinearGradient(w / 2 - x * r, h / 2 - y * r, w / 2 + x * r, h / 2 + y * r)
    for (const stop of children(get(fill, 'gsLst'), 'gs')) {
      try {
        g.addColorStop(clamp(num(stop, 'pos') / 100000), color(stop, theme, base))
      } catch {
        /* unknown color */
      }
    }
    return g
  }
  return color(get(fill, 'fgClr') ?? fill, theme, base)
}

const dashes: Record<string, number[]> = {
  dot: [1, 3],
  dash: [4, 3],
  lgDash: [8, 3],
  dashDot: [4, 3, 1, 3],
  lgDashDot: [8, 3, 1, 3],
  lgDashDotDot: [8, 3, 1, 3, 1, 3],
  sysDash: [3, 1],
  sysDot: [1, 1],
  sysDashDot: [3, 1, 1, 1],
  sysDashDotDot: [3, 1, 1, 1, 1, 1],
}
export function stroke(c: Context, theme: Theme, line: NodeRef, ref?: NodeRef) {
  const def = matrix(theme, ref, true)
  if (!line && !def) return false
  const fill = fillNode(line) ?? fillNode(def)
  const width = px(num(line, 'w', num(def, 'w', 12700)))
  if (fill?.localName === 'noFill' || width <= 0) return false
  c.lineWidth = width
  c.strokeStyle = color(fill, theme, color(ref, theme))
  const cap = attr(line, 'cap') ?? attr(def, 'cap')
  c.lineCap = cap === 'rnd' ? 'round' : cap === 'sq' ? 'square' : 'butt'
  c.lineJoin = get(line, 'bevel') ? 'bevel' : get(line, 'round') || get(def, 'round') ? 'round' : 'miter'
  const dash = attr(get(line, 'prstDash') ?? get(def, 'prstDash'), 'val') ?? ''
  const pattern = dashes[dash]
  c.setLineDash(Array.isArray(pattern) ? pattern.map((x) => x * width) : [])
  return true
}
