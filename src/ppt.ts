import { Binary, encrypted, type Streams } from './binary'
import { LegacyParts, rgb } from './legacy'
import {
  find,
  inherit,
  options,
  propertyArrays,
  pictureStore,
  recordAt,
  records,
  type ArtRecord,
} from './officeArt'
import {
  addText,
  emu,
  masterStyles,
  resolveColor,
  textBlocks,
  type Colors,
  type MasterStyles,
} from './pptText'
import { registerTable } from './pptTable'
import { slidesDocument } from './slides'

// MS-PPT §2.1.2: start at CurrentUserAtom, newest persist mappings win.
// Scanning all slide records would expose obsolete content from earlier edits.
function persistence(file: Binary, current: Binary | undefined) {
  if (!current || current.u16(2) !== 4086) throw Error('Missing PowerPoint current user')
  if (current.u32(12) === 0xf3d1c4df) throw encrypted()
  const offsets = new Map<number, number>()
  const visited = new Set<number>()
  let at = current.u32(16),
    documentId = 0,
    budget = 500000
  while (at) {
    if (visited.has(at) || visited.size >= 10000) throw Error('Invalid PowerPoint edit chain')
    visited.add(at)
    const record = recordAt(file, at)
    if (!record || record.type !== 4085) throw Error('Missing PowerPoint user edit')
    const edit = record.data
    if (edit.length >= 32 && edit.u32(28)) throw encrypted()
    documentId ||= edit.u32(16)
    const directory = recordAt(file, edit.u32(12))
    if (!directory || ![6001, 6002].includes(directory.type))
      throw Error('Invalid PowerPoint persist directory')
    const data = directory.data
    for (let i = 0; i + 4 <= data.length; ) {
      const value = data.u32(i),
        first = value & 0xfffff,
        count = value >>> 20
      i += 4
      for (let j = 0; j < count; j++, i += 4) {
        if (--budget < 0) throw Error('Excessive PowerPoint objects')
        if (!offsets.has(first + j)) offsets.set(first + j, data.u32(i))
      }
    }
    at = edit.u32(8)
  }
  let referencedBytes = 0
  const get = (id: number) => {
    const pos = offsets.get(id)
    const entry = pos === undefined ? undefined : recordAt(file, pos)
    if (entry && (referencedBytes += entry.data.length) > file.length * 2)
      throw Error('Excessive PowerPoint persist references')
    return entry
  }
  const root = get(documentId)
  if (root?.type !== 1000) throw Error('Missing PowerPoint document')
  return { root: records(root.data), get }
}

interface Slide {
  id: number
  ref: number
  text: ArtRecord[]
}

function slideList(root: ArtRecord[], instance: number) {
  const slides: Slide[] = []
  for (const r of root) {
    if (r.type !== 4080 || r.instance !== instance) continue
    for (const item of records(r.data)) {
      if (item.type === 1011) slides.push({ id: item.data.u32(12), ref: item.data.u32(0), text: [] })
      else slides.at(-1)?.text.push(item)
    }
  }
  return slides
}

const defaultScheme = ['FFFFFF', '000000', '808080', '000000', '336699', '6699CC', '0000FF', '800080']
function colors(list: ArtRecord[], fallback = defaultScheme) {
  const atom = list.find((r) => r.type === 2032 && r.instance === 1)?.data ?? find(list, 2032)
  return atom && atom.length >= 32 ? Array.from({ length: 8 }, (_, i) => rgb(atom.u32(i * 4))) : fallback
}

interface Rect {
  x: number
  y: number
  w: number
  h: number
}

function rectangle(anchor: Binary, child: boolean): Rect | undefined {
  const short = anchor.length < 16
  if (anchor.length < 8) return
  const read = (i: number) => (short ? anchor.i16(i * 2) : anchor.i32(i * 4))
  const x = read(child ? 0 : 1),
    y = read(child ? 1 : 0)
  return { x, y, w: read(2) - x, h: read(3) - y }
}

