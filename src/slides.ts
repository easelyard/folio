import { tableBounds } from './pptTable'
import { supportedMath } from './math'
import { accent } from './chartData'
import { project, relief, reflect } from './effects'
import { diagram } from './diagram'
import { chartPart, drawChart } from './chart'
import { pages, type PaintContext } from './pages'
import { attr, children, get, num, Package, type Parts, px, rel, yes, type NodeRef } from './package'
import { color, fillNode, matrix, paint, stroke, tint, type Context, type Theme } from './style'
import { paths, arrow, textRect } from './geometry'
import { Images } from './images'
import { text } from './text'

const tree = (root: NodeRef) => get(root, 'cSld', 'spTree')
const placeholder = (shape: NodeRef) =>
  get(
    children(shape).find((n) => n.localName.startsWith('nv')),
    'nvPr',
    'ph',
  )
const off = (e: NodeRef, key: string) => ['0', 'false'].includes(attr(e, key) ?? '')
const titleType = (type: string) => type === 'title' || type === 'ctrTitle'

// Medium Style 2 accent variants are built into Office and often have
// only a GUID in the package. Explicit tableStyle parts always take priority.
const medium2 = [
  '5C22544A-7EE6-4342-B048-85BDC9FD1C3A',
  '21E4AEA4-8DFA-4A89-87EB-49C32662AFDA',
  'F5AB1C69-6EDB-4FF4-983F-18BD219EF322',
  '00A15C55-8517-42AA-B614-E9B94910E393',
  '7DF18680-E054-41AD-8BC1-D1AEF772440D',
  '93296810-A885-4BE3-A3E7-6D5BEEA58F35',
]
function table(
  page: PaintContext,
  c: Context,
  theme: Theme,
  tbl: Element,
  w: number,
  h: number,
  styles: NodeRef,
) {
  const options = get(tbl, 'tblPr')
  // tblStyleLst.def is a creation default. Region flags alone do not
  // select a style for a table that only carries direct cell formatting.
  const id = get(options, 'tableStyleId')?.textContent?.trim()
  const style =
    get(options, 'tableStyle') ??
    (id ? children(styles, 'tblStyle').find((n) => attr(n, 'styleId') === id) : undefined)
  const builtIn = !style && id ? medium2.indexOf(id.replace(/[{}]/g, '').toUpperCase()) : -1
  const mapped = attr(theme.map, 'accent' + (builtIn + 1))?.match(/^accent([1-6])$/)
  const base = accent(theme, mapped ? Number(mapped[1]) - 1 : Math.max(0, builtIn))
  const headerFont = tbl.ownerDocument.createElement('tcTxStyle')
  headerFont.setAttribute('b', '1')
  const white = headerFont.appendChild(tbl.ownerDocument.createElement('srgbClr'))
  white.setAttribute('val', 'FFFFFF')
  const enabled = (key: string) => yes(attr(options, key))
  // The frame is a placement box, not a bitmap viewport. Resolve columns
  // to its width and allow natural line heights to expand the declared rows.
  const rows = children(tbl, 'tr')
  const cols = children(get(tbl, 'tblGrid'), 'gridCol').map((n) => Math.max(0, px(num(n, 'w'))))
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0)
  const total = sum(cols)
  if (total > 0 && w > 0) for (let i = 0; i < cols.length; i++) cols[i] *= w / total
  const heights = rows.map((n) => Math.max(0, px(num(n, 'h')) || h / rows.length))
  const drawRows = rows.map(() => Array<() => void>())
  for (const [i, tr] of rows.entries()) {
    let x = 0
    for (const [j, tc] of children(tr, 'tc').entries()) {
      if (!yes(attr(tc, 'hMerge')) && !yes(attr(tc, 'vMerge'))) {
        const a = sum(cols.slice(j, j + Math.max(1, num(tc, 'gridSpan', 1))))
        const last = Math.min(rows.length, i + Math.max(1, Math.floor(num(tc, 'rowSpan', 1))))
        const cellHeight = () => sum(heights.slice(i, last))
        const props = get(tc, 'tcPr') ?? tc
        const regions = [
          i === 0 && enabled('firstRow') ? 'firstRow' : '',
          i === rows.length - 1 && enabled('lastRow') ? 'lastRow' : '',
          j === 0 && enabled('firstCol') ? 'firstCol' : '',
          j === cols.length - 1 && enabled('lastCol') ? 'lastCol' : '',
          enabled('bandRow') ? ((i + Number(enabled('firstRow'))) % 2 ? 'band2H' : 'band1H') : '',
          enabled('bandCol') ? ((j + Number(enabled('firstCol'))) % 2 ? 'band2V' : 'band1V') : '',
          'wholeTbl',
        ]
          .map((key) => get(style, key))
          .filter(Boolean)
        const cells = regions.map((n) => get(n, 'tcStyle'))
        const header =
          (i === 0 && enabled('firstRow')) ||
          (j === 0 && enabled('firstCol')) ||
          (i === rows.length - 1 && enabled('lastRow')) ||
          (j === cols.length - 1 && enabled('lastCol'))
        const tx =
          regions.map((n) => get(n, 'tcTxStyle')).find(Boolean) ??
          (builtIn >= 0 && header && !fillNode(props) ? headerFont : undefined)
        const localFill = fillNode(props) ?? cells.map((n) => fillNode(get(n, 'fill'))).find(Boolean)
        const ref = cells.map((n) => get(n, 'fillRef')).find(Boolean)
        const left = x
        const body = get(tc, 'txBody')
        const natural = text(page, c, theme, [body], [], tx, a, cellHeight(), false, props, true) ?? 0
        heights[last - 1] += Math.max(0, natural - cellHeight())
        drawRows[i].push(() => {
          const b = cellHeight()
          c.save()
          c.translate(left, 0)
          const stripe =
            (enabled('bandRow') && (i + Number(enabled('firstRow'))) % 2 === 0) ||
            (enabled('bandCol') && (j + Number(enabled('firstCol'))) % 2 === 0)
          const fill =
            builtIn >= 0 && !localFill && !ref
              ? header
                ? base
                : tint(base, stripe ? 0.4 : 0.2)
              : paint(c, theme, localFill ?? matrix(theme, ref), a, b, color(ref, theme))
          if (fill) {
            c.fillStyle = fill
            c.fillRect(0, 0, a, b)
          }
          for (const [side, x1, y1, x2, y2] of [
            ['L', 0, 0, 0, b],
            ['T', 0, 0, a, 0],
            ['R', a, 0, a, b],
            ['B', 0, b, a, b],
          ] as const) {
            const border =
              side === 'L'
                ? j
                  ? 'insideV'
                  : 'left'
                : side === 'T'
                  ? i
                    ? 'insideH'
                    : 'top'
                  : side === 'R'
                    ? j + 1 < cols.length
                      ? 'insideV'
                      : 'right'
                    : i + 1 < rows.length
                      ? 'insideH'
                      : 'bottom'
            const edge = cells.map((n) => get(n, 'tcBdr', border)).find(Boolean)
            const direct = get(props, 'ln' + side)
            const fallback = builtIn >= 0 && !direct && !edge
            if (fallback) {
              c.strokeStyle = 'white'
              c.lineWidth = side === 'B' && i === 0 && enabled('firstRow') ? 3 : 1
              c.setLineDash([])
            }
            if (fallback || stroke(c, theme, direct ?? get(edge, 'ln'), get(edge, 'lnRef'))) {
              c.beginPath()
              c.moveTo(x1, y1)
              c.lineTo(x2, y2)
              c.stroke()
            }
          }
          text(page, c, theme, [body], [], tx, a, b, false, props)
          c.restore()
        })
      }
      x += cols[j] ?? 0
    }
  }
  for (const [i, draw] of drawRows.entries()) {
    for (const render of draw) render()
    c.translate(0, heights[i])
  }
}

