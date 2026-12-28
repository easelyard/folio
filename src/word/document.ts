import { presetWarnings } from '../fonts/fallback.js'
import { paintCell, uprightCell } from './vertical.js'
import { reportSlots } from './fontSlots.js'
import { FeatureHost } from './features.js'
import { paintShape } from '../drawing/shape.js'
import { applyFont, paintAdvance, paintText } from '../render/advances.js'
import { floatingLayers, paintLayers } from './legacy/pictures.js'
import { ascent, cellHeight, runCell, selectionBaseline, type TextItem } from './characters.js'
import type { Font } from './styles.js'
import type { Item, Side } from './model.js'
import { drawBorders } from './borders.js'
import { diagram } from '../drawing/diagram.js'
import { drawFormula } from '../drawing/math.js'
import { chartPart, drawChart } from '../charts/chart.js'
import { get, num, attr, yes, type Parts } from '../container/package.js'
import { pages, prepareText, record, type PaintContext } from '../render/pages.js'
import { Images } from '../drawing/images.js'
import { paginate, type PaperPage } from './pagination.js'
import { pageTextBoxes } from './textBox.js'
import { paintTextPath } from './vml.js'
import { displayText, leaderUnitsPerPixel, positionDots } from './typography.js'
import { fillNode, type Theme } from '../drawing/style.js'

// ST_Underline reverses the order of "dash" and "dot" in heavy styles.
// Divide a six-point repeat among the dash, dots and equal gaps.
function underlineDash(kind: string) {
  const repeat = (6 * 96) / 72
  const gap = repeat / 3
  if (kind === 'dotted' || kind === 'dottedHeavy') return [repeat / 4, repeat / 4]
  if (kind === 'dash' || kind === 'dashedHeavy') return [2 * gap, gap]
  if (kind === 'dashLong' || kind === 'dashLongHeavy') return [4 * gap, gap]
  if (kind === 'dotDash' || kind === 'dashDotHeavy') {
    const dot = repeat / 6
    return [3 * dot, dot, dot, dot]
  }
  if (kind === 'dotDotDash' || kind === 'dashDotDotHeavy') {
    const dot = repeat / 8
    return [3 * dot, dot, dot, dot, dot, dot]
  }
  return []
}

function underline(
  c: CanvasRenderingContext2D,
  font: Font,
  x: number,
  y: number,
  w: number,
  topWeight?: number,
) {
  const kind = font.underline
  if (!kind || kind === 'none' || !(w > 0)) return
  const base = topWeight ?? Math.max(0.8, font.size * 0.05)
  const wave = kind === 'wave' || kind === 'wavyDouble' || kind === 'wavyHeavy'
  const double = kind === 'double' || kind === 'wavyDouble'
  const heavy = kind.endsWith('Heavy') || kind === 'thick'
  let weight = base
  if (wave) weight = ((heavy ? 4 : 1) * base) / 3
  else if (double && topWeight === undefined) weight /= 2
  else if (heavy) weight *= topWeight === undefined ? 1.8 : 2
  const amplitude = kind === 'wavyDouble' ? weight : base
  // Shared rules and inline pictures supply the top of the first stroke.
  if (topWeight !== undefined) y += weight / 2 + (double ? amplitude : 0)
  c.save()
  c.strokeStyle = font.underlineColor ?? font.ink
  c.lineWidth = weight
  c.lineCap = 'butt'
  c.lineDashOffset = 0
  c.setLineDash(underlineDash(kind))
  c.beginPath()
  for (const offset of double ? [-amplitude, amplitude] : [0]) {
    const center = y + offset
    c.moveTo(x, center)
    if (!wave) {
      c.lineTo(x + w, center)
      continue
    }
    // A heavy wave changes only the pen. Keep parallel waves in phase
    // and cap the number of half waves for very long runs.
    const step = Math.max(2 * base, w / 2048)
    for (let i = 0; i * step < w; i++) {
      const start = x + i * step
      const t = Math.min(1, (w - i * step) / step)
      const rise = (i % 2 ? -2 : 2) * amplitude * t
      // End the final arc at the measured edge without compressing it.
      c.quadraticCurveTo(
        start + (t * step) / 2,
        center + rise,
        start + t * step,
        center + 2 * rise * (1 - t),
      )
    }
  }
  c.stroke()
  c.restore()
}

