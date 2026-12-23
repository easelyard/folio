import { attr, children, get, num, Package, px, rel, yes, type NodeRef } from './package'
import { color, fillNode, matrix, paint, stroke, type Context, type Theme } from './style'
import { paths, arrow, textRect } from './geometry'
import { Images } from './images'
import { text } from './text'

export interface Presentation {
  readonly slideCount: number
  readonly width: number
  readonly height: number
  renderSlide(index: number, target: HTMLCanvasElement): Promise<void>
}

const tree = (root: NodeRef) => get(root, 'cSld', 'spTree')
const placeholder = (shape: NodeRef) =>
  get(
    children(shape).find((n) => n.localName.startsWith('nv')),
    'nvPr',
    'ph',
  )
const off = (e: NodeRef, key: string) => ['0', 'false'].includes(attr(e, key) ?? '')
const titleType = (type: string) => type === 'title' || type === 'ctrTitle'

function table(c: Context, theme: Theme, tbl: Element, w: number, h: number, styles: NodeRef) {
  const options = get(tbl, 'tblPr')
  const id = get(options, 'tableStyleId')?.textContent ?? attr(styles, 'def')
  const style =
    get(options, 'tableStyle') ?? children(styles, 'tblStyle').find((n) => attr(n, 'styleId') === id)
  const enabled = (key: string) => yes(attr(options, key))
  const cols = children(get(tbl, 'tblGrid'), 'gridCol').map((n) => num(n, 'w'))
  const rows = children(tbl, 'tr'),
    heights = rows.map((n) => num(n, 'h'))
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0)
  c.scale(w / (px(sum(cols)) || w || 1), h / (px(sum(heights)) || h || 1))
  for (const [i, tr] of rows.entries()) {
    let x = 0
    for (const [j, tc] of children(tr, 'tc').entries()) {
      if (!yes(attr(tc, 'hMerge')) && !yes(attr(tc, 'vMerge'))) {
        const a = px(sum(cols.slice(j, j + num(tc, 'gridSpan', 1))))
        const b = px(sum(heights.slice(i, i + num(tc, 'rowSpan', 1))))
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
        const tx = regions.map((n) => get(n, 'tcTxStyle')).find(Boolean)
        const localFill = fillNode(props) ?? cells.map((n) => fillNode(get(n, 'fill'))).find(Boolean)
        const ref = cells.map((n) => get(n, 'fillRef')).find(Boolean)
        c.save()
        c.translate(x, 0)
        const fill = paint(c, theme, localFill ?? matrix(theme, ref), a, b, color(ref, theme))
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
          if (stroke(c, theme, get(props, 'ln' + side) ?? get(edge, 'ln'), get(edge, 'lnRef'))) {
            c.beginPath()
            c.moveTo(x1, y1)
            c.lineTo(x2, y2)
            c.stroke()
          }
        }
        text(c, theme, [get(tc, 'txBody')], [], tx, a, b, false, props)
        c.restore()
      }
      x += px(cols[j] ?? 0)
    }
    c.translate(0, px(heights[i]))
  }
}

