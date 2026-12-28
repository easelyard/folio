import type { PictureBullet } from './images.js'
import { attr, children, get, num, type NodeRef } from '../container/package.js'

export type Theme = {
  root: NodeRef
  map: NodeRef
  fonts?: ReadonlyMap<string, string>
  bullets?: ReadonlyMap<Element, PictureBullet | undefined>
}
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
  hlink: '0000ff',
  folHlink: '800080',
}

function linear(x: number) {
  return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4
}
function encoded(x: number) {
  return x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055
}
function linearMix(channel: number, weight: number, target: number) {
  return encoded(clamp(linear(channel) * weight + target * (1 - weight)))
}
export function tint(value: string, weight: number, target: 0 | 1 = 1) {
  return value.slice(0, 7).replace(/[a-f0-9]{2}/gi, (hex) =>
    Math.round(255 * linearMix(parseInt(hex, 16) / 255, weight, target))
      .toString(16)
      .padStart(2, '0'),
  )
}

export function color(parent: NodeRef, theme: Theme, fallback = '#000000'): string {
  const n = children(parent).find((c) => c.localName.endsWith('Clr'))
  return colorValue(n, theme, fallback)
}

// Hue is measured in turns. Use -1 for undefined hue to match Office on grays.
const turn = (h: number) => h - Math.floor(h)
function hsl([r, g, b]: number[]) {
  const hi = Math.max(r, g, b),
    lo = Math.min(r, g, b),
    span = hi - lo,
    l = (hi + lo) / 2
  if (!span || l >= 1) return [-1, 0, l]
  const sector = hi === r ? (g - b) / span : hi === g ? (b - r) / span + 2 : (r - g) / span + 4
  return [turn(sector / 6), span / (2 * Math.min(l, 1 - l)), l]
}
function fromHsl([h, s, l]: number[]) {
  const chroma = s * Math.min(l, 1 - l)
  // Wrap each RGB hue once. With undefined hue the blue channel stays
  // below the first sector, extrapolating its ramp when saturation is added.
  return [2, 0, -2].map((offset) => {
    const sector = h * 6 + offset
    const t = sector < 0 ? sector + 6 : sector > 6 ? sector - 6 : sector
    const mix = t < 1 ? t : clamp(4 - t)
    return clamp(l + chroma * (2 * mix - 1))
  })
}
function fraction(n: Element, key = 'val') {
  const raw = attr(n, key) ?? ''
  return raw.endsWith('%') && Number.isFinite(Number(raw.slice(0, -1)))
    ? Number(raw.slice(0, -1)) / 100
    : num(n, key) / 100000
}

// DrawingML preset names use CSS named colors with abbreviated prefixes.
let palette: CanvasRenderingContext2D | null | undefined
function preset(name: string) {
  if (!/^[a-z]{3,24}$/i.test(name)) return ''
  const css = name
    .replace(/^dk(?=[A-Z])/, 'dark')
    .replace(/^lt(?=[A-Z])/, 'light')
    .replace(/^med(?=[A-Z])/, 'medium')
  palette ??= document.createElement('canvas').getContext('2d')
  if (!palette) return ''
  palette.fillStyle = 'transparent'
  palette.fillStyle = css
  return palette.fillStyle
}