function paintUnderline(
  c: CanvasRenderingContext2D,
  item: Readonly<Item>,
  font: Font,
  x = item.x,
  y = item.y,
  width = item.width,
  height = item.height,
) {
  const rule = item.underlineRule
  const frame = item.kind === 'image' ? item.picture?.underline : undefined
  const top = y + (rule?.top ?? (frame ? height + frame.descent / 2 : height * 0.98))
  const size = rule?.weight ?? (frame ? font.size * 0.05 : undefined)
  if (item.underlineSpans) {
    for (const [start, length] of item.underlineSpans)
      underline(c, font, x + start, top, length, size)
  } else underline(c, font, x, top, width, size)
}

function drawLeaders(
  paint: PaintContext,
  item: Readonly<TextItem>,
  x: number,
  y: number,
  width: number,
) {
  const { leader, leaderAdvance, font } = item
  if (!leader || !leaderAdvance) return
  const c = paint.canvas
  const scale = applyFont(c, font)
  if (font.vertical) {
    const count = Math.min(1024, Math.floor(width / Math.max(1, leaderAdvance)))
    if (count > 0) paintText(c, leader.repeat(count), x, y, scale, width)
    return
  }
  // Fit complete glyph cells between the rounded tab edges. Use page
  // coordinates so margins and nested text-box offsets retain the phase.
  const origin = paint.inverse.multiply(c.getTransform()).e
  const step = Math.round(leaderAdvance * leaderUnitsPerPixel)
  const local = item.leaderPrint
  const margin = local ? positionDots(x + origin - local.x) : 0
  const first = local ? margin + local.start : Math.round((x + origin) * leaderUnitsPerPixel)
  const last = local ? margin + local.end : Math.round((x + origin + width) * leaderUnitsPerPixel)
  const start = Math.ceil(first / step)
  const end = Math.floor(last / step)
  const count = Math.min(1024, end - start)
  for (let i = 0; i < count; i++) {
    const left = ((start + i) * step) / leaderUnitsPerPixel - origin
    paintAdvance(c, leader, font, left, y, undefined, scale)
  }
}

function drawRun(
  paint: PaintContext,
  item: Readonly<TextItem>,
  host: FeatureHost,
  vertical: boolean,
  selectable = true,
) {
  const { canvas: c } = paint
  const { font, text, width } = item
  const offset = selectionBaseline(font.size)

  if (font.background) {
    const box = runCell(item)
    c.fillStyle = font.background
    c.fillRect(box.x, box.y, width, box.height)
  }
  if (font.vertical) {
    // MS-OI29500 §2.1.75: rotate this run left, keeping its baseline
    // and text selection in the local coordinate system.
    c.save()
    try {
      c.translate(item.x, item.y + item.height)
      c.rotate(-Math.PI / 2)
      paintRun(0, ascent(font) - offset, item.height, font.size)
      if (selectable) record(paint, text, 0, 0, item.height, cellHeight(font))
    } finally {
      c.restore()
    }
  } else {
    paintRun(item.x, item.y, width, item.height)
    if (selectable) record(paint, text, item.x, item.y, width, item.height)
  }
  function paintRun(x: number, y: number, w: number, height: number) {
    c.fillStyle = font.ink
    const inkX = x + (item.inkOffset ?? 0)
    const rtl = item.rtl ?? font.rtl
    const scoped = font.noLigatures || rtl || font.syntheticItalic
    if (scoped) c.save()
    try {
      if (rtl) c.direction = 'rtl'
      // Word's simulated italic moves the top of the outline to the
      // right by one third of its height. Keep the baseline fixed.
      if (font.syntheticItalic) c.transform(1, 0, -1 / 3, 1, (y + offset) / 3, 0)
      if (font.noLigatures) c.textRendering = 'optimizeSpeed'
      if (text === '\t') {
        drawLeaders(paint, item, x, y + offset, w)
      } else if (vertical && !font.vertical && uprightCell(text)) {
        paintCell(c, displayText(text, font), font, inkX, y + offset)
      } else if (item.latinSpans) {
        host.paintLetters(c, displayText(text, font), font, item.latinSpans, inkX, y + offset)
      } else if (item.caseSpans) {
        for (const span of item.caseSpans) {
          const glyphs = displayText(text.slice(span.start, span.end), span.font)
          host.paint(c, glyphs, span.font, inkX + span.x, y + offset)
        }
      } else host.paint(c, displayText(item.joinedText ?? text, font), font, inkX, y + offset)
    } finally {
      if (scoped) c.restore()
    }
    if (font.underline) paintUnderline(c, item, font, x, y, w, height)
    if (font.strike) c.fillRect(x, y + 0.55 * height, w, Math.max(0.8, height * 0.05))
  }
}

