import { attr, get, num, px, yes, type NodeRef } from '../container/package.js'
import { percentage } from './typography.js'
import { clamp, fillNode, paint, type Theme, type Context } from './style.js'

// Sweep the silhouette to its rear plane, excluding the front face so
// translucent fills are painted once. A line sweeps a quadrilateral.
export function sides(
  c: Context,
  path: Path2D,
  { x, y }: DOMPoint,
  w: number,
  h: number,
  brush: Context['fillStyle'],
) {
  if (!Number.isFinite(x + y)) return
  const steps = Math.min(48, Math.ceil(Math.hypot(x, y)))
  if (!steps) return
  const side = new Path2D()
  c.save()
  if (!w || !h) {
    side.moveTo(0, 0)
    side.lineTo(w, h)
    side.lineTo(w + x, h + y)
    side.lineTo(x, y)
    side.closePath()
  } else {
    const mask = new Path2D(path)
    mask.rect(Math.min(0, x), Math.min(0, y), w + Math.abs(x), h + Math.abs(y))
    c.clip(mask, 'evenodd')
    for (let i = 1; i <= steps; i++)
      side.addPath(path, new DOMMatrix().translate((x * i) / steps, (y * i) / steps))
  }
  c.fillStyle = brush
  c.fill(side)
  c.fillStyle = 'rgba(0,0,0,.18)'
  c.fill(side)
  c.restore()
}

const directions = ['t', 'tr', 'r', 'br', 'b', 'bl', 'l', 'tl']
const isometric = /^isometric(Left|Right|Top|Bottom)(Up|Down)$/
// Approximate preset rigs by intensity-weighted light directions.
const threePoint = [
  [-0.31, -0.77, 0.8],
  [0.14, 0.48, 0.24],
  [-0.36, 0.36, -0.6],
]
const twoPoint = [
  [-0.34, 0.45, 0.61],
  [0.07, -0.27, 0.123],
]

// Lambert diffuse light plus an independent, neutral highlight.
function illumination(
  three: boolean,
  material: string,
  x: number,
  y: number,
  z: number,
  eye?: [number, number, number],
) {
  const plastic = material === 'plastic'
  let gain = three ? 0 : 0.25,
    highlight = 0
  for (const [dx, dy, dz] of three ? threePoint : twoPoint) {
    const dot = dx * x + dy * y + dz * z
    gain += Math.max(0, dot)
    if (material === 'matte') continue
    const brightness = Math.hypot(dx, dy, dz)
    if (eye) {
      // On a flat face the reflection reverses both in-plane components.
      // Single-axis turns give a warm-matte Phong exponent near eight.
      const reflected = dz * eye[2] - dx * eye[0] - dy * eye[1]
      highlight += 0.3 * brightness * Math.max(0, reflected / brightness) ** 8
    } else {
      // Keep the front-view Blinn approximation for sampled bevels.
      const half = (dot + z * brightness) / Math.hypot(dx, dy, dz + brightness)
      highlight += (plastic ? 0.55 : 0.2) * brightness * Math.max(0, half) ** (plastic ? 50 : 28)
    }
  }

  return { gain, highlight }
}

// Light flat solids before painting the paths, preserving holes,
// stroke coverage and antialiasing without a rectangular overlay.
export function flatLight(
  scene: NodeRef,
  shape: NodeRef,
  brush: Context['fillStyle'] | undefined,
  pen?: Context['strokeStyle'],
) {
  const camera = get(scene, 'camera'),
    rig = get(scene, 'lightRig')
  const iso = isometric.exec(attr(camera, 'prst') ?? '')
  const dir = directions.indexOf(attr(rig, 'dir') ?? '')
  const material = attr(shape, 'prstMaterial') ?? 'warmMatte'
  const opaque = /^#[a-f\d]{6}(?:ff)?$/i
  if (
    !iso ||
    get(camera, 'rot') ||
    get(rig, 'rot') ||
    attr(rig, 'rig') !== 'threePt' ||
    dir < 0 ||
    shape?.childElementCount ||
    num(shape, 'extrusionH') ||
    num(shape, 'contourW') ||
    !['warmMatte', 'matte'].includes(material) ||
    typeof brush !== 'string' ||
    !opaque.test(brush) ||
    (pen !== undefined && (typeof pen !== 'string' || !opaque.test(pen)))
  )
    return
  // Every isometric axis has depth magnitude 1/sqrt(3). Opposite
  // faces reverse both signs. Rotate the eye into the rig's axes.
  const side = iso[1] === 'Left' || iso[1] === 'Right'
  const depth = (iso[1] === 'Left' || iso[1] === 'Top' ? 1 : -1) / Math.sqrt(3)
  const x = side || iso[2] === 'Down' ? depth : -depth
  const y = !side || iso[2] === 'Up' ? depth : -depth
  const turn = (dir * Math.PI) / 4,
    cos = Math.cos(turn),
    sin = Math.sin(turn)
  const { gain, highlight } = illumination(true, material, 0, 0, 1, [
    x * cos + y * sin,
    y * cos - x * sin,
    Math.abs(depth),
  ])
  // Quantize diffuse and specular components before adding them.
  const glow = Math.floor(255 * highlight)
  const light = (ink: string) =>
    ink.slice(0, 7).replace(/[a-f0-9]{2}/gi, (hex) =>
      Math.min(255, Math.floor(parseInt(hex, 16) * gain) + glow)
        .toString(16)
        .padStart(2, '0'),
    )
  return { fill: light(brush), stroke: pen && light(pen) }
}

