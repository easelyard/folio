import { storyboard, shapeId, hiddenParagraphs } from './storyboard.js'
import type { Timeline } from './timing.js'
import type { Storyboard } from '../api.js'
import { LegacyParts } from '../container/legacy.js'
import { slideColor } from '../drawing/colors.js'
import { paintShape, pictureTurn } from '../drawing/shape.js'
import { table } from './table.js'
import { tableBounds } from './legacy/table.js'
import { supportedMath } from '../drawing/math.js'
import { project } from '../drawing/effects.js'
import { diagram } from '../drawing/diagram.js'
import { chartChoice } from '../charts/extended.js'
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
import { pictureBullets } from './bullets.js'
import { Images } from '../drawing/images.js'
import { text, type TextLayout } from '../drawing/text.js'

const tree = (root: NodeRef) => get(root, 'cSld', 'spTree')
const placeholder = (shape: NodeRef) =>
  get(
    children(shape).find((n) => n.localName.startsWith('nv')),
    'nvPr',
    'ph',
  )
const off = (e: NodeRef, key: string) => ['0', 'false'].includes(attr(e, key) ?? '')
const titleType = (type: string) => type === 'title' || type === 'ctrTitle'

// Group extents describe a change of coordinates (MS-OI29500 §§2.1.1278–82).
// Factor the child axes into an orthonormal frame for point-sized text and
// an upper triangular map for geometry. Composing in logical space keeps
// both the canvas fit and arbitrarily small child units out of layout.
// Keep chOff in source units to subtract it before converting to pixels.
const slideSpace = { x: 1, y: 1, shear: 0, left: 0, top: 0, halfHeight: 0 }

// A picture stays rectangular in a nonuniformly scaled group. Size the
// frame before rotation and exchange its scales near odd quarter turns.
function pictureAxes({ x, y }: { x: number; y: number }, rotation: number) {
  const turn = pictureTurn(rotation)
  const a = (rotation * Math.PI) / 10800000
  return { x: turn ? y : x, y: turn ? x : y, skew: 0, u: Math.cos(a), v: Math.sin(a) }
}