const presets: Record<number, string> = {
  1: 'rect',
  2: 'roundRect',
  3: 'ellipse',
  4: 'diamond',
  5: 'triangle',
  6: 'rtTriangle',
  7: 'parallelogram',
  8: 'trapezoid',
  9: 'hexagon',
  10: 'octagon',
  11: 'plus',
  12: 'star5',
  13: 'rightArrow',
  15: 'homePlate',
  19: 'arc',
  20: 'line',
  23: 'donut',
  32: 'line',
  33: 'bentConnector2',
  34: 'bentConnector3',
  37: 'curvedConnector2',
  38: 'curvedConnector3',
  55: 'chevron',
  56: 'pentagon',
  66: 'leftArrow',
  67: 'downArrow',
  68: 'upArrow',
  69: 'leftRightArrow',
  75: 'rect',
  85: 'leftBracket',
  86: 'rightBracket',
}

function freeform(parts: LegacyParts, pr: Element, group: ArtRecord[], opts: Map<number, number>) {
  const arrays = propertyArrays(group)
  const vertices = arrays.get(325),
    segments = arrays.get(326)
  if (!vertices) return false
  const stride = vertices.u16(4) === 0xfff0 ? 4 : vertices.u16(4)
  const count = vertices.u16(0)
  if (![4, 8].includes(stride) || count < 2 || 6 + count * stride > vertices.length) return false
  const left = (opts.get(320) ?? 0) | 0,
    top = (opts.get(321) ?? 0) | 0
  const w = ((opts.get(322) ?? 21600) | 0) - left,
    h = ((opts.get(323) ?? 21600) | 0) - top
  const path = parts.add(parts.add(parts.add(pr, 'custGeom'), 'pathLst'), 'path', { w, h })
  let index = 0
  const point = (at: number) => (stride === 4 ? vertices.i16(at) : vertices.i32(at))
  function command(name: string, n: number) {
    const node = parts.add(path, name)
    for (let i = 0; i < n; i++) {
      const at = 6 + stride * index++
      parts.add(node, 'pt', { x: point(at) - left, y: point(at + stride / 2) - top })
    }
  }
  if (segments) {
    for (let i = 0; i < segments.u16(0) && 8 + i * 2 <= segments.length; i++) {
      const code = segments.u16(6 + i * 2),
        kind = code >>> 13
      if (kind === 4) break
      if (kind === 3) {
        command('close', 0)
        continue
      }
      if (kind > 4) {
        const escape = (code >>> 8) & 31
        if (escape === 10) path.setAttribute('fill', 'none')
        if (escape === 11) path.setAttribute('stroke', '0')
        continue
      }
      const points = kind === 1 ? 3 : 1
      const repeat = kind === 2 ? 1 : code & 8191 || 1
      for (let j = 0; j < repeat && index + points <= count; j++)
        command(['lnTo', 'cubicBezTo', 'moveTo'][kind], points)
    }
  }
  while (index < count) command(index ? 'lnTo' : 'moveTo', 1)
  if (!segments && opts.get(324) === 1) command('close', 0)
  return true
}

function showSlideNumber(list: ArtRecord[]) {
  const container = list.find((r) => r.type === 4057 && r.instance !== 4)
  const flags = find(records(container?.data), 4058)
  return flags && flags.length >= 4 ? !!(flags.u16(2) & 8) : undefined
}

interface Master {
  numberShape?: ArtRecord[]
  showNumber?: boolean
  scheme: Colors
  styles: MasterStyles
  shapes: Map<number, Shape>
  placeholders: Map<number, Shape>
  path: string
}

interface Shape {
  rect?: Rect
  opts: Map<number, number>
}

function placeholderType(id: number) {
  if ([1, 3, 13, 15].includes(id)) return 0
  if ([2, 14, 19].includes(id)) return 1
  if ([4, 16].includes(id)) return 5
  return 4
}

function flag(opts: Map<number, number>, id: number, bit: number, fallback: boolean) {
  const value = opts.get(id) ?? 0
  return value & (bit << 16) ? !!(value & bit) : fallback
}

