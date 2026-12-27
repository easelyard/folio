import type { FontIdentity } from './metrics.js'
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

// Equivalent family names only. UI, proportional and named weights
// have their own faces. Keep metric-compatible substitutes out of this set.
const ui = ['Yu Gothic UI', '游ゴシック UI'] as const
const light = ['Yu Gothic UI Semilight', '游ゴシック UI Semilight', 'YuGothicUI-Semilight'] as const
const japaneseNames = [
  ['Yu Gothic', '游ゴシック'],
  ui,
  light,
  ['Yu Gothic Light', '游ゴシック Light'],
  ['Yu Gothic Medium', '游ゴシック Medium'],
  ['Yu Gothic Bold', '游ゴシック Bold'],
  ['Yu Mincho', '游明朝'],
  ['Yu Mincho Light', '游明朝 Light'],
  ['Yu Mincho Demibold', '游明朝 Demibold'],
  ['MS Gothic', 'ＭＳ ゴシック'],
  ['MS PGothic', 'ＭＳ Ｐゴシック'],
  ['MS Mincho', 'ＭＳ 明朝'],
  ['MS PMincho', 'ＭＳ Ｐ明朝'],
  ['Meiryo', 'メイリオ'],
  ['Meiryo UI', 'メイリオ UI'],
  ['UD Digi Kyokasho N', 'UD デジタル 教科書体 N'],
  ['UD Digi Kyokasho NK', 'UD デジタル 教科書体 NK'],
  ['UD Digi Kyokasho NP', 'UD デジタル 教科書体 NP'],
] as const
// The registered HGP name contains half-width katakana. Compatibility
// folding would also accept a distinct, full-width spelling.
const hgp = ['HGPSoeiKakugothicUB', 'HGP創英角ｺﾞｼｯｸUB'] as const
const hgpNames = hgp.map((name) => name.toLowerCase())
type JapaneseNames = (typeof japaneseNames)[number] | typeof hgp
const faceKey = (name: string) => name.normalize('NFKC').replace(/\s/g, '').toLowerCase()
const japanese = new Map<string, JapaneseNames>()
for (const pair of japaneseNames) for (const name of pair) japanese.set(faceKey(name), pair)

export function japaneseFamily(name: string) {
  if (name.length > 100) return
  if (hgpNames.includes(name.trim().toLowerCase())) return hgp
  return japanese.get(faceKey(name))
}

// These are separate family identities. The UI family can also supply
// Semilight when requested by weight, after explicit names and aliases.
const semilight = {
  name: light[0],
  weight: '350',
  names: light,
  base: ui,
  stack: '"' + [...light, ...ui].join('", "') + '", ',
} as const

export function uiSemilight(name: string) {
  return japaneseFamily(name) === light ? semilight : undefined
}

// Index only known equivalents, once per document's completed registration.
// Keep the original key for both the private CSS face and its metrics.
const registeredJapanese = new WeakMap<ReadonlyMap<string, string>, Map<JapaneseNames, string>>()

function registeredKey(fonts: ReadonlyMap<string, string>, name: string) {
  const key = name.trim().toLowerCase()
  if (fonts.has(key)) return key
  const pair = japaneseFamily(name)
  if (!pair) return key
  let keys = registeredJapanese.get(fonts)
  if (!keys) {
    keys = new Map()
    for (const candidate of fonts.keys()) {
      const equivalent = japaneseFamily(candidate)
      if (equivalent && !keys.has(equivalent)) keys.set(equivalent, candidate)
    }
    registeredJapanese.set(fonts, keys)
  }
  return keys.get(pair) ?? key
}

export function substitute(fonts: ReadonlyMap<string, string> | undefined, name?: string) {
  return name && fonts?.size ? fonts.get(registeredKey(fonts, name)) : undefined
}

