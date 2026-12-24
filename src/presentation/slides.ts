import { storyboard, shapeId, hiddenParagraphs } from './storyboard.js'
import type { Timeline } from './timing.js'
import type { Storyboard } from '../api.js'
import { LegacyParts } from '../container/legacy.js'
import { slideColor } from '../drawing/colors.js'
import { paintShape } from '../drawing/shape.js'
import { table } from './table.js'
import { tableBounds } from './legacy/table.js'
import { supportedMath } from '../drawing/math.js'
import { project } from '../drawing/effects.js'
import { diagram } from '../drawing/diagram.js'
import { chartPart, drawChart } from '../charts/chart.js'
import { pages, type PaintContext } from '../render/pages.js'
import {
  attr,
  children,
  get,
  num,
  type Parts,
  px,
  rel,
  yes,
  type NodeRef,
} from '../container/package.js'
import { color, fillNode, matrix, paint, type Context, type Theme } from '../drawing/style.js'
import type { TextRect } from '../drawing/geometry.js'
import { Images } from '../drawing/images.js'
import { text } from '../drawing/text.js'

const tree = (root: NodeRef) => get(root, 'cSld', 'spTree')
const placeholder = (shape: NodeRef) =>
  get(
    children(shape).find((n) => n.localName.startsWith('nv')),
    'nvPr',
    'ph',
  )
const off = (e: NodeRef, key: string) => ['0', 'false'].includes(attr(e, key) ?? '')
const titleType = (type: string) => type === 'title' || type === 'ctrTitle'

// Measure the complete group transform in slide units, excluding canvas fit.
// In the transformed text frame the x axis sets the baseline direction.
// Remove scale and shear around its centre, preserving rotation and flips.
function textFrame(
  page: PaintContext,
  width: number,
  height: number,
  scale: number,
  reflow: 'legacy' | 'drawing' | undefined,
) {
  const ctx = page.canvas
  let sx = scale,
    sy = scale,
    shear = 0
  if (reflow) {
    const { a, b, c, d } = page.inverse.multiply(ctx.getTransform())
    const horizontal = Math.hypot(a, b)
    const vertical = Math.abs(a * d - b * c) / horizontal
    // OfficeArtChildAnchor uses the parent FSPGR's arbitrary coordinates,
    // whereas MS-PPT TextCFException.fontSize is always in points. Even a
    // very small child-to-slide ratio must be removed from legacy text.
    const ordinary =
      horizontal >= 1 / 16 && horizontal <= 16 && vertical >= 1 / 16 && vertical <= 16
    if (ordinary || reflow === 'legacy') {
      const skew = (a * c + b * d) / (horizontal * horizontal)
      if (
        horizontal > 0 &&
        vertical > 0 &&
        Number.isFinite(width * horizontal + height * vertical + Math.abs(skew / vertical))
      ) {
        sx = horizontal
        sy = vertical
        shear = skew
      }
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
  slideNumber: number,
  c: Context,
  width: number,
  height: number,
  hidden?: ReadonlySet<string>,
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
    // PowerPoint compatibility: masterClrMapping inherits the nearest
    // effective mapping, including a layout override on the way to the master.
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
  const background = bg ? color(bgRef, theme, '#ffffff') : slideColor(theme, 'bg1')
  c.fillStyle = paint(c, theme, bgFill, width, height, background) ?? background
  c.fillRect(0, 0, width, height)
  if (bgFill?.localName === 'blipFill') await images.draw(c, bgFill, width, height, theme)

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
        const supported =
          supportedMath(choice) || choice?.getElementsByTagNameNS('*', 'relIds').length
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
      const id = hidden && !inherited ? shapeId(shape) : undefined
      if (id && hidden?.has(id)) continue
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
      let textBounds: TextRect = [0, 0, w, h]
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
          Math.abs(sx - sy) <= 0.05 * Math.max(sx, sy) && ratio >= 1 / 16 && ratio <= 16
            ? ratio
            : groupScale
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
        if (chart) await drawChart(page, pkg, chart, theme, w, h, images, undefined, 'presentation')
        const diagramRef = get(data, 'relIds')
        if (diagramRef) await diagram(page, pkg, images, diagramRef, theme, w, h)
        const preview =
          get(data, 'oleObj', 'pic', 'blipFill') ??
          get(data, 'oleObj')?.getElementsByTagNameNS('*', 'blipFill')[0]
        if (preview) await images.draw(c, preview, w, h, theme)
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
            groupScale,
          )
        }
      } else {
        textBounds = await paintShape(c, theme, images, bgFill, {
          shape,
          chain,
          pr,
          props,
          groupFill,
          groupScale,
          w,
          h,
        })
      }
      c.restore()
      if (get(shape, 'txBody')) {
        const [dx, dy, tw, th] = textBounds
        c.translate(dx + (tw - w) / 2, dy + (th - h) / 2)
        const frame = textFrame(
          page,
          tw,
          th,
          groupScale,
          depth === 0 || get(props[0], 'scene3d')
            ? undefined
            : pkg instanceof LegacyParts
              ? 'legacy'
              : 'drawing',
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
          undefined,
          false,
          hidden && id ? hiddenParagraphs(hidden, id) : undefined,
          {
            number: slideNumber,
            standalone:
              !inherited &&
              !ph &&
              shape.localName === 'sp' &&
              !(pkg instanceof LegacyParts) &&
              !shape.closest('*|grpSp'),
          },
        )
      }
      c.restore()
    }
  }
  if (!off(slide, 'showMasterSp') && !off(layout, 'showMasterSp')) await layer(tree(master), true)
  await layer(tree(layout), true)
  await layer(tree(slide), false)
}

export function slidesDocument(pkg: Parts, main: string, legacy?: Map<string, () => Timeline>) {
  const pres = pkg.xml(main),
    size = get(pres, 'sldSz')
  const width = px(num(size, 'cx')),
    height = px(num(size, 'cy'))
  if (!pres || pres.localName !== 'presentation' || !(width > 0 && height > 0))
    throw Error('Invalid presentation')
  const slides = children(get(pres, 'sldIdLst'), 'sldId').map((n) =>
    pkg.link(main, undefined, rel(n)),
  )
  const images = new Images(pkg)
  const firstNumber = num(pres, 'firstSlideNum', 1)
  const sizeOf = () => ({ width, height, top: 0, bottom: 0 })
  let cached: Storyboard | null | undefined
  const draw = (index: number, page: PaintContext, hidden?: ReadonlySet<string>) =>
    render(
      page,
      pkg,
      images,
      pres,
      slides[index],
      firstNumber + index,
      page.canvas,
      width,
      height,
      hidden,
    )
  return {
    width,
    height,
    storyboard(): Storyboard | undefined {
      if (cached === undefined) cached = storyboard(pkg, slides, sizeOf, draw, legacy) ?? null
      return cached ?? undefined
    },
    ...pages(slides.length, sizeOf, draw),
  }
}
