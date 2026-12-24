import { type Binary } from '../../container/binary.js'
import { type LegacyParts } from '../../container/legacy.js'
import {
  find,
  inherit,
  options,
  pictureStore,
  recordAt,
  records,
  type ArtRecord,
} from '../../container/officeArt.js'
import { flag, presets, rectangle, shapePaint, type Rect } from '../../drawing/officeArt.js'
import { paintShape } from '../../drawing/shape.js'
import type { Images } from '../../drawing/images.js'
import type { Context, Theme } from '../../drawing/style.js'

interface Shape {
  props: Map<number, number>
  kind: number
  records: ArtRecord[]
  box?: Rect
  space?: Rect
  children: Shape[]
  order: number
}

interface Layer extends Rect {
  shape: Element
  pr: Element
}
// Only anchors created by this converter participate in legacy z ordering.
export const floatingLayers = new WeakMap<Element, { order: number; layers: Layer[] }>()

export async function paintLayers(c: Context, theme: Theme, images: Images, layers: Layer[]) {
  for (const { x, y, w, h, shape, pr } of layers) {
    c.save()
    c.translate(x, y)
    await paintShape(c, theme, images, undefined, {
      shape,
      pr,
      chain: [shape],
      props: [pr],
      groupFill: undefined,
      groupScale: 1,
      w,
      h,
    })
    c.restore()
  }
}

// DggInfo contains a drawing group followed by labeled OfficeArt drawings.
// The patriarch is not a positioned group. Its children have individual SPAs.
function drawingShapes(drawing: Binary, offset: number, defaults: Map<number, number>) {
  const shapes = new Map<number, Shape>()
  let propertyBudget = 1000000
  let remaining = 100000,
    order = 0
  function visit(container: Binary, depth: number, base: Map<number, number>, parent?: Shape) {
    if (depth > 40) throw Error('Excessive drawing depth')
    const entries = records(container)
    if (depth === 0) base = inherit(base, options(entries))
    for (const [index, item] of entries.entries()) {
      if (--remaining < 0) throw Error('Too many Word shapes')
      if (item.type === 0xf003) {
        visit(item.data, depth + 1, base, parent)
        continue
      }
      if (item.type !== 0xf004) continue
      const group = records(item.data)
      const sp = group.find((n) => n.type === 0xf00a)
      if (!sp || sp.data.length < 8) continue
      const flags = sp.data.u32(4)
      if (flags & 4) continue
      const local = options(group)
      if ((propertyBudget -= base.size + local.size) < 0) throw Error('Too many shape properties')
      const props = inherit(base, local)
      const grouped = (flags & 1) !== 0 && index === 0
      if (flags & 8 || flag(props, 959, 2, false)) {
        if (grouped) return
        continue
      }
      const child = find(group, 0xf00f),
        space = find(group, 0xf009)
      const shape: Shape = {
        props,
        kind: sp.instance,
        records: group,
        order: order++,
        children: [],
        box: child && rectangle(child, true),
        space: space && rectangle(space, true),
      }
      if (parent) parent.children.push(shape)
      else shapes.set(sp.data.u32(0), shape)
      if (grouped) parent = shape
    }
  }
  while (offset + 9 <= drawing.length) {
    const label = drawing.u8(offset++)
    const part = recordAt(drawing, offset)
    if (!part || part.type !== 0xf002) break
    if (label === 0) visit(part.data, 0, defaults)
    offset += part.data.length + 8
  }
  return shapes
}

