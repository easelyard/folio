import { readyFont } from '../../fonts/ready.js'
import type { Binary } from '../../container/binary.js'
import { explicitSymbol } from '../../fonts/symbols.js'
import { measureBounds, paintText } from '../../render/advances.js'
import type { Pair } from './surface.js'

// MS-WMF §2.2.1.2. Keep the logical attributes in the saved DC, never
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

export function logicalFont(r?: Binary): Font {
  const face = r ? r.compressed(24, Math.min(32, r.length - 24)).split('\0')[0] : ''
  const family = (r?.u8(23) ?? 0) & 0xf0
  const fallback =
    family === 0x30 || /Courier|Mono|Consolas/i.test(face)
      ? 'monospace'
      : family === 0x10 || /Times|Cambria|Georgia/i.test(face)
        ? 'serif'
        : 'sans-serif'
  const weight = r?.u16(14) ?? 0
  return {
    kind: 'font',
    face,
    charset: r?.u8(19) ?? 0,
    height: r?.i16(6) || -12,
    width: Math.abs(r?.i16(8) ?? 0),
    angle: (-(r?.i16(10) ?? 0) * Math.PI) / 1800,
    css:
      (r?.u8(16) ? 'italic ' : '') +
      (weight > 0 && weight <= 1000 ? weight + ' ' : '') +
      '256px ' +
      fallback,
    underline: !!r?.u8(17),
    strike: !!r?.u8(18),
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
) {
  const flags = extended ? r.u16(12) : 0
  if (flags & 0x10) return false // glyph indices require the original font
  const at = extended ? (flags & 6 ? 22 : 14) : 8
  const end = at + length + (length & 1)
  if (end + (extended ? 0 : 4) > r.length) return false
  const stride = flags & 0x2000 ? 4 : 2
  const spaced = extended && r.length > end
  const f = s.font
  const text = decode(r.data.subarray(at, at + length), f)
  const chars = Array.from(text)
  if (spaced && end + chars.length * stride !== r.length) return false
  const [x, y] =
    s.align & 1 ? s.current : [r.i16(extended ? 8 : end + 2), r.i16(extended ? 6 : end)]
  c.font = readyFont(f.css, c.canvas)
  c.textAlign = 'left'
  c.textBaseline = 'alphabetic'
  c.direction = flags & 128 || s.align & 256 ? 'rtl' : 'ltr'
  const metrics = measureBounds(c, 'Mg')
  const ascent = metrics.fontAscent || 205,
    descent = metrics.fontDescent || 51
  const sy = Math.abs(f.height) / (f.height < 0 ? 256 : ascent + descent)
  const sx = f.width ? f.width / (measureBounds(c, 'abcdefghijklmnopqrstuvwxyz').advance / 26) : sy
  const matrix = c.getTransform()
  if (!(sx > 0) || Math.max(sx * Math.abs(matrix.a), sy * Math.abs(matrix.d)) * 256 > 8192)
    return false
  if (flags & 6) {
    const left = r.i16(14),
      top = r.i16(16),
      w = r.i16(18) - left,
      h = r.i16(20) - top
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
  const advances = spaced
    ? chars.map((_, i) => r.i16(end + i * stride))
    : s.extra
      ? chars.map((ch) => measureBounds(c, ch, sx).advance + s.extra)
      : undefined
  const width = advances ? advances.reduce((a, b) => a + b, 0) : measureBounds(c, text, sx).advance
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
    let dx = 0
    for (const [i, ch] of chars.entries()) {
      paintText(c, ch, dx / sx, baseline + dy / sy, 1)
      dx += advances[i]
      if (spaced && stride === 4) dy += r.i16(end + i * stride + 2)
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
