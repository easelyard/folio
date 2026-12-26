import type { OpenOptions } from '../api.js'
import { attr, children, get, rel, yes, type Package } from '../container/package.js'
import {
  bundledFamilies,
  bundledMath,
  embeddedFaces,
  wordAlternates,
  type FaceMetrics,
  type WordAlternates,
} from './family.js'
import { previewFace } from './preview.js'
import { clearCells, documentCells } from './fallback.js'

const wordAttr = (node: Element, key: string) =>
  Array.from(node.attributes).find((a) => a.localName === key)?.value
const MAX_BYTES = 32 * 1024 * 1024
const MAX_FACES = 32
let serial = 0

// Word's fallback families for explicit Shift JIS, Hangul, GB2312 and
// Big5 charset bytes. MS-OI29500 §2.1.263 ignores w:characterSet.
const charsetFaces = new Map([
  ['80', 'Yu Gothic'],
  ['81', 'Malgun Gothic'],
  ['86', 'Microsoft YaHei'],
  ['88', 'Microsoft JhengHei'],
])

// Both Word formats describe the primary face independently of any
// alternative name or character set. Even an empty declaration matters.
export class WordFontTable implements WordAlternates {
  static readonly limit = 0x7ff0 // MS-DOC §2.9.286, SttbfFfn.cData
  readonly declared = new Set<string>()
  readonly names = new Map<string, string>()
  readonly charsets = new Map<string, string>()
  readonly roman = new Set<string>()

