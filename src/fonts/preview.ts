import type { DesignCell } from './family.js'
import { normalizeCmap } from './cmap.js'
import { deviceAdvances } from './hdmx.js'
import { classicPairs, spacePairs } from './spacePairs.js'
import { decompressMtx } from 'mtx-decompressor'

const MAX_FACE_BYTES = 8 * 1024 * 1024
// Caller-provided raw CJK faces can be considerably larger than Office subsets.
const MAX_SUPPLIED_BYTES = 32 * 1024 * 1024
export interface PreviewBudget {
  remaining: number
  classic?: boolean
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

function scriptMetrics(v: DataView, offset: number, em: number) {
  const superSize = v.getInt16(offset + 20) / em
  const superOffset = v.getInt16(offset + 24) / em
  const subSize = v.getInt16(offset + 12) / em
  const subOffset = v.getInt16(offset + 16) / em
  if (
    superSize > 0 &&
    superSize < 1 &&
    subSize > 0 &&
    subSize < 1 &&
    superOffset >= 0 &&
    superOffset <= 1 &&
    subOffset >= 0 &&
    subOffset <= 1
  )
    return { superSize, superOffset, subSize, subOffset }
}

// Only inspect a private SFNT after the directory and embedding
// permissions have passed allowed(). All table offsets are in bytes.
function lineMetrics(data: Uint8Array): DesignCell | undefined {
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength)
  let em = 0,
    typo = 0,
    os2: number | undefined,
    horizontal = 0,
    eastAsian = false
  for (let i = 12; i < 12 + 16 * v.getUint16(4); i += 16) {
    const tag = v.getUint32(i),
      offset = v.getUint32(i + 8),
      length = v.getUint32(i + 12)
    if (tag === 0x68656164 && length >= 54) em = v.getUint16(offset + 18)
    if (tag === 0x4f532f32 && length >= 78) {
      os2 = offset
      const version = v.getUint16(offset)
      if (length >= 96 && version >= 4 && v.getUint16(offset + 62) & 128) typo = offset + 68
      if (version >= 1 && length >= 86) {
        // OS/2.ulCodePageRange1 bits 17–21 cover Japanese, Chinese
        // and Korean codepages. Bit 31 identifies a symbol face.
        const pages = v.getUint32(offset + 78)
        eastAsian = !!(pages & 0x003e0000) && !(pages & 0x80000000)
      }
    }
    if (tag === 0x68686561 && length >= 36) horizontal = offset + 4
  }
  if (em < 16 || em > 16384) return
  const vdmx = deviceHeights(table(data, 0x56444d58))
  const script = os2 !== undefined ? scriptMetrics(v, os2, em) : undefined
  const average = os2 !== undefined ? v.getInt16(os2 + 2) / em : 0
  function cell(ascent: number, descent: number, gap = 0): DesignCell | undefined {
    const leading = ascent + descent + gap
    if (ascent > 0 && descent >= 0 && leading >= em / 2 && leading <= 3 * em)
      return {
        ascent: ascent / em,
        leading: leading / em,
        unitsPerEm: em,
        averageWidth: average > 0 && average <= 2 ? average : undefined,
        script,
        vdmx,
        eastAsianUnits: eastAsian ? em : undefined,
      }
  }
  const header = horizontal
    ? cell(
        v.getInt16(horizontal),
        -v.getInt16(horizontal + 2),
        Math.max(0, v.getInt16(horizontal + 4)),
      )
    : undefined
  // Keep any excess hhea pitch outside the Windows cell. Word can
  // suppress this leading, and PowerPoint uses the cell alone.
  let win = os2 !== undefined ? cell(v.getUint16(os2 + 74), v.getUint16(os2 + 76)) : undefined
  if (win && header && header.leading > win.leading)
    win = { ...win, externalLeading: header.leading - win.leading }
  // USE_TYPO_METRICS adds the line gap above the baseline for text.
  // The spreadsheet grid still uses the Windows cell when it differs.
  if (typo) {
    const text = cell(v.getInt16(typo) + v.getInt16(typo + 4), -v.getInt16(typo + 2))
    if (text) {
      if (
        win &&
        (win.ascent !== text.ascent || win.leading !== text.leading || win.externalLeading)
      )
        return { ...text, windows: win }
      return text
    }
  }
  return win ?? header
}

// Only trust a unique, sorted directory on a static face. In particular
// a duplicate kern entry cannot be treated as a missing table.
function staticDirectory(data: Uint8Array) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  let previous = -1
  for (let i = 12; i < 12 + 16 * view.getUint16(4); i += 16) {
    const tag = view.getUint32(i)
    if (tag <= previous || tag === 0x66766172) return false
    previous = tag
  }
  return true
}

// Only used after allowed() has checked all the table bounds.
function table(data: Uint8Array, tag: number) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const end = 12 + 16 * view.getUint16(4)
  for (let i = 12; i < end; i += 16) {
    if (view.getUint32(i) === tag)
      return new DataView(
        data.buffer,
        data.byteOffset + view.getUint32(i + 8),
        view.getUint32(i + 12),
      )
  }
}

