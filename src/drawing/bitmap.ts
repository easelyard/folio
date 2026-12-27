import { attr, children, get, num, yes, type NodeRef } from '../container/package.js'
import { colorValue, type Theme } from './style.js'
import { percentage } from './typography.js'

type Operation = (pixels: Uint8ClampedArray, i: number) => void

function rgba(n: NodeRef, theme: Theme) {
  const hex = colorValue(n, theme, '')
  if (!/^#[a-f0-9]{6}([a-f0-9]{2})?$/i.test(hex)) return
  return [1, 3, 5, 7].map((i) => (i < hex.length ? parseInt(hex.slice(i, i + 2), 16) : 255))
}

// Quantize the weighted gray value before applying a palette or
// threshold. Integer coefficients keep neutral grays exact.
function intensity(p: Uint8ClampedArray, i: number) {
  return Math.floor((2125 * p[i] + 7154 * p[i + 1] + 721 * p[i + 2]) / 10000)
}

// DrawingML blip effects apply in document order. Operate on straight RGBA
// before cropping/scaling, so interpolation does not spoil a colour key.
function operation(node: Element, theme: Theme): Operation | undefined {
  switch (node.localName) {
    case 'clrChange': {
      const from = rgba(children(get(node, 'clrFrom'))[0], theme)
      const to = rgba(children(get(node, 'clrTo'))[0], theme)
      if (!from || !to) return
      const alpha = yes(attr(node, 'useA') ?? '1')
      return (p, i) => {
        if (
          p[i] !== from[0] ||
          p[i + 1] !== from[1] ||
          p[i + 2] !== from[2] ||
          (alpha && p[i + 3] !== from[3])
        )
          return
        p[i] = to[0]
        p[i + 1] = to[1]
        p[i + 2] = to[2]
        if (alpha) p[i + 3] = to[3]
      }
    }
    case 'duotone': {
      const [first, last] = children(node)
      const low = rgba(first, theme),
        high = rgba(last, theme)
      if (!low || !high) return
      return (p, i) => {
        const t = intensity(p, i) / 255
        for (let k = 0; k < 3; k++) p[i + k] = low[k] + (high[k] - low[k]) * t
        p[i + 3] *= (low[3] + (high[3] - low[3]) * t) / 255
      }
    }
    case 'alphaModFix': {
      const amount = num(node, 'amt', 100000) / 100000
      return (p, i) => {
        p[i + 3] *= amount
      }
    }
    case 'lum': {
      const contrast = 1 + num(node, 'contrast') / 100000,
        bright = 1 + num(node, 'bright') / 100000
      return (p, i) => {
        for (let k = 0; k < 3; k++) p[i + k] = (p[i + k] * bright - 127.5) * contrast + 127.5
      }
    }
    case 'grayscl':
    case 'biLevel': {
      const threshold =
        node.localName === 'biLevel' ? Math.round(percentage(node, 'thresh', 0.5) * 255) : undefined
      return (p, i) => {
        const v = intensity(p, i)
        p[i] = p[i + 1] = p[i + 2] = threshold === undefined ? v : v >= threshold ? 255 : 0
      }
    }
  }
}

const vmlTones = new WeakMap<Element, Operation>()

// VML stores decimal values and fixed-point suffixes on a 16.16 grid.
// Black level shifts the channel on both sides of the contrast adjustment.
export function setVmlTone(image: Element) {
  function fixed(key: string, fallback: number) {
    const raw = attr(image, key)?.trim()
    if (!raw || raw.length > 32 || !/^[+-]?(?:\d+\.?\d*|\.\d+)f?$/i.test(raw)) return fallback
    const units = Math.round(parseFloat(raw) * (/f$/i.test(raw) ? 1 : 65536))
    return Math.abs(units) < 0x80000000 ? units / 65536 : fallback
  }
  const gain = fixed('gain', 1)
  const black = fixed('blacklevel', 0)
  if (gain < 0 || (gain === 1 && !black)) return
  const bias = 127.5 * (1 - gain) + 255 * black * (1 + gain)
  vmlTones.set(image, (p, i) => {
    for (let k = i; k < i + 3; k++) p[k] = Math.round(p[k] * gain + bias)
  })
}

const maxPixels = 8_000_000

export class BitmapEffects {
  private cache = new Map<
    Element,
    { source: HTMLImageElement | ImageBitmap; result: HTMLCanvasElement }
  >()
  private pixels = 0

  apply(source: HTMLImageElement | ImageBitmap, blip: Element, theme: Theme) {
    const tone = vmlTones.get(blip)
    if (!tone && !get(blip, 'clrChange') && !get(blip, 'duotone') && !get(blip, 'biLevel')) return
    const cached = this.cache.get(blip)
    if (cached?.source === source) return cached.result
    const ops = tone
      ? [tone]
      : children(blip)
          .slice(0, 32)
          .map((n) => operation(n, theme))
          .filter((op) => op !== undefined)
    if (!ops.length) return
    const canvas = document.createElement('canvas')
    const scale = Math.min(
      1,
      4096 / Math.max(source.width, source.height),
      Math.sqrt(Math.min(maxPixels, 32000000 / ops.length) / (source.width * source.height)),
    )
    canvas.width = Math.max(1, Math.floor(source.width * scale))
    canvas.height = Math.max(1, Math.floor(source.height * scale))
    const c = canvas.getContext('2d')
    if (!c) return
    c.drawImage(source, 0, 0, canvas.width, canvas.height)
    const image = c.getImageData(0, 0, canvas.width, canvas.height)
    for (const op of ops) for (let i = 0; i < image.data.length; i += 4) op(image.data, i)
    c.putImageData(image, 0, 0)
    if (cached) {
      this.pixels -= cached.result.width * cached.result.height
      this.cache.delete(blip)
    }
    this.pixels += canvas.width * canvas.height
    while (this.cache.size && (this.cache.size >= 32 || this.pixels > maxPixels)) {
      const [key, { result }] = this.cache.entries().next().value!
      this.pixels -= result.width * result.height
      this.cache.delete(key)
    }
    this.cache.set(blip, { source, result: canvas })
    return canvas
  }
}