  add(primary: string, alt: string | undefined, charset: string | undefined, roman: boolean) {
    const name = primary.trim().toLowerCase()
    if (!name || name.length > 256 || /["\\\p{Cc}]/u.test(name)) return
    this.declared.add(name)
    // MS-OI29500 §2.1.262: one family name, at most 31 characters.
    alt = alt?.trim()
    if (alt && alt.length <= 31 && !/["\\\p{Cc}]/u.test(alt) && !this.names.has(name))
      this.names.set(name, alt)
    const fallback = charset && charsetFaces.get(charset)
    if (fallback && !this.charsets.has(name)) this.charsets.set(name, fallback)
    if (roman) this.roman.add(name)
  }
}

// Word's font table still controls substitution without the Font Loading
// API. Bound it separately from the much smaller embedded font budget.
function readWordFontTable(list: Element) {
  const metadata = new WordFontTable()
  let count = 0
  for (let entry = list.firstElementChild; entry; entry = entry.nextElementSibling) {
    if (entry.localName !== 'font') continue
    if (++count > WordFontTable.limit) break
    const name = wordAttr(entry, 'name')
    if (!name) continue
    const alt = get(entry, 'altName')
    const charset = get(entry, 'charset')
    const kind = get(entry, 'family')
    metadata.add(
      name,
      alt && wordAttr(alt, 'val'),
      charset && wordAttr(charset, 'val')?.trim(),
      !!kind && wordAttr(kind, 'val') === 'roman',
    )
  }
  return metadata
}

function fontList(pkg: Package, main: string) {
  const source = pkg.xml(main)
  if (source?.localName === 'presentation') {
    // PowerPoint ignores retained font parts unless embedding is enabled.
    // saveSubsetFonts only controls how much of a face is saved.
    const enabled = attr(source, 'embedTrueTypeFonts')?.trim()
    if (enabled !== '1' && enabled !== 'true') return
    return { list: get(source, 'embeddedFontLst'), base: main, word: false }
  }
  if (source?.localName !== 'document') return
  const base = pkg.link(main, 'fontTable')
  if (base) return { list: pkg.xml(base), base, word: true }
}

declare const LATIN_FALLBACK: readonly string[]
declare const MATH_FALLBACK: string

async function bundled(
  aliases: Map<string, string>,
  fonts: FontFaceSet,
  loaded: FontFace[],
  math: boolean,
) {
  async function add(family: string, source: string, i = 0) {
    try {
      const bytes = Uint8Array.from(atob(source), (ch) => ch.charCodeAt(0))
      const face = new FontFace(family, bytes, {
        weight: i % 2 ? '700' : '400',
        style: i < 2 ? 'normal' : 'italic',
      })
      await face.load()
      fonts.add(face)
      loaded.push(face)
      return true
    } catch {
      // A browser without WOFF2 support can still use system fonts.
      return false
    }
  }
  if (typeof LATIN_FALLBACK !== 'undefined' && LATIN_FALLBACK.length) {
    const family = 'FolioCarlito' + ++serial
    for (const [i, source] of LATIN_FALLBACK.entries()) await add(family, source, i)
    if (loaded.length) bundledFamilies.set(aliases, family)
  }
  if (math && typeof MATH_FALLBACK !== 'undefined') {
    const family = 'FolioMath' + ++serial
    if (await add(family, MATH_FALLBACK)) bundledMath.set(aliases, family)
  }
}

function cleanup(fonts: FontFaceSet | undefined, loaded: FontFace[], aliases: Map<string, string>) {
  return () => {
    for (const face of loaded) fonts?.delete(face)
    loaded.length = 0
    bundledFamilies.delete(aliases)
    bundledMath.delete(aliases)
    wordAlternates.delete(aliases)
    embeddedFaces.delete(aliases)
    clearCells(aliases)
  }
}

export async function prepareFonts(
  aliases: Map<string, string>,
  options: OpenOptions = {},
  pkg?: Package,
  main?: string,
) {
  for (const [key, value] of Object.entries(options.fontAliases ?? {})) {
    if (typeof value === 'string' && /^[\p{L}\p{N} ._-]{1,100}$/u.test(value))
      aliases.set(key.trim().toLowerCase(), value)
  }
  if (options.onWarning) documentCells(aliases).listener = options.onWarning
  const set =
    typeof FontFace !== 'undefined' && typeof document !== 'undefined' ? document.fonts : undefined
  const fonts = typeof set?.add === 'function' && typeof set.delete === 'function' ? set : undefined
  const loaded: FontFace[] = []
  if (fonts && options.bundledFonts !== false) {
    // Word layout and slide measurement are synchronous. Load before either
    // starts without scanning all slides, headers and other text parts.
    const root = pkg && main ? pkg.xml(main) : undefined
    await bundled(
      aliases,
      fonts,
      loaded,
      root?.localName === 'document' || root?.localName === 'presentation',
    )
  }
  const dispose = cleanup(fonts, loaded, aliases)
  const bundledCount = loaded.length
  let source
  try {
    if (pkg && main) source = fontList(pkg, main)
  } catch {
    // Ignore a malformed optional font list.
  }
  if (!pkg || !source?.list) return dispose
  const { list, base, word } = source
  const metadata = word ? readWordFontTable(list) : undefined
  if (metadata?.declared.size) wordAlternates.set(aliases, metadata)
  if (!fonts || options.embeddedFonts === false) return dispose
  const output = { remaining: MAX_BYTES }
  let bytesLeft = MAX_BYTES,
    attempts = 0
  // Do not expose the supplied family name to the host font set. Variants
  // of one document share a private name, even during concurrent opens.
  try {
    for (const entry of children(list, word ? 'font' : 'embeddedFont').slice(0, 128)) {
      const name = (word ? wordAttr(entry, 'name') : attr(get(entry, 'font'), 'typeface'))
        ?.trim()
        .toLowerCase()
      if (!name || name.length > 256 || aliases.has(name)) continue
      const family = 'FolioLocal' + ++serial
      const variants: FaceMetrics = new Map()
      for (const item of children(entry)) {
        const role = item.localName
        if (
          word
            ? !/^embed(?:Regular|Bold|Italic|BoldItalic)$/.test(role)
            : !['regular', 'bold', 'italic', 'boldItalic'].includes(role)
        )
          continue
        const variant = word ? role : 'embed' + role[0].toUpperCase() + role.slice(1)
        const id = rel(item)
        if (
          !id ||
          variants.has(variant) ||
          loaded.length - bundledCount >= MAX_FACES ||
          bytesLeft <= 0 ||
          output.remaining < 12 ||
          ++attempts > 128
        )
          continue
        try {
          const path = pkg.link(base, undefined, id)
          if (!path) continue
          const data = pkg.bytes(path)
          if (!data || data.length > bytesLeft) continue
          bytesLeft -= data.length
          const preview = previewFace(
            family,
            data,
            {
              weight: /bold/i.test(role) ? 'bold' : 'normal',
              style: /italic/i.test(role) ? 'italic' : 'normal',
            },
            word,
            wordAttr(item, 'fontKey'),
            yes(wordAttr(item, 'subsetted')),
            output,
          )
          if (!preview) continue
          const { face, metrics } = preview
          await face.load()
          fonts.add(face)
          loaded.push(face)
          variants.set(variant, metrics)
        } catch {
          /* A malformed optional face must not prevent other variants loading. */
        }
      }
      if (!variants.size) continue
      aliases.set(name, family)
      const catalog = embeddedFaces.get(aliases) ?? new Map<string, FaceMetrics>()
      catalog.set(name, variants)
      embeddedFaces.set(aliases, catalog)
    }
    if (metadata?.declared.size) {
      // An embedded face can also be requested by its alternate name.
      // Register this fallback only after all primary faces are known.
      for (const name of embeddedFaces.get(aliases)?.keys() ?? []) {
        const alt = metadata.names.get(name)?.toLowerCase()
        if (alt && !metadata.names.has(alt)) metadata.names.set(alt, name)
      }
    }
  } catch (error) {
    dispose()
    throw error
  }
  return dispose
}