// VDMX ratio offsets are relative to the table, not the font. Prefer
// square pixels to the all-zero wildcard, ignoring reserved charsets.
function deviceHeights(v: DataView | undefined) {
  if (!v || v.byteLength < 6 || v.getUint16(0) > 1) return
  const groups = v.getUint16(2)
  const ratios = v.getUint16(4)
  const offsets = 6 + ratios * 4
  const start = offsets + ratios * 2
  if (!groups || groups > ratios || ratios > 256 || start > v.byteLength) return
  let group = 0,
    priority = 0
  for (let i = 0; i < ratios; i++) {
    const p = 6 + 4 * i
    const charset = v.getUint8(p)
    const x = v.getUint8(p + 1)
    const low = v.getUint8(p + 2)
    const high = v.getUint8(p + 3)
    const square = low > 0 && low <= x && x <= high
    if (charset > 1 || (!square && (x || low || high))) continue
    const offset = v.getUint16(offsets + 2 * i)
    const rank = (square ? 3 : 1) + charset
    if (rank > priority && offset >= start && offset + 4 <= v.byteLength) {
      group = offset
      priority = rank
    }
  }
  if (!group) return
  const count = v.getUint16(group)
  const first = v.getUint8(group + 2)
  const last = v.getUint8(group + 3)
  if (!count || count > last - first + 1 || group + 4 + 6 * count > v.byteLength) return
  const heights = new Map<number, readonly [number, number]>()
  let previous = first - 1
  for (let i = group + 4; i < group + 4 + 6 * count; i += 6) {
    const em = v.getUint16(i)
    if (em <= previous || em > last) return
    previous = em
    if (em < 8) continue
    const ascent = v.getInt16(i + 2)
    const descent = -v.getInt16(i + 4)
    const pitch = ascent + descent
    if (ascent > 0 && descent > 0 && pitch >= em / 2 && pitch <= em * 3)
      heights.set(em, [ascent, descent])
  }
  if (heights.size) return heights
}

// OpenType fvar 1.0 stores weight in CSS units as signed 16.16 values.
function weightRange(data: Uint8Array) {
  const axes = table(data, 0x66766172) // fvar
  if (!axes || axes.byteLength < 16 || axes.getUint32(0) !== 0x10000) return
  const start = axes.getUint16(4)
  const end = start + axes.getUint16(8) * 20
  if (start < 16 || axes.getUint16(10) !== 20 || end > axes.byteLength) return
  for (let i = start; i < end; i += 20) {
    if (axes.getUint32(i) !== 0x77676874) continue // wght
    const min = axes.getInt32(i + 4) / 65536
    const initial = axes.getInt32(i + 8) / 65536
    const max = axes.getInt32(i + 12) / 65536
    if (min >= 1 && min < max && max <= 1000 && min <= initial && initial <= max)
      return min + ' ' + max
  }
}

// Only construct an in-memory FontFace after the rights checks. The browser
// validates the remaining SFNT structures before registering the face.
export function previewFace(
  family: string,
  data: Uint8Array,
  descriptors: FontFaceDescriptors,
  source: 'word' | 'presentation' | 'supplied',
  budget: PreviewBudget,
  key?: string,
  subset = false,
) {
  const limit = source === 'supplied' ? MAX_SUPPLIED_BYTES : MAX_FACE_BYTES
  if (data.length < 12 || data.length > limit) return
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  let binary: Uint8Array<ArrayBuffer> | undefined
  const raw = sfnt(view)
  if (source === 'presentation' && !raw) binary = eot(data, view, budget)
  else {
    if (data.length > budget.remaining) return
    budget.remaining -= data.length
    if (raw) {
      const copy = new Uint8Array(data)
      if (allowed(copy, subset)) binary = copy
    } else if (source === 'word' && key) {
      const decoded = wordFace(data, key)
      if (decoded && allowed(decoded, subset)) binary = decoded
    }
  }
  if (!binary) return
  const gpos = source !== 'word' && table(binary, 0x47504f53)
  const kern = source !== 'word' && table(binary, 0x6b65726e)
  // PowerPoint disables GPOS-only kerning only for document-embedded faces.
  if (source === 'presentation' && gpos && !kern)
    descriptors = { ...descriptors, featureSettings: '"kern" 0' }
  const range = source === 'supplied' && !descriptors.weight ? weightRange(binary) : undefined
  if (range) descriptors = { ...descriptors, weight: range }
  const face = new FontFace(family, binary, descriptors)
  let metrics = lineMetrics(binary)
  const legacy = source === 'supplied' && !gpos && kern
  const hdmx = table(binary, 0x68646d78)
  const classic =
    source === 'supplied' && budget.classic && (gpos || kern) && staticDirectory(binary)
  if (metrics && (legacy || hdmx || classic)) {
    const cmap = table(binary, 0x636d6170)
    const maxp = table(binary, 0x6d617870)
    if (classic) {
      const classicPair = classicPairs(kern || undefined, cmap, maxp, metrics.unitsPerEm)
      if (classicPair) metrics = { ...metrics, classicPair }
    }
    if (legacy) {
      const pairs = spacePairs(legacy, cmap, maxp, metrics.unitsPerEm)
      metrics = { ...metrics, legacyKern: true, spacePairs: pairs }
    }
    // A static strike cannot describe variable instances.
    if (hdmx && !table(binary, 0x66766172)) {
      const deviceAdvance = deviceAdvances(hdmx, cmap, maxp)
      if (deviceAdvance) metrics = { ...metrics, deviceAdvance }
    }
  }
  return { face, metrics, variableWeight: !!range }
}
