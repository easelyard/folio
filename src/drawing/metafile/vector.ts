import { rgb } from '../../container/legacy.js'
import { maskSource } from '../metafile.js'
import { logicalFont } from './wmfText.js'
import { Binary } from '../../container/binary.js'
import { Surface, brush, pen, type Pair, type Frame } from './surface.js'

// MS-EMF §2.3.5 and MS-WMF §2.3.3. Keep all polygon contours in a
// single path so the selected fill rule also applies to holes.
function polygons(
  surface: Surface,
  r: Binary,
  emf: boolean,
  kind: number,
  short: boolean,
  remaining: number,
) {
  const multi = kind === 7 || kind === 8
  const closed = kind === 3 || kind === 8
  const curve = kind === 2 || kind === 5
  const continuation = kind === 5 || kind === 6
  const at = emf ? 24 : 6
  const count = multi ? (emf ? r.u32(at) : r.u16(at)) : 1
  const total = emf ? r.u32(multi ? 28 : 24) : multi ? undefined : r.u16(at)
  const word = emf ? 4 : 2
  const counts = emf ? 32 : 8
  let offset = multi ? counts + word * count : at + word
  const step = short ? 4 : 8
  if (count > 8192 || offset > r.length) throw Error('Invalid metafile contours')
  const path = new Path2D()
  let used = 0
  function point(): Pair {
    const p = offset
    offset += step
    return short ? [r.i16(p), r.i16(p + 2)] : [r.i32(p), r.i32(p + 4)]
  }
  for (let i = 0; i < count; i++) {
    const n = multi ? (emf ? r.u32(counts + i * word) : r.u16(counts + i * word)) : total!
    used += n
    if (used > remaining || offset + n * step > r.length) throw Error('Invalid metafile points')
    if (!n) continue
    path.moveTo(...(continuation ? surface.state.current : point()))
    let left = n - (continuation ? 0 : 1)
    if (curve && left % 3) throw Error('Invalid metafile curve')
    while (left > 0) {
      const a = point()
      let last = a
      if (curve) {
        const b = point()
        last = point()
        path.bezierCurveTo(...a, ...b, ...last)
      } else path.lineTo(...a)
      if (continuation) surface.state.current = last
      left -= curve ? 3 : 1
    }
    if (closed) path.closePath()
  }
  if (total !== undefined && total !== used) throw Error('Invalid metafile point count')
  if (used) surface.draw(path, closed)
  return remaining - used
}

// EMR_EXTSELECTCLIPRGN: rectangle data only, intersect or replace.
function region(surface: Surface, r: Binary) {
  const bytes = r.u32(8),
    mode = r.u32(12)
  if (mode !== 1 && mode !== 5) return
  if (mode === 5 && !bytes) return surface.clip(undefined, true)
  if (bytes < 32 || 16 + bytes > r.length || r.u32(16) !== 32 || r.u32(20) !== 1) return
  const count = r.u32(24)
  if (count > 1024 || 32 + count * 16 > bytes || r.u32(28) !== 16 * count) return
  const path = new Path2D()
  for (let i = 48; i < 48 + count * 16; i += 16) {
    const x = r.i32(i),
      y = r.i32(i + 4)
    path.rect(x, y, r.i32(i + 8) - x, r.i32(i + 12) - y)
  }
  surface.clip(path, mode === 5)
}

// MS-WMF §§2.2.1.5, 2.2.2.21. Each band has pairs of x endpoints
// between two y coordinates, with a repeated point count at the end.
function wmfRegion(r: Binary) {
  if (r.length < 28 || r.u16(8) !== 6) throw Error('Invalid WMF region')
  const path = new Path2D()
  let at = 28,
    remaining = 2048
  const count = r.u16(16)
  if (count > 1024) throw Error('Excessive WMF scans')
  for (let i = 0; i < count; i++) {
    const n = r.u16(at),
      top = r.u16(at + 2),
      bottom = r.u16(at + 4)
    at += 6
    if (n % 2 || (remaining -= n) < 0 || at + 2 * n + 2 > r.length || r.u16(at + 2 * n) !== n)
      throw Error('Invalid WMF scan')
    for (let j = 0; j < n; j += 2) {
      const left = r.u16(at),
        right = r.u16(at + 2)
      if (right > left && bottom > top) path.rect(left, top, right - left, bottom - top)
      at += 4
    }
    at += 2
  }
  return path
}

