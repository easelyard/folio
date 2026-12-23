import { get, num, parse, rel, type Package } from './package'
import type { Context } from './style'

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

// Construct an inert subset. Only local fragments may supply paint servers.
function svg(data: Uint8Array) {
  const root = parse(data)
  if (root.localName !== 'svg') return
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
    for (const a of n.attributes) {
      if (a.localName === 'style') {
        for (const pair of a.value.split(';')) {
          const [key, v] = pair.split(':')
          if (v) set(key.trim(), v.trim())
        }
      } else set(a.localName, a.value)
    }
    if (depth < 64)
      for (const child of n.childNodes) {
        if (child.nodeType === 3) out.append(child.textContent ?? '')
        else if (child instanceof Element && tags.has(child.localName)) out.append(copy(child, depth + 1))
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

async function decode(data: Uint8Array, vector: boolean) {
  const type =
    data[0] === 137
      ? 'png'
      : data[0] === 255 && data[1] === 216
        ? 'jpeg'
        : data[0] === 71
          ? 'gif'
          : data[0] === 82
            ? 'webp'
            : ''
  const blob = vector ? svg(data) : type ? new Blob([data.slice()], { type: 'image/' + type }) : undefined
  if (!blob) return
  const url = URL.createObjectURL(blob)
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    if (img.naturalWidth * img.naturalHeight <= 64_000_000) return img
  } finally {
    URL.revokeObjectURL(url)
  }
}

export class Images {
  private cache = new Map<string, ReturnType<typeof decode>>()
  constructor(private pkg: Package) {}
  async draw(c: Context, fill: Element, w: number, h: number) {
    const blip = get(fill, 'blip')
    if (!blip) return
    const base = this.pkg.paths.get(fill.ownerDocument)!
    const vector = blip.getElementsByTagNameNS('*', 'svgBlip')[0]
    for (const node of [vector, blip]) {
      const id = rel(node, 'embed')
      if (!id) continue
      const path = this.pkg.link(base, undefined, id)
      const data = this.pkg.bytes(path)
      if (!data) continue
      if (!this.cache.has(path)) {
        if (this.cache.size >= 64) this.cache.delete(this.cache.keys().next().value!)
        this.cache.set(
          path,
          decode(data, /\.svg$/i.test(path) || node === vector).catch(() => undefined),
        )
      }
      const img = await this.cache.get(path)
      if (!img) continue
      const src = get(fill, 'srcRect'),
        dst = get(fill, 'stretch', 'fillRect')
      const rect = (e: Element | undefined, a: number, b: number): [number, number, number, number] => {
        const x = (a * num(e, 'l')) / 100000,
          y = (b * num(e, 't')) / 100000
        return [x, y, a - x - (a * num(e, 'r')) / 100000, b - y - (b * num(e, 'b')) / 100000]
      }
      c.save()
      c.globalAlpha *= num(get(blip, 'alphaModFix'), 'amt', 100000) / 100000
      c.drawImage(img, ...rect(src, img.naturalWidth, img.naturalHeight), ...rect(dst, w, h))
      c.restore()
      break
    }
  }
}
