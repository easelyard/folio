import { paintShape } from '../drawing/shape.js'
import { paintText } from '../render/advances.js'
import { floatingLayers, paintLayers } from './legacy/pictures.js'
import { ascent, cellHeight, runCell, type TextItem } from './characters.js'
import type { Font } from './styles.js'
import type { Item } from './model.js'
import { drawBorders } from './borders.js'
import { diagram } from '../drawing/diagram.js'
import { drawFormula } from '../drawing/math.js'
import { chartPart, drawChart } from '../charts/chart.js'
import { get, num, attr, yes, type Parts } from '../container/package.js'
import { pages, record, type PaintContext } from '../render/pages.js'
import { Images } from '../drawing/images.js'
import { fontContext } from './typography.js'
import { paginate, type PaperPage } from './pagination.js'
import { pageTextBoxes } from './textBox.js'
import type { Theme } from '../drawing/style.js'
function underline(c: CanvasRenderingContext2D, font: Font, x: number, y: number, w: number) {
  const kind = font.underline
  if (!kind || w <= 0) return
  const weight = Math.max(0.8, font.size * 0.05) * (/heavy|thick/i.test(kind) ? 1.8 : 1)
  c.save()
  c.strokeStyle = font.underlineColor ?? font.ink
  c.lineWidth = weight
  if (/dotted/i.test(kind)) c.setLineDash([weight, weight * 1.5])
  else if (/dash/i.test(kind)) c.setLineDash([weight * 4, weight * 2])
  c.beginPath()
  for (const offset of /double/i.test(kind) ? [-weight, weight] : [0]) {
    c.moveTo(x, y + offset)
    if (/wav/i.test(kind)) {
      const step = Math.max(2, weight * 3, w / 2048)
      for (let i = 0; i * step < w; i++) {
        const start = x + i * step,
          end = Math.min(x + w, start + step)
        c.quadraticCurveTo(
          (start + end) / 2,
          y + offset + (i % 2 ? -2 : 2) * weight,
          end,
          y + offset,
        )
      }
    } else c.lineTo(x + w, y + offset)
  }
  c.stroke()
  c.restore()
}

function drawRun(paint: PaintContext, item: TextItem, text: string) {
  const { canvas: c } = paint
  const { font } = item
  const scale = fontContext(c, font)
  const advance = (s: string) => (c.measureText(s).width / scale) * font.widthScale

  const w = item.field ? advance(text) : item.width
  if (font.background) {
    const box = runCell(item)
    c.fillStyle = font.background
    c.fillRect(box.x, box.y, w, box.height)
  }
  if (font.vertical) {
    // MS-OI29500 §2.1.75: rotate this run left, keeping its baseline
    // and text selection in the local coordinate system.
    c.save()
    try {
      c.translate(item.x, item.y + item.height)
      c.rotate(-Math.PI / 2)
      paintRun(0, ascent(font) - font.size * 0.86, item.height, font.size)
      record(paint, text, 0, 0, item.height, cellHeight(font))
    } finally {
      c.restore()
    }
  } else {
    paintRun(item.x, item.y, w, item.height)
    record(paint, text, item.x, item.y, w, item.height)
  }
  function paintRun(x: number, y: number, w: number, height: number) {
    c.fillStyle = font.ink
    const inkX = x + (item.inkOffset ?? 0)
    if (text === '\t') {
      const mark =
        item.leader === 'dot'
          ? '.'
          : item.leader === 'hyphen'
            ? '-'
            : item.leader === 'middleDot'
              ? '·'
              : item.leader === 'underscore'
                ? '_'
                : ''
      if (mark) {
        const count = Math.min(1024, Math.floor(w / Math.max(1, advance(mark))))
        if (count > 0) paintText(c, mark.repeat(count), x, y + font.size * 0.86, scale, w)
      }
    } else if (font.widthScale !== 1) {
      c.save()
      c.translate(inkX, 0)
      c.scale(font.widthScale, 1)
      paintText(c, text, 0, y + font.size * 0.86, scale)
      c.restore()
    } else paintText(c, text, inkX, y + font.size * 0.86, scale)
    if (font.underline === 'words') {
      for (const word of text.matchAll(/\S+/gu)) {
        const start = advance(text.slice(0, word.index))
        underline(c, font, x + start, y + height * 0.98, advance(word[0]))
      }
    } else if (font.underline) underline(c, font, x, y + height * 0.98, w)
    if (font.strike) c.fillRect(x, y + 0.55 * height, w, Math.max(0.8, height * 0.05))
  }
}

