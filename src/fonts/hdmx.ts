import { visitGlyphs } from './spacePairs.js'

// The first 95 slots hold U+0020 through U+007E, the last holds NBSP.
function column(code: number) {
  return code === 0xa0 ? 95 : code >= 0x20 && code <= 0x7e ? code - 0x20 : -1
}

// Keep only the extracted widths and a one-based row index. A view of the
// original hdmx table would retain the entire font for the document lifetime.
function lookup(rows: Uint8Array, widths: Uint8Array) {
  return (ppem: number, character: string) => {
    const row = rows[ppem]
    if (!row || character.length !== 1) return
    const col = column(character.charCodeAt(0))
    if (col >= 0) return widths[(row - 1) * 96 + col] || undefined
  }
}

export function deviceAdvances(hdmx: DataView, cmap?: DataView, maxp?: DataView) {
  if (!cmap || !maxp || maxp.byteLength < 6 || hdmx.byteLength < 8 || hdmx.getUint16(0)) return
  const glyphs = maxp.getUint16(4)
  const count = hdmx.getUint16(2)
  const stride = hdmx.getUint32(4)
  // Each record has two header bytes, a byte per glyph and 4-byte alignment.
  if (
    !count ||
    count > 255 ||
    stride !== ((glyphs + 5) & ~3) ||
    8 + count * stride !== hdmx.byteLength
  )
    return
  const ids = new Uint16Array(96)
  const valid = visitGlyphs(cmap, glyphs, 0xa0, (code, glyph) => {
    const col = column(code)
    if (col >= 0) ids[col] = glyph
    return true
  })
  if (!valid || !ids.some(Boolean)) return
  const rows = new Uint8Array(256)
  const widths = new Uint8Array(count * 96)
  let previous = 0
  for (let i = 0; i < count; i++) {
    const start = 8 + i * stride
    const ppem = hdmx.getUint8(start)
    const max = hdmx.getUint8(start + 1)
    if (ppem <= previous || !max) return
    previous = ppem
    rows[ppem] = i + 1
    for (let col = 0; col < ids.length; col++) {
      if (!ids[col]) continue
      const width = hdmx.getUint8(start + 2 + ids[col])
      if (width > max) return
      widths[i * 96 + col] = width
    }
  }
  return lookup(rows, widths)
}