function axes(space: typeof slideSpace, angle: number) {
  // Keep the unrotated factors in double precision. Canvas and DOMMatrix
  // scale operations can round an exactly fitting line below its width.
  if (!angle) return { x: space.x, y: space.y, skew: space.shear, u: 1, v: 0 }
  const { a, b, c, d } = new DOMMatrix([space.x, 0, space.shear, space.y, 0, 0]).rotateSelf(angle)
  const x = Math.hypot(a, b)
  if (!x) return
  const u = a / x,
    v = b / x
  // Rotation preserves area, so the new perpendicular extent is det / x.
  const y = (space.x * space.y) / x
  const skew = u * c + v * d
  return { x, y, skew, u, v }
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
  const bullets =
    pkg instanceof LegacyParts
      ? undefined
      : pictureBullets(images, theme, [slide, layout, master, get(pres, 'defaultTextStyle')])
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
    space = slideSpace,
    pictureParent?: { x: number; y: number; map: DOMMatrix },
  ) {
    if (depth > 48) throw Error('Excessive group nesting')
    if (!(space.x > 0 && space.y > 0)) return
    const tableLayout = parent && tableBounds(parent, page, theme, space.x, space.y)
    for (const shape of children(parent)) {
      if (shape.localName === 'AlternateContent') {
        const extended = chartChoice(shape)
        const choice = extended ?? get(shape, 'Choice')
        const supported =
          extended || supportedMath(choice) || choice?.getElementsByTagNameNS('*', 'relIds').length
        await layer(
          supported ? choice : (get(shape, 'Fallback') ?? choice),
          inherited,
          depth + 1,
          groupFill,
          space,
          pictureParent,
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
      const rawW = Math.max(0, px(num(extent, 'cx'))),
        rawH = cell?.height ?? Math.max(0, px(num(extent, 'cy')))
      const localX = px(num(origin, 'x') - space.left) + rawW / 2
      const localY = (cell ? cell.y - px(space.top) : px(num(origin, 'y') - space.top)) + rawH / 2
      const picture = shape.localName === 'pic'
      const rotation = num(xf, 'rot')
      const scale = picture && pictureParent ? pictureParent : space
      const cx = localX * scale.x + (picture ? 0 : (localY - space.halfHeight) * space.shear)
      const cy = localY * scale.y
      const unit = picture ? pictureAxes(scale, rotation) : axes(space, rotation / 60000)
      if (!unit) continue
      const { x, y, skew, u, v } = unit
      const w = rawW * x,
        h = rawH * y
      if (!(y > 0) || !Number.isFinite(w + h + Math.abs(cx) + Math.abs(cy) + Math.abs(skew)))
        continue
      const flipX = yes(attr(xf, 'flipH')) ? -1 : 1,
        flipY = yes(attr(xf, 'flipV')) ? -1 : 1
      c.save()
      if (picture && pictureParent) c.setTransform(pictureParent.map)
      // Only a rotated group with nonuniform scale needs a second
      // transform for its picture descendants. Keep text and vector
      // geometry on the existing affine transform.
      let childPicture: typeof pictureParent
      if (shape.localName === 'grpSp' && (pictureParent || skew)) {
        const base = pictureParent ?? space
        const p = pictureAxes(base, rotation)
        c.save()
        if (pictureParent) c.setTransform(pictureParent.map)
        c.transform(p.u, p.v, -p.v, p.u, localX * base.x, localY * base.y)
        project(c, props[0])
        c.scale(flipX, flipY)
        c.translate((-rawW * p.x) / 2, (-rawH * p.y) / 2)
        const size = get(xf, 'chExt'),
          cw = px(num(size, 'cx')),
          ch = px(num(size, 'cy'))
        childPicture = {
          x: cw ? (rawW * p.x) / cw : p.x,
          y: ch ? (rawH * p.y) / ch : p.y,
          map: c.getTransform(),
        }
        c.restore()
      }
      c.transform(u, v, -v, u, cx, cy)
      const plane = get(props[0], 'scene3d', 'camera')
        ? c
            .getTransform()
            .scale(flipX, flipY)
            .translate(-w / 2, -h / 2)
        : undefined
      project(c, props[0])
      c.save()
      c.scale(flipX, flipY)
      c.translate(-w / 2, -h / 2)
      const pr = props.find((n) => get(n, 'prstGeom') || get(n, 'custGeom'))
      let textBounds: TextRect = [0, 0, w, h]
      let textLayout: TextLayout | undefined
      const hasText = get(shape, 'txBody')
      // Slide-authored shapes, including group children, use presentation
      // defaults. Keep the master cascade for placeholders and template art.
      const ordinary =
        !inherited && !ph && shape.localName === 'sp' && !(pkg instanceof LegacyParts)
      const key = title ? 'titleStyle' : ph && masterType === 'body' ? 'bodyStyle' : 'otherStyle'
      const bodies = hasText && chain.map((n) => get(n, 'txBody'))
      const styles = hasText && [
        ordinary ? undefined : get(master, 'txStyles', key),
        get(pres, 'defaultTextStyle'),
      ]
      if (bullets && bodies && styles) await bullets(bodies, styles, true)
      const shear = skew * flipX * flipY
      if (shape.localName === 'grpSp') {
        const size = get(xf, 'chExt'),
          pos = get(xf, 'chOff')
        const cw = px(num(size, 'cx')),
          ch = px(num(size, 'cy'))
        const child = {
          x: cw ? w / cw : x,
          y: ch ? h / ch : y,
          shear: ch ? (shear * rawH) / ch : shear,
          left: num(pos, 'x'),
          top: num(pos, 'y'),
          halfHeight: (ch || rawH) / 2,
        }
        const own = fillNode(get(shape, 'grpSpPr'))
        await layer(
          shape,
          inherited,
          depth + 1,
          !own || own.localName === 'grpFill' ? groupFill : own,
          child,
          childPicture,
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
          await table(
            page,
            c,
            theme,
            tbl,
            w,
            h,
            pkg.xml(pkg.link(pkg.paths.get(pres.ownerDocument)!, 'tableStyles')),
            x,
            y,
            bullets,
            get(master, 'txStyles', 'otherStyle'),
          )
        }
      } else {
        textBounds = await paintShape(c, theme, images, bgFill, {
          shape,
          chain,
          pr,
          props,
          groupFill,
          presentation: true,
          pictureMode: picture ? 'slide' : undefined,
          plane,
          units: picture || (x === 1 && y === 1 && !shear) ? undefined : { x, y, shear },
          w,
          h,
          reflectText:
            hasText && !(pkg instanceof LegacyParts)
              ? (rect) => {
                  textLayout = {}
                  paintText(c, rect, textLayout)
                  return {
                    pad: textLayout.pad ?? 0,
                    paint(ctx) {
                      // Remove just the shape's own flips before painting the glyphs.
                      ctx.translate(w / 2, h / 2)
                      ctx.scale(flipX, flipY)
                      paintText(ctx, rect)
                    },
                  }
                }
              : undefined,
        })
      }
      c.restore()
      if (hasText) paintText(c, textBounds)
      function paintText(c: Context, [dx, dy, tw, th]: TextRect, defer?: TextLayout) {
        if (!bodies || !styles) return
        // Map the centre of a custom text rectangle, keeping the text
        // upright under the shape's own flips and free of inherited shear.
        if (!defer) c.translate(dx - w / 2 + ((dy + (th - h) / 2) * skew) / y, dy - h / 2)
        if (textLayout?.paint) return textLayout.paint(c)
        text(
          page,
          c,
          theme,
          bodies,
          styles,
          chain.map((n) => get(n, 'style', 'fontRef')).find(Boolean),
          tw,
          th,
          title,
          undefined,
          false,
          hidden && id ? hiddenParagraphs(hidden, id) : undefined,
          {
            number: slideNumber,
            textStyle: ordinary ? 'defaultTextStyle' : ph ? key : undefined,
            standalone: ordinary && !shape.closest('*|grpSp'),
          },
          defer,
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