// Local CSS alternatives follow the requested face and its document
// alias. Keep regional glyph variants and the distinct UI face intact.
export function localCjkFallback(name?: string, first = name) {
  if (!name || name.length > 100) return ''
  const face = name.trim()
  const pair = japaneseFamily(face)
  if (pair) {
    const primary = first?.trim().toLowerCase()
    const original = face.toLowerCase()
    let prefix = primary === original ? '' : '"' + face.replace(/["\\\r\n]/g, '') + '", '
    for (const n of pair) {
      const key = n.toLowerCase()
      if (key !== primary && key !== original) prefix += '"' + n + '", '
    }
    return prefix
  }
  // The regional release and CJK collection may be installed under
  // different names. Keep the same region, serif and width class.
  const noto = /^Noto (Sans|Serif) (CJK )?(JP|KR|SC|TC|HK)$/i.exec(face)
  if (!noto) return ''
  const alternate = `Noto ${noto[1]} ${noto[2] ? '' : 'CJK '}${noto[3]}`
  return (first === name ? '' : `"${face}", `) + (first === alternate ? '' : `"${alternate}", `)
}

// A separate key space keeps the fallback out of caller and embedded aliases.
export const bundledFamilies = new WeakMap<
  ReadonlyMap<string, string>,
  { family: string; bold: boolean }
>()

export function calibriStack(fonts: ReadonlyMap<string, string> | undefined, name = 'Calibri') {
  const bundled = fonts && /^calibri$/i.test(name.trim()) && bundledFamilies.get(fonts)?.family
  return 'Calibri, Carlito, ' + (bundled ? '"' + bundled + '", ' : '')
}

// Prefer metric-compatible Latin faces before a regional glyph fallback.
// The caller has already placed any private alias and the authored name first.
export function latinFallback(
  fonts: ReadonlyMap<string, string> | undefined,
  name: string | undefined,
  generic?: 'sans' | 'serif',
) {
  const key = name?.trim().toLowerCase()
  if (key === 'times new roman') return '"Times New Roman", "Liberation Serif", '
  if (generic === 'serif') return '"Times New Roman", '
  if (key === 'arial')
    return 'Arial, "Liberation Sans", ' + (generic === 'sans' ? calibriStack(fonts, name) : '')
  if (generic === 'sans') return calibriStack(fonts, name) + 'Arial, '
  return key === 'calibri' ? calibriStack(fonts) : ''
}

// A verified local cut affects paint only. Never turn it into an
// alias, which would also change the source of the document's metrics.
export const aptosInk = new WeakMap<
  ReadonlyMap<string, string>,
  { prefix: string; cuts: Set<number> }
>()
export function aptosPrefix(
  fonts: ReadonlyMap<string, string> | undefined,
  identity: FontIdentity,
) {
  if (!fonts || identity.family !== 'Aptos' || identity.alias || identity.embedded) return ''
  const ink = aptosInk.get(fonts)
  return ink?.cuts.has(2 * Number(identity.bold) + Number(identity.italic)) ? ink.prefix : ''
}

export const bundledMath = new WeakMap<ReadonlyMap<string, string>, string>()

export function mathStack(fonts?: ReadonlyMap<string, string>, authored?: string) {
  const names = new Set<string>()
  const bundled = fonts && bundledMath.get(fonts)
  for (const name of [authored?.trim(), 'Cambria Math', 'STIX Two Math']) {
    if (!name) continue
    const alias = substitute(fonts, name)
    if (alias) names.add(alias)
    if (/^[\p{L}\p{N} ._-]{1,100}$/u.test(name)) names.add(name)
    // An explicitly requested STIX face takes priority over the default.
    if (bundled && /^STIX Two Math$/i.test(name)) names.add(bundled)
  }
  return [...names].map((name) => '"' + name + '"').join(', ') + ', "DejaVu Serif", serif'
}

export interface LineMetrics {
  ascent: number
  leading: number
}

interface FontBounds extends Readonly<LineMetrics> {
  readonly externalLeading?: number
  /** Design units per em for fixed-point Windows grid scaling. */
  readonly unitsPerEm?: number
  /** Units per em for a face that declares East Asian codepage coverage. */
  readonly eastAsianUnits?: number
  /** Square-pixel VDMX ascents and descents by pixels per em. */
  readonly vdmx?: ReadonlyMap<number, readonly [number, number]>
}

/** Vertical OS/2 script dimensions and unsigned offset magnitudes in em. */
export interface ScriptMetrics {
  readonly superSize: number
  readonly superOffset: number
  readonly subSize: number
  readonly subOffset: number
}

export interface DesignCell extends FontBounds {
  readonly script?: ScriptMetrics
  /** OS/2.xAvgCharWidth of the selected face, in em. */
  readonly averageWidth?: number
  /** Distinct Windows bounds when the text cell uses typographic metrics. */
  readonly windows?: FontBounds
  /** Bold requested from a supplied single-weight regular or italic face. */
  readonly syntheticBold?: true
  /** Supplied face with a legacy kern table and no GPOS table. */
  readonly legacyKern?: true
  /** Classic horizontal pair adjustments in em for covered ASCII. */
  readonly classicPair?: (left: number, right: number) => number
  /** Signed adjustments in em, keyed by a character and U+0020 in either order. */
  readonly spacePairs?: ReadonlyMap<string, number>
  /** Exact hdmx pixel advance for a supported character at this recorded size. */
  readonly deviceAdvance?: (ppem: number, character: string) => number | undefined
}

// Key by the document's aliases and the source name, so an explicit
// caller alias cannot acquire the metrics of an unrelated private face.
export type FaceMetrics = Map<string, DesignCell | undefined>
export const embeddedFaces = new WeakMap<ReadonlyMap<string, string>, Map<string, FaceMetrics>>()

// Publish the CSS family and its metrics together, only after a variant loads.
export function registerFamily(
  aliases: Map<string, string>,
  name: string,
  family: string,
  variants: FaceMetrics,
) {
  if (!variants.size) return
  // CSS can synthesize bold from a regular or italic face. Its original
  // device widths apply only to the real weight, even for embedded fonts.
  for (const [light, heavy] of [
    ['embedRegular', 'embedBold'],
    ['embedItalic', 'embedBoldItalic'],
  ]) {
    const bold = variants.get(heavy)
    const base = variants.has(heavy) ? bold : variants.get(light)
    if (base?.deviceAdvance && (!bold || bold.syntheticBold))
      variants.set(heavy, { ...base, deviceAdvance: undefined })
  }
  aliases.set(name, family)
  registeredJapanese.delete(aliases)
  const catalog = embeddedFaces.get(aliases) ?? new Map<string, FaceMetrics>()
  catalog.set(name, variants)
  embeddedFaces.set(aliases, catalog)
}

// Unlike a caller alias, a Word alternate is only considered if the
// requested family is unavailable. Keep that choice local to the document.
export interface WordAlternates {
  readonly declared: ReadonlySet<string>
  readonly names: ReadonlyMap<string, string>
  readonly charsets: ReadonlyMap<string, string>
  readonly roman: ReadonlySet<string>
}
export const wordAlternates = new WeakMap<ReadonlyMap<string, string>, WordAlternates>()

// CSS face matching chooses style before weight. A missing bold or
// italic face can use a synthesized variant of a registered face.
const faceOrder = [
  ['embedRegular', 'embedBold', 'embedItalic', 'embedBoldItalic'],
  ['embedBold', 'embedRegular', 'embedBoldItalic', 'embedItalic'],
  ['embedItalic', 'embedBoldItalic', 'embedRegular', 'embedBold'],
  ['embedBoldItalic', 'embedItalic', 'embedBold', 'embedRegular'],
] as const

export function embeddedMetrics(
  fonts: ReadonlyMap<string, string> | undefined,
  name: string,
  bold: boolean,
  italic: boolean,
) {
  const faces = fonts && embeddedFaces.get(fonts)?.get(registeredKey(fonts, name))
  if (!faces) return
  const order = faceOrder[Number(italic) * 2 + Number(bold)]
  for (const role of order) if (faces.has(role)) return faces.get(role)
}
