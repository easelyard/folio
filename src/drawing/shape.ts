import { pictureCamera } from './pictureCamera.js'
import { connectorEnds } from './markers.js'
import { outlinePath } from './compound.js'
import { slideColor } from './colors.js'
import {
  canvasShadow,
  effectMask,
  fillOverlay,
  flatLight,
  raisedPanel,
  relief,
  reflect,
  outerShadow,
  shadowTransform,
  sides,
} from './effects.js'
import { attr, get, num, px, yes, type NodeRef } from '../container/package.js'
import {
  color,
  effectStyle,
  fillNode,
  matrix,
  opaqueBrush,
  paint,
  stroke,
  type Context,
  type Theme,
} from './style.js'
import { geometry, fillPath, arrow, arrowRadius } from './presets.js'
import { outsidePolygon, type GeometryOptions, type ShapePath, type TextRect } from './geometry.js'
import { Images } from './images.js'

// DrawingML angles use 60,000 units per degree. Frames closer to a
// quarter turn exchange the horizontal and vertical layout dimensions.
export const pictureTurn = (rotation: number) => Math.round(rotation / 5400000) % 2 !== 0

// A rectangular bitmap with no outline or effects can use the image
// decoder directly, avoiding a second antialiased mask at its edges.
export function plainPicture(shape: Element) {
  const pr = get(shape, 'spPr'),
    fill = fillNode(get(pr, 'ln')),
    xf = get(pr, 'xfrm')
  return (
    (attr(get(pr, 'prstGeom'), 'prst') ?? 'rect') === 'rect' &&
    !get(pr, 'custGeom') &&
    (!fill || fill.localName === 'noFill') &&
    !get(shape, 'style') &&
    !get(pr, 'effectLst')?.childElementCount &&
    !get(pr, 'sp3d') &&
    !num(xf, 'rot') &&
    !yes(attr(xf, 'flipH')) &&
    !yes(attr(xf, 'flipV'))
  )
}

interface ShapeFrame {
  shape: Element
  props: NodeRef[]
  chain: NodeRef[]
  pr: NodeRef
  groupFill: NodeRef
  groupScale?: number
  plane?: DOMMatrix
  // Diagrams supply a projected depth vector or hide the side faces.
  extrude?: false | DOMPoint
  presentation?: boolean
  worksheet?: boolean
  // Word and Excel place picture borders outside the bitmap.
  // Slides also offset polygon edges and mask shadows with image alpha.
  pictureMode?: 'document' | 'slide'
  reflectText?: (rect: TextRect) => { pad: number; paint: (ctx: Context) => void }
  units?: { x: number; y: number; shear: number }
  w: number
  h: number
}

// Evaluate guides and absolute path coordinates in their authored units,
// then transform the path itself so pen widths and dashes stay in points.
function shapeGeometry(frame: ShapeFrame, options: GeometryOptions) {
  const { pr, w, h, units } = frame
  if (!units) return geometry(pr, w, h, options)
  const { x, y, shear } = units
  const sourceHeight = h / y
  const shift = (v: number) => (v - sourceHeight / 2) * shear
  const map = new DOMMatrix([x, 0, shear, y, shift(0), 0])
  const result = geometry(pr, w / x, sourceHeight, {
    ...options,
    dashTransform: options.dashTransform?.multiply(map),
  })
  for (const part of result.paths) {
    const path = new Path2D()
    path.addPath(part.path, map)
    part.path = path
    if (part.strokePath) {
      const stroke = new Path2D()
      stroke.addPath(part.strokePath, map)
      part.strokePath = stroke
    }
    if (part.trace)
      for (const curve of part.trace)
        for (const pt of curve) {
          pt[0] = pt[0] * x + shift(pt[1])
          pt[1] *= y
        }
    if (part.segment) {
      const [a, b, c, d] = part.segment
      part.segment = [x * a + shift(b), y * b, x * c + shift(d), y * d]
    }
    const bounds = part.bounds
    if (bounds) {
      const a = shift(bounds.top),
        b = shift(bounds.bottom)
      bounds.left = bounds.left * x + Math.min(a, b)
      bounds.right = bounds.right * x + Math.max(a, b)
      bounds.top *= y
      bounds.bottom *= y
    }
  }
  const [left, top, width, height] = result.rect
  result.rect = [left * x, top * y, width * x, height * y]
  return result
}

