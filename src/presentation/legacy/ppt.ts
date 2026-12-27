import { TextKerning, type MasterKerning } from './textKerning.js'
import { legacyTiming } from './timing.js'
import type { Timeline } from '../timing.js'
import { Binary, type Streams } from '../../container/binary.js'
import { LegacyParts, rgb } from '../../container/legacy.js'
import {
  find,
  inherit,
  options,
  propertyArrays,
  pictureStore,
  records,
  type ArtRecord,
} from '../../container/officeArt.js'
import {
  addText,
  baseTextType,
  emu,
  masterStyles,
  textBlocks,
  type Colors,
  type MasterStyles,
} from './text.js'
import { registerTable } from './table.js'
import { slidesDocument } from '../slides.js'
import { persistence, slideList, type Slide } from './persistence.js'
import { offsetShadow, transform } from './shapes.js'
import {
  freeform,
  flag,
  shapePaint,
  rectangle,
  presets,
  type Rect,
} from '../../drawing/officeArt.js'
const defaultScheme = [
  'FFFFFF',
  '000000',
  '808080',
  '000000',
  '336699',
  '6699CC',
  '0000FF',
  '800080',
]
function colors(list: ArtRecord[], fallback = defaultScheme) {
  const atom = list.find((r) => r.type === 2032 && r.instance === 1)?.data ?? find(list, 2032)
  return atom && atom.length >= 32
    ? Array.from({ length: 8 }, (_, i) => rgb(atom.u32(i * 4)))
    : fallback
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
  kerning?: MasterKerning
  shapes: Map<number, Shape>
  placeholders: Map<number, Shape>
  path: string
}

interface Shape {
  rect?: Rect
  opts: Map<number, number>
}

function placeholderType(id: number) {
  if ([1, 13, 17].includes(id)) return 0
  if ([3, 15].includes(id)) return 6
  if ([2, 14, 18, 19].includes(id)) return 1
  if ([4, 16].includes(id)) return 5
  return 4
}

