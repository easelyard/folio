import type { Images } from '../drawing/images.js'
import { geometry, fillPath } from '../drawing/presets.js'
import { text } from '../drawing/text.js'
import { chartEx, readExtended } from './extended.js'
import { paintExtended } from './extendedPlot.js'
import { attr, children, get, num, px, rel, yes, type Parts } from '../container/package.js'
import { layoutCanvas, type PaintContext } from '../render/pages.js'
import { fillNode, paint, stroke, type Theme } from '../drawing/style.js'
import { type RangeLookup } from './model.js'
import { chartContext } from './tools.js'
import { chartBounds } from './legend.js'
import { layoutPlot } from './layout.js'
import { bar3D } from './bar3d.js'
import { paintAxes } from './axes.js'
import { paintCartesian } from './cartesian.js'
import { paintRadial } from './radial.js'
import { dataLabels } from './labels.js'

// The same alternate can wrap a slide object, Word drawing or worksheet anchor.
// Keep the fallback fill with its owner document for local relationship lookup.
export function chartPart(pkg: Parts, ref: Element) {
  const path = pkg.paths.get(ref.ownerDocument)
  if (!path) return
  const link = pkg.link(path, undefined, rel(ref))
  if (!chartEx(ref)) return pkg.xml(link)
  const fallback = get(ref.closest('*|Choice')?.parentElement, 'Fallback')
  const pic = fallback?.getElementsByTagNameNS('*', 'pic')[0]
  const hidden = yes(attr(get(pic?.firstElementChild, 'cNvPr'), 'hidden'))
  const fill = hidden
    ? undefined
    : (get(pic, 'blipFill') ?? fallback?.getElementsByTagNameNS('*', 'imagedata')[0])
  let space: Element | undefined
  try {
    space = pkg.xml(link)
  } catch {
    // An unreadable optional chart part need not suppress its saved picture.
  }
  return fill ? { space, fill } : space
}

export async function drawChart(
  page: PaintContext,
  pkg: Parts,
  source: Element | { space: Element | undefined; fill: Element },
  theme: Theme,
  w: number,
  h: number,
  images: Images,
  lookup?: RangeLookup,
  host?: 'presentation' | 'worksheet',
) {
  if (w < 1 || h < 1) return
  const space = 'space' in source ? source.space : source
  const plotData = chartEx(space) ? readExtended(space, lookup) : undefined
  // A complete ChartEx plot supersedes its potentially stale bitmap.
  // The chart-level relationship is relative to the chart part (§2.24.3.15).
  if (plotData === null) return
  if (!plotData?.complete) {
    if ('fill' in source) {
      const image = await images.preview(source.fill, theme)
      if (image) return image.paint(page.canvas, w, h)
    }
    const id = chartEx(space) && attr(space, 'fallbackImg')
    if (space && id) {
      const image = await images.preview(space, theme, id)
      if (image) return image.paint(page.canvas, w, h)
    }
  }
  const chart = get(space, 'chart')
  if (!space || !chart) return
  const c = page.canvas
  const layout = layoutCanvas(page)
  // The detached layout canvas is shared with later text on the page.
  const kerning = layout.fontKerning
  c.save()
  c.beginPath()
  c.rect(0, 0, w, h)
  c.clip()
  try {
    if (plotData && get(space, 'clrMapOvr')) theme = { ...theme, map: get(space, 'clrMapOvr') }
    const ctx = chartContext(page, space, chart, theme, w, h, host, lookup)
    function frame(
      node: Element | undefined,
      x: number,
      y: number,
      width: number,
      height: number,
      outer = false,
    ) {
      const line = get(node, 'spPr', 'ln')
      if (!line) return
      c.save()
      c.translate(x, y)
      if (stroke(c, theme, width, height, line)) {
        const inset = outer ? Math.min(width, height, c.lineWidth) / 2 : 0
        c.strokeRect(inset, inset, width - 2 * inset, height - 2 * inset)
      }
      c.restore()
    }
    // With no chart-area properties a classic slide chart shows the shapes beneath it.
    const area = get(space, 'spPr')
    const background = fillNode(area)
    if ((area || !ctx.classic) && background?.localName !== 'noFill') {
      c.fillStyle = paint(c, theme, background, w, h) ?? '#fff'
      c.fillRect(0, 0, w, h)
    }

    if (background?.localName === 'blipFill') await images.draw(c, background, w, h, theme)
    if (plotData) {
      paintExtended(ctx, plotData, pkg)
      return frame(space, 0, 0, w, h, true)
    }
    const plot = layoutPlot(ctx, chartBounds(ctx))
    if (!plot) return frame(space, 0, 0, w, h, true)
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
    const output = dataLabels(ctx, plot)
    const axisLabels = plot.camera
      ? bar3D(ctx, plot, plot.first, output, plot.camera)
      : paintAxes(ctx, plot)
    if (!plot.camera) {
      // Paths clip to the plot. Symbols and labels paint above the data in chart space.
      paintCartesian(ctx, plot, output)
      paintRadial(ctx, plot, output)
    }
    frame(get(chart, 'plotArea'), plot.l, plot.t, plot.width, plot.height)
    for (const render of axisLabels) render()
    for (const render of output.labels) render()
    frame(space, 0, 0, w, h, true)
  } finally {
    layout.fontKerning = kerning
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
    const { paths, rect } = geometry(pr, width, height, { connector: node.localName === 'cxnSp' })
    for (const part of paths) {
      if (brush) fillPath(c, part, brush)
      if (part.stroke && outline) c.stroke(part.path)
    }
    c.translate(rect[0], rect[1])
    text(page, c, theme, [get(node, 'txBody')], [], get(node, 'style', 'fontRef'), rect[2], rect[3])
    c.restore()
  }
}