function transform(n: Element, rgb: number[], alpha: number) {
  for (const tr of children(n)) {
    const op = tr.localName
    const f = fraction(tr)
    const adjust = (v: number) => (op.endsWith('Mod') ? v * f : op.endsWith('Off') ? v + f : f)
    if (op === 'alpha' || op === 'alphaOff' || op === 'alphaMod') {
      alpha = clamp(adjust(alpha))
      continue
    }
    const axis = /^(hue|sat|lum)(Mod|Off)?$/.exec(op)
    if (axis || op === 'comp') {
      // Each adjustment starts from the previous RGB result. Saturation
      // can go outside 0–100%, so clip the reconstructed channels instead.
      const polar = hsl(rgb)
      if (op === 'comp') polar[0] = turn(polar[0] + 0.5)
      else if (axis?.[1] === 'hue') {
        const angle = num(tr, 'val') / 21600000
        polar[0] = turn(op === 'hueMod' ? polar[0] * f : op === 'hueOff' ? polar[0] + angle : angle)
      } else if (axis?.[1] === 'sat') polar[1] = adjust(polar[1])
      else polar[2] = clamp(adjust(polar[2]))
      rgb = fromHsl(polar)
      continue
    }
    // Channel operations use linear scRGB fractions, not encoded byte values.
    const channel = /^(red|green|blue)(Mod|Off)?$/.exec(op)
    if (channel) {
      const i = channel[1] === 'red' ? 0 : channel[1] === 'green' ? 1 : 2
      rgb[i] = encoded(clamp(adjust(linear(rgb[i]))))
      continue
    }
    switch (op) {
      case 'tint':
      case 'shade':
        rgb = rgb.map((x) => linearMix(x, f, op === 'tint' ? 1 : 0))
        break
      case 'inv':
        rgb = rgb.map((x) => encoded(1 - linear(x)))
        break
      case 'gray': {
        // Rec. 709 luma coefficients operate on the encoded channels.
        const gray = rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722
        rgb = [gray, gray, gray]
        break
      }
      case 'gamma':
        rgb = rgb.map(encoded)
        break
      case 'invGamma':
        rgb = rgb.map(linear)
        break
    }
  }
  return { rgb, alpha }
}

