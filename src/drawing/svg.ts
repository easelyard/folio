import { parse } from '../container/package.js'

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
    'display writing-mode text-orientation clip-path clip-rule mask font-family font-size font-style font-weight text-anchor dominant-baseline offset stop-color stop-opacity gradientUnits gradientTransform spreadMethod patternUnits patternTransform'
  ).split(' '),
)

// Expand simple class rules into presentation attributes. Bound both
// the sheet and its expansion across many elements with the same class.
function svgClasses(root: Element) {
  const paint =
    /^(?:fill(?:-opacity|-rule)?|stroke(?:-opacity|-width|-linecap|-linejoin|-dasharray|-dashoffset)?|opacity|stop-color|stop-opacity|display|writing-mode|text-orientation)$/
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

const definitions = new Set(
  'defs marker symbol clipPath mask pattern linearGradient radialGradient'.split(' '),
)
const omittedGraphics = new Set(['image', 'foreignObject', 'textPath', 'switch', 'a'])

function zero(n: Element, key: string) {
  return parseFloat(n.getAttribute(key) ?? '') === 0
}
function hidden(n: Element) {
  return n.getAttribute('display') === 'none' || zero(n, 'opacity')
}

// An unused image in defs loses no visible ink. Follow local references
// in the sanitized tree once, including chains of nested use elements.
function incomplete(root: Element, dropped: Set<Element | string>) {
  if (!dropped.size) return false
  const byId = new Map<string, Element>()
  for (const n of root.getElementsByTagName('*')) {
    const id = n.getAttribute('id')
    if (id) byId.set(id, n)
  }
  const visible = new Set([root])
  for (const n of visible) {
    if (hidden(n)) continue
    if (dropped.has(n)) return true
    for (const child of n.children) if (!definitions.has(child.localName)) visible.add(child)
    for (const { localName, value } of n.attributes) {
      const id =
        localName === 'href' ? value.slice(1) : value.startsWith('url(#') ? value.slice(5, -1) : ''
      if (!id) continue
      if (dropped.has(id)) return true
      const target = byId.get(id)
      if (target) visible.add(target)
    }
  }
  return false
}

// Construct an inert subset. Only local fragments may supply paint servers.
export function inertSvg(data: Uint8Array) {
  const root = parse(data)
  if (root.localName !== 'svg') return
  const styles = svgClasses(root)
  const dropped = new Set<Element | string>()
  const doc = document.implementation.createDocument(null, '')
  function element(n: Element, tag: string) {
    const out = doc.createElementNS('http://www.w3.org/2000/svg', tag)
    const set = (key: string, v: string) => {
      if (key === 'href' && /^#[\w.-]+$/.test(v)) out.setAttribute(key, v)
      if (!attributes.has(key) || /[\\/:;@]/.test(v)) return
      if (key === 'display') {
        v = v.trim().toLowerCase()
        if (!/^(?:inline|block|none)$/.test(v)) return
      }
      if (key === 'writing-mode') {
        v = v.trim().toLowerCase()
        if (!/^(?:horizontal-tb|vertical-rl|vertical-lr|lr|lr-tb|rl|rl-tb|tb|tb-rl)$/.test(v))
          return
      }
      if (key === 'text-orientation' && !/^(?:upright|mixed|sideways)$/i.test(v)) return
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
      if (i > 0 && value) set(pair.slice(0, i).trim().toLowerCase(), value)
    }
    return out
  }

  function omitted(n: Element) {
    if (!omittedGraphics.has(n.localName)) return false
    // Use the same cascade on an inert placeholder. The original
    // element and its resource reference never enter the output.
    const style = element(n, 'g')
    if (hidden(style)) return false
    return (
      n.localName !== 'image' ||
      (!zero(style, 'width') &&
        !zero(style, 'height') &&
        Array.from(n.attributes).some((a) => a.localName === 'href' && a.value))
    )
  }

  function copy(n: Element, depth: number, legacy = false): Element {
    const out = element(n, n.localName)
    // Legacy vertical text in Office uses a different baseline and
    // glyph orientation. Keep a vertical approximation for SVG-only files.
    const mode = out.getAttribute('writing-mode')
    if (mode) {
      legacy = mode === 'tb-rl' || mode === 'tb'
      if (legacy) out.setAttribute('writing-mode', 'vertical-rl')
    }
    const legacyText = legacy && (n.localName === 'text' || n.localName === 'tspan')
    if (legacyText && !out.hasAttribute('dominant-baseline'))
      out.setAttribute('dominant-baseline', 'alphabetic')
    if (out.getAttribute('text-orientation')?.toLowerCase() === 'upright')
      out.setAttribute('glyph-orientation-vertical', '0')
    if (depth >= 64) {
      if (n.childNodes.length) dropped.add(out)
      return out
    }
    for (const child of n.childNodes) {
      if (child.nodeType === 3 || child.nodeType === 4) {
        const text = child.textContent ?? ''
        // A horizontal tspan can override its parent's writing mode.
        if (legacyText && text.trim()) dropped.add(out)
        out.append(text)
      } else if (child instanceof Element) {
        if (tags.has(child.localName)) out.append(copy(child, depth + 1, legacy))
        else if (omitted(child)) {
          dropped.add(out)
          const id = child.getAttribute('id')
          if (id) dropped.add(id)
        }
      }
    }
    return out
  }
  const out = copy(root, 0)
  const box = out
    .getAttribute('viewBox')
    ?.trim()
    .split(/[\s,]+/, 4)
    .map(Number)
  const axes = ['width', 'height']
  const size = axes.map((key, i) => {
    const v = out.getAttribute(key)
    const value = (v && !v.includes('%') ? parseFloat(v) : 0) || box?.[2 + i] || 300
    return Number.isFinite(value) ? Math.max(1, value) : 300
  })
  const scale = Math.min(1, 4096 / Math.max(...size))
  // Resizing the viewport alone would crop graphics in user units.
  if (scale < 1 && !box) out.setAttribute('viewBox', '0 0 ' + size.join(' '))
  for (const [i, key] of axes.entries()) out.setAttribute(key, String(Math.max(1, size[i] * scale)))
  const blob = new Blob([new XMLSerializer().serializeToString(out)], { type: 'image/svg+xml' })
  return { blob, partial: incomplete(out, dropped) }
}