// GDI specifies endpoints by rays from the ellipse center, not angles
// on its unit circle. Equal start and end rays describe a full turn.
function arc(surface: Surface, r: Binary) {
  const x = (r.i16(20) + r.i16(16)) / 2,
    y = (r.i16(18) + r.i16(14)) / 2
  const rx = Math.abs(r.i16(16) - x),
    ry = Math.abs(r.i16(14) - y)
  if (!rx || !ry) return
  const angle = (at: number) => Math.atan2((r.i16(at) - y) / ry, (r.i16(at + 2) - x) / rx)
  const start = angle(10),
    end = angle(6)
  const path = new Path2D()
  path.ellipse(x, y, rx, ry, 0, start, start === end ? start - 2 * Math.PI : end, true)
  surface.draw(path, false)
}

function bounds(data: Binary, emf: boolean, header: number): Frame | undefined {
  if (emf) {
    const x = data.i32(8),
      y = data.i32(12)
    return [x, y, data.i32(16) - x + 1, data.i32(20) - y + 1]
  }
  if (header) {
    const x = data.i16(6),
      y = data.i16(8)
    return [x, y, data.i16(10) - x, data.i16(12) - y]
  }
  // A non-placeable WMF has no intrinsic box. Require a declared window.
  for (let i = 18, count = 0; i + 10 <= data.length && count < 1024; count++) {
    const length = data.u32(i) * 2
    if (length < 6 || i + length > data.length) break
    if (data.u16(i + 4) === 0x20c && length >= 10)
      return [0, 0, Math.abs(data.i16(i + 8)), Math.abs(data.i16(i + 6))]
    i += length
  }
}