async function draw(
  page: PaperPage,
  total: number,
  paint: PaintContext,
  images: Images,
  pkg: Parts,
  theme: Theme,
) {
  const items = paint.compact ? page.items : page.header.concat(page.items, page.footer)
  const c = paint.canvas
  c.fillStyle = '#fff'
  c.fillRect(0, 0, page.size.width, page.size.height)
  c.textBaseline = 'alphabetic'
  c.textAlign = 'left'
  c.direction = 'ltr'
  type ImageItem = Extract<Item, { kind: 'image' }>
  const floating = (item: ImageItem) => !!item.textBox || floatingLayers.has(item.fill)
  const order = (item: ImageItem) =>
    floatingLayers.get(item.fill)?.order ?? num(item.fill.closest('*|anchor'), 'relativeHeight')
  async function image(item: ImageItem) {
    c.save()
    c.translate(item.x, item.y)
    const legacy = floatingLayers.get(item.fill)
    if (legacy?.layers.length) await paintLayers(c, theme, images, legacy.layers)
    else if (item.fill.localName === 'wsp') {
      const shape = item.fill,
        pr = get(shape, 'spPr'),
        xf = get(pr, 'xfrm')
      const { width: w, height: h } = item
      const flipX = yes(attr(xf, 'flipH')) ? -1 : 1
      const flipY = yes(attr(xf, 'flipV')) ? -1 : 1
      c.translate(w / 2, h / 2)
      c.rotate((num(xf, 'rot') * Math.PI) / 10800000)
      c.save()
      c.scale(flipX, flipY)
      c.translate(-w / 2, -h / 2)
      const [x, y, width, height] = await paintShape(c, theme, images, undefined, {
        shape,
        pr,
        props: [pr],
        chain: [shape],
        groupFill: undefined,
        groupScale: 1,
        w,
        h,
      })
      c.restore()
      if (item.textBox) {
        // Mirror the frame's position while keeping its glyphs readable.
        c.translate(flipX * (x + (width - w) / 2), flipY * (y + (height - h) / 2))
        c.translate(-width / 2, -height / 2)
        c.beginPath()
        c.rect(0, 0, width, height)
        c.clip()
        await paintItems(item.textBox)
      }
    } else if (item.fill.localName === 'chart') {
      const chart = chartPart(pkg, item.fill)
      if (chart) await drawChart(paint, pkg, chart, theme, item.width, item.height, images)
    } else if (item.fill.localName === 'relIds')
      await diagram(paint, pkg, images, item.fill, theme, item.width, item.height)
    else await images.draw(c, item.fill, item.width, item.height, theme)
    c.restore()
  }
  async function paintItems(items: Item[]) {
    const layers = items.filter(
      (item): item is ImageItem => item.kind === 'image' && floating(item),
    )
    layers.sort((a, b) => order(a) - order(b))
    for (const item of layers) if (item.behind) await image(item)
    for (const item of items) {
      if (item.kind === 'image' && item.behind && !floating(item)) await image(item)
    }
    for (const item of items) {
      const { x, y, width, height } = item
      if (item.kind === 'image') {
        if (!item.behind && !floating(item)) await image(item)
      } else if (item.kind === 'formula') {
        drawFormula(paint, item.box, x, y + item.box.above * item.scale, width)
      } else if (item.kind === 'rect') {
        if (item.fill) {
          c.fillStyle = item.fill
          c.fillRect(x, y, width, height)
        }
        drawBorders(c, item)
      } else {
        const text = item.field
          ? String(
              item.field === 'PAGE'
                ? page.number
                : item.field === 'SECTIONPAGES'
                  ? page.section.count
                  : total,
            )
          : item.text
        drawRun(paint, item, text)
      }
    }
    for (const item of layers) if (!item.behind) await image(item)
  }
  await paintItems(items)
}

export function wordDocument(pkg: Parts, path: string) {
  const body = get(pkg.xml(path), 'body')
  if (!body) throw Error('Missing Word document body')
  const output = paginate(pkg, path, body)
  for (const page of output) pageTextBoxes(page)
  const images = new Images(pkg)
  const theme = {
    fonts: pkg.fonts,
    root: get(pkg.xml(pkg.link(path, 'theme')), 'themeElements'),
    map: undefined,
  }
  return pages(
    output.length,
    (i) => output[i].size,
    (i, page) => draw(output[i], output.length, page, images, pkg, theme),
  )
}
