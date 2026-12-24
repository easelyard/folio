import type { OpenOptions } from './api.js'
import { attr, children, get, rel, type Package } from './package'

// OpenType OS/2.fsType. Only accept installable, editable or preview/print
// embedding. Unsupported wrappers and restricted or bitmap-only fonts are skipped.
function allowed(data: Uint8Array) {
  if (data.length < 12 || data.length > 8 * 1024 * 1024) return false
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  if (![0x10000, 0x4f54544f].includes(view.getUint32(0))) return false
  const count = view.getUint16(4)
  if (count > 256 || count * 16 + 12 > data.length) return false
  for (let i = 12; i < 12 + count * 16; i += 16) {
    if (view.getUint32(i) !== 0x4f532f32) continue
    const offset = view.getUint32(i + 8)
    if (view.getUint32(i + 12) < 10 || offset + 10 > data.length) return false
    const mask = view.getUint16(offset + 8)
    return [0, 4, 8].includes(mask & ~0x100)
  }
  return false
}

let serial = 0
export async function prepareFonts(pkg: Package, main: string, options: OpenOptions = {}) {
  const loaded: FontFace[] = []
  const aliases = pkg.fonts
  for (const [key, value] of Object.entries(options.fontAliases ?? {})) {
    if (typeof value === 'string' && /^[\p{L}\p{N} ._-]{1,100}$/u.test(value))
      aliases.set(key.toLowerCase(), value)
  }
  if (!options.embeddedFonts || typeof FontFace === 'undefined') return
  const source = pkg.xml(main)
  const word = source?.localName === 'document'
  const base = word ? pkg.link(main, 'fontTable') : main
  const list = word ? pkg.xml(base) : get(source, 'embeddedFontLst')
  let budget = 32 * 1024 * 1024
  for (const entry of children(list).slice(0, 128)) {
    const name = word
      ? Array.from(entry.attributes).find((a) => a.localName === 'name')?.value
      : attr(get(entry, 'font'), 'typeface')
    if (!name || aliases.has(name.toLowerCase())) continue
    const family = 'FolioLocal' + ++serial
    for (const variant of children(entry)) {
      const id = rel(variant)
      if (!id || loaded.length >= 32) continue
      const bytes = pkg.bytes(pkg.link(base, undefined, id))
      if (!bytes || !allowed(bytes) || bytes.length > budget) continue
      budget -= bytes.length
      try {
        const face = new FontFace(family, bytes.slice(), {
          weight: /bold/i.test(variant.localName) ? 'bold' : 'normal',
          style: /italic/i.test(variant.localName) ? 'italic' : 'normal',
        })
        await face.load()
        loaded.push(face)
        aliases.set(name.toLowerCase(), family)
      } catch {
        /* Browser font validation rejected the optional face. */
      }
    }
  }
  for (const face of loaded) document.fonts.add(face)
  if (loaded.length)
    return () => {
      for (const face of loaded) document.fonts.delete(face)
      loaded.length = 0
    }
}
