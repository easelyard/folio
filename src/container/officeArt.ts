import { Binary } from './binary.js'
import { blip } from './legacy.js'

// MS-ODRAW OfficeArtRecordHeader and MS-PPT RecordHeader have the same framing.
export interface ArtRecord {
  type: number
  instance: number
  data: Binary
}

export function recordAt(stream: Binary, offset: number): ArtRecord | undefined {
  if (offset < 0 || offset + 8 > stream.length) return
  const size = stream.u32(offset + 4)
  if (offset + 8 + size > stream.length) return
  return {
    type: stream.u16(offset + 2),
    instance: stream.u16(offset) >>> 4,
    data: stream.slice(offset + 8, size),
  }
}

export function records(stream?: Binary) {
  const result: ArtRecord[] = []
  if (stream)
    for (let i = 0; i + 8 <= stream.length; ) {
      const item = recordAt(stream, i)
      if (!item) break
      if (result.length >= 100000) throw Error('Excessive OfficeArt records')
      result.push(item)
      i += 8 + item.data.length
    }
  return result
}

export const find = (list: ArtRecord[], type: number) => list.find((r) => r.type === type)?.data

const propertyTables = new Set([0xf00b, 0xf121, 0xf122])

// MS-ODRAW boolean groups end each 64-property block. The high word selects
// exactly which flags are specified. Apply that mask between FOPT tables on
// the same shape as well as between drawing, master and shape properties.
function applyProperty(target: Map<number, number>, id: number, value: number) {
  if ((id & 63) === 63) {
    const mask = value >>> 16
    const previous = target.get(id) ?? 0
    value = ((previous & ~mask) | (value & mask) | (value & 0xffff0000)) >>> 0
  }
  target.set(id, value)
}

export function inherit(base: Map<number, number>, local: Map<number, number>) {
  const result = new Map(base)
  for (const [id, value] of local) applyProperty(result, id, value)
  return result
}

export function options(list: ArtRecord[], bindBlip?: (property: number, index: number) => number) {
  const values = new Map<number, number>()
  for (const { type, data, instance } of list) {
    if (!propertyTables.has(type)) continue
    for (let i = 0; i < instance && i * 6 + 6 <= data.length; i++) {
      const tag = data.u16(i * 6)
      if (tag & 0x8000) continue
      const id = tag & 0x3fff,
        value = data.u32(i * 6 + 2)
      applyProperty(values, id, bindBlip && tag & 0x4000 ? bindBlip(id, value) : value)
    }
  }
  return values
}

// pib is a one-based index in the drawing group's BStore. PowerPoint typically
// delays BLIPs into Pictures, whereas Excel embeds them directly in the BSE.
export function pictureStore(drawing?: Binary, pictures?: Binary) {
  const group = find(records(drawing), 0xf000)
  const store = find(records(group), 0xf001)
  const entries = records(store)
  const cache = new Map<number, Uint8Array | undefined>()
  // MS-ODRAW §2.2.32. A zero cRef denotes an empty slot.
  // Lookups themselves never consume references.
  function referenceCount(index: number) {
    const slot = entries[index - 1]
    return slot?.type === 0xf007 && slot.data.length >= 36 ? slot.data.u32(24) : 0
  }
  function picture(index: number) {
    if (cache.has(index)) return cache.get(index)
    if (!referenceCount(index)) return
    const bse = entries[index - 1].data
    const at = 36 + bse.u8(33)
    if (at > bse.length) return
    const entry =
      at === bse.length && pictures ? recordAt(pictures, bse.u32(28)) : recordAt(bse, at)
    const bytes = entry && blip(entry.type, entry.instance, entry.data)
    cache.set(index, bytes)
    return bytes
  }
  return Object.assign(picture, { referenceCount })
}

// Complex FOPT values are packed after the fixed six-byte property entries.
// Some producers omit the IMsoArray header from the recorded byte count.
export function propertyArrays(group: ArtRecord[]) {
  const arrays = new Map<number, Binary>()
  for (const { type, instance, data } of group) {
    if (!propertyTables.has(type)) continue
    let offset = instance * 6
    for (let i = 0; i < instance && offset <= data.length; i++) {
      const tag = data.u16(i * 6)
      if (!(tag & 0x8000)) continue
      const id = tag & 0x3fff
      let size = data.u32(i * 6 + 2)
      if ((id === 325 || id === 326 || id === 407 || id === 0x3a0) && offset + 6 <= data.length) {
        const element = data.u16(offset + 4)
        const stride = element === 0xfff0 ? 4 : element
        if (size === data.u16(offset) * stride) size += 6
        if (offset + size <= data.length && size >= 6) arrays.set(id, data.slice(offset, size))
      }
      offset += size
    }
  }
  return arrays
}