export function binarySlides(streams: Streams, file: Binary) {
  const { root, get } = persistence(file, streams('Current User'))
  const atom = find(root, 1001)
  if (!atom || atom.i32(0) <= 0 || atom.i32(4) <= 0 || atom.i32(0) > 100000 || atom.i32(4) > 100000)
    throw Error('Invalid PowerPoint dimensions')
  const width = atom.i32(0),
    height = atom.i32(4)
  const firstNumber = atom.length >= 34 ? atom.u16(32) : 1
  const defaultNumbers = showSlideNumber(root)
  const parts = new LegacyParts()
  const add = parts.add.bind(parts)
  const pres = parts.create('ppt', 'presentation')
  add(pres, 'sldSz', { cx: emu(width), cy: emu(height) })
  const list = add(pres, 'sldIdLst')
  const environment = records(find(root, 1010))
  const fonts: string[] = []
  for (const r of records(find(environment, 2005))) {
    if (r.type === 4023 && r.data.length >= 64) fonts[r.instance] = r.data.utf16(0, 32).split('\0')[0]
  }
  const drawingGroup = find(root, 1035)
  const picture = pictureStore(drawingGroup, streams('Pictures'))
  const drawingDefaults = options(records(find(records(drawingGroup), 0xf000)))
  const defaults = masterStyles(environment)
  const masters = new Map<number, Master>()
  let budget = 300000

  function draw(
    path: string,
    recordsOnSlide: ArtRecord[],
    slide: Slide,
    master: Master,
    isMaster: boolean,
    slideNumber?: number,
  ) {
    let hasNumber = false
    const showNumber = showSlideNumber(recordsOnSlide) ?? master.showNumber ?? defaultNumbers
    const atom = find(recordsOnSlide, 1007)
    const slideFlags = atom && atom.length >= 22 ? atom.u16(20) : 7
    const scheme = !isMaster && !(slideFlags & 2) ? colors(recordsOnSlide, master.scheme) : master.scheme
    const styles = isMaster ? master.styles : masterStyles(recordsOnSlide, master.styles)
    const page = parts.create(path, isMaster ? 'sldMaster' : 'sld')
    if (!isMaster && !(slideFlags & 1)) page.setAttribute('showMasterSp', '0')
    const common = add(page, 'cSld')
    const tree = add(common, 'spTree')
    const outline = textBlocks(slide.text)
    const used = new Set<number>()
    const drawing = records(find(recordsOnSlide, 1036))
    const dg = records(find(drawing, 0xf002))
    const defaultsForShapes = inherit(drawingDefaults, options(dg))

    function transform(pr: Element, box: Rect, shapeFlags: number, opts: Map<number, number>) {
      const rotation = (opts.get(4) ?? 0) | 0
      let { x, y, w, h } = box
      if (Math.abs(Math.round(rotation / 65536 / 90)) % 2) {
        x += (w - h) / 2
        y += (h - w) / 2
        ;[w, h] = [h, w]
      }
      const xf = add(pr, 'xfrm', {
        rot: Math.round((rotation * 60000) / 65536),
        flipH: !!(shapeFlags & 64) !== w < 0 ? 1 : 0,
        flipV: !!(shapeFlags & 128) !== h < 0 ? 1 : 0,
      })
      add(xf, 'off', { x: emu(Math.min(x, x + w)), y: emu(Math.min(y, y + h)) })
      add(xf, 'ext', { cx: emu(Math.abs(w)), cy: emu(Math.abs(h)) })
      return xf
    }

    function fill(pr: Element, opts: Map<number, number>, defaultFill: boolean) {
      const index = opts.get(260) ?? opts.get(390)
      const image = index && picture(index)
      if (image) {
        const node = parts.image(pr, image)
        const crop = (id: number) => Math.round((((opts.get(id) ?? 0) | 0) * 100000) / 65536)
        add(node, 'srcRect', { t: crop(256), b: crop(257), l: crop(258), r: crop(259) })
      } else if (flag(opts, 447, 16, defaultFill || opts.has(385))) {
        const val = opts.has(385) ? resolveColor(opts.get(385)!, scheme) : scheme[4]
        const ink = add(add(pr, 'solidFill'), 'srgbClr', { val })
        if (opts.has(386)) add(ink, 'alpha', { val: Math.round((opts.get(386)! * 100000) / 65536) })
      } else add(pr, 'noFill')
    }

    function shape(parent: Element, group: ArtRecord[], isGroup = false) {
      const sp = group.find((r) => r.type === 0xf00a)
      if (!sp || sp.data.length < 8) return
      const id = sp.data.u32(0),
        flags = sp.data.u32(4),
        kind = sp.instance
      if (flags & 8) return
      if (flags & 4) return parent
      const local = options(group)
      if (flag(local, 959, 2, false)) return
      const client = records(find(group, 0xf011))
      const ph = find(client, 3011)
      const phId = ph && ph.length >= 5 ? ph.u8(4) : 0
      const box = records(find(group, 0xf00d))
      const index = find(box, 3998)?.u32(0)
      const source = index !== undefined && outline[index] ? outline[index] : box
      const numberPlaceholder = phId === 8
      const numberField = numberPlaceholder || !!find(source, 4056)
      const textType = placeholderType(phId)
      const template =
        master.shapes.get(local.get(769) ?? -1) ??
        (phId && textType !== 4 ? master.placeholders.get(textType) : undefined)
      const opts = inherit(template?.opts ?? defaultsForShapes, local)
      const child = find(group, 0xf00f)
      const anchor = child ?? find(group, 0xf010)
      const rect = anchor ? rectangle(anchor, !!child) : template?.rect
      if (flags & 0x400) {
        if (isMaster || !(slideFlags & 4)) fill(add(add(common, 'bg'), 'bgPr'), opts, false)
        return
      }
      if (isMaster) {
        master.shapes.set(id, { opts, rect })
        if (numberField) {
          master.numberShape = group
          return
        }
        if (phId) {
          master.placeholders.set(textType, { opts, rect })
          return
        }
      }
      if (isGroup) {
        if (!rect) return parent
        const node = add(parent, 'grpSp')
        const xf = transform(add(node, 'grpSpPr'), rect, flags, opts)
        if ((local.get(0x39f) ?? 0) & 1) {
          const rows = propertyArrays(group).get(0x3a0)
          if (rows) registerTable(node, rows)
        }
        const coordinates = find(group, 0xf009)
        const space = coordinates && rectangle(coordinates, true)
        if (space) {
          add(xf, 'chOff', { x: emu(space.x), y: emu(space.y) })
          add(xf, 'chExt', { cx: emu(space.w), cy: emu(space.h) })
        }
        return node
      }
      if (!rect) return
      if (numberField) {
        if (showNumber === false && numberPlaceholder) {
          if (index !== undefined) used.add(index)
          return
        }
        hasNumber = true
      }
      const line = kind === 20 || (kind >= 32 && kind <= 40)
      const node = add(parent, line ? 'cxnSp' : 'sp')
      const pr = add(node, 'spPr')
      transform(pr, rect, flags, opts)
      if (kind !== 0 || !freeform(parts, pr, group, opts)) {
        const geom = add(pr, 'prstGeom', { prst: presets[kind] ?? 'rect' })
        if (opts.has(327))
          add(add(geom, 'avLst'), 'gd', {
            name: 'adj',
            fmla: 'val ' + Math.round((opts.get(327)! * 100000) / 21600),
          })
      }
      const plain = kind === 202 || !!phId || kind === 75 || kind === 0
      fill(pr, opts, !line && !plain)
      // Line colour alone can be stored even on text boxes with no stroke.
      const drawLine = flag(opts, 511, 8, line || !plain)
      if (drawLine && opts.get(449) !== 0) {
        const ln = add(pr, 'ln', { w: opts.get(459) ?? 12700 })
        const lineColor = add(add(ln, 'solidFill'), 'srgbClr', {
          val: resolveColor(opts.get(448) ?? 0x08000001, scheme),
        })
        if (opts.has(449)) add(lineColor, 'alpha', { val: Math.round((opts.get(449)! * 100000) / 65536) })
        const dash = opts.get(462)
        if (dash)
          add(ln, 'prstDash', {
            val: [
              'solid',
              'sysDash',
              'sysDot',
              'sysDashDot',
              'sysDashDotDot',
              'dot',
              'dash',
              'lgDash',
              'dashDot',
              'lgDashDot',
              'lgDashDotDot',
            ][dash],
          })
        for (const [key, id] of [
          ['headEnd', 464],
          ['tailEnd', 465],
        ] as const)
          if (opts.has(id))
            add(ln, key, { type: ['none', 'triangle', 'stealth', 'diamond', 'oval', 'arrow'][opts.get(id)!] })
      }
      if (
        addText(parts, node, source, opts, fonts, scheme, styles, textType, slideNumber, numberPlaceholder) &&
        index !== undefined
      )
        used.add(index)
    }

    function visit(parent: Element, items: ArtRecord[], depth: number) {
      if (depth > 40) throw Error('Excessive PowerPoint group nesting')
      for (const entry of items) {
        if (--budget < 0) throw Error('Too many PowerPoint shapes')
        if (entry.type === 0xf003) {
          const group = records(entry.data)
          const first = group[0]
          if (first?.type !== 0xf004) continue
          const child = shape(parent, records(first.data), true)
          if (child) visit(child, group.slice(1), depth + 1)
        } else if (entry.type === 0xf004) shape(parent, records(entry.data))
      }
    }
    visit(tree, dg, 0)
    if (!isMaster && showNumber && !hasNumber && master.numberShape) shape(tree, master.numberShape)
    // Missing placeholder anchors can still have live slide outline text.
    const missing = outline.filter((_, i) => !used.has(i))
    for (const [i, block] of missing.entries()) {
      const type = find(block, 3999)?.u32(0) ?? 4
      const node = add(tree, 'sp')
      const template = master.placeholders.get(type)
      const rect = template?.rect ?? {
        x: width * 0.05,
        y: height * (0.05 + (0.9 * i) / missing.length),
        w: width * 0.9,
        h: (height * 0.9) / missing.length,
      }
      transform(add(node, 'spPr'), rect, 0, new Map())
      addText(parts, node, block, template?.opts ?? new Map(), fonts, scheme, styles, type, slideNumber)
    }
  }

  for (const master of slideList(root, 1)) {
    const record = get(master.ref)
    if (!record) continue
    const list = records(record.data)
    const info: Master = {
      path: 'master' + master.id,
      scheme: colors(list),
      showNumber: showSlideNumber(list),
      styles: masterStyles(list, defaults),
      shapes: new Map(),
      placeholders: new Map(),
    }
    masters.set(master.id, info)
    draw(info.path, list, master, info, true)
  }
  const slides = slideList(root, 0)
  if (!slides.length) throw Error('No slides in PowerPoint document')
  const empty: Master = {
    scheme: defaultScheme,
    styles: defaults,
    path: '',
    shapes: new Map(),
    placeholders: new Map(),
  }
  for (const [i, slide] of slides.entries()) {
    const record = get(slide.ref)
    if (record?.type !== 1006) throw Error('Missing PowerPoint slide')
    const children = records(record.data)
    const master = masters.get(find(children, 1007)?.u32(12) ?? 0) ?? empty
    const path = 'slide' + i
    if (master.path) {
      parts.relate(path, 'slideLayout', 'layout' + i)
      parts.relate('layout' + i, 'slideMaster', master.path)
    }
    draw(path, children, slide, master, false, firstNumber + i)
    parts.connect(add(list, 'sldId'), path)
  }
  return slidesDocument(parts, 'ppt')
}