export async function paintShape(
  c: Context,
  theme: Theme,
  images: Images,
  bgFill: NodeRef,
  frame: ShapeFrame,
) {
  const { shape, chain, pr, props, groupFill, groupScale, w, h } = frame
  const slidePicture = frame.pictureMode === 'slide'
  // Resolve each property at its own level before consulting the layout
  // or master. A local matrix reference outranks inherited direct formatting.
  const refs = chain.map((n) => get(n, 'style'))
  const ref = refs.map((n) => get(n, 'fillRef')).find(Boolean)
  const lineRef = refs.map((n) => get(n, 'lnRef')).find(Boolean)
  function throughReference(name: string) {
    const i = refs.findIndex((n) => get(n, name))
    return i < 0 ? props : props.slice(0, i + 1)
  }
  const own =
    get(shape, 'blipFill') ??
    throughReference('fillRef').map(fillNode).find(Boolean) ??
    matrix(theme, ref) ??
    (num(ref, 'idx') > 0 && color(ref, theme, '') ? ref : undefined)
  const fill = yes(attr(shape, 'useBgFill'))
    ? bgFill
    : own?.localName === 'grpFill'
      ? groupFill
      : own
  let brush =
    yes(attr(shape, 'useBgFill')) && !bgFill
      ? slideColor(theme, 'bg1')
      : paint(c, theme, fill, w, h, color(ref, theme))
  const lines = throughReference('lnRef')
    .map((n) => get(n, 'ln'))
    .filter(Boolean)
  const line = lines[0]
  const kind = attr(get(pr, 'prstGeom'), 'prst') ?? ''
  const connector =
    shape.localName === 'cxnSp' ||
    /^(line|lineInv|(?:straight|bent|curved)Connector[1-5])$/.test(kind)
  const outline = stroke(c, theme, w, h, line, lineRef, {
    geometry: pr,
    inherited: lines.slice(1),
    connector,
    scale: groupScale,
    picture: !!frame.pictureMode,
    slideShape: frame.presentation && !frame.pictureMode,
  })
  const effects = throughReference('effectRef')
    .map((n) => get(n, 'effectLst'))
    .find(Boolean)
  const effectRef = refs.map((n) => get(n, 'effectRef')).find(Boolean)
  const effectList = effects ?? get(effectStyle(theme, effectRef), 'effectLst')
  const overlay = get(effectList, 'fillOverlay')
  const bitmap = fill?.localName === 'blipFill' ? fill : undefined
  if (overlay && (brush || bitmap)) {
    const original = brush
    brush =
      (await fillOverlay(
        c,
        theme,
        overlay,
        w,
        h,
        color(effectRef, theme, color(ref, theme)),
        (ctx) => {
          if (bitmap) return images.draw(ctx, bitmap, w, h, theme)
          if (original) {
            ctx.fillStyle = original
            ctx.fillRect(0, 0, w, h)
          }
        },
      )) ?? original
  }
  const scene = get(props[0], 'scene3d')
  const surface = get(props[0], 'sp3d')
  if (
    scene &&
    frame.presentation &&
    !frame.pictureMode &&
    !frame.extrude &&
    !connector &&
    !overlay &&
    !yes(attr(shape, 'useBgFill')) &&
    (fill?.localName === 'solidFill' || fill?.localName === 'fillRef') &&
    c.globalAlpha === 1 &&
    (!outline || (outline === true && !c.getLineDash().length))
  ) {
    const flat = flatLight(scene, surface, brush, outline ? c.strokeStyle : undefined)
    if (flat) {
      brush = flat.fill
      if (flat.stroke) c.strokeStyle = flat.stroke
    }
  }
  // The backdrop clips projected effects behind the surface. A bevel
  // also replaces the interior shadow with lighting on its curved rim.
  const external = get(scene, 'backdrop') ? undefined : effectList
  const shadow = get(external, 'outerShdw')
  // The fill and outline cast one shadow. Keep the existing paths for
  // extrusions whose sides can extend past the front face mask.
  const shapeShadow = shadow && !frame.pictureMode && !connector && w > 0 && h > 0
  const combined = !!(
    shapeShadow &&
    (brush || bitmap) &&
    outline &&
    (frame.presentation || !num(surface, 'extrusionH'))
  )
  const shapeMask =
    shapeShadow &&
    (combined || ['sx', 'sy', 'kx', 'ky'].some((key) => attr(shadow, key) !== undefined))
  const maskShadow = ((slidePicture && bitmap) || shapeMask) && shadow
  if (shadow && !maskShadow) canvasShadow(c, shadow, color(shadow, theme, color(effectRef, theme)))
  const reflection = get(effectList, 'reflection')
  const glow = get(external, 'glow')
  const radius = px(num(glow, 'rad'))
  const inner = scene && get(surface, 'bevelT') ? undefined : get(effectList, 'innerShdw')
  const capture = !!reflection || !!inner || radius > 0
  const dashed = !!(outline && frame.presentation && !frame.pictureMode && c.getLineDash().length)
  const head = get(line, 'headEnd')
  const tail = get(line, 'tailEnd')
  const heads = [head, tail].some((n) => (attr(n, 'type') ?? 'none') !== 'none')
  const trace = !!(
    heads &&
    outline &&
    (frame.presentation || (frame.worksheet && connector)) &&
    !frame.pictureMode
  )
  const { paths, rect } = shapeGeometry(frame, {
    connector,
    compound: capture || combined || typeof outline === 'string',
    polygon: slidePicture && !frame.units,
    dashTransform: dashed ? c.getTransform() : undefined,
    trace,
  })
  const slope = frame.units ? frame.units.shear / frame.units.y : 0
  const shift = (slope * h) / 2
  const d = c.lineWidth
  // PowerPoint square caps project at the ends of solid lines. Dashed
  // marks are flat unless round caps occupy half a width at each end.
  if (dashed && c.lineCap === 'square') c.lineCap = 'butt'
  if (dashed && c.lineCap === 'round') {
    c.setLineDash(c.getLineDash().map((v, i) => (i % 2 ? v + d : Math.max(0, v - d))))
    if (paths.some((part) => part.strokePath)) c.lineDashOffset = -d
  }
  // Presets such as arc have separate fill and stroke paths.
  const markers = trace
    ? paths.flatMap((part) => connectorEnds(part, head, tail, d) ?? [])
    : undefined
  // Round joins follow the same outer arc as mitered joins
  // where the corner is tangent to both sides.
  const rim =
    (typeof outline === 'string' ||
      (outline === true && kind === 'roundRect' && c.lineJoin === 'round')) &&
    !frame.pictureMode &&
    !bitmap &&
    !frame.extrude &&
    !num(surface, 'extrusionH') &&
    !!get(surface, 'bevelT')
  const compound = rim && typeof outline === 'string'
  // ECMA-376 Annex D roundRect. Recover the adjusted radius from the text inset.
  // Factoring a pure rotation can leave a rounding error in the
  // shear and radii. A genuinely elliptical corner cannot use this rig.
  const tolerance = rim ? Number.EPSILON : 0
  const rounded =
    kind === 'roundRect' && Math.abs(rect[0] - rect[1]) <= tolerance * (rect[0] + rect[1])
  const panel =
    scene &&
    (kind === 'rect' || rounded) &&
    Math.abs(slope) <= tolerance &&
    !get(pr, 'custGeom') &&
    w > 0 &&
    h > 0 &&
    paths.length === 1 &&
    paths[0].fill &&
    c.globalAlpha === 1 &&
    !overlay
  const cold =
    panel &&
    kind === 'rect' &&
    !shadow &&
    !frame.extrude &&
    fill?.localName === 'solidFill' &&
    typeof brush === 'string' &&
    raisedPanel(scene, surface, w, h, 0, brush)
  const raised =
    panel &&
    !cold &&
    (!outline ||
      ((outline === true || compound) &&
        !c.getLineDash().length &&
        ((c.lineJoin === 'miter' && c.miterLimit >= Math.SQRT2) ||
          (rim && rounded && rect[0] > 0)) &&
        typeof c.strokeStyle === 'string' &&
        c.strokeStyle.startsWith('#'))) &&
    (bitmap || opaqueBrush(theme, fill, brush)) &&
    raisedPanel(
      scene,
      surface,
      w,
      h,
      outline ? d / 2 : 0,
      undefined,
      rounded ? rect[0] / 0.29289 : 0,
    )
  const picture = slidePicture && bitmap && raised
  const isolate = picture || (compound && raised)
  let light = picture || (brush && raised)
  const covered =
    raised && !picture
      ? () => {
          light = raised
        }
      : undefined
  // With a rotated child under nonuniform scales, the image or brush
  // follows the skewed path while the outline keeps a circular pen.
  function fillPart(ctx: Context, part: ShapePath, shadowMask = false) {
    if (!part.fill) return
    if (cold) return cold(ctx)
    if (brush) {
      if (!slope || typeof brush === 'string') return fillPath(ctx, part, brush)
      const path = new Path2D()
      path.addPath(part.path, new DOMMatrix([1, 0, -slope, 1, shift, 0]))
      ctx.save()
      ctx.transform(1, 0, slope, 1, -shift, 0)
      fillPath(ctx, { ...part, path }, brush)
      ctx.restore()
    } else if (bitmap) {
      ctx.save()
      ctx.clip(part.path)
      if (slope) ctx.transform(1, 0, slope, 1, -shift, 0)
      return images.draw(ctx, bitmap, w, h, theme, shadowMask, covered).finally(() => ctx.restore())
    }
  }
  const polygon =
    slidePicture &&
    outline &&
    paths.length === 1 &&
    paths[0].stroke &&
    outsidePolygon(paths[0], d / 2)
  function border(ctx: Context) {
    if (!frame.pictureMode || !outline) return
    // The bevel includes the pen. Its centerline is the shape boundary
    // for both the visible picture and its shadow, regardless of image alpha.
    if (light) return outlinePath(ctx, paths[0], outline)
    if (polygon) return outlinePath(ctx, polygon, outline)
    // Picture borders sit outside the bitmap. Keep the original mask
    // and expand only the path followed by the center of the pen.
    const extended = geometry(pr, w + d, h + d, {
      connector,
      compound: typeof outline === 'string',
    })
    ctx.save()
    ctx.translate(-d / 2, -d / 2)
    // A horizontal rectangle starts its dashes along the bottom edge.
    // Rotated slide pictures keep the preset path's original starting point.
    if (
      ctx.getLineDash().length &&
      (!kind || kind === 'rect') &&
      !get(pr, 'custGeom') &&
      (!slidePicture || !c.getTransform().b)
    ) {
      ctx.translate(0, h + d)
      ctx.scale(1, -1)
    }
    for (const part of extended.paths) if (part.stroke) outlinePath(ctx, part, outline)
    ctx.restore()
  }
  const shadowFrame =
    shapeMask || (slidePicture && frame.plane && shadow)
      ? {
          plane: frame.plane,
          pen: outline ? d : 0,
          rx: kind === 'ellipse' ? w / 2 : kind === 'roundRect' ? rect[0] / 0.29289 : 0,
          ry: kind === 'ellipse' ? h / 2 : kind === 'roundRect' ? rect[1] / 0.29289 : 0,
        }
      : undefined
  // Project the picture, its pen and both shadow masks together.
  const projected =
    slidePicture &&
    frame.plane &&
    bitmap &&
    !reflection &&
    !glow &&
    !heads &&
    !get(shape, 'txBody') &&
    !get(pr, 'custGeom') &&
    ['', 'rect', 'roundRect', 'ellipse'].includes(kind) &&
    pictureCamera(
      c,
      frame.plane,
      get(scene, 'camera'),
      props.map((n) => get(n, 'xfrm')).find(Boolean),
      w,
      h,
      outline ? d : 0,
      shadow ? shadowTransform(frame.plane, shadow, w, h, shadowFrame) : undefined,
    )
  // A valid projection entirely outside the destination has no ink.
  if (projected === null) return rect
  let bleed = Math.abs(shift)
  if (maskShadow || capture) {
    const reach = c.lineJoin === 'miter' ? c.miterLimit : 1
    const bounds = polygon && polygon.bounds
    const extra = bounds
      ? Math.max(0, -bounds.left, -bounds.top, bounds.right - w, bounds.bottom - h)
      : frame.pictureMode
        ? d / 2
        : 0
    const pad = outline ? extra + (d * reach) / 2 : 0
    // A large arrowhead spans five pen widths plus its own stroke.
    // Reserve the two-point marker floor for an open shape.
    const unit = markers?.length && !connector ? 8 / 3 : 2
    const arrows = outline && heads ? 3 * Math.max(unit, d) : 0
    // Guides can move handles, tails and curved paths beyond the
    // declared frame. The control hull only sizes the capture.
    for (const { bounds, fill, stroke } of paths) {
      if (!bounds || !((fill && (brush || bitmap)) || (stroke && outline))) continue
      const dx = Math.max(0, -bounds.left, bounds.right - w)
      const dy = Math.max(0, -bounds.top, bounds.bottom - h)
      if (Number.isFinite(dx + dy))
        bleed = Math.max(bleed, capture ? Math.hypot(dx, dy) : Math.max(dx, dy))
    }
    if (maskShadow)
      await outerShadow(
        projected ? projected.ctx : c,
        maskShadow,
        color(maskShadow, theme, color(effectRef, theme)),
        w,
        h,
        combined || (shapeMask && markers?.length) ? Math.max(pad, arrows) + bleed : pad,
        async (ctx) => {
          if (shapeMask) return ink(ctx, true)
          for (const part of paths) await fillPart(ctx, part, true)
          border(ctx)
        },
        shapeMask || projected ? shadowFrame : undefined,
      )
    if (capture) {
      const text = reflection ? frame.reflectText?.(rect) : undefined
      const margin = Math.max(pad, arrows, text?.pad ?? 0) + bleed
      if (radius > 0) {
        const p = margin + radius
        const mask = effectMask(c, -p, -p, w + 2 * p, h + 2 * p)
        if (mask) {
          await ink(mask.ctx, true)
          mask.glow(color(glow, theme, color(effectRef, theme)), radius)
        }
      }
      if (reflection)
        await reflect(
          c,
          reflection,
          w,
          h,
          margin,
          arrows ? [arrowRadius(head, d), arrowRadius(tail, d)] : undefined,
          async (ctx) => {
            await ink(ctx)
            text?.paint(ctx)
          },
        )
    }
  }
  await ink(projected ? projected.ctx : c)
  if (projected) projected.draw()
  return rect

  async function ink(out: Context, maskOnly = false) {
    // Isolate picture transparency and compound line gaps before
    // lighting. Shadow masks need only the original coverage.
    const pad = outline ? d / 2 : 0
    const layer = isolate && !maskOnly && effectMask(out, -pad, -pad, w + 2 * pad, h + 2 * pad)
    const c = layer ? layer.ctx : out
    // All filled parts cast a single interior shadow beneath the pen.
    const inset =
      inner &&
      !maskOnly &&
      (brush || bitmap) &&
      effectMask(c, -bleed, -bleed, w + 2 * bleed, h + 2 * bleed)
    for (const part of paths) {
      const depth = frame.extrude && (connector ? outline : part.fill) ? frame.extrude : undefined
      if (depth && brush) sides(c, part.path, depth, w, h, brush)
      else if (part.fill && brush && frame.extrude === undefined)
        relief(c, props[0], part.path, false)
      const pending = fillPart(c, part)
      if (pending) await pending
      // Zero-area shapes can carry a fill but only their stroke casts a shadow.
      if (part.fill && brush && w && h) c.shadowColor = 'transparent'
      if (inset) await fillPart(inset.ctx, part)
      if (!cold && !light && part.fill && (brush || bitmap)) relief(c, props[0], part.path, true)
      if (depth && brush) {
        const model = get(pr, 'sp3d')
        const contour = px(num(model, 'contourW'))
        if (contour > 0) {
          c.save()
          c.lineWidth = contour
          c.strokeStyle = color(get(model, 'contourClr'), theme)
          c.stroke(part.path)
          c.restore()
        }
      }
      if (!inset && part.stroke && outline && !frame.pictureMode) outlinePath(c, part, outline)
    }
    if (inset) {
      const angle = (num(inner, 'dir') * Math.PI) / 10800000
      const dist = px(num(inner, 'dist'))
      inset.inside(
        color(inner, theme, color(effectRef, theme)),
        dist * Math.cos(angle),
        dist * Math.sin(angle),
        px(num(inner, 'blurRad')),
      )
      if (outline && !frame.pictureMode)
        for (const part of paths) if (part.stroke) outlinePath(c, part, outline)
    }
    border(c)
    if (light) {
      if (layer && compound) layer.shade(light)
      else if (!isolate || layer) light(c, !!layer)
    }
    if (layer) layer.draw()
    if (markers) {
      for (const draw of markers) draw(out)
    } else if (heads && outline && paths.some((p) => p.stroke)) {
      const angle = /^(bent|curved)Connector/.test(kind) ? 0 : Math.atan2(h, w + 2 * shift)
      const tailAngle = /Connector[24]$/.test(kind) ? Math.atan2(1, slope) : angle
      arrow(out, head, -shift, 0, angle + Math.PI)
      arrow(out, tail, w + shift, h, tailAngle)
    }
  }
}