export function floatingPictures(parts: LegacyParts, doc: Binary, plc: Binary, drawing: Binary) {
  // PlcfSpaMom holds n+1 CPs followed by n 26-byte SPA structures.
  const count = (plc.length - 4) / 30
  if (!Number.isInteger(count) || count < 1 || count > 100000) return
  const group = recordAt(drawing, 0)
  if (group?.type !== 0xf000) return
  const end = 8 + group.data.length
  const picture = pictureStore(drawing.slice(0, end), doc)
  const shapes = drawingShapes(drawing, end, options(records(group.data)))
  const brushes = shapePaint(parts, ['FFFFFF', '000000'], picture)
  let budget = 100000
  function collect(node: Shape, box: Rect, anchor: Element, layers: Layer[]) {
    if (--budget < 0) throw Error('Too many floating shapes')
    const { x, y, w, h } = box
    if (
      !Number.isFinite(x + y + w + h) ||
      Math.max(Math.abs(x), Math.abs(y), w, h) > 100000 ||
      w < 0 ||
      h < 0
    )
      return
    const { space, kind, props } = node
    if (space && space.w > 0 && space.h > 0) {
      for (const child of node.children) {
        const b = child.box
        if (b)
          collect(
            child,
            {
              x: x + ((b.x - space.x) * w) / space.w,
              y: y + ((b.y - space.y) * h) / space.h,
              w: (b.w * w) / space.w,
              h: (b.h * h) / space.h,
            },
            anchor,
            layers,
          )
      }
      return
    }
    const preset = presets[kind]
    if (!preset || (kind === 75 && !props.get(260))) return
    const shape = add(anchor, 'sp'),
      pr = add(shape, 'spPr')
    add(pr, 'prstGeom', { prst: preset })
    const line = kind === 20 || (kind >= 32 && kind <= 40)
    // MS-ODRAW defaults for non-themed Word shapes.
    if (!props.has(385)) props.set(385, 0xffffff)
    if (!props.has(448)) props.set(448, 0)
    if (line) add(pr, 'noFill')
    else brushes.fill(pr, props, true, node.records, kind === 75)
    brushes.outline(pr, props, kind !== 75)
    layers.push({ ...box, shape, pr })
  }
  const positions = new Map<number, Binary>()
  for (let i = 0; i < count; i++)
    positions.set(plc.u32(i * 4), plc.slice(4 * (count + 1) + 26 * i, 26))
  const add = parts.add.bind(parts)
  return (run: Element, cp: number) => {
    const spa = positions.get(cp)
    if (!spa) return
    const node = shapes.get(spa.u32(0))
    if (!node) return
    // Each main-story shape has one SPA. Avoid expanding repeated
    // references to the same group and its complex drawing properties.
    shapes.delete(spa.u32(0))
    const { props } = node
    const index = props.get(260)
    const x = spa.i32(4),
      y = spa.i32(8)
    const width = spa.i32(12) - x,
      height = spa.i32(16) - y
    const line = node.kind === 20 || (node.kind >= 32 && node.kind <= 40)
    if (
      width < 0 ||
      height < 0 ||
      (!line && (!width || !height)) ||
      (!width && !height) ||
      width > 90000 ||
      height > 90000
    )
      return
    const image = index && picture(index)
    if (index && !image) return
    const flags = spa.u16(20)
    const anchor = add(add(run, 'drawing'), 'anchor', {
      behindDoc: ((flags >>> 5) & 15) === 3 ? (flags >>> 14) & 1 : 0,
    })
    add(anchor, 'extent', { cx: width * 635, cy: height * 635 })
    const horizontal = props.get(0x390) ?? (flags >>> 1) & 3
    const vertical = props.get(0x392) ?? (flags >>> 3) & 3
    const posH = add(anchor, 'positionH', {
      relativeFrom: ['margin', 'page', 'column', 'character'][horizontal] ?? 'column',
    })
    const posV = add(anchor, 'positionV', {
      relativeFrom: ['margin', 'page', 'paragraph', 'line'][vertical] ?? 'paragraph',
    })
    const align = ['', 'left', 'center', 'right'][props.get(0x38f) ?? 0]
    if (align) add(posH, 'align').textContent = align
    else add(posH, 'posOffset').textContent = String(x * 635)
    add(posV, 'posOffset').textContent = String(y * 635)
    add(anchor, 'wrapNone')
    if (image) {
      const fill = parts.image(anchor, image)
      const crop = (id: number) => Math.round((((props.get(id) ?? 0) | 0) * 100000) / 65536)
      add(fill, 'srcRect', { t: crop(256), b: crop(257), l: crop(258), r: crop(259) })
      floatingLayers.set(fill, { order: node.order, layers: [] })
      return
    }
    const layers: Layer[] = []
    collect(node, { x: 0, y: 0, w: width / 15, h: height / 15 }, anchor, layers)
    if (!layers.length) {
      anchor.parentElement?.remove()
      return
    }
    floatingLayers.set(anchor, { order: node.order, layers })
  }
}