// Project the shape's local plane. Keep the camera model affine and cap depth
// and blur work independently of the backing-store size.
export function project(c: Context, pr: NodeRef) {
  const camera = get(pr, 'scene3d', 'camera')
  if (!camera) return
  const preset = attr(camera, 'prst') ?? ''
  const rotation = get(camera, 'rot')
  if (!rotation) {
    if (preset === 'orthographicFront') return
    // ECMA-376 §20.1.10.47. In canvas coordinates Up raises the
    // positive x axis. Opposite faces differ in depth, not in-plane tilt.
    const iso = isometric.exec(preset)
    if (iso) {
      const x = Math.SQRT1_2
      const y = (iso[2] === 'Up' ? -1 : 1) / Math.sqrt(6)
      // The side views keep the second axis vertical. The top and
      // bottom views project both axes onto the two diamond edges.
      if (iso[1] === 'Left' || iso[1] === 'Right') c.transform(x, y, 0, Math.sqrt(2 / 3), 0, 0)
      else c.transform(x, y, -Math.sign(y) * x, Math.abs(y), 0, 0)
      return
    }
  }
  // Explicit sphere coordinates override preset angles, including zero.
  const yaw = rotation
    ? num(rotation, 'lon') / 60000
    : /Left/i.test(preset)
      ? -25
      : /Right/i.test(preset)
        ? 25
        : 0
  const pitch = rotation
    ? num(rotation, 'lat') / 60000
    : /Top|Above/i.test(preset)
      ? 25
      : /Bottom|Below/i.test(preset)
        ? -25
        : 0
  const a = (yaw * Math.PI) / 180,
    b = (pitch * Math.PI) / 180
  c.rotate((-num(rotation, 'rev') * Math.PI) / 10800000)
  c.transform(Math.cos(a), Math.sin(a) * Math.sin(b), 0, Math.cos(b), 0, 0)
}

