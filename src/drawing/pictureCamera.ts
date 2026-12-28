import { attr, yes, type NodeRef } from '../container/package.js'
import { cameraView } from './diagramCamera.js'
import { rasterSize, copyPen } from './effects.js'
import type { Context } from './style.js'

// Paint a flat picture in its local axes, including its mask and pen.
// The outer transform owns group placement, the shape's own rotation
// and any slide clip. Keep those outside the perspective divide.
export function pictureCamera(
  target: Context,
  plane: DOMMatrix,
  camera: NodeRef,
  xf: NodeRef,
  w: number,
  h: number,
  pad: number,
) {
  if (!(w > 0 && h > 0)) return
  const view = cameraView(camera)
  if (!view?.factor) return
  // The supplied plane already includes the picture flips. Apply
  // the camera between the parent transform and these local flips.
  const fx = yes(attr(xf, 'flipH')) ? -1 : 1
  const fy = yes(attr(xf, 'flipV')) ? -1 : 1
  const axes = plane
    .translate(w / 2, h / 2)
    .scale(fx * view.zoom, fy * view.zoom)
    .multiply(view.axes)
    .scale(fx, fy)
  const { a, b, c, d, e: x, f: y, m13, m23 } = axes
  const p = m13 * view.factor,
    q = m23 * view.factor
  if (!p && !q && view.zoom === 1) return
  // A point (i,j) relative to the picture center projects to
  // (a i + c j, b i + d j) / (1 - p i - q j) relative to (x,y).
  const u = w / 2 + pad,
    v = h / 2 + pad
  const det = a * d - b * c
  const near = 1 - Math.abs(p) * u - Math.abs(q) * v
  if (!(near > 0 && Math.abs(det) > 1e-8 && Number.isFinite(det))) return
  let left = target.canvas.width,
    right = 0,
    top = target.canvas.height,
    bottom = 0
  for (const i of [-u, u])
    for (const j of [-v, v]) {
      const z = 1 - p * i - q * j
      const X = x + (a * i + c * j) / z,
        Y = y + (b * i + d * j) / z
      left = Math.min(left, Math.floor(X) - 1)
      right = Math.max(right, Math.ceil(X) + 1)
      top = Math.min(top, Math.floor(Y) - 1)
      bottom = Math.max(bottom, Math.ceil(Y) + 1)
    }
  left = Math.max(0, left)
  top = Math.max(0, top)
  right = Math.min(target.canvas.width, right)
  bottom = Math.min(target.canvas.height, bottom)
  const width = right - left,
    height = bottom - top
  if (!(width > 0 && height > 0)) return null
  const [cols, rows] = rasterSize(width, height)
  // Budget one extra transparent sample along every source edge.
  const [rw, rh] = rasterSize(
    Math.ceil((2 * u * Math.hypot(a, b)) / near) + 2,
    Math.ceil((2 * v * Math.hypot(c, d)) / near) + 2,
  )
  if (!Number.isFinite(rw + rh)) return
  const tile = document.createElement('canvas')
  const sw = Math.max(1, rw - 2),
    sh = Math.max(1, rh - 2)
  tile.width = sw
  tile.height = sh
  const raster = tile.getContext('2d', { willReadFrequently: true })
  if (!raster) return
  const sx = sw / (2 * u),
    sy = sh / (2 * v)
  raster.scale(sx, sy)
  raster.translate(pad, pad)
  if (pad) copyPen(raster, target)
  return {
    ctx: raster,
    draw() {
      // Reading one transparent texel outside each side lets a single
      // bilinear kernel filter both the image and its boundary.
      const stride = 4 * (sw + 2)
      const src = raster.getImageData(-1, -1, sw + 2, sh + 2).data
      // Reuse this canvas without creating an oversized intermediate.
      tile.width = 0
      tile.height = rows
      tile.width = cols
      const image = raster.createImageData(cols, rows)
      const dst = image.data
      // Invert the two linear axes first, then undo perspective in
      // the original plane. Pixel centers are half a texel inside.
      const stepX = width / cols,
        stepY = height / rows
      const inverse = 1 / det
      const startX = left + 0.5 * stepX - x
      const du = d * stepX * inverse,
        dv = -b * stepX * inverse
      let k = 0
      for (let j = 0; j < rows; j++) {
        const dy = top + (j + 0.5) * stepY - y
        let ur = (d * startX - c * dy) * inverse,
          vr = (a * dy - b * startX) * inverse
        for (let i = 0; i < cols; i++, k += 4, ur += du, vr += dv) {
          const z = 1 + p * ur + q * vr
          if (!(z > 0)) continue
          const scale = 1 / z
          const X = (ur * scale + u) * sx - 0.5,
            Y = (vr * scale + v) * sy - 0.5
          if (X <= -1 || Y <= -1 || X >= sw || Y >= sh) continue
          const ix = Math.floor(X),
            iy = Math.floor(Y)
          const fx = X - ix,
            fy = Y - iy
          const t = (iy + 1) * stride + (ix + 1) * 4
          const m = t + stride
          // Interpolate in premultiplied color to avoid transparent fringes.
          const A = src[t + 3] * (1 - fx) * (1 - fy)
          const B = src[t + 7] * fx * (1 - fy)
          const C = src[m + 3] * (1 - fx) * fy
          const D = src[m + 7] * fx * fy
          const alpha = A + B + C + D
          if (!alpha) continue
          const weight = 1 / alpha
          dst[k] = (src[t] * A + src[t + 4] * B + src[m] * C + src[m + 4] * D) * weight
          dst[k + 1] = (src[t + 1] * A + src[t + 5] * B + src[m + 1] * C + src[m + 5] * D) * weight
          dst[k + 2] = (src[t + 2] * A + src[t + 6] * B + src[m + 2] * C + src[m + 6] * D) * weight
          dst[k + 3] = alpha
        }
      }
      raster.putImageData(image, 0, 0)
      target.save()
      target.resetTransform()
      target.drawImage(tile, left, top, width, height)
      target.restore()
    },
  }
}