// A Word picture keeps the outer extent for placement and text flow.
// Fit its drawing transform from the unrotated top left. This applies
// to both the direct bitmap path and the shape path, excluding groups.
function pictureSize(fill: Element, width: number, height: number) {
  const pic = fill.localName === 'blipFill' ? fill.parentElement : fill
  if (pic?.localName === 'pic' && pic.parentElement?.localName === 'graphicData') {
    const ext = get(pic, 'spPr', 'xfrm', 'ext')
    const cx = num(ext, 'cx'),
      cy = num(ext, 'cy')
    if (cx > 0 && cy > 0 && Number.isSafeInteger(cx) && Number.isSafeInteger(cy)) {
      const scale = Math.min(width / cx, height / cy)
      return { w: scale * cx, h: scale * cy }
    }
  }
  return { w: width, h: height }
}

async function draw(
  page: PaperPage,
  paint: PaintContext,
  images: Images,
  pkg: Parts,
  theme: Theme,
) {
  const report = presetWarnings(pkg.fonts)
  const c = paint.canvas
  c.fillStyle = '#fff'
  c.fillRect(0, 0, page.size.width, page.size.height)
  prepareText(c, 'alphabetic')
  type ImageItem = Extract<Item, { kind: 'image' }>
  const floating = (item: ImageItem) =>
    !!item.wrap || !!item.textBox || floatingLayers.has(item.fill)
  const order = (item: ImageItem) =>
    floatingLayers.get(item.fill)?.order ?? num(item.fill.closest('*|anchor'), 'relativeHeight')
  async function image(item: ImageItem, mirror = 1, groupFill?: Element) {
    c.save()
    c.translate(item.x, item.y)
    const frame = item.picture
    const scale = frame ? item.width / frame.advance : 1
    const width = frame ? frame.width * scale : item.width
    const height = frame ? frame.height * scale : item.height
    const left = frame ? (item.width - width) / 2 + frame.x * scale : 0
    const top = frame ? (item.height - height) / 2 + frame.y * scale : 0
    const { w, h } = pictureSize(item.fill, width, height)
    const clip = frame?.clip
    const pic = item.fill.localName === 'pic'
    const group = item.fill.localName === 'wgp' || item.fill.localName === 'grpSp'
    if (
      clip &&
      (pic || top < clip.y || (clip.height !== undefined && top + h > clip.y + clip.height))
    ) {
      // Allow overhang on either side and below a flexible line.
      c.beginPath()
      c.rect(
        -page.size.width,
        clip.y,
        item.width + page.size.width * 2,
        clip.height ?? page.size.height,
      )
      c.clip()
    } else if (item.clipTop) {
      c.beginPath()
      c.rect(0, item.clipTop, item.width, item.height - item.clipTop)
      c.clip()
    }
    if (frame) c.translate(left, top)
    const legacy = floatingLayers.get(item.fill)
    if (legacy?.layers.length) await paintLayers(c, theme, images, legacy.layers)
    else if (item.fill.localName === 'textpath')
      paintTextPath(paint, item.fill, w, h, page.even, pkg.fonts)
    else if (item.fill.localName === 'wsp' || pic || group) {
      const shape = item.fill,
        pr = get(shape, group ? 'grpSpPr' : 'spPr'),
        xf = get(pr, 'xfrm')
      const flipX = yes(attr(xf, 'flipH')) ? -1 : 1
      const flipY = yes(attr(xf, 'flipV')) ? -1 : 1
      c.translate(w / 2, h / 2)
      c.rotate((num(xf, 'rot') * Math.PI) / 10800000)
      c.scale(flipX, flipY)
      c.translate(-w / 2, -h / 2)
      const direction = mirror * flipX * flipY
      if (group) {
        const own = fillNode(pr)
        const fill = !own || own.localName === 'grpFill' ? groupFill : own
        // XML order defines the layers inside a single floating object.
        for (const child of item.textBox ?? []) {
          if (child.kind === 'image') await image(child, direction, fill)
        }
      } else {
        c.save()
        const inset = Math.min(item.penInset ?? 0, w / 2, h / 2)
        if (inset) c.translate(inset, inset)
        const [x, y, width, height] = await paintShape(c, theme, images, undefined, {
          shape,
          pr,
          props: [pr],
          chain: [shape],
          groupFill,
          groupScale: 1 / scale,
          pictureMode: pic ? 'document' : undefined,
          w: w - 2 * inset,
          h: h - 2 * inset,
        })
        c.restore()
        if (item.textBox) {
          const textWidth = width + 2 * inset
          // Undo reflection on the local horizontal axis. A vertical
          // flip then reads as a half turn.
          c.translate(x + (direction < 0 ? textWidth : 0), y)
          c.scale(direction, 1)
          if (item.textOffset) c.translate(item.textOffset.x, item.textOffset.y)
          c.beginPath()
          c.rect(0, 0, textWidth, item.textBottom ?? height + 2 * inset)
          c.clip()
          await paintItems(item.textBox)
        }
      }
    } else if (item.fill.localName === 'chart') {
      const chart = chartPart(pkg, item.fill)
      if (chart) await drawChart(paint, pkg, chart, theme, item.width, item.height, images)
    } else if (item.fill.localName === 'relIds')
      await diagram(paint, pkg, images, item.fill, theme, item.width, item.height)
    else await images.draw(c, item.fill, w, h, theme)
    c.restore()
    // Paint the entire advance, including effects, outside the bitmap clip.
    if (frame?.underline) paintUnderline(c, item, frame.underline.font)
  }
  async function paintItems(items: Item[], vertical = false, borderOrder?: readonly Side[]) {
    const layers = items.filter(
      (item): item is ImageItem => item.kind === 'image' && floating(item),
    )
    layers.sort((a, b) => order(a) - order(b))
    for (const item of layers) if (item.behind) await image(item)
    for (const item of items) {
      if (item.kind === 'image' && item.behind && !floating(item)) await image(item)
    }
    const host = new FeatureHost()
    try {
      for (const item of items) {
        const { x, y, width, height } = item
        if (item.kind === 'image') {
          if (!item.behind && !floating(item)) {
            host.close()
            if (vertical) {
              c.save()
              try {
                c.translate(x, y + height)
                c.rotate(-Math.PI / 2)
                await image({ ...item, x: 0, y: 0, width: height, height: width })
              } finally {
                c.restore()
              }
            } else await image(item)
          }
        } else if (item.kind === 'formula') {
          drawFormula(paint, item.box, x, y + item.box.above * item.scale, width)
        } else if (item.kind === 'rect') {
          if (item.fill) {
            c.fillStyle = item.fill
            c.fillRect(x, y, width, height)
          }
          drawBorders(c, item, borderOrder)
        } else if (item.ruby) {
          const { column } = item.ruby
          for (const [index, part] of item.ruby.parts.entries()) {
            const base = !!column && index < column.baseCount
            drawRun(
              paint,
              { ...part, x: x + part.x, y: y + part.y },
              host,
              vertical && (base || !column?.sideways),
              base,
            )
            if (report) reportSlots(part.font, part.text, report)
          }
          if (!column) record(paint, item.text, x + item.ruby.left, y, item.ruby.width, height)
        } else {
          drawRun(paint, item, host, vertical)
          if (report) reportSlots(item.font, item.text, report)
        }
      }
    } finally {
      host.close()
    }
    for (const item of layers) if (!item.behind) await image(item)
  }
  if (!page.vertical && !page.frames) {
    await paintItems(paint.compact ? page.items : page.header.concat(page.items, page.footer))
    return
  }
  if (!paint.compact) await paintItems(page.header)
  if (page.vertical) {
    const { physical } = page.vertical
    const behind = (item: Item) => item.kind === 'image' && item.behind
    if (physical.some(behind)) await paintItems(physical.filter(behind))
    c.save()
    try {
      c.translate(page.size.width, 0)
      c.rotate(Math.PI / 2)
      await paintItems(page.items, true)
    } finally {
      c.restore()
    }
    if (physical.length) await paintItems(physical.filter((item) => !behind(item)))
  } else await paintItems(page.items)
  for (const { turn, vertical, x, y, width, height, items, clip } of page.frames ?? []) {
    c.save()
    try {
      c.beginPath()
      c.rect(clip.x, clip.y, clip.width, clip.height)
      c.clip()
      c.translate(x + (turn > 0 ? width : 0), y + (turn < 0 ? height : 0))
      if (turn) c.rotate((turn * Math.PI) / 2)
      // At frame corners the physically horizontal rule covers
      // the vertical one, including when the paragraph is turned.
      await paintItems(
        items,
        vertical,
        turn ? ['top', 'bottom', 'left', 'right'] : ['left', 'right', 'top', 'bottom'],
      )
    } finally {
      c.restore()
    }
  }
  if (!paint.compact) await paintItems(page.footer)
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
    (i, page) => draw(output[i], page, images, pkg, theme),
  )
}
