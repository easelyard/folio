import { readyFont } from '../../fonts/ready.js'
import type { Binary } from '../../container/binary.js'
import { explicitSymbol } from '../../fonts/symbols.js'
import { measureBounds, paintText } from '../../render/advances.js'
import type { Pair } from './surface.js'

// MS-WMF §2.2.1.2 and MS-EMF LogFont. Keep the logical attributes in the saved DC, never
// resolve font resources or construct CSS from a metafile string.
export interface Font {
  kind: 'font'
  height: number
  width: number
  angle: number
  charset: number
  face: string
  css: string
  underline: boolean
  strike: boolean
}

export interface TextState {
  font: Font
  textColor: string
  background: string
  opaque: boolean
  align: number
  extra: number
  current: Pair
}

export function logicalFont(r?: Binary, emf = false): Font {
  const at = emf ? 32 : 16
  const face = r
    ? (emf ? r.utf16(40, 32) : r.compressed(24, Math.min(32, r.length - 24))).split('\0')[0]
    : ''
  const family = (r?.u8(at + 7) ?? 0) & 0xf0
  const field = (i: number) => (r ? (emf ? r.i32(12 + 4 * i) : r.i16(6 + 2 * i)) : 0)
  const fallback =
    family === 0x30 || /Courier|Mono|Consolas/i.test(face)
      ? 'monospace'
      : family === 0x10 || /Times|Cambria|Georgia/i.test(face)
        ? 'serif'
        : 'sans-serif'
  const weight = field(4)
  return {
    kind: 'font',
    face,
    charset: r?.u8(at + 3) ?? 0,
    height: field(0) || -12,
    width: Math.abs(field(1)),
    angle: (-field(2) * Math.PI) / 1800,
    css:
      (r?.u8(at) ? 'italic ' : '') +
      (weight > 0 && weight <= 1000 ? weight + ' ' : '') +
      '256px ' +
      fallback,
    underline: !!r?.u8(at + 1),
    strike: !!r?.u8(at + 2),
  }
}

const encodings: Record<number, string> = {
  0: 'windows-1252',
  1: 'windows-1252',
  128: 'shift_jis',
  129: 'euc-kr',
  134: 'gbk',
  136: 'big5',
  161: 'windows-1253',
  162: 'windows-1254',
  163: 'windows-1258',
  177: 'windows-1255',
  178: 'windows-1256',
  186: 'windows-1257',
  204: 'windows-1251',
  222: 'windows-874',
  238: 'windows-1250',
}

function decode(bytes: Uint8Array, font: Font) {
  if (font.charset === 2) return Array.from(bytes, (b) => explicitSymbol(b, font.face)).join('')
  const encoding = encodings[font.charset]
  if (!encoding && bytes.some((b) => b >= 128)) return ''
  return new TextDecoder(encoding ?? 'ascii').decode(bytes)
}

