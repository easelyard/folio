import type { PackageLimits } from '../api.js'

const unicode = new TextDecoder('utf-16le', { ignoreBOM: true })

/** Checked little-endian view. Slices share memory and cannot read past the parent record. */
export class Binary {
  private view: DataView
  constructor(readonly data: Uint8Array) {
    this.view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  }
  get length() {
    return this.view.byteLength
  }
  u8(i: number) {
    return this.view.getUint8(i)
  }
  u16(i: number) {
    return this.view.getUint16(i, true)
  }
  i16(i: number) {
    return this.view.getInt16(i, true)
  }
  u32(i: number) {
    return this.view.getUint32(i, true)
  }
  i32(i: number) {
    return this.view.getInt32(i, true)
  }
  double(i: number) {
    return this.view.getFloat64(i, true)
  }
  slice(offset: number, size = this.length - offset) {
    if (offset < 0 || size < 0 || offset + size > this.length)
      throw Error('Truncated Office record')
    return new Binary(this.data.subarray(offset, offset + size))
  }
  utf16(offset = 0, chars = (this.length - offset) / 2) {
    return unicode.decode(this.slice(offset, chars * 2).data)
  }
  // MS-XLS and MS-PPT compressed Unicode stores the low byte, not a code page.
  compressed(offset = 0, chars = this.length - offset) {
    const bytes = this.slice(offset, chars).data
    let text = ''
    for (let i = 0; i < bytes.length; i += 8192)
      text += String.fromCharCode(...bytes.subarray(i, i + 8192))
    return text
  }
}

export const encrypted = () => Error('Encrypted Office documents are unsupported')
export const compound = (data: Uint8Array) =>
  [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1].every((v, i) => data[i] === v)

const end = 0xfffffffe,
  free = 0xffffffff

// MS-CFB §§2.2–2.6. Follow the root directory tree only: embedded objects may
// contain independent Workbook or WordDocument streams with the same names.
export function readCompound(data: Uint8Array, limits: PackageLimits) {
  const file = new Binary(data)
  const version = file.u16(26),
    shift = file.u16(30)
  if (
    file.u16(28) !== 0xfffe ||
    file.u16(32) !== 6 ||
    !((version === 3 && shift === 9) || (version === 4 && shift === 12))
  )
    throw Error('Invalid compound file header')
  const size = 1 << shift
  const sectors = Math.floor(file.length / size) - 1
  const sector = (id: number) => file.slice((id + 1) * size, size)
  const count = file.u32(44)
  if (!count || count > sectors) throw Error('Invalid allocation table size')
  const fat: Binary[] = []
  const used = new Set<number>()
  function claim(id: number) {
    if (id >= sectors || used.has(id)) throw Error('Invalid compound sector chain')
    used.add(id)
    return sector(id)
  }
  let difat = file.slice(76, 109 * 4)
  let next = file.u32(68)
  for (let i = 0; i <= file.u32(72) && fat.length < count; i++) {
    if (i) {
      difat = claim(next)
      next = difat.u32(size - 4)
      difat = difat.slice(0, size - 4)
    }
    for (let j = 0; j < difat.length && fat.length < count; j += 4) {
      const id = difat.u32(j)
      if (id !== free) fat.push(claim(id))
    }
  }
  if (fat.length !== count) throw Error('Incomplete allocation table')

  function chain(id: number, length?: number) {
    const parts: Binary[] = []
    while (id !== end && (length === undefined || parts.length * size < length)) {
      parts.push(claim(id))
      const block = fat[Math.floor((id * 4) / size)]
      if (!block) throw Error('Missing allocation table sector')
      id = block.u32((id * 4) % size)
    }
    const bytes = length ?? parts.length * size
    if (parts.length * size < bytes) throw Error('Incomplete compound stream')
    const result = new Uint8Array(bytes)
    for (const [i, part] of parts.entries())
      result.set(part.data.subarray(0, bytes - i * size), i * size)
    return new Binary(result)
  }

  const dir = chain(file.u32(48))
  if (dir.u8(66) !== 5) throw Error('Missing compound root')
  const length = (entry: Binary) => {
    const n = entry.u32(120)
    if (n > file.length || (version === 4 && entry.u32(124))) throw Error('Invalid stream size')
    return n
  }
  const miniFat = chain(file.u32(60), file.u32(64) * size)
  const mini = chain(dir.u32(116), length(dir))
  const smallUsed = new Set<number>()
  function small(id: number, bytes: number) {
    const result = new Uint8Array(bytes)
    for (let i = 0; i < bytes; i += 64) {
      if (smallUsed.has(id)) throw Error('Invalid mini sector chain')
      smallUsed.add(id)
      result.set(mini.slice(id * 64, Math.min(64, bytes - i)).data, i)
      id = miniFat.u32(id * 4)
    }
    return new Binary(result)
  }

  const seen = new Set<number>()
  const stack = [{ id: dir.u32(76), root: true }]
  const entries = new Map<string, Binary>()
  let total = 0
  while (stack.length) {
    const { id, root } = stack.pop()!
    if (id === free) continue
    if (seen.has(id)) throw Error('Cyclic compound directory')
    seen.add(id)
    if (seen.size > (limits.maxEntries ?? 10000)) throw Error('Too many compound entries')
    const entry = dir.slice(id * 128, 128)
    stack.push({ id: entry.u32(68), root }, { id: entry.u32(72), root })
    if (entry.u8(66) === 1) stack.push({ id: entry.u32(76), root: false })
    if (entry.u8(66) !== 2) continue
    const n = entry.u16(64)
    if (n < 2 || n > 64 || n % 2) throw Error('Invalid compound name')
    const name = entry.utf16(0, n / 2 - 1).toLowerCase()
    total += length(entry)
    if (total > (limits.maxUncompressedBytes ?? 256 * 1024 * 1024))
      throw Error('Compound streams too large')
    if (root) {
      if (entries.has(name)) throw Error('Duplicate root stream')
      entries.set(name, entry)
    }
  }
  if (entries.has('encryptedpackage') || entries.has('encryptioninfo')) throw encrypted()
  const opened = new Map<string, Binary>()
  return (stream: string) => {
    const key = stream.toLowerCase()
    const entry = entries.get(key)
    if (!entry) return
    if (!opened.has(key)) {
      const bytes = length(entry),
        first = entry.u32(116)
      opened.set(key, bytes < 4096 ? small(first, bytes) : chain(first, bytes))
    }
    return opened.get(key)
  }
}

export type Streams = ReturnType<typeof readCompound>