// Measure the complete group transform in slide units, excluding canvas fit.
// In the transformed text frame the x axis sets the baseline direction.
// Remove scale and shear around its centre, preserving rotation and flips.
function textFrame(page: PaintContext, width: number, height: number, scale: number, reflow: boolean) {
  const ctx = page.canvas
  let sx = scale,
    sy = scale,
    shear = 0
  if (reflow) {
    const { a, b, c, d } = page.inverse.multiply(ctx.getTransform())
    const horizontal = Math.hypot(a, b)
    const vertical = Math.abs(a * d - b * c) / horizontal
    // Extreme scales typically map an illustration's internal coordinates.
    if (horizontal >= 1 / 16 && horizontal <= 16 && vertical >= 1 / 16 && vertical <= 16) {
      sx = horizontal
      sy = vertical
      shear = (a * c + b * d) / (sx * sx)
    }
  }
  const w = width * sx,
    h = height * sy
  ctx.transform(1 / sx, 0, -shear / sy, 1 / sy, 0, 0)
  ctx.translate(-w / 2, -h / 2)
  return { w, h }
}

async function render(
  page: PaintContext,
  pkg: Parts,
  images: Images,
  pres: Element,
  path: string,
  c: Context,
  width: number,
  height: number,
) {
  const layoutPath = pkg.link(path, 'slideLayout')
  const masterPath = pkg.link(layoutPath, 'slideMaster')
  const slide = pkg.xml(path),
    layout = pkg.xml(layoutPath),
    master = pkg.xml(masterPath)
  if (!slide) throw Error('Missing slide')
  const theme: Theme = {
    fonts: pkg.fonts,
    root: get(pkg.xml(pkg.link(masterPath, 'theme')), 'themeElements'),
    map:
      get(slide, 'clrMapOvr', 'overrideClrMapping') ??
      get(layout, 'clrMapOvr', 'overrideClrMapping') ??
      get(master, 'clrMap'),
  }
  const layoutShapes = new Map<number, Element>(),
    masterShapes = new Map<string, Element>()
  for (const shape of children(tree(layout))) {
    const ph = placeholder(shape)
    if (ph) layoutShapes.set(num(ph, 'idx'), shape)
  }
  for (const shape of children(tree(master))) {
    const type = attr(placeholder(shape), 'type')
    if (type) masterShapes.set(type, shape)
  }
  const bg = [slide, layout, master].map((n) => get(n, 'cSld', 'bg')).find(Boolean)
  const bgRef = get(bg, 'bgRef')
  const bgFill = fillNode(get(bg, 'bgPr')) ?? matrix(theme, bgRef)
  c.fillStyle = paint(c, theme, bgFill, width, height, color(bgRef, theme, '#ffffff')) ?? '#ffffff'
  c.fillRect(0, 0, width, height)
  if (bgFill?.localName === 'blipFill') await images.draw(c, bgFill, width, height)

  async function layer(
    parent: NodeRef,
    inherited: boolean,
    depth = 0,
    groupFill: NodeRef = fillNode(get(parent, 'grpSpPr')),
    groupScale = 1,
  ) {
    if (depth > 48) throw Error('Excessive group nesting')
    const tableLayout = parent && tableBounds(parent, page, theme, groupScale)
    for (const shape of children(parent)) {
      if (shape.localName === 'AlternateContent') {
        const choice = get(shape, 'Choice')
        const supported = supportedMath(choice) || choice?.getElementsByTagNameNS('*', 'relIds').length
        await layer(
          supported ? choice : (get(shape, 'Fallback') ?? choice),
          inherited,
          depth + 1,
          groupFill,
          groupScale,
        )
        continue
      }
      if (!['sp', 'pic', 'cxnSp', 'grpSp', 'graphicFrame'].includes(shape.localName)) continue
      const ph = placeholder(shape)
      if (inherited && ph) continue
      if (yes(attr(get(shape.firstElementChild, 'cNvPr'), 'hidden'))) continue
      const lp = ph ? layoutShapes.get(num(ph, 'idx')) : undefined
      const type = attr(ph, 'type') ?? attr(placeholder(lp), 'type') ?? 'obj'
      const title = titleType(type)
      const masterType = title
        ? 'title'
        : ['obj', 'subTitle', 'pic', 'chart', 'tbl'].includes(type)
          ? 'body'
          : type
      const mp = ph ? masterShapes.get(masterType) : undefined
      const chain = [shape, lp, mp]
      const props = chain.map((n) => get(n, 'spPr') ?? get(n, 'grpSpPr'))
      const xf = get(shape, 'xfrm') ?? props.map((n) => get(n, 'xfrm')).find(Boolean)
      if (!xf) continue
      const origin = get(xf, 'off'),
        extent = get(xf, 'ext')
      const cell = tableLayout?.get(shape)
      const w = Math.max(0, px(num(extent, 'cx'))),
        h = cell?.height ?? Math.max(0, px(num(extent, 'cy')))
      c.save()
      c.translate(px(num(origin, 'x')) + w / 2, (cell?.y ?? px(num(origin, 'y'))) + h / 2)
      c.rotate((num(xf, 'rot') * Math.PI) / 10800000)
      project(c, props[0])
      c.save()
      c.scale(yes(attr(xf, 'flipH')) ? -1 : 1, yes(attr(xf, 'flipV')) ? -1 : 1)
      c.translate(-w / 2, -h / 2)
      const pr = props.find((n) => get(n, 'prstGeom') || get(n, 'custGeom'))
      if (shape.localName === 'grpSp') {
        const size = get(xf, 'chExt'),
          pos = get(xf, 'chOff')
        const cw = px(num(size, 'cx')),
          ch = px(num(size, 'cy'))
        const sx = cw ? w / cw : 1,
          sy = ch ? h / ch : 1
        c.scale(sx, sy)
        // Retain the uniform stroke and legacy-table compensation. Text in
        // native slide groups resolves both axes once at its final frame.
        const ratio = groupScale * Math.sqrt(sx * sy)
        const nextScale =
          Math.abs(sx - sy) <= 0.05 * Math.max(sx, sy) && ratio >= 1 / 16 && ratio <= 16 ? ratio : groupScale
        c.translate(-px(num(pos, 'x')), -px(num(pos, 'y')))
        const own = fillNode(get(shape, 'grpSpPr'))
        await layer(
          shape,
          inherited,
          depth + 1,
          !own || own.localName === 'grpFill' ? groupFill : own,
          nextScale,
        )
      } else if (shape.localName === 'graphicFrame') {
        const data = get(shape, 'graphic', 'graphicData')
        const ref = get(data, 'chart')
        const chart = ref && chartPart(pkg, ref)
        if (chart) drawChart(page, pkg, chart, theme, w, h, undefined, 20)
        const diagramRef = get(data, 'relIds')
        if (diagramRef) await diagram(page, pkg, images, diagramRef, theme, w, h)
        const preview =
          get(data, 'oleObj', 'pic', 'blipFill') ??
          get(data, 'oleObj')?.getElementsByTagNameNS('*', 'blipFill')[0]
        if (preview) await images.draw(c, preview, w, h)
        const tbl = get(data, 'tbl')
        if (tbl) {
          c.scale(1 / groupScale, 1 / groupScale)
          table(
            page,
            c,
            theme,
            tbl,
            w * groupScale,
            h * groupScale,
            pkg.xml(pkg.link(pkg.paths.get(pres.ownerDocument)!, 'tableStyles')),
          )
        }
      } else {
        const style = chain.map((n) => get(n, 'style')).find(Boolean)
        const ref = get(style, 'fillRef'),
          lineRef = chain.map((n) => get(n, 'style', 'lnRef')).find(Boolean)
        const own = get(shape, 'blipFill') ?? props.map(fillNode).find(Boolean) ?? matrix(theme, ref)
        const fill = yes(attr(shape, 'useBgFill')) ? bgFill : own?.localName === 'grpFill' ? groupFill : own
        const brush =
          yes(attr(shape, 'useBgFill')) && !bgFill
            ? '#ffffff'
            : paint(c, theme, fill, w, h, color(ref, theme))
        const lines = props.map((n) => get(n, 'ln')).filter(Boolean)
        const line = lines[0]
        const kind = attr(get(pr, 'prstGeom'), 'prst') ?? ''
        const connector =
          shape.localName === 'cxnSp' || /^(line|lineInv|(?:straight|bent|curved)Connector[1-5])$/.test(kind)
        const outline = stroke(c, theme, line, lineRef, {
          inherited: lines.slice(1),
          connector,
          scale: groupScale,
        })
        const effects = props.map((n) => get(n, 'effectLst')).find(Boolean)
        const effectRef = get(style, 'effectRef')
        const effectStyle = children(get(theme.root, 'fmtScheme', 'effectStyleLst'))[
          num(effectRef, 'idx') - 1
        ]
        const shadow = get(effects ?? get(effectStyle, 'effectLst'), 'outerShdw')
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
        const geometry = paths(pr, w, h, connector)
        const reflection = get(effects ?? get(effectStyle, 'effectLst'), 'reflection')
        if (reflection)
          await reflect(c, reflection, w, h, async (ctx) => {
            for (const part of geometry)
              if (part.fill) {
                if (brush) {
                  ctx.fillStyle = brush
                  ctx.fill(part.path)
                }
                if (fill?.localName === 'blipFill') {
                  ctx.save()
                  ctx.clip(part.path)
                  await images.draw(ctx, fill, w, h)
                  ctx.restore()
                }
              }
          })
        for (const part of geometry) {
          if (part.fill && brush) relief(c, props[0], part.path, false)
          if (part.fill && brush) {
            c.fillStyle = brush
            c.fill(part.path)
          }
          if (part.fill && fill?.localName === 'blipFill') {
            c.save()
            c.clip(part.path)
            await images.draw(c, fill, w, h)
            c.restore()
          }
          if (part.fill && brush) c.shadowColor = 'transparent'
          if (part.fill) relief(c, props[0], part.path, true)
          if (part.stroke && outline) c.stroke(part.path)
        }
        if (outline) {
          const angle = /^(bent|curved)Connector/.test(kind) ? 0 : Math.atan2(h, w)
          const tail = /Connector[24]$/.test(kind) ? Math.PI / 2 : angle
          arrow(c, get(line, 'headEnd'), 0, 0, angle + Math.PI)
          arrow(c, get(line, 'tailEnd'), w, h, tail)
        }
      }
      c.restore()
      if (get(shape, 'txBody')) {
        const [dx, dy, tw, th] = textRect(pr, w, h)
        c.translate(dx + (tw - w) / 2, dy + (th - h) / 2)
        const frame = textFrame(
          page,
          tw,
          th,
          groupScale,
          depth > 0 && pkg instanceof Package && !get(props[0], 'scene3d'),
        )
        const key = title ? 'titleStyle' : ph && masterType === 'body' ? 'bodyStyle' : 'otherStyle'
        text(
          page,
          c,
          theme,
          chain.map((n) => get(n, 'txBody')),
          [get(master, 'txStyles', key), get(pres, 'defaultTextStyle')],
          chain.map((n) => get(n, 'style', 'fontRef')).find(Boolean),
          frame.w,
          frame.h,
          title,
        )
      }
      c.restore()
    }
  }
  if (!off(slide, 'showMasterSp') && !off(layout, 'showMasterSp')) await layer(tree(master), true)
  await layer(tree(layout), true)
  await layer(tree(slide), false)
}

export function slidesDocument(pkg: Parts, main: string) {
  const pres = pkg.xml(main),
    size = get(pres, 'sldSz')
  const width = px(num(size, 'cx')),
    height = px(num(size, 'cy'))
  if (!pres || pres.localName !== 'presentation' || !(width > 0 && height > 0))
    throw Error('Invalid presentation')
  const slides = children(get(pres, 'sldIdLst'), 'sldId').map((n) => pkg.link(main, undefined, rel(n)))
  const images = new Images(pkg)
  const sizeOf = () => ({ width, height, top: 0, bottom: 0 })
  return {
    width,
    height,
    ...pages(slides.length, sizeOf, (index, page) =>
      render(page, pkg, images, pres, slides[index], page.canvas, width, height),
    ),
  }
}