export function binarySlides(
  streams: Streams,
  file: Binary,
  password?: string,
  aliases?: ReadonlyMap<string, string>,
) {
  const { root, get, session } = persistence(file, streams('Current User'), password)
  const atom = find(root, 1001)
  if (!atom || atom.i32(0) <= 0 || atom.i32(4) <= 0 || atom.i32(0) > 100000 || atom.i32(4) > 100000)
    throw Error('Invalid PowerPoint dimensions')
  const width = atom.i32(0),
    height = atom.i32(4)
  const firstNumber = atom.length >= 34 ? atom.u16(32) : 1
  const defaultNumbers = showSlideNumber(root)
  const parts = new LegacyParts(aliases)
  const add = parts.add.bind(parts)
  const pres = parts.create('ppt', 'presentation')
  add(pres, 'sldSz', { cx: emu(width), cy: emu(height) })
  const list = add(pres, 'sldIdLst')
  const environment = records(find(root, 1010))
  const fonts: string[] = []
  for (const r of records(find(environment, 2005))) {
    if (r.type === 4023 && r.data.length >= 64)
      fonts[r.instance] = r.data.utf16(0, 32).split('\0')[0]
  }
  const drawingGroup = find(root, 1035)
  const pictures = streams('Pictures')
  const picture = pictureStore(drawingGroup, session ? session.pictures(pictures) : pictures)
  const blipUses = new Map<number, number>()
  const drawingDefaults = options(records(find(records(drawingGroup), 0xf000)))
  const defaults = masterStyles(environment)
  const kerning = new TextKerning()
  const masters = new Map<number, Master>()
  const timelines = new Map<string, () => Timeline>()
  const notice: { incompleteFills?: true } = {}
  let budget = 300000

  function draw(
    path: string,
    recordsOnSlide: ArtRecord[],
    slide: Slide,
    master: Master,
    isMaster: boolean,
    slideNumber?: number,
  ) {
    const animations = new Map<number, Binary>()
    let hasNumber = false
    const showNumber = showSlideNumber(recordsOnSlide) ?? master.showNumber ?? defaultNumbers
    const atom = find(recordsOnSlide, 1007)
    const slideFlags = atom && atom.length >= 22 ? atom.u16(20) : 7
    const scheme =
      !isMaster && !(slideFlags & 2) ? colors(recordsOnSlide, master.scheme) : master.scheme
    const styles = isMaster ? master.styles : masterStyles(recordsOnSlide, master.styles)
    // Ordinary slide shapes take the type 4 text style from the
    // Environment. Master art and placeholders keep the master cascade.
    const other = defaults.get(4)
    const ordinaryStyles =
      !isMaster && other
        ? masterStyles(recordsOnSlide, new Map(master.styles).set(4, other))
        : styles
    const page = parts.create(path, isMaster ? 'sldMaster' : 'sld')
    if (!isMaster && !(slideFlags & 1)) page.setAttribute('showMasterSp', '0')
    const common = add(page, 'cSld')
    const tree = add(common, 'spTree')
    const outline = textBlocks(slide.text)
    const used = new Set<number>()
    const drawing = records(find(recordsOnSlide, 1036))
    const dg = records(find(drawing, 0xf002))
    // PowerPoint recovers an undersized BSE reference count at logical
    // slide boundaries. If any references remain, the entire slide can
    // share the image. Count authored pib and fillBlip properties before
    // visibility checks and inheritance, never repeated master artwork.
    const shared = new Set<number>()
    function slideBlip(property: number, index: number) {
      if (!index || (property !== 260 && property !== 390)) return index
      const count = blipUses.get(index) ?? 0
      if (!shared.has(index) && count >= picture.referenceCount(index)) {
        notice.incompleteFills = true
        return 0
      }
      shared.add(index)
      blipUses.set(index, count + 1)
      return index
    }
    const bindBlip = isMaster ? undefined : slideBlip
    const defaultsForShapes = inherit(drawingDefaults, options(dg, bindBlip))

    const { fill, outline: drawOutline } = shapePaint(parts, scheme, picture, () => {
      notice.incompleteFills = true
    })

    function placeholder(type: number) {
      return master.placeholders.get(type) ?? master.placeholders.get(baseTextType(type))
    }

    function shape(parent: Element, group: ArtRecord[], isGroup = false) {
      const sp = group.find((r) => r.type === 0xf00a)
      if (!sp || sp.data.length < 8) return
      const id = sp.data.u32(0),
        flags = sp.data.u32(4),
        kind = sp.instance
      if (flags & 8) return
      if (flags & 4) return parent
      const local = options(group, group === master.numberShape ? undefined : bindBlip)
      if (flag(local, 959, 2, false)) return
      const client = records(find(group, 0xf011))
      const animation = find(client, 0x1014)
      if (animation && !isMaster) animations.set(id, animation)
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
        (phId && textType !== 4 ? placeholder(textType) : undefined)
      const opts = inherit(template?.opts ?? defaultsForShapes, local)
      const child = find(group, 0xf00f)
      const anchor = child ?? find(group, 0xf010)
      const rect = anchor ? rectangle(anchor, !!child) : template?.rect
      if (flags & 0x400) {
        if (isMaster || !(slideFlags & 4)) fill(add(add(common, 'bg'), 'bgPr'), opts, false, group)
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
        const node = add(parent, 'grpSp', { legacyId: id })
        const xf = transform(parts, add(node, 'grpSpPr'), rect, flags, opts)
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
      const node = add(parent, line ? 'cxnSp' : 'sp', { legacyId: id })
      const pr = add(node, 'spPr')
      transform(parts, pr, rect, flags, opts)
      if (kind !== 0 || !freeform(parts, pr, group, opts)) {
        const geom = add(pr, 'prstGeom', { prst: presets[kind] ?? 'rect' })
        if (opts.has(327))
          add(add(geom, 'avLst'), 'gd', {
            name: 'adj',
            fmla: 'val ' + Math.round((opts.get(327)! * 100000) / 21600),
          })
      }
      const plain = kind === 202 || !!phId || kind === 75 || kind === 0
      fill(pr, opts, !line && !plain, group, kind === 75)
      drawOutline(pr, opts, line || !plain)
      const ordinary = !phId && !numberField && !local.has(769) && index === undefined
      if (
        addText(
          parts,
          node,
          source,
          opts,
          fonts,
          scheme,
          ordinary ? ordinaryStyles : styles,
          textType,
          master.kerning,
          slideNumber,
          numberPlaceholder,
          // An OutlineTextRefAtom leaves the ruler on the shape (§2.9.76).
          box,
          source.length ? kerning.shape(group) : undefined,
        ) &&
        index !== undefined
      )
        used.add(index)
      offsetShadow(parts, node, pr, opts, scheme)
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
    const tags = find(recordsOnSlide, 0x1388)
    if (!isMaster && (tags || animations.size))
      timelines.set(path, () => legacyTiming(tags, animations))
    if (!isMaster && showNumber && !hasNumber && master.numberShape) shape(tree, master.numberShape)
    // Missing placeholder anchors can still have live slide outline text.
    const missing = outline.filter((_, i) => !used.has(i))
    for (const [i, block] of missing.entries()) {
      const type = find(block, 3999)?.u32(0) ?? 4
      const node = add(tree, 'sp')
      const template = placeholder(type)
      const rect = template?.rect ?? {
        x: width * 0.05,
        y: height * (0.05 + (0.9 * i) / missing.length),
        w: width * 0.9,
        h: (height * 0.9) / missing.length,
      }
      transform(parts, add(node, 'spPr'), rect, 0, new Map())
      addText(
        parts,
        node,
        block,
        template?.opts ?? new Map(),
        fonts,
        scheme,
        styles,
        type,
        master.kerning,
        slideNumber,
      )
    }
  }

  // Title masters are SlideContainers and may precede the main master
  // referenced by SlideAtom.masterIdRef in the persist list.
  const entries = slideList(root, 1).map((master) => ({ master, record: get(master.ref) }))
  entries.sort((a, b) => Number(a.record?.type === 1006) - Number(b.record?.type === 1006))
  for (const { master, record } of entries) {
    if (!record) continue
    const list = records(record.data)
    const atom = find(list, 1007)
    const parent =
      record.type === 1006 && atom && atom.length >= 16 ? masters.get(atom.u32(12)) : undefined
    // Only a linked main master supplies an implicit style (§2.5.3).
    // A title master inherits its parent's thresholds.
    const main =
      record.type === 1016 && master.id >= 0x80000000 && atom?.length === 24 && atom.u32(12) === 0
    const info: Master = {
      path: 'master' + master.id,
      scheme: colors(list),
      showNumber: showSlideNumber(list),
      styles: masterStyles(list, parent?.styles ?? defaults),
      kerning: kerning.master(list, main ? record.data.length : undefined) ?? parent?.kerning,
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
  // A damaged PNG can first fail during lazy slide rendering.
  return Object.assign(notice, slidesDocument(parts, 'ppt', timelines))
}
