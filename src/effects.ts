import { attr, get, num, px, type NodeRef } from './package'
import { clamp, type Context } from './style'

// Project the shape's local plane. Keep the camera model affine and cap depth
// and blur work independently of the backing-store size.
export function project(c: Context, pr: NodeRef) {
  const camera = get(pr, 'scene3d', 'camera')
  if (!camera || attr(camera, 'prst') === 'orthographicFront') return
  const preset = attr(camera, 'prst') ?? ''
  const rotation = get(camera, 'rot')
  const yaw = num(rotation, 'lon') / 60000 || (/Left/i.test(preset) ? -25 : /Right/i.test(preset) ? 25 : 0)
  const pitch =
    num(rotation, 'lat') / 60000 || (/Top|Above/i.test(preset) ? 25 : /Bottom|Below/i.test(preset) ? -25 : 0)
  const a = (yaw * Math.PI) / 180,
    b = (pitch * Math.PI) / 180
  c.rotate((-num(rotation, 'rev') * Math.PI) / 10800000)
  c.transform(Math.cos(a), Math.sin(a) * Math.sin(b), 0, Math.cos(b), 0, 0)
}

export function relief(c: Context, pr: NodeRef, path: Path2D, front: boolean) {
  const shape = get(pr, 'sp3d')
  if (!shape) return
  const bevel = get(shape, 'bevelT')
  c.save()
  if (front && bevel) {
    const width = Math.min(16, px(num(bevel, 'w', 76200)))
    c.clip(path)
    c.lineWidth = 2 * width
    for (const sign of [1, -1]) {
      c.save()
      c.translate(sign * width * 0.5, sign * width * 0.5)
      c.strokeStyle = sign > 0 ? 'rgba(0,0,0,.25)' : 'rgba(255,255,255,.5)'
      c.stroke(path)
      c.restore()
    }
  } else if (!front) {
    const depth = Math.min(48, px(num(shape, 'extrusionH')))
    c.fillStyle = '#666b75'
    for (let i = Math.ceil(depth); i > 0; i -= 2) {
      c.save()
      c.translate(i * 0.55, i * 0.8)
      c.fill(path)
      c.restore()
    }
  }
  c.restore()
}

export async function reflect(
  c: Context,
  effect: Element,
  w: number,
  h: number,
  paint: (ctx: Context) => void | Promise<void>,
) {
  if (!(w > 0 && h > 0)) return
  const ratio = Math.min(2, 1536 / Math.max(w, h))
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(w * ratio)
  canvas.height = Math.ceil(h * ratio)
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.scale(ratio, ratio)
  await paint(ctx)
  const mask = ctx.createLinearGradient(0, h, 0, 0)
  mask.addColorStop(
    clamp(num(effect, 'stPos') / 100000),
    'rgba(0,0,0,' + clamp(num(effect, 'stA', 50000) / 100000) + ')',
  )
  mask.addColorStop(
    clamp(num(effect, 'endPos', 100000) / 100000),
    'rgba(0,0,0,' + clamp(num(effect, 'endA') / 100000) + ')',
  )
  ctx.globalCompositeOperation = 'destination-in'
  ctx.fillStyle = mask
  ctx.fillRect(0, 0, w, h)
  c.save()
  c.translate(0, h + px(num(effect, 'dist')))
  c.scale(1, -Math.min(2, Math.abs(num(effect, 'sy', -100000) / 100000)))
  c.filter = 'blur(' + Math.min(16, px(num(effect, 'blurRad'))) + 'px)'
  c.drawImage(canvas, 0, -h, w, h)
  c.restore()
}
