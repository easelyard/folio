const SPACE = 0x20
const MAX_CODES = 0x10000

// Select one Unicode cmap, preferring the full repertoire to the BMP.
// Symbol and platform-specific legacy encodings do not identify U+0020.
function unicodeMap(cmap: DataView) {
  if (cmap.byteLength < 4 || cmap.getUint16(0)) return
  const end = 4 + 8 * cmap.getUint16(2)
  if (end > cmap.byteLength || end > 4 + 8 * 256) return
  let bmp: DataView | undefined
  for (let i = 4; i < end; i += 8) {
    const id = cmap.getUint32(i)
    const full = id === 0x0003000a || id === 4
    if (!full && id !== 0x00030001 && id !== 3) continue
    const at = cmap.getUint32(i + 4)
    const minimum = full ? 16 : 24
    if (at < end || at + minimum > cmap.byteLength) return
    if (cmap.getUint16(at) !== (full ? 12 : 4)) continue
    const length = full ? cmap.getUint32(at + 4) : cmap.getUint16(at + 2)
    if (length < minimum || at + length > cmap.byteLength) return
    const map = new DataView(cmap.buffer, cmap.byteOffset + at, length)
    if (full) return map
    bmp = map
  }
  return bmp
}

// A single horizontal format-0 subtable. Only retain nonzero pairs
// involving the mapped space glyph while resolving their other side.
function adjustments(kern: DataView, space: number, glyphs: number, em: number) {
  const before = new Map<number, number>()
  const after = new Map<number, number>()
  let previous = -1
  for (let i = 18; i < kern.byteLength; i += 6) {
    const left = kern.getUint16(i)
    const right = kern.getUint16(i + 2)
    const key = kern.getUint32(i)
    if (left >= glyphs || right >= glyphs || key <= previous) return
    previous = key
    const value = kern.getInt16(i + 4) / em
    if (!value || left === right) continue
    if (right === space) before.set(left, value)
    if (left === space) after.set(right, value)
  }
  if (before.size || after.size) return { before, after }
}

// Walk ascending Unicode ranges once. The first relevant scalar is the
// space itself, so no reverse cmap or reference to the font needs to survive.
export function spacePairs(kern: DataView, cmap?: DataView, maxp?: DataView, em?: number) {
  if (!cmap || !maxp || maxp.byteLength < 6 || !em || kern.byteLength < 18) return
  const glyphs = maxp.getUint16(4)
  if (
    kern.getUint32(0) !== 1 || // version 0, one subtable
    kern.getUint16(4) !== 0 ||
    kern.getUint16(6) + 4 !== kern.byteLength ||
    kern.getUint16(8) !== 1 || // format 0, horizontal only
    18 + kern.getUint16(10) * 6 !== kern.byteLength
  )
    return
  const pairs = new Map<string, number>()
  let values: ReturnType<typeof adjustments>
  const valid = visitGlyphs(cmap, glyphs, 0x10ffff, (code, glyph) => {
    if (code === SPACE) values = adjustments(kern, glyph, glyphs, em)
    if (!values) return false
    const before = values.before.get(glyph)
    const after = values.after.get(glyph)
    if (!before && !after) return true
    const char = String.fromCodePoint(code)
    if (/\s/u.test(char)) return true
    if (before) pairs.set(char + ' ', before)
    if (after) pairs.set(' ' + char, after)
    return pairs.size <= 4096
  })
  if (valid && pairs.size) return pairs
}

// Visit mapped scalars from U+0020 in order. Both callers discard any
// partial result if the cmap is malformed or the visitor stops early.
export function visitGlyphs(
  cmap: DataView,
  glyphs: number,
  limit: number,
  visit: (code: number, glyph: number) => boolean,
) {
  const map = unicodeMap(cmap)
  if (!map) return
  const full = map.getUint16(0) === 12
  const count = full ? map.getUint32(12) : map.getUint16(6) / 2
  const array = 16 + (full ? 12 : 8) * count
  if (full) {
    if (map.getUint16(2) || map.getUint32(8) || array !== map.byteLength || count > MAX_CODES)
      return
  } else if (
    !Number.isInteger(count) ||
    !count ||
    array > map.byteLength ||
    map.byteLength % 2 ||
    map.getUint16(4) ||
    map.getUint16(14 + 2 * count) ||
    map.getUint16(12 + 2 * count) !== 0xffff
  )
    return
  let previous = -1
  let remaining = MAX_CODES
  for (let i = 0; i < count; i++) {
    const at = 16 + i * 12
    const first = full ? map.getUint32(at) : map.getUint16(16 + 2 * (count + i))
    const last = full ? map.getUint32(at + 4) : map.getUint16(14 + 2 * i)
    remaining -= last - first + 1
    if (first <= previous || first > last || last > 0x10ffff || remaining < 0) return
    previous = last
    if (last < SPACE) continue
    // Format 12 uses consecutive IDs. Format 4 can instead index a glyph
    // array relative to each idRangeOffset field, then add idDelta.
    const delta = full ? map.getUint32(at + 8) - first : map.getInt16(16 + 2 * (2 * count + i))
    const field = 16 + 2 * (3 * count + i)
    const offset = full ? 0 : map.getUint16(field)
    const base = field + offset
    if (offset && (offset % 2 || base < array || base + 2 * (last - first + 1) > map.byteLength))
      return
    if (full && last + delta >= glyphs) return
    for (let code = Math.max(SPACE, first); code <= last && code <= limit; code++) {
      const index = offset ? map.getUint16(base + 2 * (code - first)) : code
      const glyph = full ? index + delta : index && (index + delta) & 0xffff
      if (glyph >= glyphs) return
      if (glyph && (code < 0xd800 || code > 0xdfff) && !visit(code, glyph)) return
    }
  }
  return true
}
