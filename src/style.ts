import { attr, children, get, num, px, type NodeRef } from './package'

export type Context = CanvasRenderingContext2D
export type Theme = { root: NodeRef; map: NodeRef; fonts?: ReadonlyMap<string, string> }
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

// DrawingML tint and shade mix light intensities, before sRGB encoding.
function linearMix(channel: number, weight: number, target: number) {
  const linear = channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  const result = clamp(linear * weight + target * (1 - weight))
  return result <= 0.0031308 ? result * 12.92 : 1.055 * result ** (1 / 2.4) - 0.055
}

export function tint(value: string, weight: number) {
  return value.slice(0, 7).replace(/[a-f0-9]{2}/gi, (hex) =>
    Math.round(255 * linearMix(parseInt(hex, 16) / 255, weight, 1))
      .toString(16)
      .padStart(2, '0'),
  )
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
        rgb = rgb.map((x) => linearMix(x, f, 1))
        break
      case 'shade':
        rgb = rgb.map((x) => linearMix(x, f, 0))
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

function pattern(c: Context, theme: Theme, n: Element) {
  const tile = document.createElement('canvas')
  const kind = attr(n, 'prst') ?? 'pct50'
  const length = /^(sm|nar|lt)/.test(kind) ? 4 : /^lg/.test(kind) ? 12 : 8
  tile.width = tile.height = length
  const ctx = tile.getContext('2d')!
  ctx.fillStyle = color(get(n, 'bgClr'), theme, '#ffffff')
  ctx.fillRect(0, 0, length, length)
  ctx.fillStyle = color(get(n, 'fgClr'), theme)
  const percent = Number(kind.match(/^pct(\d+)$/)?.[1])
  const weight = /^dk|^wd/.test(kind) ? 2 : 1
  for (let y = 0; y < length; y++)
    for (let x = 0; x < length; x++) {
      const up = (x + y) % length < weight
      const down = (x - y + length) % length < weight
      const hit = percent
        ? ((x * 17 + y * 31 + x * y * 2) % 64) / 64 < percent / 100
        : /Check/.test(kind)
          ? x < length / 2 !== y < length / 2
          : /Grid|cross/i.test(kind) && !/^diag/.test(kind)
            ? x === 0 || y === 0
            : /Horz/i.test(kind)
              ? y < weight
              : /Vert/i.test(kind)
                ? x < weight
                : /Up/.test(kind)
                  ? up
                  : /Dn/.test(kind)
                    ? down
                    : up || down
      if (hit) ctx.fillRect(x, y, 1, 1)
    }
  return c.createPattern(tile, 'repeat') ?? ctx.fillStyle
}

export function paint(c: Context, theme: Theme, fill: NodeRef, w: number, h: number, base?: string) {
  if (!fill || fill.localName === 'noFill' || fill.localName === 'blipFill') return
  if (fill.localName === 'pattFill') return pattern(c, theme, fill)
  if (fill.localName === 'gradFill') {
    const a = (num(get(fill, 'lin'), 'ang') * Math.PI) / 10800000
    const scaled = ['1', 'true'].includes(attr(get(fill, 'lin'), 'scaled') ?? '')
    const angle = scaled ? Math.atan2(w * Math.sin(a), h * Math.cos(a)) : a
    const x = Math.cos(angle),
      y = Math.sin(angle),
      r = (Math.abs(w * x) + Math.abs(h * y)) / 2
    const rect = get(fill, 'path', 'fillToRect')
    const cx = (w * (1 + (num(rect, 'l') - num(rect, 'r')) / 100000)) / 2
    const cy = (h * (1 + (num(rect, 't') - num(rect, 'b')) / 100000)) / 2
    const g = get(fill, 'path')
      ? c.createRadialGradient(cx, cy, 0, cx, cy, Math.hypot(Math.max(cx, w - cx), Math.max(cy, h - cy)))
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
export function stroke(
  c: Context,
  theme: Theme,
  line: NodeRef,
  ref?: NodeRef,
  options?: { inherited?: NodeRef[]; connector?: boolean; scale?: number },
) {
  const def = matrix(theme, ref, true)
  const chain = [line, ...(options?.inherited ?? []), def]
  const fill = chain.map(fillNode).find(Boolean)
  // Width and dash settings alone do not enable a shape outline.
  if (!fill && !options?.connector && !def && !(num(ref, 'idx') > 0) && (options || !line)) return false
  const width =
    px(
      num(
        chain.find((n) => attr(n, 'w') != null),
        'w',
        12700,
      ),
    ) / (options?.scale ?? 1)
  if (fill?.localName === 'noFill' || width <= 0) return false
  c.lineWidth = width
  c.strokeStyle = color(fill, theme, color(ref, theme))
  const cap = attr(
    chain.find((n) => attr(n, 'cap') != null),
    'cap',
  )
  c.lineCap = cap === 'rnd' ? 'round' : cap === 'sq' ? 'square' : 'butt'
  const join = chain.find((n) => get(n, 'bevel') || get(n, 'round') || get(n, 'miter'))
  c.lineJoin = get(join, 'bevel') ? 'bevel' : get(join, 'round') ? 'round' : 'miter'
  const dash = attr(chain.map((n) => get(n, 'prstDash')).find(Boolean), 'val') ?? ''
  const pattern = dashes[dash]
  c.setLineDash(Array.isArray(pattern) ? pattern.map((x) => x * width) : [])
  return true
}
