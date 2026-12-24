import { attr, children, get, num, px, rel, type Parts } from './package'
import { paths } from './geometry'
import { color, fillNode, paint, stroke, type Theme } from './style'
import { record, type PaintContext } from './pages'
import { text } from './text'
import type { Images } from './images'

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
  const id = attr(ext, 'relId') ?? rel(ext)
  const drawing = pkg.xml(
    pkg.link(path, undefined, id) || pkg.link(path, 'diagramDrawing') || pkg.link(base, 'diagramDrawing'),
  )
  const root = get(drawing, 'spTree')
  const c = page.canvas
  c.save()
  c.beginPath()
  c.rect(0, 0, w, h)
  c.clip()
  const nodes = children(root).filter((n) => ['sp', 'cxnSp', 'pic'].includes(n.localName))
  if (nodes.length) {
    const xf = get(root, 'grpSpPr', 'xfrm')
    const size = get(xf, 'chExt') ?? get(xf, 'ext')
    const pos = get(xf, 'chOff')
    c.scale(w / (px(num(size, 'cx')) || w || 1), h / (px(num(size, 'cy')) || h || 1))
    c.translate(-px(num(pos, 'x')), -px(num(pos, 'y')))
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
      c.translate(x + width / 2, y + height / 2)
      c.rotate((num(transform, 'rot') * Math.PI) / 10800000)
      c.translate(-width / 2, -height / 2)
      const fill = get(n, 'blipFill') ?? fillNode(pr)
      const brush = paint(c, theme, fill, width, height)
      const outline = stroke(c, theme, get(pr, 'ln'))
      for (const shape of paths(pr, width, height, n.localName === 'cxnSp')) {
        if (shape.fill && brush) {
          c.fillStyle = brush
          c.fill(shape.path)
        }
        if (fill?.localName === 'blipFill') {
          c.save()
          c.clip(shape.path)
          await images.draw(c, fill, width, height)
          c.restore()
        }
        if (outline && shape.stroke) c.stroke(shape.path)
      }
      const tx = get(n, 'txXfrm'),
        txOff = get(tx, 'off'),
        txExt = get(tx, 'ext')
      if (txOff) c.translate(px(num(txOff, 'x')) - x, px(num(txOff, 'y')) - y)
      text(
        page,
        c,
        theme,
        [get(n, 'txBody') ?? get(n, 't')],
        [],
        get(n, 'style', 'fontRef'),
        px(num(txExt, 'cx')) || width,
        px(num(txExt, 'cy')) || height,
      )
      c.restore()
    }
  } else {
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
    c.font = font + 'px Arial, sans-serif'
    c.textBaseline = 'middle'
    c.textAlign = 'left'
    for (const [i, entry] of entries.entries()) {
      const x = Math.min(w * 0.4, Math.max(1, entry.depth) * font)
      const y = (i + 0.5) * spacing
      const width = Math.min(w - x, c.measureText(entry.label).width)
      c.fillStyle = color(undefined, theme, '#245482')
      c.fillRect(x - font * 0.7, y - font * 0.15, font * 0.3, font * 0.3)
      c.fillText(entry.label, x, y, width)
      record(page, entry.label, x, y - font / 2, width, font)
    }
  }
  c.restore()
}