// MS-WMF §§2.3.3.5, 2.3.3.20. Dx is an array of signed advances,
// independent of the substitute font's measured glyph widths.
export function textOut(
  c: CanvasRenderingContext2D,
  s: TextState,
  r: Binary,
  extended: boolean,
  length: number,
  emf: boolean,
) {
  // MS-EMF EmrText uses record-relative offsets. The optional rectangle
  // precedes offDx, and horizontal or paired advances count UTF-16 units.
  const flags = emf ? r.u32(52) : extended ? r.u16(12) : 0
  if (flags & 0x10) return false // glyph indices require the original font
  const noRect = emf && !!(flags & 0x100)
  const header = emf ? (noRect ? 60 : 76) : extended ? (flags & 6 ? 22 : 14) : 8
  if (r.length < header || (noRect && flags & 6)) return false
  const at = emf && length ? r.u32(48) : header
  const end = at + (emf ? length * 2 : length + (length & 1))
  if (at < header || (emf && at % 2) || end + (extended ? 0 : 4) > r.length) return false
  const step = emf ? 4 : 2
  const stride = flags & 0x2000 ? 2 * step : step
  const dx = emf ? r.u32(header - 4) : extended && r.length > end ? end : 0
  const f = s.font
  const text = emf ? r.utf16(at, length) : decode(r.data.subarray(at, at + length), f)
  const chars = Array.from(text)
  if (dx) {
    const limit = dx + (emf ? length : chars.length) * stride
    if (
      emf
        ? dx % 4 || dx < header || limit > r.length || (dx < end && limit > at)
        : limit !== r.length
    )
      return false
  }
  const read = (i: number) => (emf ? r.i32(i) : r.i16(i))
  const [x, y] =
    s.align & 1
      ? s.current
      : emf
        ? [r.i32(36), r.i32(40)]
        : [r.i16(extended ? 8 : end + 2), r.i16(extended ? 6 : end)]
  c.font = readyFont(f.css, c.canvas)
  c.textAlign = 'left'
  c.textBaseline = 'alphabetic'
  c.direction = flags & 128 || s.align & 256 ? 'rtl' : 'ltr'
  const metrics = measureBounds(c, 'Mg')
  const ascent = metrics.fontAscent || 205,
    descent = metrics.fontDescent || 51
  const sy = Math.abs(f.height) / (f.height < 0 ? 256 : ascent + descent)
  const sx = f.width ? f.width / (measureBounds(c, 'abcdefghijklmnopqrstuvwxyz').advance / 26) : sy
  const matrix = c.getTransform().rotate((f.angle * 180) / Math.PI)
  if (
    !(sx > 0) ||
    Math.max(sx * Math.hypot(matrix.a, matrix.b), sy * Math.hypot(matrix.c, matrix.d)) * 256 > 8192
  )
    return false
  if (flags & 6) {
    const rect = emf ? 56 : 14,
      left = read(rect),
      top = read(rect + step),
      w = read(rect + 2 * step) - left,
      h = read(rect + 3 * step) - top
    if (flags & 2) {
      c.fillStyle = s.background
      c.fillRect(left, top, w, h)
    }
    if (flags & 4) {
      c.beginPath()
      c.rect(left, top, w, h)
      c.clip()
    }
  }
  if (!text) return !!(flags & 2)
  let pos = dx
  const advances =
    dx || s.extra
      ? chars.map((ch): Pair => {
          if (!dx) return [measureBounds(c, ch, sx).advance + s.extra, 0]
          let x = 0,
            y = 0
          for (let i = 0; i < (emf ? ch.length : 1); i++, pos += stride) {
            x += read(pos)
            if (stride > step) y += read(pos + step)
          }
          return [x, y]
        })
      : undefined
  const width = advances
    ? advances.reduce((sum, p) => sum + p[0], 0)
    : measureBounds(c, text, sx).advance
  const left = (s.align & 6) === 6 ? -width / 2 : s.align & 2 ? -width : 0
  const baseline = (s.align & 24) === 24 ? 0 : s.align & 8 ? -descent : ascent
  c.translate(x, y)
  c.rotate(f.angle)
  c.translate(left, 0)
  c.scale(sx, sy)
  if (s.opaque && !(flags & 2)) {
    c.fillStyle = s.background
    c.fillRect(0, baseline - ascent, width / sx, ascent + descent)
  }
  c.fillStyle = s.textColor
  let dy = 0
  if (advances) {
    let offset = 0
    for (const [i, ch] of chars.entries()) {
      paintText(c, ch, offset / sx, baseline + dy / sy, 1)
      offset += advances[i][0]
      dy += advances[i][1]
    }
  } else paintText(c, text, 0, baseline, 1)
  if (f.underline) c.fillRect(0, baseline + 20, width / sx, 12)
  if (f.strike) c.fillRect(0, baseline - 72, width / sx, 12)
  if (s.align & 1) {
    const cos = Math.cos(f.angle),
      sin = Math.sin(f.angle)
    s.current = [x + width * cos - dy * sin, y + width * sin + dy * cos]
  }
  return true
}
