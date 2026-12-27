import { LegacyParts } from '../container/legacy.js'
import { colorValue } from './colors.js'
import { tiff } from './tiff.js'
import { BitmapEffects } from './bitmap.js'
import { vectorPreview } from './metafile/vector.js'
import { metafilePreview } from './metafile.js'
import { tilePattern } from './tiles.js'
import { get, num, parse, rel, px, type Parts } from '../container/package.js'
import type { Context, Theme } from './style.js'

const tags = new Set(
  'svg g defs marker symbol use title desc path rect ellipse circle polygon polyline line text tspan clipPath linearGradient radialGradient stop mask pattern'.split(
    ' ',
  ),
)
const attributes = new Set(
  (
    'id viewBox preserveAspectRatio x y x1 x2 y1 y2 width height r rx ry cx cy fx fy d points transform ' +
    'fill stroke opacity fill-rule fill-opacity stroke-opacity stroke-width stroke-linecap stroke-linejoin stroke-dasharray stroke-dashoffset ' +
    'marker-start marker-mid marker-end markerWidth markerHeight markerUnits refX refY orient overflow ' +
    'clip-path clip-rule mask font-family font-size font-style font-weight text-anchor dominant-baseline offset stop-color stop-opacity gradientUnits gradientTransform spreadMethod patternUnits patternTransform'
  ).split(' '),
)

