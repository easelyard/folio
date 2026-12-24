import type { Images } from '../drawing/images.js'
import { geometry, fillPath } from '../drawing/presets.js'
import { text } from '../drawing/text.js'
import { children, get, num, px, rel, type Parts } from '../container/package.js'
import { type PaintContext } from '../render/pages.js'
import { fillNode, paint, stroke, type Theme } from '../drawing/style.js'
import { type RangeLookup } from './model.js'
import { chartContext } from './tools.js'
import { chartBounds } from './legend.js'
import { layoutPlot } from './layout.js'
import { paintAxes } from './axes.js'
import { paintCartesian } from './cartesian.js'
import { paintRadial } from './radial.js'
import { dataLabels } from './labels.js'
export function chartPart(pkg: Parts, ref: Element) {
  const path = pkg.paths.get(ref.ownerDocument)
  if (path) return pkg.xml(pkg.link(path, undefined, rel(ref)))
}

export async function drawChart(
  page: PaintContext,
  pkg: Parts,
  space: Element,
  theme: Theme,
  w: number,
  h: number,
  images: Images,
  lookup?: RangeLookup,
  defaultSize = 13,
) {
  const chart = get(space, 'chart')
  if (!chart || w < 1 || h < 1) return
  const c = page.canvas
  c.save()
  c.beginPath()
  c.rect(0, 0, w, h)
  c.clip()
  c.textBaseline = 'middle'
  c.textAlign = 'left'
  c.direction = 'ltr'
  c.letterSpacing = '0px'
  try {
    const ctx = chartContext(page, space, chart, theme, w, h, defaultSize, lookup)
    const background = fillNode(get(space, 'spPr'))
    if (!background || background.localName !== 'noFill') {
      c.fillStyle = paint(c, theme, background, w, h) ?? '#fff'
      c.fillRect(0, 0, w, h)
    }

    if (background?.localName === 'blipFill') await images.draw(c, background, w, h, theme)
    const plot = layoutPlot(ctx, chartBounds(ctx))
    if (!plot) return
    const picture = get(chart, 'plotArea', 'spPr', 'blipFill')
    if (picture) {
      c.save()
      try {
        c.translate(plot.l, plot.t)
        c.beginPath()
        c.rect(0, 0, plot.width, plot.height)
        c.clip()
        await images.draw(c, picture, plot.width, plot.height, theme)
      } finally {
        c.restore()
      }
    }
    const axisLabels = paintAxes(ctx, plot)
    const output = dataLabels(ctx, plot)
    // Paths clip to the plot. Symbols and labels paint above the data in chart space.
    paintCartesian(ctx, plot, output)
    paintRadial(ctx, plot, output)
    for (const render of axisLabels) render()
    for (const render of output.labels) render()
  } finally {
    c.restore()
  }
  chartOverlay(page, pkg, space, theme, w, h)
}
// Chart DrawingML annotations are positioned in chart-relative coordinates.
function chartOverlay(
  page: PaintContext,
  pkg: Parts,
  space: Element,
  theme: Theme,
  w: number,
  h: number,
) {
  const id = rel(get(space, 'userShapes'))
  if (!id) return
  const base = pkg.paths.get(space.ownerDocument)!
  const drawing = pkg.xml(pkg.link(base, undefined, id))
  const c = page.canvas
  for (const anchor of children(drawing)) {
    const node = get(anchor, 'sp') ?? get(anchor, 'cxnSp')
    if (!node) continue
    const coordinate = (corner: string, key: string) =>
      Number(get(anchor, corner, key)?.textContent ?? 0)
    const x = w * coordinate('from', 'x'),
      y = h * coordinate('from', 'y')
    const width = get(anchor, 'to')
      ? w * coordinate('to', 'x') - x
      : px(num(get(anchor, 'ext'), 'cx'))
    const height = get(anchor, 'to')
      ? h * coordinate('to', 'y') - y
      : px(num(get(anchor, 'ext'), 'cy'))
    if (!Number.isFinite(x + y + width + height) || width < 0 || height < 0) continue
    const pr = get(node, 'spPr')
    c.save()
    c.beginPath()
    c.rect(0, 0, w, h)
    c.clip()
    c.translate(x, y)
    const brush = paint(c, theme, fillNode(pr), width, height)
    const outline = stroke(c, theme, width, height, get(pr, 'ln'))
    const { paths, rect } = geometry(pr, width, height, node.localName === 'cxnSp')
    for (const part of paths) {
      if (brush) fillPath(c, part, brush)
      if (part.stroke && outline) c.stroke(part.path)
    }
    c.translate(rect[0], rect[1])
    text(page, c, theme, [get(node, 'txBody')], [], get(node, 'style', 'fontRef'), rect[2], rect[3])
    c.restore()
  }
}
