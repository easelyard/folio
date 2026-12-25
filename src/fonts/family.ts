import { attr, children, get, type NodeRef } from '../container/package.js'

export function scriptFor(language?: string) {
  if (/^ja(?:-|$)/i.test(language ?? '')) return 'Jpan'
  if (/^ko(?:-|$)/i.test(language ?? '')) return 'Hang'
  if (/^zh-(?:TW|HK|MO|Hant)/i.test(language ?? '')) return 'Hant'
  return 'Hans'
}

// Both hosts use the same DrawingML font scheme. The generic East Asian
// slot is often empty, with actual names recorded on script-specific entries.
export function themeFace(theme: NodeRef, major: boolean, east: boolean, script: string) {
  const group = get(theme, 'fontScheme', major ? 'majorFont' : 'minorFont')
  return (
    attr(get(group, east ? 'ea' : 'latin'), 'typeface') ||
    (east
      ? attr(
          children(group, 'font').find((f) => attr(f, 'script') === script),
          'typeface',
        )
      : undefined)
  )
}

// DrawingML theme typefaces name a slot in the major/minor collection
// (§20.1.4.1.24–25). The suffix need not match the requesting element.
export function drawingFace(theme: NodeRef, token: string, east: boolean, script: string) {
  const major = token.startsWith('+mj')
  const slot = /^\+m[jn]-(lt|ea|cs)$/.exec(token)?.[1]
  if (slot === 'cs') {
    const cs = get(theme, 'fontScheme', major ? 'majorFont' : 'minorFont', 'cs')
    const name = attr(cs, 'typeface')
    if (name) return name
  } else if (slot && (slot === 'ea') !== east) {
    const name = themeFace(theme, major, slot === 'ea', script)
    if (name) return name
  }
  // Empty slots fall back to the original script's normal theme choice.
  return themeFace(theme, major, east, script)
}

export function eastLanguage(lang?: string, alt?: string) {
  const east = /^(ja|zh|ko)(-|$)/i
  return east.test(lang ?? '') ? lang : east.test(alt ?? '') ? alt : undefined
}

export function substitute(fonts: ReadonlyMap<string, string> | undefined, name?: string) {
  return name ? fonts?.get(name.trim().toLowerCase()) : undefined
}

// Local CSS alternatives follow the requested face and its document
// alias. Keep regional glyph variants and the distinct UI face intact.
export function localCjkFallback(name?: string, first = name) {
  if (!name || name.length > 100) return ''
  const face = name.trim()
  const noto = /^Noto (Sans|Serif) (JP|KR|SC|TC|HK)$/i.exec(face)
  const alternate = noto
    ? `Noto ${noto[1]} CJK ${noto[2]}`
    : /^メイリオ[ \u3000]*UI$/i.test(face)
      ? 'Meiryo UI'
      : face === 'メイリオ'
        ? 'Meiryo'
        : undefined
  if (!alternate) return ''
  return (first === name ? '' : `"${face}", `) + (first === alternate ? '' : `"${alternate}", `)
}

// A separate key space keeps the fallback out of caller and embedded aliases.
export const bundledFamilies = new WeakMap<ReadonlyMap<string, string>, string>()

export function calibriStack(fonts: ReadonlyMap<string, string> | undefined, name = 'Calibri') {
  const bundled = fonts && /^calibri$/i.test(name.trim()) && bundledFamilies.get(fonts)
  return 'Calibri, Carlito, ' + (bundled ? '"' + bundled + '", ' : '')
}

export const bundledMath = new WeakMap<ReadonlyMap<string, string>, string>()

export function mathStack(fonts?: ReadonlyMap<string, string>, authored?: string) {
  const names = new Set<string>()
  for (const name of [authored?.trim(), 'Cambria Math', 'STIX Two Math']) {
    if (!name) continue
    const alias = substitute(fonts, name)
    if (alias) names.add(alias)
    if (/^[\p{L}\p{N} ._-]{1,100}$/u.test(name)) names.add(name)
  }
  const bundled = fonts && bundledMath.get(fonts)
  if (bundled) names.add(bundled)
  return [...names].map((name) => '"' + name + '"').join(', ') + ', "DejaVu Serif", serif'
}

export interface LineMetrics {
  ascent: number
  leading: number
}

// Key by the document's aliases and the source name, so an explicit
// caller alias cannot acquire the metrics of an unrelated private face.
export type FaceMetrics = Map<string, LineMetrics | undefined>
export const wordMetrics = new WeakMap<ReadonlyMap<string, string>, Map<string, FaceMetrics>>()

// CSS face matching chooses style before weight. A missing bold or
// italic face can use a synthesized variant of a registered face.
export function embeddedMetrics(
  fonts: ReadonlyMap<string, string> | undefined,
  name: string,
  bold: boolean,
  italic: boolean,
) {
  const faces = fonts && wordMetrics.get(fonts)?.get(name.trim().toLowerCase())
  if (!faces) return
  const regular = bold ? ['embedBold', 'embedRegular'] : ['embedRegular', 'embedBold']
  const slanted = bold ? ['embedBoldItalic', 'embedItalic'] : ['embedItalic', 'embedBoldItalic']
  const order = italic ? slanted.concat(regular) : regular.concat(slanted)
  const role = order.find((key) => faces.has(key))
  return role ? faces.get(role) : undefined
}
