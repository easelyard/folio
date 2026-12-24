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
