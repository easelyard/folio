import type { LineMetrics } from './family.js'
import { normalizeCmap } from './cmap.js'
import { decompressMtx } from 'mtx-decompressor'

const MAX_FACE_BYTES = 8 * 1024 * 1024
export interface PreviewBudget {
  remaining: number
}

// OpenType OS/2.fsType: installable, editable or preview/print. Require
// permission at every layer. Reject restricted, bitmap-only, contradictory
// and reserved flags, and a declared subset with the no-subsetting bit.
function permitsPreview(flags: number, subset: boolean) {
  if (subset && flags & 0x100) return false
  return [0, 4, 8].includes(flags & ~0x100)
}

const sfnt = (view: DataView) => [0x00010000, 0x4f54544f].includes(view.getUint32(0))

function allowed(data: Uint8Array, subset: boolean) {
  if (data.length < 12) return false
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  if (!sfnt(view)) return false
  const count = view.getUint16(4)
  if (!count || count > 256 || 12 + count * 16 > data.length) return false
  let rights = false
  for (let i = 12; i < 12 + count * 16; i += 16) {
    const offset = view.getUint32(i + 8),
      length = view.getUint32(i + 12)
    if (offset + length > data.length) return false
    if (view.getUint32(i) !== 0x4f532f32) continue
    if (rights || length < 10 || !permitsPreview(view.getUint16(offset + 8), subset)) return false
    rights = true
  }
  return rights
}

// EOT 1.0, 2.1 and 2.2 have a common little-endian fixed header. Limit
// preview to plain SFNT or MTX single-font payloads without root binding,
// signatures, EUDC data or encryption. Never pass an EOT wrapper to the DOM.
function eot(data: Uint8Array, view: DataView, budget: PreviewBudget) {
  if (
    data.length < 96 ||
    view.getUint32(0, true) !== data.length ||
    view.getUint16(34, true) !== 0x504c
  )
    return
  const bytes = view.getUint32(4, true)
  const version = view.getUint32(8, true)
  const flags = view.getUint32(12, true)
  if (![0x10000, 0x20001, 0x20002].includes(version) || (flags & ~0x55) !== 0) return
  const subset = !!(flags & 1)
  if (!permitsPreview(view.getUint16(32, true), subset)) return
  const end = data.length - bytes
  let offset = 80
  // Family, style, version and full name are counted UTF-16 strings.
  for (let i = 0; i < 4; i++) {
    if (offset + 4 > end) return
    const length = view.getUint16(offset + 2, true)
    if (length % 2) return
    offset += 4 + length
  }
  if (version >= 0x20001) {
    if (offset + 4 > end || view.getUint16(offset + 2, true) !== 0) return
    offset += 4
  }
  if (version === 0x20002) {
    if (
      offset + 20 > end ||
      view.getUint16(offset + 10, true) !== 0 ||
      view.getUint32(offset + 12, true) !== 0 ||
      view.getUint32(offset + 16, true) !== 0
    )
      return
    offset += 20
  }
  if (offset !== end || !bytes) return
  const maxOutputBytes = Math.min(MAX_FACE_BYTES, budget.remaining)
  if (maxOutputBytes < 12) return
  // Only the payload of an already validated EOT may reach the MTX primitive.
  // Charge expansion even if the resulting SFNT fails its own permission check.
  const compressed = !!(flags & 4)
  if (!compressed && bytes > maxOutputBytes) return
  const payload = compressed
    ? decompressMtx(data.slice(offset), { maxOutputBytes })
    : data.subarray(offset)
  budget.remaining -= payload.byteLength
  if (payload.byteLength <= maxOutputBytes && allowed(payload, subset)) {
    const copy = payload.slice()
    if (compressed && subset) normalizeCmap(copy)
    return copy
  }
}

// ECMA-376 §17.8.1: the public fontKey GUID supplies the byte ordering for
// the first 32 bytes of an obfuscated Word font. Work on a private copy.
function wordFace(data: Uint8Array, key: string) {
  const guid = key.trim().replace(/^\{([^{}]+)\}$/, '$1')
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(guid) || data.length < 32) return
  const hex = guid.replaceAll('-', '')
  const face = data.slice()
  for (let i = 0; i < 16; i++) {
    const at = (15 - i) * 2
    const byte = parseInt(hex.slice(at, at + 2), 16)
    face[i] ^= byte
    face[i + 16] ^= byte
  }
  return face
}

// Only inspect a private Word SFNT after the directory and embedding
// permissions have passed allowed(). OpenType OS/2.fsSelection bit 7
// requests typographic line spacing. Fall back to horizontal header metrics.
function lineMetrics(data: Uint8Array): LineMetrics | undefined {
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength)
  let em = 0,
    typo = 0,
    horizontal = 0
  for (let i = 12; i < 12 + 16 * v.getUint16(4); i += 16) {
    const tag = v.getUint32(i),
      offset = v.getUint32(i + 8),
      length = v.getUint32(i + 12)
    if (tag === 0x68656164 && length >= 54) em = v.getUint16(offset + 18)
    if (
      tag === 0x4f532f32 &&
      length >= 96 &&
      v.getUint16(offset) >= 4 &&
      v.getUint16(offset + 62) & 128
    )
      typo = offset + 68
    if (tag === 0x68686561 && length >= 36) horizontal = offset + 4
  }
  if (em < 16 || em > 16384) return
  for (const at of [typo, horizontal]) {
    if (!at) continue
    const ascent = v.getInt16(at) / em,
      descent = -v.getInt16(at + 2) / em,
      gap = Math.max(0, v.getInt16(at + 4)) / em
    const leading = ascent + descent + gap
    if (ascent > 0 && descent >= 0 && leading >= 0.5 && leading <= 3) return { ascent, leading }
  }
}

// PowerPoint ignores GPOS-only kerning on embedded faces. Check just the
// validated SFNT directory and leave all other positioning features intact.
function gposOnly(data: Uint8Array) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const end = 12 + 16 * view.getUint16(4)
  let gpos = false
  for (let i = 12; i < end; i += 16) {
    const tag = view.getUint32(i)
    if (tag === 0x6b65726e) return false // kern
    if (tag === 0x47504f53) gpos = true // GPOS
  }
  return gpos
}

// Only construct an in-memory FontFace after the rights checks. The browser
// validates the remaining SFNT structures before registering the face.
export function previewFace(
  family: string,
  data: Uint8Array,
  descriptors: FontFaceDescriptors,
  word: boolean,
  key: string | undefined,
  subset: boolean,
  budget: PreviewBudget,
) {
  if (data.length < 12 || data.length > MAX_FACE_BYTES) return
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  let binary: Uint8Array<ArrayBuffer> | undefined
  const raw = sfnt(view)
  if (!word && !raw) binary = eot(data, view, budget)
  else {
    if (data.length > budget.remaining) return
    budget.remaining -= data.length
    if (raw) {
      if (allowed(data, subset)) binary = data.slice()
    } else if (key) {
      const decoded = wordFace(data, key)
      if (decoded && allowed(decoded, subset)) binary = decoded
    }
  }
  if (!binary) return
  if (!word && gposOnly(binary)) descriptors = { ...descriptors, featureSettings: '"kern" 0' }
  const face = new FontFace(family, binary, descriptors)
  return { face, metrics: word ? lineMetrics(binary) : undefined }
}