function resolve(
  n: Element,
  theme: Theme,
  fallback: string,
  allowScheme: boolean,
): ReturnType<typeof transform> | undefined {
  const v = attr(n, 'val') ?? ''
  let hex = v
  switch (n.localName) {
    case 'schemeClr': {
      if (!allowScheme) return
      const key = attr(theme.map, v) ?? v.replace(/^tx/, 'dk').replace(/^bg/, 'lt')
      const base = children(get(theme.root, 'clrScheme', key))[0]
      const tone = base && resolve(base, theme, fallback, false)
      if (tone) return transform(n, tone.rgb, tone.alpha)
      hex = key === 'phClr' ? fallback : Object.hasOwn(defaults, key) ? defaults[key] : ''
      break
    }
    case 'prstClr':
      hex = preset(v)
      break
    case 'scrgbClr':
      return transform(
        n,
        ['r', 'g', 'b'].map((k) => encoded(clamp(fraction(n, k)))),
        1,
      )
    case 'hslClr':
      return transform(
        n,
        fromHsl([turn(num(n, 'hue') / 21600000), fraction(n, 'sat'), clamp(fraction(n, 'lum'))]),
        1,
      )
    case 'sysClr':
      // Use the light print palette for known system roles. lastClr
      // records the producer's last observation of a platform color.
      if (v === 'windowText' || v === 'btnText') hex = '000000'
      else if (v === 'window' || v === 'btnHighlight') hex = 'ffffff'
      else hex = attr(n, 'lastClr') ?? ''
      break
  }
  hex = hex.replace(/^#/, '')
  if (!/^[\da-f]{6}([\da-f]{2})?$/i.test(hex)) return
  const channel = (i: number) => parseInt(hex.slice(i, i + 2), 16) / 255
  return transform(n, [channel(0), channel(2), channel(4)], hex.length === 8 ? channel(6) : 1)
}

export function colorValue(
  n: NodeRef,
  theme: Theme,
  fallback = '#000000',
  variation?: NodeRef,
): string {
  const tone = n && resolve(n, theme, fallback, true)
  if (!tone) return fallback
  const adjusted = variation ? transform(variation, tone.rgb, tone.alpha) : tone
  return rgbaHex(adjusted.rgb, adjusted.alpha)
}

function rgbaHex(rgb: number[], alpha: number) {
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

// Office compatibility for two-color shades. Integrate a Gaussian over
// ±2 standard deviations, normalizing the cumulative weights to [0,1].
// Cosine-spaced samples resolve the steep gamma curve near black.
function sigmaRamp() {
  const samples = []
  let total = 0,
    previous = 0
  for (let i = 1; i <= 32; i++) {
    const t = (1 - Math.cos((Math.PI * i) / 32)) / 2
    const middle = (previous + t) / 2
    total += (t - previous) * Math.exp(-8 * (middle - 0.5) ** 2)
    if (i < 32) samples.push({ t, weight: total })
    previous = t
  }
  for (const sample of samples) sample.weight /= total
  return samples
}
const ramp = sigmaRamp()

// Detached gradients may span the rotated page bounds or mirror
// a two-color shade at an intermediate stop.
export const legacyGradients = new WeakMap<
  Element,
  { radius: number; mirror: boolean; method?: string }
>()

export function gradientStops(
  gradient: CanvasGradient,
  fill: Element,
  theme: Theme,
  base?: string,
) {
  const stops = children(get(fill, 'gsLst'), 'gs').map((stop) => ({
    pos: clamp(fraction(stop, 'pos')),
    ink: color(stop, theme, base),
  }))
  // Preserve authored multi-stop ramps and discontinuities. Canvas blends
  // encoded channels, so sample only the two-color spans.
  const legacy = legacyGradients.get(fill)
  if (
    legacy?.method !== 'linear' &&
    (stops.length === 2 || (legacy?.mirror && stops.length === 3)) &&
    stops.every((s) => /^#[a-f0-9]{6}([a-f0-9]{2})?$/i.test(s.ink))
  ) {
    stops.sort((x, y) => x.pos - y.pos)
    const channels = (hex: string) =>
      [1, 3, 5, 7].map((i) => parseInt(hex.slice(i, i + 2) || 'ff', 16) / 255)
    const gamma = legacy?.method === 'sigma' ? 1 : 2.2
    gradient.addColorStop(stops[0].pos, stops[0].ink)
    for (let i = 1; i < stops.length; i++) {
      const a = stops[i - 1],
        b = stops[i]
      if (a.pos === b.pos) {
        gradient.addColorStop(b.pos, b.ink)
        continue
      }
      const from = channels(a.ink),
        to = channels(b.ink)
      const first = from.slice(0, 3).map((x) => x ** gamma)
      const last = to.slice(0, 3).map((x) => x ** gamma)
      for (const { t, weight } of ramp) {
        // VML sigma shades blend premultiplied channels and opacity
        // together. DrawingML interpolates alpha linearly.
        const alpha = from[3] + (to[3] - from[3]) * (legacy ? weight : t)
        const mix = legacy && alpha ? (weight * to[3]) / alpha : weight
        const rgb = first.map((v, k) => (v * (1 - mix) + last[k] * mix) ** (1 / gamma))
        gradient.addColorStop(a.pos + (b.pos - a.pos) * t, rgbaHex(rgb, alpha))
      }
      gradient.addColorStop(b.pos, b.ink)
    }
    return
  }
  for (const { pos, ink } of stops) {
    try {
      gradient.addColorStop(pos, ink)
    } catch {
      /* unknown color */
    }
  }
}

export function accent(theme: Theme, index: number) {
  const name = 'accent' + ((index % 6) + 1)
  const key = attr(theme.map, name) ?? name
  const fallback = ['#4472c4', '#ed7d31', '#a5a5a5', '#ffc000', '#5b9bd5', '#70ad47'][index % 6]
  return color(get(theme.root, 'clrScheme', key), theme, fallback)
}

export function hyperlinkColor(theme: Theme) {
  const key = attr(theme.map, 'hlink') ?? 'hlink'
  return color(get(theme.root, 'clrScheme', key), theme, '#' + defaults.hlink)
}

export function slideColor(theme: Theme, role: 'bg1' | 'tx1') {
  const fallback = role === 'bg1' ? 'lt1' : 'dk1'
  const key = attr(theme.map, role) ?? fallback
  return color(get(theme.root, 'clrScheme', key), theme, '#' + defaults[fallback])
}
