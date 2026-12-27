import { refreshFonts } from './ready.js'
import type { OpenOptions } from '../api.js'
import { attr, children, get, rel, yes, type NodeRef, type Package } from '../container/package.js'
import {
  aptosInk,
  bundledFamilies,
  bundledMath,
  embeddedFaces,
  japaneseFamily,
  registerFamily,
  substitute,
  wordAlternates,
  type FaceMetrics,
  type WordAlternates,
} from './family.js'
import { aptosRows } from './aptosAdvances.js'
import { previewFace } from './preview.js'
import { clearCells, documentCells, localAptosProbe } from './fallback.js'

const wordAttr = (node: Element, key: string) =>
  Array.from(node.attributes).find((a) => a.localName === key)?.value

export function wordMode(settings: NodeRef) {
  const setting = children(get(settings, 'compat'), 'compatSetting').find(
    (n) =>
      wordAttr(n, 'name') === 'compatibilityMode' &&
      wordAttr(n, 'uri') === 'http://schemas.microsoft.com/office/word',
  )
  if (!setting) return
  const mode = Number(wordAttr(setting, 'val'))
  return Number.isFinite(mode) ? mode : 0
}

const MAX_BYTES = 32 * 1024 * 1024
const MAX_SUPPLIED_TOTAL = 96 * 1024 * 1024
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

declare const LATIN_FALLBACK: readonly [latin: string, vietnamese: string][]
declare const MATH_FALLBACK: string

async function bundled(
  aliases: Map<string, string>,
  fonts: FontFaceSet,
  loaded: FontFace[],
  math: boolean,
) {
  async function add(family: string, source: string, i = 0, unicodeRange?: string) {
    try {
      const bytes = Uint8Array.from(atob(source), (ch) => ch.charCodeAt(0))
      const face = new FontFace(family, bytes, {
        weight: i % 2 ? '700' : '400',
        style: i < 2 ? 'normal' : 'italic',
        unicodeRange,
      })
      await face.load()
      fonts.add(face)
      loaded.push(face)
      return face
    } catch {
      // A browser without WOFF2 support can still use system fonts.
      return undefined
    }
  }
  if (typeof LATIN_FALLBACK !== 'undefined' && LATIN_FALLBACK.length) {
    const family = 'FolioCarlito' + ++serial
    // Include the marks needed for decomposed vowels. CSS gives the last
    // matching face priority, so register Latin last for shared characters.
    const extra =
      'U+0102-0103,U+0110-0111,U+0128-0129,U+0168-0169,U+01A0-01A1,U+01AF-01B0,' +
      'U+0300-0301,U+0303,U+0306,U+0309,U+031B,U+0323,U+1EA0-1EF9,U+20AB'
    let bold = false
    for (const [i, [latin, vietnamese]] of LATIN_FALLBACK.entries()) {
      const accents = await add(family, vietnamese, i, extra)
      const face = await add(family, latin, i)
      if (face && i === 1) bold = fonts.has(face)
      if (!face && accents) {
        fonts.delete(accents)
        loaded.pop()
      }
    }
    if (loaded.length) bundledFamilies.set(aliases, { family, bold })
  }
  if (math && typeof MATH_FALLBACK !== 'undefined') {
    const family = 'FolioMath' + ++serial
    if (await add(family, MATH_FALLBACK)) bundledMath.set(aliases, family)
  }
}

// Some local installations group Aptos Display under the body name.
// Only try fixed full names for positively identified Display cuts.
// Validate each cut independently before adding it to the paint stack.
async function localAptos(aliases: Map<string, string>, fonts: FontFaceSet, loaded: FontFace[]) {
  if (substitute(aliases, 'Aptos')) return
  const cells = localAptosProbe()
  if (!cells) return
  const names = ['Aptos', 'Aptos Italic', 'Aptos Bold', 'Aptos Bold Italic']
  let family = ''
  const cuts = new Set<number>()
  await Promise.all(
    names.map(async (name, cut) => {
      const bold = cut >= 2,
        italic = !!(cut % 2)
      if (!cells.missingLatin({ name: 'Aptos', family: 'Aptos', bold, italic })) return
      let face: FontFace | undefined
      try {
        family ||= 'FolioAptos' + ++serial
        face = new FontFace(family, 'local("' + name + '")', {
          weight: bold ? '700' : '400',
          style: italic ? 'italic' : 'normal',
        })
        await face.load()
        fonts.add(face)
        // Check the digit one as well, at offset 17 from the ASCII space.
        const ascii = aptosRows[cut][1]
        if (cells.matchesAdvances(family, bold, italic, { ascii, em: 2048 }, ascii[17])) {
          cuts.add(cut)
          loaded.push(face)
          return
        }
      } catch {
        // Missing or restricted local faces leave the original stack intact.
      }
      if (face) fonts.delete(face)
    }),
  )
  if (cuts.size) aptosInk.set(aliases, { prefix: '"' + family + '", ', cuts })
}

function cleanup(fonts: FontFaceSet | undefined, loaded: FontFace[], aliases: Map<string, string>) {
  return () => {
    for (const face of loaded) fonts?.delete(face)
    loaded.length = 0
    aptosInk.delete(aliases)
    bundledFamilies.delete(aliases)
    bundledMath.delete(aliases)
    wordAlternates.delete(aliases)
    embeddedFaces.delete(aliases)
    clearCells(aliases)
  }
}

