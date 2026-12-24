// OpenType checksums sum big-endian words including zero padding. The
// head table's own directory checksum excludes checkSumAdjustment.
function checksum(view: DataView, start: number, end: number, skip = -1) {
  let sum = 0
  for (let i = start; i < end; i += 4) if (i !== skip) sum = (sum + view.getUint32(i)) >>> 0
  return sum
}

// Only called on an authorized private MTX subset copy. Validate every
// range before writing, including distinct subtables sharing the cmap.
export function normalizeCmap(copy: Uint8Array) {
  const v = new DataView(copy.buffer, copy.byteOffset, copy.byteLength)
  const u16 = (i: number) => v.getUint16(i),
    u32 = (i: number) => v.getUint32(i)
  if (v.byteLength < 12 || v.byteLength % 4 || u32(0) !== 0x10000) return
  const count = u16(4),
    directoryEnd = 12 + 16 * count
  if (!count || count > 256 || directoryEnd > v.byteLength) return
  const tables = new Map<number, number>()
  for (let i = 12; i < directoryEnd; i += 16) {
    const tag = u32(i)
    if (tag === 0x44534947 || tables.has(tag)) return // DSIG
    tables.set(tag, i)
  }
  const head = tables.get(0x68656164),
    cmap = tables.get(0x636d6170),
    maxp = tables.get(0x6d617870)
  if (!head || !cmap || !maxp || u32(maxp + 12) < 6 || u32(head + 12) < 54 || u32(cmap + 12) < 4)
    return
  let end = directoryEnd
  for (const entry of [...tables.values()].sort((a, b) => u32(a + 8) - u32(b + 8))) {
    const start = u32(entry + 8),
      length = u32(entry + 12)
    if (start % 4 || start < end || start + length > v.byteLength) return
    end = start + Math.ceil(length / 4) * 4
    for (let i = start + length; i < end; i++) if (v.getUint8(i)) return
    if (checksum(v, start, end, entry === head ? start + 8 : -1) !== u32(entry + 4)) return
  }
  const glyphs = u16(u32(maxp + 8) + 4)
  const adjustment = u32(head + 8) + 8
  if (u32(adjustment + 4) !== 0x5f0f3cf5 || checksum(v, 0, v.byteLength) !== 0xb1b0afba) return

  const start = u32(cmap + 8),
    limit = start + u32(cmap + 12)
  const records = u16(start + 2)
  end = start + 4 + 8 * records
  if (u16(start) !== 0 || records > 256 || end > limit) return
  const offsets = new Set<number>()
  let previous = -1
  for (let i = start + 4; i < end; i += 8) {
    const id = u32(i),
      at = start + u32(i + 4)
    if (id <= previous || at < end || at + 6 > limit) return
    previous = id
    // Language can be meaningful on Macintosh. A shared format 12 is
    // eligible only when every reference is a full Unicode repertoire.
    if (u16(at) === 12 && id !== 0x00000004 && id !== 0x0003000a) return
    offsets.add(at)
  }
  const changes: number[] = []
  for (const at of [...offsets].sort((a, b) => a - b)) {
    if (at < end) return
    const format = u16(at)
    if (format === 12) {
      if (at + 16 > limit || u16(at + 2) !== 0) return
      end = at + u32(at + 4)
      if (end > limit || end !== at + 16 + 12 * u32(at + 12)) return
      let last = -1
      for (let i = at + 16; i < end; i += 12) {
        const first = u32(i),
          final = u32(i + 4)
        if (
          first <= last ||
          final < first ||
          final > 0x10ffff ||
          u32(i + 8) + final - first >= glyphs
        )
          return
        last = final
      }
      if (u32(at + 8)) changes.push(at + 8)
    } else {
      // Recognize only common companion tables with 16-bit lengths.
      const length = u16(at + 2)
      end = at + length
      if (end > limit) return
      if (format === 0) {
        if (length !== 262) return
      } else if (format === 4) {
        if (length < 24 || length % 2) return
        const segments = u16(at + 6)
        if (!segments || segments % 2 || 16 + 4 * segments > length) return
      } else if (format === 6) {
        if (length < 10 || length !== 10 + 2 * u16(at + 8)) return
      } else return
    }
  }
  if (!changes.length) return
  for (const at of changes) v.setUint32(at, 0)
  v.setUint32(cmap + 4, checksum(v, start, Math.ceil(limit / 4) * 4))
  v.setUint32(adjustment, 0xb1b0afba - checksum(v, 0, v.byteLength, adjustment))
}
