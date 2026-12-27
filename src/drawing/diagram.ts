import { paintShape } from './shape.js'
import { diagramCamera } from './diagramCamera.js'
import { hierarchy } from './hierarchy.js'
import { attr, children, get, num, px, rel, yes, type Parts } from '../container/package.js'
import { color, fillNode, type Theme } from './style.js'
import { layoutCanvas, prepareText, record, type PaintContext } from '../render/pages.js'
import { fontIdentity } from '../fonts/metrics.js'
import { applyFont, measureAdvance, paintAdvance } from '../render/advances.js'
import { text } from './text.js'
import type { Images } from './images.js'

// DiagramDrawing is the producer's persisted layout. Preserve its own part
// as the image relationship base, even when invoked from a Word story.
export async function diagram(
  page: PaintContext,
  pkg: Parts,
  images: Images,
  ref: Element,
  theme: Theme,
  w: number,
  h: number,
) {
  const base = pkg.paths.get(ref.ownerDocument)!
  const path = pkg.link(base, undefined, rel(ref, 'dm'))
  const data = pkg.xml(path)
  const ext = data?.getElementsByTagNameNS('*', 'dataModelExt')[0]
  const id = attr(ext, 'relId') ?? rel(ext, 'relId') ?? rel(ext)
  // The persisted drawing may be related from the model or its host. The
  // host can contain several diagrams, so a type-only host lookup is unsafe.
  const target = id
    ? pkg.link(path, 'diagramDrawing', id) || pkg.link(base, 'diagramDrawing', id)
    : pkg.link(path, 'diagramDrawing')
  const drawing = target ? pkg.xml(target) : undefined
  const root = get(drawing, 'spTree')
  const c = page.canvas
  const nodes = children(root).filter((n) => ['sp', 'cxnSp', 'pic'].includes(n.localName))
  function clip(pad = 0) {
    pad = Math.min(Math.max(w, h), Math.max(0, pad))
    c.beginPath()
    c.rect(-pad, -pad, w + 2 * pad, h + 2 * pad)
    c.clip()
  }
  c.save()
  if (nodes.length) {
    const group = get(root, 'grpSpPr')
    const camera = get(group, 'scene3d')
      ? undefined
      : diagramCamera(pkg, base, ref, data, nodes, w, h)
    const groupFill = fillNode(group)
    const xf = get(group, 'xfrm')
    const size = get(xf, 'chExt') ?? get(xf, 'ext')
    const pos = get(xf, 'chOff')
    const sx = w / (px(num(size, 'cx')) || w || 1)
    const sy = h / (px(num(size, 'cy')) || h || 1)
    const left = px(num(pos, 'x')),
      top = px(num(pos, 'y'))
    for (const n of nodes) {
      const pr = get(n, 'spPr'),
        transform = get(pr, 'xfrm')
      const off = get(transform, 'off'),
        ext = get(transform, 'ext')
      const width = px(num(ext, 'cx')),
        height = px(num(ext, 'cy'))
      const x = px(num(off, 'x')),
        y = px(num(off, 'y'))
      if (width < 0 || height < 0) continue
      c.save()
      const props = get(pr, 'sp3d')
      const depth = camera ? px(num(props, 'extrusionH')) : 0
      // The outer edge of the front face sits below the bevel's
      // raised center. DrawingML defaults its height to six points.
      const bevel = camera && get(props, 'bevelT')
      const inset = bevel ? Math.max(0, num(bevel, 'h', 76200)) : 0
      const extrusion = camera?.(
        c,
        (x - left) * sx,
        (y - top) * sy,
        width * sx,
        height * sy,
        px(num(props, 'z') - inset),
        depth,
      )
      // Shadows may extend past the diagram. Allow their reach only on
      // the node casting them, keeping adjacent pictures clipped.
      const shadow = get(pr, 'effectLst', 'outerShdw')
      const reach = px(num(shadow, 'blurRad') + num(shadow, 'dist')) * Math.max(sx, sy)
      clip(reach + depth)
      c.scale(sx, sy)
      c.translate(-left, -top)
      c.translate(x + width / 2, y + height / 2)
      const angle = (num(transform, 'rot') * Math.PI) / 10800000
      const horizontal = yes(attr(transform, 'flipH')) ? -1 : 1
      const vertical = yes(attr(transform, 'flipV')) ? -1 : 1
      c.save()
      c.rotate(angle)
      c.scale(horizontal, vertical)
      c.translate(-width / 2, -height / 2)
      const rect = await paintShape(c, theme, images, undefined, {
        shape: n,
        chain: [n],
        props: [pr],
        pr,
        groupFill,
        extrude: extrusion?.() ?? false,
        w: width,
        h: height,
      })
      c.restore()
      const body = get(n, 'txBody') ?? get(n, 't')
      if (body) {
        const tx = get(n, 'txXfrm'),
          txOff = get(tx, 'off'),
          txExt = get(tx, 'ext')
        // A coincident, axis-preserving txXfrm supplies orientation but
        // no independent text box. Keep the geometry's text rectangle in
        // shape space so its offset rotates with the shape, before insets.
        const rotation = num(tx, 'rot')
        const txX = txOff ? px(num(txOff, 'x')) - x : 0
        const txY = txOff ? px(num(txOff, 'y')) - y : 0
        const txW = txExt ? px(num(txExt, 'cx')) : width
        const txH = txExt ? px(num(txExt, 'cy')) : height
        const local =
          txX === 0 && txY === 0 && txW === width && txH === height && rotation % 10800000 === 0
        const [dx, dy, tw, th] = local ? rect : [txX, txY, txW, txH]
        // The independent text box is already positioned in diagram
        // space. Only its orientation inherits the shape's rotation.
        const cx = dx + (tw - width) / 2
        const cy = dy + (th - height) / 2
        if (!local) c.translate(cx, cy)
        c.rotate(angle)
        if (local) c.translate(horizontal * cx, vertical * cy)
        if (yes(attr(get(body, 'bodyPr'), 'upright'))) c.rotate(-angle)
        else {
          c.rotate((rotation * Math.PI) / 10800000)
          c.scale(yes(attr(tx, 'flipH')) ? -1 : 1, yes(attr(tx, 'flipV')) ? -1 : 1)
        }
        c.translate(-tw / 2, -th / 2)
        if (tw > 0 && th > 0) text(page, c, theme, [body], [], get(n, 'style', 'fontRef'), tw, th)
      }
      c.restore()
    }
  } else if (!data || !hierarchy(page, pkg, ref, data, theme, w, h, clip)) {
    clip()
    const points = children(get(data, 'ptLst'), 'pt').filter(
      (n) => !attr(n, 'type') || ['node', 'asst'].includes(attr(n, 'type')!),
    )
    const parent = new Map(
      children(get(data, 'cxnLst'), 'cxn')
        .filter((n) => !attr(n, 'type') || attr(n, 'type') === 'parOf')
        .map((n) => [attr(n, 'destId'), attr(n, 'srcId')]),
    )
    const entries = points
      .map((n) => {
        let depth = 0,
          id = attr(n, 'modelId')
        while (id && parent.has(id) && depth < 12) {
          id = parent.get(id)
          depth++
        }
        const label = children(get(n, 't'), 'p')
          .map((p) => Array.from(p.getElementsByTagNameNS('*', 't'), (t) => t.textContent).join(''))
          .join(' ')
        return { depth, label }
      })
      .filter((e) => e.label)
    const spacing = h / Math.max(1, entries.length)
    const font = Math.max(1, Math.min(20, spacing * 0.65))
    const identity = fontIdentity('Arial', theme.fonts)
    const face = {
      identity,
      face: font + 'px "' + (identity.alias ?? 'Arial') + '", sans-serif',
      size: font,
      spacing: 0,
      widthScale: 1,
    }
    const layout = layoutCanvas(page)
    const measureScale = applyFont(layout, face)
    prepareText(c, 'middle')
    const scale = applyFont(c, face)
    for (const [i, entry] of entries.entries()) {
      const x = Math.min(w * 0.4, Math.max(1, entry.depth) * font)
      const y = (i + 0.5) * spacing
      const measured = measureAdvance(layout, entry.label, face, { maxWidth: w - x }, measureScale)
      c.fillStyle = color(undefined, theme, '#245482')
      c.fillRect(x - font * 0.7, y - font * 0.15, font * 0.3, font * 0.3)
      paintAdvance(c, entry.label, face, x, y, measured, scale)
      record(page, entry.label, x, y - font / 2, measured.advance, font)
    }
  }
  c.restore()
}