async function install(
  fonts: FontFaceSet,
  loaded: FontFace[],
  variants: FaceMetrics,
  variant: string,
  preview: ReturnType<typeof previewFace>,
) {
  if (!preview) return
  const { face, metrics } = preview
  await face.load()
  fonts.add(face)
  loaded.push(face)
  variants.set(variant, metrics)
}

type SuppliedFace = NonNullable<OpenOptions['fontFaces']>[number]

async function supplied(
  aliases: Map<string, string>,
  fonts: FontFaceSet,
  loaded: FontFace[],
  entries: readonly SuppliedFace[],
  mode?: number,
) {
  const budget = { remaining: MAX_SUPPLIED_TOTAL, classic: mode === 12 || mode === 14 }
  const start = loaded.length
  // Keep higher-priority families intact. Combine only caller variants,
  // including equivalent localized names, without inspecting shadowed data.
  const groups = new Map<string, SuppliedFace[]>()
  for (let i = 0; i < entries.length && i < 128; i++) {
    const entry = entries[i]
    if (typeof entry?.family !== 'string') continue
    const name = entry.family.trim().toLowerCase()
    if (!name || name.length > 256 || /["\\\p{Cc}]/u.test(name) || substitute(aliases, name))
      continue
    const { bold = false, italic = false } = entry
    if (typeof bold !== 'boolean' || typeof italic !== 'boolean') continue
    const key = japaneseFamily(name)?.[0].toLowerCase() ?? name
    const group = groups.get(key)
    if (group) group.push(entry)
    else groups.set(key, [entry])
  }
  for (const [name, group] of groups) {
    const family = 'FolioLocal' + ++serial
    const variants: FaceMetrics = new Map()
    // Resolve explicit bold first. Only a regular face without a matching
    // bold variant may cover the entire weight axis for that style.
    group.sort((a, b) => Number(!!b.bold) - Number(!!a.bold))
    for (const entry of group) {
      if (loaded.length - start >= MAX_FACES || budget.remaining < 12) break
      const { bold, italic } = entry
      const heavy = italic ? 'embedBoldItalic' : 'embedBold'
      const variant = bold ? heavy : italic ? 'embedItalic' : 'embedRegular'
      if (variants.has(variant)) continue
      try {
        const { data } = entry
        const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : data
        if (!(bytes instanceof Uint8Array)) continue
        const weight = bold ? 'bold' : variants.has(heavy) ? 'normal' : undefined
        const preview = previewFace(
          family,
          bytes,
          { weight, style: italic ? 'italic' : 'normal' },
          'supplied',
          budget,
        )
        await install(fonts, loaded, variants, variant, preview)
        // Cache only a metrics override for CSS synthesis. No extra face.
        if (!bold && !variants.has(heavy) && preview?.metrics && !preview.variableWeight)
          variants.set(heavy, { ...preview.metrics, syntheticBold: true })
      } catch {
        // Invalid or unsupported local faces leave the normal fallback in place.
      }
    }
    registerFamily(aliases, name, family, variants)
    if (variants.size) documentCells(aliases).supplied.add(family)
  }
}

export async function prepareFonts(
  aliases: Map<string, string>,
  options: OpenOptions = {},
  pkg?: Package,
  main?: string,
) {
  refreshFonts()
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
  let source
  try {
    if (pkg && main) source = fontList(pkg, main)
  } catch {
    // Ignore a malformed optional font list.
  }
  const metadata = source?.word && source.list ? readWordFontTable(source.list) : undefined
  if (metadata?.declared.size) wordAlternates.set(aliases, metadata)
  if (!fonts) return dispose
  try {
    if (pkg && source?.list && options.embeddedFonts !== false)
      await embedded(aliases, fonts, loaded, pkg, source)
    if (options.fontFaces?.length) {
      const mode =
        pkg && main && pkg.xml(main)?.localName === 'document'
          ? wordMode(pkg.xml(pkg.link(main, 'settings')))
          : undefined
      await supplied(aliases, fonts, loaded, options.fontFaces, mode)
    }
    await localAptos(aliases, fonts, loaded)
    if (metadata?.declared.size) {
      // Register alternate names only after all primary faces are known.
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

async function embedded(
  aliases: Map<string, string>,
  fonts: FontFaceSet,
  loaded: FontFace[],
  pkg: Package,
  { list, base, word }: NonNullable<ReturnType<typeof fontList>>,
) {
  const bundledCount = loaded.length
  const output = { remaining: MAX_BYTES }
  let bytesLeft = MAX_BYTES,
    attempts = 0
  // Do not expose the supplied family name to the host font set. Variants
  // of one document share a private name, even during concurrent opens.
  for (const entry of children(list, word ? 'font' : 'embeddedFont').slice(0, 128)) {
    const name = (word ? wordAttr(entry, 'name') : attr(get(entry, 'font'), 'typeface'))
      ?.trim()
      .toLowerCase()
    if (!name || name.length > 256 || substitute(aliases, name)) continue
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
          word ? 'word' : 'presentation',
          output,
          wordAttr(item, 'fontKey'),
          yes(wordAttr(item, 'subsetted')),
        )
        await install(fonts, loaded, variants, variant, preview)
      } catch {
        /* A malformed optional face must not prevent other variants loading. */
      }
    }
    registerFamily(aliases, name, family, variants)
  }
}
