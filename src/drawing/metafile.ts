import { Binary } from '../container/binary.js'

// Extract only bitmap payloads from MS-EMF and MS-WMF. No GDI commands,
// escapes or application-defined comments are executed.
export function metafilePreview(bytes: Uint8Array) {
  const data = new Binary(bytes)
  if (data.length < 18) return
  const emf = data.length >= 44 && data.u32(0) === 1 && data.u32(40) === 0x464d4520
  const header = data.u32(0) === 0x9ac6cdd7 ? 22 : 0
  if (!emf && (data.length < header + 18 || data.u16(header + 2) !== 9)) return
  let best: { area: number; info: Binary; pixels: Binary; compressed: boolean } | undefined
  function bitmap(record: Binary, start: number, offset?: number, length?: number) {
    if (start < 0 || start + 40 > record.length) return
    const info = record.slice(start)
    const size = info.u32(0)
    if (![40, 52, 56, 108, 124].includes(size)) return
    const area = info.i32(4) * Math.abs(info.i32(8))
    if (area <= 0 || area > 32000000 || area <= (best?.area ?? 0)) return
    const bits = info.u16(14),
      compression = info.u32(16)
    const colors = info.u32(32) || (bits <= 8 ? 1 << bits : 0)
    const count = size + colors * 4 + (size === 40 && compression === 3 ? 12 : 0)
    const at = offset ?? start + count
    const len = length ?? record.length - at
    if (count > info.length || len <= 0 || at + len > record.length) return
    best = {
      area,
      info: info.slice(0, count),
      pixels: record.slice(at, len),
      compressed: compression === 4 || compression === 5,
    }
  }
  let pos = emf ? 0 : header + 18
  for (let count = 0; count < 100000 && pos + (emf ? 8 : 6) <= data.length; count++) {
    const type = emf ? data.u32(pos) : data.u16(pos + 4)
    const length = emf ? data.u32(pos + 4) : data.u32(pos) * 2
    if (length < (emf ? 8 : 6) || pos + length > data.length) break
    const record = data.slice(pos, length)
    if (emf) {
      const paired = type === 81 && maskSource(data, pos + length, record)
      if (paired) {
        pos += length + paired.length
        count++
        continue
      }
      // A source-independent BITBLT never supplies the preview image,
      // even if the producer stored otherwise valid bitmap bytes.
      if (type === 76 && length >= 100 && solidBlt(record.u32(40)) !== undefined) {
        pos += length
        continue
      }
      const base = type === 80 || type === 81 ? 48 : [76, 77, 114, 116].includes(type) ? 84 : 0
      if (base && length >= base + 16)
        bitmap(record, record.u32(base), record.u32(base + 8), record.u32(base + 12))
    } else {
      if (type === 0xf43) bitmap(record, 28)
      if (type === 0xb41) bitmap(record, 26)
      if (type === 0x940) bitmap(record, 22)
      if (type === 0xd33) bitmap(record, 24)
    }
    pos += length
  }
  if (!best) return
  const { info, pixels, compressed } = best
  if (compressed) return pixels.data
  const result = new Uint8Array(14 + info.length + pixels.length)
  const file = new DataView(result.buffer)
  file.setUint16(0, 0x4d42, true)
  file.setUint32(2, result.length, true)
  file.setUint32(10, 14 + info.length, true)
  result.set(info.data, 14)
  result.set(pixels.data, 14 + info.length)
  return result
}

// A null fill is a recognized no-op. Other ROPs may depend on a source.
export function solidBlt(rop: number, pattern?: string) {
  if (rop === 0xf00021) return pattern ?? null // PATCOPY
  if (rop === 0xaa0029) return null // DSTCOPY
  if (rop === 0xff0062) return '#ffffff' // WHITENESS
  if (rop === 0x42) return '#000000' // BLACKNESS
}

// A mask and the corresponding color image are not standalone previews.
// MS-EMF EMR_STRETCHDIBITS uses MS-WMF ternary raster operations.
export function maskSource(data: Binary, at: number, mask: Binary) {
  if (mask.length < 80 || mask.u32(68) !== 0xee0086 || at + 80 > data.length || data.u32(at) !== 81)
    return
  const length = data.u32(at + 4)
  if (length < 80 || length % 4 || at + length > data.length || data.u32(at + 68) !== 0x8800c6)
    return
  const ink = data.slice(at, length)
  if ([24, 28, 32, 36, 40, 44, 72, 76].every((offset) => mask.i32(offset) === ink.i32(offset)))
    return ink
}

function indexed(r: Binary, bits: 1 | 8, width: number, height: number) {
  const at = r.u32(48),
    size = r.u32(52),
    start = r.u32(56),
    bytes = r.u32(60)
  if (r.u32(64) !== 0 || at < 80 || size < 40 || at + size > start || start + bytes > r.length)
    return
  const info = r.slice(at, size)
  if (
    info.u32(0) !== 40 ||
    info.i32(4) !== width ||
    Math.abs(info.i32(8)) !== height ||
    info.u16(12) !== 1 ||
    info.u16(14) !== bits ||
    info.u32(16) !== 0
  )
    return
  const colors = info.u32(32) || 1 << bits
  const stride = Math.ceil((width * bits) / 32) * 4
  if (colors > 1 << bits || 40 + colors * 4 > size || stride * height > bytes) return
  const table = Array.from({ length: colors }, (_, i) => info.u32(40 + 4 * i) & 0xffffff)
  return {
    table,
    bytes: r.slice(start, bytes),
    row: (y: number) => (info.i32(8) > 0 ? height - 1 - y : y) * stride,
  }
}

// Accept consecutive records with identical geometry and a complete source
// image. (D OR black) AND white preserves D. (D OR white) AND S copies S.
export function maskedDib(mask: Binary, ink: Binary) {
  const width = ink.i32(40),
    height = ink.i32(44)
  if (ink.i32(32) || ink.i32(36) || width <= 0 || height <= 0 || width > 8192 || height > 8192)
    return
  const a = indexed(mask, 1, width, height),
    b = indexed(ink, 8, width, height)
  if (!a || !b) return
  const image = new ImageData(width, height)
  for (let y = 0, pos = 0; y < height; y++) {
    const m = a.row(y),
      p = b.row(y)
    for (let x = 0; x < width; x++, pos += 4) {
      const color = b.table[b.bytes.u8(p + x)]
      if (color === undefined) return
      const opacity = a.table[(a.bytes.u8(m + (x >> 3)) >> (7 - (x & 7))) & 1]
      if (opacity === 0 && color === 0xffffff) continue
      if (opacity !== 0xffffff) return
      image.data[pos] = color >> 16
      image.data[pos + 1] = (color >> 8) & 255
      image.data[pos + 2] = color & 255
      image.data[pos + 3] = 255
    }
  }
  return image
}