async function render(
  pkg: Package,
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
  ) {
    if (depth > 48) throw Error('Excessive group nesting')
    for (const shape of children(parent)) {
      if (shape.localName === 'AlternateContent') {
        await layer(get(shape, 'Fallback') ?? get(shape, 'Choice'), inherited, depth + 1, groupFill)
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
      const w = Math.max(0, px(num(extent, 'cx'))),
        h = Math.max(0, px(num(extent, 'cy')))
      c.save()
      c.translate(px(num(origin, 'x')) + w / 2, px(num(origin, 'y')) + h / 2)
      c.rotate((num(xf, 'rot') * Math.PI) / 10800000)
      c.save()
      c.scale(yes(attr(xf, 'flipH')) ? -1 : 1, yes(attr(xf, 'flipV')) ? -1 : 1)
      c.translate(-w / 2, -h / 2)
      const pr = props.find((n) => get(n, 'prstGeom') || get(n, 'custGeom'))
      if (shape.localName === 'grpSp') {
        const size = get(xf, 'chExt'),
          pos = get(xf, 'chOff')
        const cw = px(num(size, 'cx')),
          ch = px(num(size, 'cy'))
        c.scale(cw ? w / cw : 1, ch ? h / ch : 1)
        c.translate(-px(num(pos, 'x')), -px(num(pos, 'y')))
        const own = fillNode(get(shape, 'grpSpPr'))
        await layer(shape, inherited, depth + 1, !own || own.localName === 'grpFill' ? groupFill : own)
      } else if (shape.localName === 'graphicFrame') {
        const tbl = get(shape, 'graphic', 'graphicData', 'tbl')
        if (tbl)
          table(c, theme, tbl, w, h, pkg.xml(pkg.link(pkg.paths.get(pres.ownerDocument)!, 'tableStyles')))
      } else {
        const style = chain.map((n) => get(n, 'style')).find(Boolean)
        const ref = get(style, 'fillRef'),
          lineRef = get(style, 'lnRef')
        const own = get(shape, 'blipFill') ?? props.map(fillNode).find(Boolean) ?? matrix(theme, ref)
        const fill = own?.localName === 'grpFill' ? groupFill : own
        const brush = paint(c, theme, fill, w, h, color(ref, theme))
        const line = props.map((n) => get(n, 'ln')).find(Boolean)
        const outline = stroke(c, theme, line, lineRef)
        const connector = shape.localName === 'cxnSp'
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
        for (const part of paths(pr, w, h, connector)) {
          if (part.fill && brush) {
            c.fillStyle = brush
            c.fill(part.path)
          }
          if (fill?.localName === 'blipFill') {
            c.save()
            c.clip(part.path)
            await images.draw(c, fill, w, h)
            c.restore()
          }
          if (part.fill && brush) c.shadowColor = 'transparent'
          if (part.stroke && outline) c.stroke(part.path)
        }
        if (outline) {
          const angle = Math.atan2(h, w)
          arrow(c, get(line, 'headEnd'), 0, 0, angle + Math.PI)
          arrow(c, get(line, 'tailEnd'), w, h, angle)
        }
      }
      c.restore()
      if (get(shape, 'txBody')) {
        const [dx, dy, tw, th] = textRect(pr, w, h)
        c.translate(dx - w / 2, dy - h / 2)
        const key = title ? 'titleStyle' : ph && masterType === 'body' ? 'bodyStyle' : 'otherStyle'
        text(
          c,
          theme,
          chain.map((n) => get(n, 'txBody')),
          [get(master, 'txStyles', key), get(pres, 'defaultTextStyle')],
          chain.map((n) => get(n, 'style', 'fontRef')).find(Boolean),
          tw,
          th,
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

// Rendering can yield during image decoding. Keep overlapping requests on one
// canvas in call order, while allowing independent canvases to render in parallel.
const pending = new WeakMap<HTMLCanvasElement, Promise<void>>()

export async function openPresentation(input: Blob | ArrayBuffer | Uint8Array): Promise<Presentation> {
  if ((input instanceof Blob ? input.size : input.byteLength) > 160_000_000)
    throw Error('Presentation too large')
  const pkg = new Package(
    input instanceof Uint8Array
      ? input
      : new Uint8Array(input instanceof Blob ? await input.arrayBuffer() : input),
  )
  const main = pkg.link('', 'officeDocument') || 'ppt/presentation.xml'
  const pres = pkg.xml(main),
    size = get(pres, 'sldSz')
  const width = px(num(size, 'cx')),
    height = px(num(size, 'cy'))
  if (!pres || pres.localName !== 'presentation' || !(width > 0 && height > 0))
    throw Error('Invalid presentation')
  const slides = children(get(pres, 'sldIdLst'), 'sldId').map((n) => pkg.link(main, undefined, rel(n)))
  const images = new Images(pkg)
  async function draw(index: number, target: HTMLCanvasElement) {
    const c = target.getContext('2d')
    if (!c) throw Error('Canvas 2D unavailable')
    target.width = target.width
    const ratio = Math.min(target.width / width, target.height / height)
    c.save()
    c.translate((target.width - width * ratio) / 2, (target.height - height * ratio) / 2)
    c.scale(ratio, ratio)
    c.beginPath()
    c.rect(0, 0, width, height)
    c.clip()
    try {
      await render(pkg, images, pres!, slides[index], c, width, height)
    } finally {
      c.restore()
    }
  }
  return {
    width,
    height,
    slideCount: slides.length,
    async renderSlide(index, target) {
      if (!Number.isInteger(index) || index < 0 || index >= slides.length)
        throw RangeError('Invalid slide index')
      const previous = pending.get(target)
      const task = previous ? previous.catch(() => {}).then(() => draw(index, target)) : draw(index, target)
      pending.set(target, task)
      try {
        await task
      } finally {
        if (pending.get(target) === task) pending.delete(target)
      }
    },
  }
}
