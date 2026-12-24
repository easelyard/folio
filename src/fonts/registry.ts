import type { OpenOptions } from '../api.js'
import { attr, children, get, rel, yes, type Package } from '../container/package.js'
import { bundledFamilies } from './family.js'
import { previewFace } from './preview.js'

const wordAttr = (node: Element, key: string) =>
  Array.from(node.attributes).find((a) => a.localName === key)?.value
const MAX_BYTES = 32 * 1024 * 1024
const MAX_FACES = 32
let serial = 0

function fontList(pkg: Package, main: string) {
  const source = pkg.xml(main)
  if (source?.localName === 'presentation')
    return { list: get(source, 'embeddedFontLst'), base: main, word: false }
  if (source?.localName !== 'document') return
  const base = pkg.link(main, 'fontTable')
  if (base) return { list: pkg.xml(base), base, word: true }
}

declare const LATIN_FALLBACK: readonly string[]

async function bundled(aliases: Map<string, string>, fonts: FontFaceSet, loaded: FontFace[]) {
  if (typeof LATIN_FALLBACK === 'undefined' || !LATIN_FALLBACK.length) return
  const family = 'FolioCarlito' + ++serial
  for (const [i, source] of LATIN_FALLBACK.entries()) {
    try {
      const bytes = Uint8Array.from(atob(source), (ch) => ch.charCodeAt(0))
      const face = new FontFace(family, bytes, {
        weight: i % 2 ? '700' : '400',
        style: i < 2 ? 'normal' : 'italic',
      })
      await face.load()
      fonts.add(face)
      loaded.push(face)
    } catch {
      // A browser without WOFF2 support can still use system fonts.
    }
  }
  if (loaded.length) bundledFamilies.set(aliases, family)
}

function cleanup(fonts: FontFaceSet, loaded: FontFace[], aliases: Map<string, string>) {
  return () => {
    for (const face of loaded) fonts.delete(face)
    loaded.length = 0
    bundledFamilies.delete(aliases)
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
  if (typeof FontFace === 'undefined' || typeof document === 'undefined' || !document.fonts) return
  const fonts = document.fonts
  const loaded: FontFace[] = []
  if (options.bundledFonts !== false) await bundled(aliases, fonts, loaded)
  const dispose = cleanup(fonts, loaded, aliases)
  const bundledCount = loaded.length
  let source
  try {
    if (pkg && main && options.embeddedFonts !== false) source = fontList(pkg, main)
  } catch {
    // Ignore a malformed optional font list.
  }
  if (!pkg || !source?.list) return bundledCount ? dispose : undefined
  const { list, base, word } = source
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
      const variants = new Set<string>()
      for (const item of children(entry)) {
        const role = item.localName
        if (
          word
            ? !/^embed(?:Regular|Bold|Italic|BoldItalic)$/.test(role)
            : !['regular', 'bold', 'italic', 'boldItalic'].includes(role)
        )
          continue
        const id = rel(item)
        if (
          !id ||
          variants.has(role) ||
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
          const face = previewFace(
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
          if (!face) continue
          await face.load()
          fonts.add(face)
          loaded.push(face)
          variants.add(role)
        } catch {
          /* A malformed optional face must not prevent other variants loading. */
        }
      }
      if (!variants.size) continue
      aliases.set(name, family)
      const alternate = get(entry, 'altName')
      const alt = alternate && wordAttr(alternate, 'val')?.trim().toLowerCase()
      if (alt && !aliases.has(alt)) aliases.set(alt, family)
    }
  } catch (error) {
    dispose()
    throw error
  }
  if (loaded.length) return dispose
}