// Light the bevel around the central plane. Opaque panels
// shade the brush and pen together. A translucent solid supplies its
// own surface color and must be lit before blending with the slide.
export function raisedPanel(
  scene: NodeRef,
  shape: NodeRef,
  w: number,
  h: number,
  pad: number,
  solid?: string,
  radius = 0,
) {
  const bevel = get(shape, 'bevelT')
  const camera = get(scene, 'camera')
  const rig = get(scene, 'lightRig')
  const rot = get(rig, 'rot')
  const three = attr(rig, 'rig') === 'threePt'
  if (!bevel && !three) return
  // DrawingML CT_Bevel and CT_Shape3D defaults.
  const preset = attr(bevel, 'prst') ?? 'circle'
  const material = attr(shape, 'prstMaterial') ?? 'warmMatte'
  const powder = material === 'translucentPowder'
  if (solid) {
    if (
      attr(rig, 'rig') !== 'chilly' ||
      preset !== 'softRound' ||
      (!powder && material !== 'dkEdge' && material !== 'matte') ||
      !/^#[a-f\d]{6}([a-f\d]{2})?$/i.test(solid)
    )
      return
  } else if (
    (!three && attr(rig, 'rig') !== 'twoPt') ||
    !['matte', 'warmMatte', 'plastic'].includes(material) ||
    !['circle', 'relaxedInset', 'angle', 'coolSlant'].includes(preset)
  )
    return
  const height = px(num(bevel, 'h', 76200))
  w += 2 * pad
  h += 2 * pad
  const d = bevel
    ? Math.min(w / 2, h / 2, px(num(bevel, 'w', 76200)) * (preset === 'coolSlant' ? 0.5 : 1))
    : 0
  const slope = bevel ? height / d : 0
  if (
    attr(camera, 'prst') !== 'orthographicFront' ||
    get(camera, 'rot') ||
    num(rot, 'lat') ||
    num(rot, 'lon') ||
    !(height > 0 && d >= 0 && Number.isFinite(w + h + slope + radius))
  )
    return
  const dir = directions.indexOf(attr(rig, 'dir') ?? '')
  if (dir < 0) return
  const turn = (dir * Math.PI) / 4 + (num(rot, 'rev') / 10800000) * Math.PI
  const cold = solid && [1, 3, 5, 7].map((i) => parseInt(solid.slice(i, i + 2) || 'ff', 16))
  if (cold && !cold[3]) return
  return (out: Context, preserveAlpha = false) => {
    // Add complementary coverage at strip boundaries in isolation.
    const layer = cold && effectLayer(out, w, h)
    const c = layer ? layer.ctx : out
    c.save()
    c.shadowColor = 'transparent'
    c.translate(-pad, -pad)
    const r = radius ? Math.min(w / 2, h / 2, radius + pad) : 0
    if (r && r < d) {
      const clip = new Path2D()
      clip.roundRect(0, 0, w, h, r)
      c.clip(clip)
    }
    for (let i = 0; i < 4 && d > 0; i++) {
      const length = i % 2 ? h : w
      const a = ((i - 1) * Math.PI) / 2 - turn
      const path = new Path2D()
      if (r >= d) {
        path.rect(r, 0, length - 2 * r, d)
        // Sample the turning normal every 15 degrees through each corner.
        const cx = length - r
        const step = Math.PI / 12
        for (let j = 0; j < 6; j++) {
          const start = j * step - Math.PI / 2
          const sector = new Path2D()
          sector.arc(cx, r, r, start, start + step)
          sector.arc(cx, r, r - d, start + step, start, true)
          sector.closePath()
          light(sector, a + (j + 0.5) * step, cx)
        }
      } else {
        path.moveTo(0, 0)
        path.lineTo(length, 0)
        path.lineTo(length - d, d)
        path.lineTo(d, d)
        path.closePath()
      }
      light(path, a)
      c.translate(length, 0)
      c.rotate(Math.PI / 2)
    }
    const face = new Path2D()
    if (r > d) face.roundRect(d, d, w - 2 * d, h - 2 * d, r - d)
    else face.rect(d, d, w - 2 * d, h - 2 * d)
    light(face)
    function light(path: Path2D, angle?: number, cx?: number) {
      const a = angle ?? 0
      const gradient = () =>
        cx !== undefined
          ? c.createRadialGradient(cx, r, r, cx, r, r - d)
          : c.createLinearGradient(0, 0, 0, d || 1)
      const shade = gradient()
      const boost = gradient()
      const shine = gradient()
      // Sample the elliptical section at fixed intervals. Flat strips
      // and the central plane each require just one normal.
      const steps = angle === undefined || preset === 'angle' ? 0 : cx === undefined ? 24 : 12
      // The inset reverses slope halfway in. Two stops at the crease
      // keep its bright and recessed halves from bleeding together.
      const inset = steps && preset === 'relaxedInset'
      for (let j = 0; j <= steps + Number(inset); j++) {
        const inner = inset && j > steps / 2
        const t = steps ? (j - Number(inner)) / steps : 1
        const u = 1 - t
        let tilt = 0
        if (angle !== undefined) {
          if (preset === 'angle') tilt = Math.atan(slope)
          else if (preset === 'coolSlant') tilt = Math.atan(2 * u * slope)
          // The soft round lip slopes back toward the edge before
          // rising into the broad curved face.
          else if (cold) tilt = Math.atan(slope * u * Math.max(-2, Math.min(2, 18 * (t - 1 / 6))))
          else if (inner) tilt = -Math.atan(slope * Math.min(1.25, 3.5 * u))
          else tilt = Math.atan2(slope * u, Math.sqrt(inset ? t : 1 - u * u))
        }
        const x = Math.sin(tilt) * Math.cos(a),
          y = Math.sin(tilt) * Math.sin(a),
          z = Math.cos(tilt)
        if (cold) {
          // Powder loses opacity toward the lip. Dark edge attenuates
          // the light there instead, retaining the authored alpha.
          const edge = Math.sqrt(clamp(t / Math.min(1, slope * 0.275)))
          const gain =
            Math.max(0.3, 0.5 + 0.5 * z + 0.8 * x - 0.64 * y) * (material === 'dkEdge' ? edge : 1)
          const alpha = powder ? 0.7 * z * edge : cold[3] / 255
          const glow = powder ? 2 * z : 0
          shade.addColorStop(
            t,
            'rgba(' +
              [
                cold[0] * 0.995 * gain + glow,
                cold[1] * 0.995 * gain + glow,
                cold[2] * 1.045 * gain + glow,
                alpha,
              ] +
              ')',
          )
          continue
        }
        const { gain, highlight } = illumination(three, material, x, y, z)
        if (preserveAlpha) {
          // Source-atop keeps the original alpha. Mix in a gray whose
          // premultiplied intensity supplies the highlight, limiting the
          // diffuse term so their sum at white does not exceed one.
          const specular = clamp(highlight)
          const alpha = Math.max(1 - gain, specular)
          const value = alpha ? Math.round((255 * specular) / alpha) : 0
          shade.addColorStop(t, 'rgba(' + [value, value, value, alpha] + ')')
          continue
        }
        shade.addColorStop(t, 'rgba(0,0,0,' + clamp(1 - gain) + ')')
        // Color dodge multiplies by 1 / (1 - source), retaining hue
        // above unit gain. Add the specular term independently.
        const b = Math.round(255 * (1 - 1 / Math.max(1, gain)))
        boost.addColorStop(t, 'rgb(' + [b, b, b] + ')')
        shine.addColorStop(t, 'rgba(255,255,255,' + clamp(highlight) + ')')
      }
      c.globalCompositeOperation = layer ? 'lighter' : preserveAlpha ? 'source-atop' : 'source-over'
      c.fillStyle = shade
      c.fill(path)
      if (!cold && !preserveAlpha) {
        c.globalCompositeOperation = 'color-dodge'
        c.fillStyle = boost
        c.fill(path)
        c.globalCompositeOperation = 'lighter'
        c.fillStyle = shine
        c.fill(path)
      }
    }
    c.restore()
    if (layer) out.drawImage(layer.tile, 0, 0, w, h)
  }
}