export function vectorPreview(bytes: Uint8Array) {
  const data = new Binary(bytes)
  if (data.length < 18 || data.length > 32 * 1024 * 1024) return
  const emf = data.length >= 88 && data.u32(0) === 1 && data.u32(40) === 0x464d4520
  const header = data.u32(0) === 0x9ac6cdd7 ? 22 : 0
  if (
    !emf &&
    (data.length < header + 18 || data.u16(header + 2) !== 9 || ![1, 2].includes(data.u16(header)))
  )
    return
  const frame = bounds(data, emf, header)
  if (!frame) return
  const surface = new Surface(frame, emf)
  let points = 250000,
    pos = emf ? 0 : header + 18
  for (let count = 0; count < 50000 && pos + (emf ? 8 : 6) <= data.length; count++) {
    const type = emf ? data.u32(pos) : data.u16(pos + 4)
    const size = emf ? data.u32(pos + 4) : data.u32(pos) * 2
    if (emf && !pos && size < 88) return
    if (size < (emf ? 8 : 6) || pos + size > data.length || (emf && size % 4)) return
    const r = data.slice(pos, size)
    pos += size
    if (type === (emf ? 14 : 0)) return surface.result()
    if (emf && type === 81) {
      const ink = maskSource(data, pos, r)
      if (ink) {
        count++
        pos += ink.length
        surface.masked(r, ink)
      }
      continue
    }
    const s = surface.state
    const pair = (): Pair => (emf ? [r.i32(8), r.i32(12)] : [r.i16(8), r.i16(6)])
    const id = () => (emf ? r.u32(8) : r.u16(6))
    const is = (a: number, b: number) => type === (emf ? a : b)
    const kind = emf
      ? type >= 85 && type <= 91
        ? type - 83
        : type
      : type === 0x324
        ? 3
        : type === 0x325
          ? 4
          : type === 0x538
            ? 8
            : 0
    if (kind >= 2 && kind <= 8) points = polygons(surface, r, emf, kind, !emf || type >= 85, points)
    else if (is(10, 0x20b)) s.origin = pair()
    else if (is(9, 0x20c)) {
      const extent = pair()
      if (emf || (extent[0] && extent[1])) s.extent = extent
    } else if (!emf && (type === 0x20f || type === 0x211)) {
      const key = type === 0x20f ? 'origin' : 'viewport'
      const [x, y] = pair()
      s[key] = [s[key][0] + x, s[key][1] + y]
    } else if (is(12, 0x20d)) s.viewport = pair()
    else if (is(11, 0x20e)) s.size = pair()
    else if (is(19, 0x106)) s.rule = id() === 2 ? 'nonzero' : 'evenodd'
    else if (is(37, 0x12d)) surface.select(id())
    else if (is(40, 0x1f0)) surface.remove(id())
    else if (is(33, 0x1e)) surface.save()
    else if (is(34, 0x127)) surface.restore(emf ? r.i32(8) : r.i16(6))
    else if (is(39, 0x2fc))
      surface.create(
        emf ? brush(r.u32(12), r.u32(16)) : brush(r.u16(6), r.u32(8)),
        emf ? id() : undefined,
      )
    else if (is(38, 0x2fa))
      surface.create(
        emf ? pen(r.u32(12), r.i32(16), r.u32(24)) : pen(r.u16(6), r.i16(8), r.u32(12)),
        emf ? id() : undefined,
      )
    else if (emf && type === 95) surface.create(pen(r.u32(28), r.u32(32), r.u32(40)), id())
    else if (emf && type === 82 && r.length >= 104) surface.create(logicalFont(r, true), id())
    else if (!emf && type === 0x2fb)
      surface.create(r.length >= 24 ? logicalFont(r) : { kind: 'other' })
    else if (!emf && type === 0x6ff) {
      if ((points -= r.length / 2) < 0) throw Error('Excessive WMF regions')
      surface.create({ kind: 'region', path: wmfRegion(r) })
    } else if (!emf && type === 0x12c) surface.selectClip(id())
    else if (!emf && type === 0x817) arc(surface, r)
    else if (is(18, 0x102)) s.opaque = id() === 2
    else if (is(25, 0x201)) s.background = '#' + rgb(r.u32(emf ? 8 : 6))
    else if (is(24, 0x209)) s.textColor = '#' + rgb(r.u32(emf ? 8 : 6))
    else if (is(22, 0x12e)) s.align = id()
    else if (!emf && type === 0x108) s.extra = r.i16(6)
    else if (is(84, 0xa32) || (!emf && type === 0x521)) surface.text(r, emf || type === 0xa32)
    else if (!emf && [0xf7, 0x142, 0x1f9].includes(type)) surface.create({ kind: 'other' })
    else if (emf && type === 75) region(surface, r)
    else if (emf && type === 76 && r.length >= 100) surface.bitBlt(r)
    else if (is(27, 0x214)) s.current = pair()
    else if (is(54, 0x213)) {
      const p = new Path2D()
      p.moveTo(...s.current)
      s.current = pair()
      p.lineTo(...s.current)
      surface.draw(p, false)
    } else if (is(42, 0x418) || is(43, 0x41b) || is(30, 0x416)) {
      const [l, t, rgt, b] = emf
        ? [r.i32(8), r.i32(12), r.i32(16), r.i32(20)]
        : [r.i16(12), r.i16(10), r.i16(8), r.i16(6)]
      const p = new Path2D()
      if (is(42, 0x418))
        p.ellipse(
          (l + rgt) / 2,
          (t + b) / 2,
          Math.abs(rgt - l) / 2,
          Math.abs(b - t) / 2,
          0,
          0,
          Math.PI * 2,
        )
      else p.rect(l, t, rgt - l, b - t)
      if (is(30, 0x416)) surface.clip(p)
      else surface.draw(p, true)
    } else if (emf && (type === 35 || type === 36)) {
      const v = new DataView(r.data.buffer, r.data.byteOffset, r.length)
      const m = new DOMMatrix(Array.from({ length: 6 }, (_, i) => v.getFloat32(8 + 4 * i, true)))
      const mode = type === 35 ? 4 : r.u32(32)
      if (mode === 1) s.world = new DOMMatrix()
      if (mode === 2) s.world = m.multiply(s.world)
      if (mode === 3) s.world = s.world.multiply(m)
      if (mode === 4) s.world = m
    }
  }
}
