import { outlinePath } from './compound.js'
import { slideColor } from './colors.js'
import { fillOverlay, relief, reflect } from './effects.js'
import { attr, children, get, num, px, yes, type NodeRef } from '../container/package.js'
import { color, fillNode, matrix, paint, stroke, type Context, type Theme } from './style.js'
import { geometry, fillPath, arrow } from './presets.js'
import { Images } from './images.js'

interface ShapeFrame {
  shape: Element
  props: NodeRef[]
  chain: NodeRef[]
  pr: NodeRef
  groupFill: NodeRef
  groupScale: number
  w: number
  h: number
}
export async function paintShape(
  c: Context,
  theme: Theme,
  images: Images,
  bgFill: NodeRef,
  frame: ShapeFrame,
) {
  const { shape, chain, pr, props, groupFill, groupScale, w, h } = frame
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
  })
  const effects = throughReference('effectRef')
    .map((n) => get(n, 'effectLst'))
    .find(Boolean)
  const effectRef = refs.map((n) => get(n, 'effectRef')).find(Boolean)
  const effectStyle = children(get(theme.root, 'fmtScheme', 'effectStyleLst'))[
    num(effectRef, 'idx') - 1
  ]
  const effectList = effects ?? get(effectStyle, 'effectLst')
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
  const shadow = get(effectList, 'outerShdw')
  if (shadow) {
    const m = c.getTransform()
    const scale = Math.hypot(m.a, m.b)
    const angle = (num(shadow, 'dir') * Math.PI) / 10800000
    const dist = px(num(shadow, 'dist')) * scale
    c.shadowColor = color(shadow, theme, color(effectRef, theme))
    c.shadowBlur = Math.min(256, scale * px(num(shadow, 'blurRad')) * 0.75)
    c.shadowOffsetX = dist * Math.cos(angle)
    c.shadowOffsetY = dist * Math.sin(angle)
  }
  const { paths, rect } = geometry(pr, w, h, connector, typeof outline === 'string')
  const reflection = get(effectList, 'reflection')
  if (reflection)
    await reflect(c, reflection, w, h, async (ctx) => {
      for (const part of paths)
        if (part.fill) {
          if (brush) fillPath(ctx, part, brush)
          else if (bitmap) {
            ctx.save()
            ctx.clip(part.path)
            await images.draw(ctx, bitmap, w, h, theme)
            ctx.restore()
          }
        }
    })
  for (const part of paths) {
    if (part.fill && brush) relief(c, props[0], part.path, false)
    if (brush) fillPath(c, part, brush)
    else if (part.fill && bitmap) {
      c.save()
      c.clip(part.path)
      await images.draw(c, bitmap, w, h, theme)
      c.restore()
    }
    if (part.fill && brush) c.shadowColor = 'transparent'
    if (part.fill && (brush || bitmap)) relief(c, props[0], part.path, true)
    if (part.stroke && outline) outlinePath(c, part, outline)
  }
  if (outline && paths.some((p) => p.stroke)) {
    const angle = /^(bent|curved)Connector/.test(kind) ? 0 : Math.atan2(h, w)
    const tail = /Connector[24]$/.test(kind) ? Math.PI / 2 : angle
    arrow(c, get(line, 'headEnd'), 0, 0, angle + Math.PI)
    arrow(c, get(line, 'tailEnd'), w, h, tail)
  }
  return rect
}
