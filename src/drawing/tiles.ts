import { attr, num, px } from '../container/package.js'
import type { Context } from './style.js'

// Only absolute units determine physical size. JFIF unit 0 and PNG
// pHYs unit 0 encode pixel aspect ratios, not a resolution.
function resolution(data: Uint8Array, dpi: number) {
  // a14:useLocalDpi controls compression, not the tile transform.
  if (Number.isInteger(dpi) && dpi > 0 && dpi <= 0xffffffff) return [dpi, dpi]
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  if (
    data.length >= 20 &&
    view.getUint32(0) === 0xffd8ffe0 &&
    view.getUint16(4) >= 16 &&
    4 + view.getUint16(4) <= data.length &&
    view.getUint32(6) === 0x4a464946 &&
    data[10] === 0
  ) {
    const unit = data[13] === 1 ? 1 : data[13] === 2 ? 2.54 : 0
    const x = view.getUint16(14),
      y = view.getUint16(16)
    if (unit && x && y) return [unit * x, unit * y]
  }
  if (data.length >= 8 && view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a) {
    for (let i = 8, n = 0; i + 12 <= data.length && n < 256; n++) {
      const length = view.getUint32(i),
        type = view.getUint32(i + 4)
      if (length > data.length - i - 12 || type === 0x49444154 || type === 0x49454e44) break
      if (type === 0x70485973) {
        if (length !== 9 || data[i + 16] !== 1) break
        const x = view.getUint32(i + 8),
          y = view.getUint32(i + 12)
        if (x && y) return [x * 0.0254, y * 0.0254]
        break
      }
      i += length + 12
    }
  }
  return [96, 96]
}

type Source = HTMLImageElement | ImageBitmap | HTMLCanvasElement

export function mirrored(source: Source, flip: string | undefined) {
  const cols = flip === 'x' || flip === 'xy' ? 2 : 1,
    rows = flip === 'y' || flip === 'xy' ? 2 : 1
  if (cols * rows === 1) return source
  const { width: w, height: h } = source
  if (w * cols > 16384 || h * rows > 16384 || w * h * cols * rows > 16_000_000) return source
  const canvas = document.createElement('canvas')
  canvas.width = w * cols
  canvas.height = h * rows
  const ctx = canvas.getContext('2d')
  if (!ctx) return source
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      ctx.setTransform(x ? -1 : 1, 0, 0, y ? -1 : 1, 2 * x * w, 2 * y * h)
      ctx.drawImage(source, 0, 0)
    }
  return canvas
}

export function tilePattern(
  c: Context,
  source: Source,
  data: Uint8Array,
  fill: Element,
  tile: Element,
  w: number,
  h: number,
) {
  const [dx, dy] = resolution(data, num(fill, 'dpi'))
  const sx = ((num(tile, 'sx', 100000) / 100000) * 96) / dx,
    sy = ((num(tile, 'sy', 100000) / 100000) * 96) / dy
  if (![sx, sy].every((v) => Math.abs(v) >= 1e-6 && Math.abs(v) <= 1e6)) return
  const align = attr(tile, 'algn') ?? 'tl'
  const left = align.endsWith('l') ? 0 : align !== 'ctr' && align.endsWith('r') ? 1 : 0.5
  const top = align.startsWith('t') ? 0 : align.startsWith('b') ? 1 : 0.5
  const x = (w - source.width * sx) * left + px(num(tile, 'tx'))
  const y = (h - source.height * sy) * top + px(num(tile, 'ty'))
  if (!Number.isFinite(x + y)) return
  const pattern = c.createPattern(mirrored(source, attr(tile, 'flip')), 'repeat')
  pattern?.setTransform(new DOMMatrix().translate(x, y).scale(sx, sy))
  return pattern
}