// Expand simple class rules into presentation attributes. Bound both
// the sheet and its expansion across many elements with the same class.
function svgClasses(root: Element) {
  const paint =
    /^(?:fill(?:-opacity|-rule)?|stroke(?:-opacity|-width|-linecap|-linejoin|-dasharray|-dashoffset)?|opacity|stop-color|stop-opacity)$/
  const valueSyntax = /^[\w #.,%+-]+$|^(?:rgba?|hsla?)\([\d.e %,+-]+\)$|^url\(/i
  const classes = new Map<string, { key: string; value: string; order: number }[]>()
  let budget = 65536,
    order = 0
  for (const style of root.getElementsByTagNameNS(root.namespaceURI, 'style')) {
    const type = style.getAttribute('type')?.trim().toLowerCase()
    if (style.childElementCount || style.hasAttribute('media') || (type && type !== 'text/css'))
      continue
    const css = style.textContent ?? ''
    if ((budget -= css.length) < 0) break
    const text = css.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, ' ')
    if (/[@\\]|\{[^{}]*\{/.test(text)) continue
    for (const block of text.split('}').slice(0, -1)) {
      const [selector, body] = block.split('{')
      if (!body) continue
      const names = selector.split(',').map((n) => n.trim())
      if (names.length > 16 || !names.every((n) => /^\.-?[a-z_][\w-]*$/i.test(n))) continue
      for (const pair of body.split(';')) {
        const i = pair.indexOf(':')
        const key = pair.slice(0, i).trim().toLowerCase(),
          value = pair.slice(i + 1).trim()
        if (i < 1 || !paint.test(key) || value.length > 128 || !valueSyntax.test(value)) continue
        const item = { key, value, order: order++ }
        for (const name of names) {
          const id = name.slice(1)
          if (!classes.has(id)) classes.set(id, [])
          classes.get(id)!.push(item)
        }
      }
    }
  }
  let remaining = 4_000_000
  return (node: Element, set: (key: string, value: string) => void) => {
    const list = node.getAttribute('class')
    if (!list || list.length > 512 || !classes.size || remaining <= 0) return
    const rules = []
    for (const name of new Set(list.split(/\s+/)))
      for (const rule of classes.get(name) ?? []) {
        if ((remaining -= rule.key.length + rule.value.length + 4) < 0) return
        rules.push(rule)
      }
    for (const { key, value } of rules.sort((a, b) => a.order - b.order)) set(key, value)
  }
}

// Construct an inert subset. Only local fragments may supply paint servers.
function svg(data: Uint8Array) {
  const root = parse(data)
  if (root.localName !== 'svg') return
  const styles = svgClasses(root)
  const doc = document.implementation.createDocument(null, '')
  function copy(n: Element, depth: number): Element {
    const out = doc.createElementNS('http://www.w3.org/2000/svg', n.localName)
    const set = (key: string, v: string) => {
      if (key === 'href' && /^#[\w.-]+$/.test(v)) out.setAttribute(key, v)
      if (!attributes.has(key) || /[\\/:;@]/.test(v)) return
      if (/url/i.test(v)) {
        const fragment = v.match(/^url\(\s*(['"]?)(#[\w.-]+)\1\s*\)$/i)
        if (!fragment) return
        v = 'url(' + fragment[2] + ')'
      }
      out.setAttribute(key, v)
    }
    for (const a of n.attributes) set(a.localName, a.value)
    styles(n, set)
    for (const pair of n.getAttribute('style')?.split(';') ?? []) {
      const i = pair.indexOf(':')
      const value = pair.slice(i + 1).trim()
      if (i > 0 && value) set(pair.slice(0, i).trim(), value)
    }
    if (depth < 64)
      for (const child of n.childNodes) {
        if (child.nodeType === 3) out.append(child.textContent ?? '')
        else if (child instanceof Element && tags.has(child.localName))
          out.append(copy(child, depth + 1))
      }
    return out
  }
  const out = copy(root, 0)
  const box = out.getAttribute('viewBox')?.split(/[ ,]+/).map(Number)
  for (const [i, key] of ['width', 'height'].entries()) {
    const v = out.getAttribute(key)
    const size = (v && !v.includes('%') ? parseFloat(v) : 0) || box?.[2 + i] || 300
    out.setAttribute(key, String(Math.min(4096, Math.max(1, size))))
  }
  return new Blob([new XMLSerializer().serializeToString(out)], { type: 'image/svg+xml' })
}

const maxPixels = 64_000_000

// Check PNG framing and dimensions without inflating any pixels. The
// browser still performs the actual decode on first use.
export function patternPng(data: Uint8Array) {
  if (data.length < 57 || data[0] !== 137) return false
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const pixels = view.getUint32(16) * view.getUint32(20)
  return (
    view.getUint32(0) === 0x89504e47 &&
    view.getUint32(4) === 0x0d0a1a0a &&
    view.getUint32(8) === 13 &&
    view.getUint32(12) === 0x49484452 &&
    pixels > 0 &&
    pixels <= maxPixels &&
    view.getUint32(data.length - 8) === 0x49454e44
  )
}

// Fully opaque pictures cast the complete frame when a stretch leaves
// margins. Keep the bitmap mask for transparent and unknown formats.
function opaque(data: Uint8Array) {
  if (data[0] === 255 && data[1] === 216) return true
  if (!patternPng(data) || (data[25] & 4) !== 0) return false
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  // PNG transparency keys precede the first image data chunk.
  for (let i = 33, n = 0; i + 12 <= data.length && n < 256; n++) {
    const type = view.getUint32(i + 4)
    if (type === 0x74524e53) return false // tRNS
    if (type === 0x49444154) return true // IDAT
    i += view.getUint32(i) + 12
  }
  return false
}

async function decode(data: Uint8Array, vector: boolean, pattern = false) {
  if (!vector && (data[0] === 73 || data[0] === 77)) return tiff(data, maxPixels)
  const type =
    data[0] === 66 && data[1] === 77
      ? 'bmp'
      : data[0] === 137
        ? 'png'
        : data[0] === 255 && data[1] === 216
          ? 'jpeg'
          : data[0] === 71
            ? 'gif'
            : data[0] === 82
              ? 'webp'
              : ''
  const blob = vector
    ? svg(data)
    : type
      ? new Blob([data.slice()], { type: 'image/' + type })
      : undefined
  if (!blob) return
  // A corrupt IDAT can satisfy Image.decode() with no usable pixels.
  // Pattern dimensions have already been checked before creating the BLIP.
  if (pattern && typeof createImageBitmap === 'function') return createImageBitmap(blob)
  const url = URL.createObjectURL(blob)
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    if (img.naturalWidth * img.naturalHeight <= maxPixels) return img
  } finally {
    URL.revokeObjectURL(url)
  }
}

async function packageImage(data: Uint8Array, path: string, svg: boolean) {
  if (!/\.(emf|wmf)$/i.test(path)) return decode(data, svg)
  // Preserve a usable embedded bitmap even when other records are unknown.
  const bitmap = await decode(metafilePreview(data) ?? data, false).catch(() => undefined)
  return bitmap ?? vectorPreview(data)
}

const maxImages = 64,
  maxVectors = 8
type Source = { img: HTMLImageElement | ImageBitmap; data: Uint8Array }
type RetainedImages = { sources: Map<string, Source | undefined>; pixels: number; vectors: number }

export interface PictureBullet {
  ratio: number
  paint: (c: Context, w: number, h: number) => void
}

export class Images {
  private effects = new BitmapEffects()
  private cache = new Map<string, ReturnType<typeof packageImage>>()
  private vectors = new Set<string>()
  constructor(private pkg: Parts) {}
  async draw(
    c: Context,
    fill: Element,
    w: number,
    h: number,
    theme: Theme = { root: undefined, map: undefined },
    shadowMask = false,
    onOpaque?: () => void,
  ) {
    const pattern = this.pkg instanceof LegacyParts ? { c, w, h } : undefined
    const picture = await this.prepare(fill, theme, undefined, pattern)
    picture?.paint(c, w, h, shadowMask, onOpaque)
  }

  // Text measurement needs the decoded aspect ratio and a synchronous
  // painter. Ordinary images use the same effects, filters and cropping.
  bulletLoader(theme: Theme) {
    const retained: RetainedImages = { sources: new Map(), pixels: 0, vectors: 0 }
    return (fill: Element) => this.prepare(fill, theme, retained)
  }

  private async prepare(
    fill: Element,
    theme: Theme,
    retained?: RetainedImages,
    pattern?: { c: Context; w: number; h: number },
  ) {
    const blip = fill.localName === 'imagedata' ? fill : get(fill, 'blip')
    if (!blip) return
    const base = this.pkg.paths.get(fill.ownerDocument)
    if (base === undefined) return
    let resolved: Source | undefined
    const vector = blip.getElementsByTagNameNS('*', 'svgBlip')[0]
    for (const node of [vector, blip]) {
      const id = rel(node, 'embed') ?? rel(node)
      if (!id) continue
      const path = this.pkg.link(base, undefined, id)
      const metafile = /\.(emf|wmf)$/i.test(path)
      if (retained) {
        resolved = retained.sources.get(path)
        if (resolved) break
        if (
          retained.sources.has(path) ||
          retained.sources.size >= maxImages ||
          retained.pixels >= maxPixels ||
          (metafile && retained.vectors >= maxVectors)
        )
          continue
      }
      const data = this.pkg.bytes(path)
      if (!data) continue
      const fallback = this.pkg instanceof LegacyParts && this.pkg.patternFallbacks.get(fill)
      let source = this.cache.get(path)
      if (!source) {
        const request = fallback
          ? decode(data, false, true)
          : packageImage(data, path, /\.svg$/i.test(path) || node === vector)
        source = request.catch(() => undefined)
        // A slide can reuse existing images. Keep marker-only decodes
        // under the slide's own budget, out of the document cache.
        if (!retained) {
          if (this.cache.size >= maxImages) {
            const oldest = this.cache.keys().next().value!
            this.cache.delete(oldest)
            this.vectors.delete(oldest)
          }
          if (metafile) {
            if (this.vectors.size >= maxVectors) {
              const oldest = this.vectors.values().next().value!
              this.cache.delete(oldest)
              this.vectors.delete(oldest)
            }
            this.vectors.add(path)
          }
          this.cache.set(path, source)
        }
      }
      const img = await source
      if (retained) {
        const pixels = img && img.width * img.height
        if (!img || !pixels || retained.pixels + pixels > maxPixels) {
          retained.sources.set(path, undefined)
          continue
        }
        retained.sources.set(path, { img, data })
        retained.pixels += pixels
        if (metafile) retained.vectors++
      }
      if (!img) {
        if (fallback) {
          fallback.report()
          if (fallback.foreground && pattern) {
            const { c, w, h } = pattern
            c.save()
            c.fillStyle = colorValue(fallback.foreground, theme)
            c.fillRect(0, 0, w, h)
            c.restore()
          }
        }
        continue
      }
      resolved = { img, data }
      break
    }
    if (!resolved) return
    const { img, data } = resolved
    const paint = (c: Context, w: number, h: number, shadowMask = false, onOpaque?: () => void) => {
      const src = get(fill, 'srcRect'),
        dst = get(fill, 'stretch', 'fillRect')
      const rect = (
        e: Element | undefined,
        a: number,
        b: number,
      ): [number, number, number, number] => {
        const x = (a * num(e, 'l')) / 100000,
          y = (b * num(e, 't')) / 100000
        return [x, y, a - x - (a * num(e, 'r')) / 100000, b - y - (b * num(e, 'b')) / 100000]
      }
      const processed = this.effects.apply(img, blip, theme)
      const source = processed ?? img
      c.save()
      const filters: string[] = []
      const blur = get(blip, 'blur')
      let neutral = false
      if (!processed) {
        c.globalAlpha *= num(get(blip, 'alphaModFix'), 'amt', 100000) / 100000
        const lum = get(blip, 'lum')
        if (get(blip, 'grayscl')) filters.push('grayscale(1)')
        if (lum) {
          const bright = num(lum, 'bright')
          const contrast = num(lum, 'contrast')
          // An empty or all-zero luminance adjustment preserves coverage.
          neutral = !filters.length && !blur && !bright && !contrast
          filters.push(
            'brightness(' + Math.max(0, 1 + bright / 100000) + ')',
            'contrast(' + Math.max(0, 1 + contrast / 100000) + ')',
          )
        }
      }
      if (blur) filters.push('blur(' + Math.max(0, Math.min(24, px(num(blur, 'rad')))) + 'px)')
      if (filters.length) c.filter = filters.join(' ')
      const tile = get(fill, 'tile')
      if (tile) {
        const pattern = tilePattern(c, source, data, fill, tile, w, h)
        if (pattern) {
          c.fillStyle = pattern
          c.fillRect(0, 0, w, h)
        }
      } else {
        const frame =
          shadowMask && dst?.attributes.length && !processed && c.globalAlpha === 1 && opaque(data)
        c.drawImage(
          source,
          ...rect(src, source.width, source.height),
          ...rect(frame ? undefined : dst, w, h),
        )
        if (
          onOpaque &&
          !processed &&
          (!filters.length || neutral) &&
          !dst?.attributes.length &&
          !src?.attributes.length &&
          c.globalAlpha === 1 &&
          opaque(data)
        )
          onOpaque()
      }
      c.restore()
    }
    return { ratio: img.width / img.height, paint }
  }
}

// Legacy spreadsheet pictures use the same restricted bitmap decoder without
// creating a synthetic relationship for a single, already resolved image.
export async function renderBitmap(canvas: HTMLCanvasElement, data: Uint8Array) {
  const c = canvas.getContext('2d')
  if (!c) throw Error('Canvas unavailable')
  c.reset()
  const image = await decode(data, false).catch(() => undefined)
  if (image) c.drawImage(image, 0, 0, canvas.width, canvas.height)
}