export function relief(c: Context, pr: NodeRef, path: Path2D, front: boolean) {
  const shape = get(pr, 'sp3d')
  if (!shape) return
  const bevel = get(shape, 'bevelT')
  c.save()
  if (front && bevel) {
    const direction = attr(get(pr, 'scene3d', 'lightRig'), 'dir') ?? 'tl'
    const angle = (['r', 'br', 'b', 'bl', 'l', 'tl', 't', 'tr'].indexOf(direction) * Math.PI) / 4
    const flat = attr(bevel, 'prst') === 'coolSlant'
    const width = Math.max(0, Math.min(flat ? 5 : 8, px(num(bevel, 'w', 76200))))
    c.clip(path)
    c.shadowColor = 'transparent'
    // Intersect the outline with its translated complement. Thin, layered
    // crescents soften the rim without miter joins or a solid inner frame.
    for (const sign of [1, -1]) {
      c.fillStyle =
        sign > 0
          ? flat
            ? 'rgba(255,255,255,.034)'
            : 'rgba(255,255,255,.06)'
          : flat
            ? 'rgba(0,0,0,.018)'
            : 'rgba(0,0,0,.03)'
      for (let i = 1; i <= 5 && width > 0; i++) {
        const distance = (-sign * width * i) / 5
        const rim = new Path2D(path)
        rim.addPath(
          path,
          new DOMMatrix().translate(Math.cos(angle) * distance, Math.sin(angle) * distance),
        )
        c.fill(rim, 'evenodd')
      }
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

// ECMA-376 §20.1.8.29, §20.1.10.11. Blend only the two fills, never
// the slide beneath them. Return a local brush so the normal path fill
// applies the shape mask once, before painting outlines and text.
const blends = new Map<string, GlobalCompositeOperation>([
  ['mult', 'multiply'],
  ['screen', 'screen'],
  ['over', 'overlay'],
  ['darken', 'darken'],
  ['lighten', 'lighten'],
])
export async function fillOverlay(
  c: Context,
  theme: Theme,
  effect: Element,
  w: number,
  h: number,
  base: string,
  drawBase: (ctx: Context) => void | Promise<void>,
) {
  const mode = blends.get(attr(effect, 'blend') ?? '')
  const fill = fillNode(effect)
  if (!mode || !fill || !['solidFill', 'gradFill', 'pattFill'].includes(fill.localName)) return
  const layer = effectLayer(c, w, h)
  if (!layer) return
  const { ctx, tile } = layer
  const overlay = paint(ctx, theme, fill, w, h, base)
  if (!overlay) return
  await drawBase(ctx)
  ctx.globalCompositeOperation = mode
  ctx.fillStyle = overlay
  ctx.fillRect(0, 0, w, h)
  const pattern = c.createPattern(tile, 'no-repeat')
  pattern?.setTransform(new DOMMatrix().scale(w / tile.width, h / tile.height))
  return pattern ?? undefined
}

// Mask, effect and camera rasters share the same allocation limits.
export function rasterSize(w: number, h: number) {
  const ratio = Math.min(1, 2048 / Math.max(w, h), Math.sqrt(2_000_000 / (w * h)))
  return [Math.max(1, Math.floor(w * ratio)), Math.max(1, Math.floor(h * ratio))]
}

function effectLayer(c: Context, w: number, h: number) {
  if (!(w > 0 && h > 0)) return
  const m = c.getTransform()
  const sx = Math.hypot(m.a, m.b),
    sy = Math.hypot(m.c, m.d)
  if (!Number.isFinite(w * sx + h * sy) || !sx || !sy) return
  const tile = document.createElement('canvas')
  const [width, height] = rasterSize(w * sx, h * sy)
  tile.width = width
  tile.height = height
  const ctx = tile.getContext('2d')
  if (!ctx) return
  ctx.scale(tile.width / w, tile.height / h)
  return { tile, ctx }
}

export function copyPen(ctx: Context, c: Context) {
  ctx.lineWidth = c.lineWidth
  ctx.lineJoin = c.lineJoin
  ctx.lineCap = c.lineCap
  ctx.miterLimit = c.miterLimit
  ctx.strokeStyle = c.strokeStyle
  ctx.setLineDash(c.getLineDash())
  ctx.lineDashOffset = c.lineDashOffset
}

// Top-lit round bevels put a narrow dark rim along the lower edge.
// Bound its coverage in backing pixels as the slide is magnified.
export function textBevel(c: Context, body: NodeRef) {
  const shape = get(body, 'sp3d')
  const bevel = get(shape, 'bevelT')
  if (!bevel) return
  const scene = get(body, 'scene3d')
  const camera = get(scene, 'camera'),
    rig = get(scene, 'lightRig')
  const material = attr(shape, 'prstMaterial') ?? 'warmMatte'
  const w = num(bevel, 'w', 76200),
    h = num(bevel, 'h', 76200)
  if (
    attr(camera, 'prst') !== 'orthographicFront' ||
    get(camera, 'rot') ||
    attr(rig, 'rig') !== 'soft' ||
    attr(rig, 'dir') !== 't' ||
    get(rig, 'rot') ||
    (attr(bevel, 'prst') ?? 'circle') !== 'circle' ||
    num(shape, 'contourW') ||
    num(shape, 'extrusionH') ||
    get(shape, 'bevelB') ||
    !(w > 0 && h > 0) ||
    !['matte', 'warmMatte'].includes(material)
  )
    return
  const { a, b } = c.getTransform()
  const depth = px(Math.min(w, h))
  const rim = Math.min(depth, 0.125, 0.15 / Math.hypot(a, b))
  return {
    rim,
    apply(layer: NonNullable<ReturnType<typeof effectMask>>, size: number) {
      const { a, b } = layer.ctx.getTransform()
      const scale = Math.hypot(a, b)
      // Intersect two upward offsets to retain the flat interior.
      const distance = scale * Math.min(depth, Math.sqrt(depth * size) / 8)
      layer.shade((ctx) => {
        ctx.resetTransform()
        ctx.globalCompositeOperation = 'destination-in'
        const d = distance / 2
        ctx.drawImage(layer.ctx.canvas, -d, -d)
        ctx.drawImage(layer.ctx.canvas, d, -d)
        ctx.globalCompositeOperation = 'destination-over'
        ctx.fillStyle = 'rgba(0,0,0,0.45)'
        ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height)
      })
    },
  }
}

// Glow grows the complete silhouette. An inner shadow uses just the
// fill, with a translated and softened copy of its alpha removed.
export function effectMask(c: Context, x: number, y: number, w: number, h: number) {
  // Keep the mask's raster aligned with the foreground, even with
  // a fractional origin or an overhanging glyph at either end.
  if (!(w > 0 && h > 0)) return
  const m = c.getTransform()
  const scaleX = Math.hypot(m.a, m.b),
    scaleY = Math.hypot(m.c, m.d)
  x = (Math.floor(scaleX * x + m.e) - m.e) / scaleX
  y = (Math.floor(scaleY * y + m.f) - m.f) / scaleY
  w = (Math.ceil(w * scaleX) + 1) / scaleX
  h = (Math.ceil(h * scaleY) + 1) / scaleY
  const layer = effectLayer(c, w, h)
  if (!layer) return
  const { ctx, tile } = layer
  const sx = tile.width / w,
    sy = tile.height / h
  const scale = Math.sqrt(sx * sy)
  if (!(scale > 0 && Number.isFinite(scale))) return
  ctx.translate(-x, -y)
  copyPen(ctx, c)
  function apply(ink: string, radius = 0) {
    ctx.filter = 'none'
    ctx.globalCompositeOperation = 'source-in'
    ctx.fillStyle = ink
    ctx.fillRect(x, y, w, h)
    c.save()
    c.shadowColor = 'transparent'
    if (radius) {
      c.filter = 'blur(' + Math.min(128, (radius * scaleX) / 6) + 'px)'
    }
    c.drawImage(tile, x, y, w, h)
    c.restore()
  }
  return {
    ctx,
    draw() {
      c.drawImage(tile, x, y, w, h)
    },
    // Keep the pen's coverage even where lighting adds brightness.
    // A source-atop composite leaves grooves and antialiasing intact.
    shade(light: (ctx: Context) => void) {
      const copy = effectLayer(c, w, h)
      if (!copy) return
      copy.ctx.resetTransform()
      copy.ctx.drawImage(tile, 0, 0)
      copy.ctx.setTransform(ctx.getTransform())
      light(copy.ctx)
      ctx.save()
      ctx.resetTransform()
      ctx.globalCompositeOperation = 'source-atop'
      ctx.drawImage(copy.tile, 0, 0)
      ctx.restore()
    },
    glow(ink: string, radius: number) {
      // Sweep along four axes to form an octagon. Start with one-pixel
      // steps to keep thin strokes connected. Add alpha so translucent
      // shapes can cast a full halo.
      ctx.globalCompositeOperation = 'lighter'
      const spread = Math.round(0.45 * Math.round(radius * scale))
      const v = Math.round(spread * (1 - Math.SQRT1_2))
      const u = spread - 2 * v
      const unit = Math.min(1, u)
      for (const [a, b] of [
        [unit, 0],
        [0, unit],
        [u - unit, 0],
        [0, u - unit],
        [v, v],
        [v, -v],
      ]) {
        const dx = a / sx,
          dy = b / sy
        ctx.drawImage(tile, x + dx, y + dy, w, h)
        ctx.drawImage(tile, x - dx, y - dy, w, h)
      }
      apply(ink, radius)
    },
    inside(ink: string, dx: number, dy: number, blur: number) {
      if (!Number.isFinite(dx + dy + blur)) return
      ctx.globalCompositeOperation = 'destination-out'
      if (blur > 0) ctx.filter = 'blur(' + Math.min(128, scale * blur * 0.375) + 'px)'
      ctx.drawImage(tile, x - dx, y - dy, w, h)
      apply(ink)
    },
  }
}

// One canvas operation casts a single shadow without a mask tile.
export function canvasShadow(c: Context, shadow: Element, ink: string) {
  const m = c.getTransform()
  const scale = Math.hypot(m.a, m.b)
  const angle = (num(shadow, 'dir') * Math.PI) / 10800000
  const dist = px(num(shadow, 'dist')) * scale
  c.shadowColor = ink
  c.shadowBlur = Math.min(256, scale * px(num(shadow, 'blurRad')) * 0.75)
  c.shadowOffsetX = dist * Math.cos(angle)
  c.shadowOffsetY = dist * Math.sin(angle)
}

interface ShadowFrame {
  plane?: DOMMatrix
  pen: number
  rx: number
  ry: number
}

export function shadowTransform(
  current: DOMMatrix,
  shadow: Element,
  w: number,
  h: number,
  frame?: ShadowFrame,
) {
  const rotate = yes(attr(shadow, 'rotWithShape') ?? '1')
  // A fixed shadow uses page axes before projecting the complete
  // object onto a 3D camera plane.
  const m = (!rotate && frame?.plane) || current
  const scale = Math.hypot(m.a, m.b)
  const angle = (num(shadow, 'dir') * Math.PI) / 10800000
  const dist = px(num(shadow, 'dist'))
  const dx = dist * Math.cos(angle),
    dy = dist * Math.sin(angle)
  // DrawingML skew angles and percentages are independent matrix
  // entries. Composing separate skews would also change the scale.
  const sx = percentage(shadow, 'sx', 1),
    sy = percentage(shadow, 'sy', 1)
  const skew = (v: number) => (Math.abs(v) < 5400000 ? Math.tan((v * Math.PI) / 10800000) : 0)
  const kx = skew(num(shadow, 'kx')),
    ky = skew(num(shadow, 'ky'))
  const anchor = attr(shadow, 'algn') ?? 'b'
  const u = anchor.endsWith('l') ? 0 : anchor !== 'ctr' && anchor.endsWith('r') ? 1 : 0.5
  const v = anchor.startsWith('t') ? 0 : anchor.startsWith('b') ? 1 : 0.5
  // A fixed pivot uses the rotated ink bounds including the pen.
  // Rounded corners contribute the projection of a quarter ellipse.
  const { pen = 0, rx = 0, ry = 0 } = frame ?? {}
  const pivot = (a: number, b: number, t: number) => {
    const span =
      Math.abs(a) * (w - 2 * rx) +
      Math.abs(b) * (h - 2 * ry) +
      2 * Math.hypot(a * rx, b * ry) +
      pen * scale
    return (a * w + b * h) / 2 + (t - 0.5) * span
  }
  const x = rotate ? u * w + (u - 0.5) * pen : pivot(m.a, m.c, u),
    y = rotate ? v * h + (v - 0.5) * pen : pivot(m.b, m.d, v)
  const tx = x * (1 - sx) - y * kx,
    ty = y * (1 - sy) - x * ky
  const matrix = rotate
    ? m.multiply(new DOMMatrix([sx, ky, kx, sy, tx + dx, ty + dy]))
    : new DOMMatrix([sx, ky, kx, sy, m.e + dx * scale + tx, m.f + dy * scale + ty]).multiply(
        new DOMMatrix([m.a, m.b, m.c, m.d, 0, 0]),
      )
  // Preserve the Canvas shadow blur cap (twice the standard deviation).
  const radius = Math.min(256 / 0.75, scale * px(num(shadow, 'blurRad')))
  return { matrix: m === current ? matrix : current.multiply(m.inverse()).multiply(matrix), radius }
}

// Render the silhouette into a bounded mask. Tint before transforming
// the shadow so a bitmap clip cannot cut off its own shadow.
export async function outerShadow(
  c: Context,
  shadow: Element,
  ink: string,
  w: number,
  h: number,
  pad: number,
  paintMask: (ctx: Context) => Promise<void>,
  frame?: ShadowFrame,
) {
  if (!(w > 0 && h > 0)) return
  const width = w + 2 * pad,
    height = h + 2 * pad
  const layer = effectLayer(c, width, height)
  if (!layer) return
  const { ctx, tile } = layer
  ctx.translate(pad, pad)
  if (pad) copyPen(ctx, c)
  await paintMask(ctx)
  ctx.globalCompositeOperation = 'source-in'
  ctx.fillStyle = ink
  ctx.fillRect(-pad, -pad, width, height)
  const { matrix, radius } = shadowTransform(c.getTransform(), shadow, w, h, frame)
  c.save()
  c.setTransform(matrix)
  if (radius) c.filter = 'blur(' + radius * 0.375 + 'px)'
  c.drawImage(tile, -pad, -pad, width, height)
  c.restore()
}

export function reflect(
  c: Context,
  effect: Element,
  w: number,
  h: number,
  pad: number,
  ends: [number, number] | undefined,
  paint: (ctx: Context) => void | Promise<void>,
  textTile?: HTMLCanvasElement,
  lineSize = 0,
) {
  const m = c.getTransform()
  const scale = Math.hypot(m.a, m.b)
  if (!(scale > 0)) return
  // Text follows its baseline even when the shape reflection uses slide axes.
  const fixed = !lineSize && !yes(attr(effect, 'rotWithShape') ?? '1')
  const a = fixed ? m.a / scale : 1,
    b = fixed ? m.b / scale : 0,
    u = fixed ? m.c / scale : 0,
    v = fixed ? m.d / scale : 1
  const x = Math.min(0, a * w) + Math.min(0, u * h)
  const y = Math.min(0, b * w) + Math.min(0, v * h)
  const width = Math.abs(a * w) + Math.abs(u * h)
  const height = Math.abs(b * w) + Math.abs(v * h)
  // Keep a fractional overhang from moving all the reflected glyphs
  // by half a pixel relative to their foreground raster.
  pad = Math.ceil(pad * scale) / scale
  const cols = width + 2 * pad
  const rows = height + 2 * pad
  if (!(cols > 0 && rows > 0 && Number.isFinite(cols + rows))) return
  const blur = Math.min(16, scale * px(num(effect, 'blurRad')) * 0.375)
  const sy = Math.min(2, Math.abs(percentage(effect, 'sy', -1)))
  // Slide text scales the gap with the row em. Measured offsets
  // correspond to the authored distance at approximately 17.5 pt.
  const dist = px(num(effect, 'dist')) * (lineSize ? (lineSize * 0.75) / 17.5 : 1)
  const start = clamp(percentage(effect, 'stA', 0.5)),
    end = clamp(percentage(effect, 'endA', 0))
  // Skip empty text masks. For axis-aligned text the blur can
  // extend several standard deviations beyond the reflected tile.
  if (textTile) {
    if (!sy || (!start && !end)) return
    if (!m.b && !m.c && m.a > 0 && m.d > 0) {
      const halo = 4 * blur
      const top = m.f + (fixed ? scale : m.d) * (height + dist - sy * pad)
      if (
        top > c.canvas.height + halo ||
        m.e - scale * pad > c.canvas.width + halo ||
        m.e + scale * (width + pad) < -halo
      )
        return
    }
  }
  // Match the destination's text raster when possible.
  const ratio = Math.min(scale, 2, 1536 / Math.max(cols, rows))
  // One scratch canvas per text frame. A shape awaiting pictures
  // retains its own tile until asynchronous painting completes.
  const canvas = textTile ?? document.createElement('canvas')
  const colsPx = Math.max(1, Math.round(cols * ratio))
  const rowsPx = Math.max(1, Math.round(rows * ratio))
  const resize = canvas.width !== colsPx || canvas.height !== rowsPx
  if (canvas.width !== colsPx) canvas.width = colsPx
  if (canvas.height !== rowsPx) canvas.height = rowsPx
  const ctx = canvas.getContext('2d', textTile ? { willReadFrequently: true } : undefined)
  if (!ctx) return
  if (textTile && !resize) ctx.reset()
  ctx.scale(canvas.width / cols, canvas.height / rows)
  ctx.translate(pad, pad)
  ctx.save()
  ctx.transform(a, b, u, v, -x, -y)
  if (pad) copyPen(ctx, c)
  // Text has a synchronous paint pass. Shapes can also await pictures
  // before applying the same fade, transform and blur.
  const composite = () => {
    ctx.restore()
    // Pivot about the bottom of the stroke, callout or arrowhead. Only
    // the strip below the frame can extend it (at most half the tile).
    let edge = height
    const band = Math.ceil((pad / rows) * canvas.height)
    if (band && !lineSize) {
      const { data } = ctx.getImageData(0, canvas.height - band, canvas.width, band)
      for (let i = data.length - 1; i >= 0; i -= 4) {
        if (!data[i]) continue
        const blank = Math.floor((data.length - 1 - i) / (4 * canvas.width))
        edge += pad - (blank * rows) / canvas.height
        break
      }
    }
    // End markers contribute their full rotation envelopes even when
    // a pointed tip has no ink beyond the line's actual endpoint.
    let top = height - edge
    if (ends) {
      const [head, tail] = ends
      const last = b * w + v * h
      edge = Math.max(edge, head - y, last + tail - y)
      top = Math.min(0, -head - y, last - tail - y)
    }
    // The fade starts midway through the original gap, before scaling.
    const mask = ctx.createLinearGradient(0, edge + dist / 2, 0, top)
    mask.addColorStop(clamp(percentage(effect, 'stPos', 0)), 'rgba(0,0,0,' + start + ')')
    mask.addColorStop(clamp(percentage(effect, 'endPos', 1)), 'rgba(0,0,0,' + end + ')')
    ctx.globalCompositeOperation = 'destination-in'
    ctx.fillStyle = mask
    ctx.fillRect(-pad, -pad, cols, rows)
    // Trim reflected descenders at the midpoint of the original gap.
    if (lineSize) ctx.clearRect(-pad, edge + dist / 2, cols, pad)
    c.save()
    if (fixed) c.setTransform(scale, 0, 0, scale, m.e, m.f)
    c.shadowColor = 'transparent'
    c.translate(x, y + edge + dist)
    c.scale(1, -sy)
    c.filter = 'blur(' + blur + 'px)'
    c.drawImage(canvas, -pad, -edge - pad, cols, rows)
    c.restore()
  }
  const pending = paint(ctx)
  return pending ? pending.then(composite) : composite()
}
