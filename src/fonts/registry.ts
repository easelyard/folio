import type { OpenOptions } from '../api.js'
import { attr, children, get, rel, yes, type Package } from '../container/package.js'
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

export async function prepareFonts(pkg: Package, main: string, options: OpenOptions = {}) {
  const aliases = pkg.fonts
  for (const [key, value] of Object.entries(options.fontAliases ?? {})) {
    if (typeof value === 'string' && /^[\p{L}\p{N} ._-]{1,100}$/u.test(value))
      aliases.set(key.trim().toLowerCase(), value)
  }
  if (
    options.embeddedFonts === false ||
    typeof FontFace === 'undefined' ||
    typeof document === 'undefined' ||
    !document.fonts
  )
    return
  let source
  try {
    source = fontList(pkg, main)
  } catch {
    return
  }
  if (!source?.list) return
  const { list, base, word } = source
  const loaded: FontFace[] = []
  const fonts = document.fonts
  const dispose = () => {
    for (const face of loaded) fonts.delete(face)
    loaded.length = 0
  }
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
          loaded.length >= MAX_FACES ||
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
