import { runKerning, type MasterKerning } from './textKerning.js'
import { Binary } from '../../container/binary.js'
import { LegacyParts, rgb } from '../../container/legacy.js'
import { find, type ArtRecord } from '../../container/officeArt.js'

export const emu = (v: number) => Math.round((v * 914400) / 576)
export type Colors = string[]
function resolveColor(value: number, scheme: Colors) {
  const index = value >>> 24
  if (index < 8) return scheme[index]
  if (index === 255) return scheme[1]
  return rgb(value)
}

interface ParagraphStyle {
  level?: number
  align?: string
  margin?: number
  indent?: number
  tabSize?: number
  tabs?: { data: Binary; start: number; count: number; origin: number }
  bullet?: boolean
  hasFont?: boolean
  hasColor?: boolean
  hasSize?: boolean
  glyph?: string
  face?: number
  bulletSize?: number
  bulletColor?: number
  line?: number
  before?: number
  after?: number
}
interface CharacterStyle {
  font?: number
  asian?: number
  size?: number
  color?: number
  bold?: boolean
  italic?: boolean
  underline?: boolean
  baseline?: number
}
export type Level = { paragraph: ParagraphStyle; character: CharacterStyle }
export type MasterStyles = Map<number, Level[]>

// MS-PPT TextPFException and TextCFException are packed by mask, in field
// order (not bit order). The counts include the final implicit paragraph mark.
class StyleReader {
  constructor(
    readonly data: Binary,
    public at = 0,
  ) {}
  word() {
    const n = this.data.u16(this.at)
    this.at += 2
    return n
  }
  signed() {
    const n = this.data.i16(this.at)
    this.at += 2
    return n
  }
  long() {
    const n = this.data.u32(this.at)
    this.at += 4
    return n
  }

  // MS-PPT §2.9.24. Only a margin in the same TextPFException
  // shifts these stops. Ruler stops are already absolute.
  tabs(origin = 0) {
    const count = this.word()
    const start = this.at
    this.at += count * 4
    if (this.at > this.data.length) throw new RangeError('Truncated tab stops')
    // Defer expansion until a paragraph actually contains a tab.
    return { data: this.data, start, count, origin }
  }

  paragraph(): ParagraphStyle {
    const p: ParagraphStyle = {}
    const mask = this.long()
    if (mask & 15) {
      const flags = this.word()
      if (mask & 1) p.bullet = !!(flags & 1)
      if (mask & 2) p.hasFont = !!(flags & 2)
      if (mask & 4) p.hasColor = !!(flags & 4)
      if (mask & 8) p.hasSize = !!(flags & 8)
    }
    if (mask & 0x80) p.glyph = String.fromCharCode(this.word())
    if (mask & 0x10) p.face = this.word()
    if (mask & 0x40) p.bulletSize = this.signed()
    if (mask & 0x20) p.bulletColor = this.long()
    if (mask & 0x800) p.align = ['l', 'ctr', 'r', 'just', 'dist', 'just', 'dist'][this.word()]
    if (mask & 0x1000) p.line = this.signed()
    if (mask & 0x2000) p.before = this.signed()
    if (mask & 0x4000) p.after = this.signed()
    if (mask & 0x100) p.margin = this.signed()
    if (mask & 0x400) p.indent = this.signed()
    if (mask & 0x8000) p.tabSize = this.signed()
    if (mask & 0x100000) p.tabs = this.tabs(p.margin)
    if (mask & 0x10000) this.word()
    if (mask & 0xe0000) this.word()
    if (mask & 0x200000) this.word()
    return p
  }
  character(): CharacterStyle {
    const c: CharacterStyle = {}
    const mask = this.long()
    if (mask & 0xffff) {
      const flags = this.word()
      if (mask & 1) c.bold = !!(flags & 1)
      if (mask & 2) c.italic = !!(flags & 2)
      if (mask & 4) c.underline = !!(flags & 4)
    }
    if (mask & 0x10000) c.font = this.word()
    if (mask & 0x200000) c.asian = this.word()
    if (mask & 0x400000) this.word()
    if (mask & 0x800000) this.word()
    if (mask & 0x20000) c.size = this.word()
    if (mask & 0x40000) c.color = this.long()
    if (mask & 0x80000) c.baseline = this.signed()
    return c
  }
}

// MS-PPT §2.9.30. A shape's ruler overrides individual level defaults.
// The flags group margins and indents, but the values alternate by level.
function textRuler(data?: Binary): ParagraphStyle[] {
  if (!data) return []
  const reader = new StyleReader(data)
  try {
    const mask = reader.long()
    if (mask & 2) reader.word() // cLevels
    const common: ParagraphStyle = {}
    if (mask & 1) common.tabSize = reader.signed()
    if (mask & 4) common.tabs = reader.tabs()
    return Array.from({ length: 5 }, (_, level) => {
      const p = { ...common }
      if (mask & (8 << level)) p.margin = reader.signed()
      if (mask & (0x100 << level)) p.indent = reader.signed()
      return p
    })
  } catch (error) {
    if (!(error instanceof RangeError)) throw error
    return []
  }
}

function overlay(parent: Level | undefined, delta: Level): Level {
  return {
    paragraph: { ...parent?.paragraph, ...delta.paragraph },
    character: { ...parent?.character, ...delta.character },
  }
}

// Compatibility with PowerPoint's sparse master exceptions. MS-PPT
// specifies the text types and level encoding, not this based-on mapping.
export function baseTextType(type: number) {
  if (type === 6) return 0
  if (type === 5 || type === 7 || type === 8) return 1
  return type
}

export function masterStyles(list: ArtRecord[], base?: MasterStyles) {
  // Retain only authored fields here. Materializing derived styles before
  // the main and title masters are known would freeze inherited defaults.
  const map: MasterStyles = new Map(base)
  for (const r of list) {
    if (r.type !== 4003 || r.data.length < 2) continue
    const levels = map.get(r.instance)?.slice() ?? []
    const reader = new StyleReader(r.data)
    const count = Math.min(reader.word(), 5)
    try {
      for (let i = 0; i < count; i++) {
        const level = r.instance >= 5 ? reader.word() : i
        const delta = { paragraph: reader.paragraph(), character: reader.character() }
        if (level < count) levels[level] = overlay(levels[level], delta)
      }
    } catch (error) {
      if (!(error instanceof RangeError)) throw error
    }
    if (levels.length) map.set(r.instance, levels)
  }
  return map
}

function textLevels(masters: MasterStyles, type: number, fallback: number) {
  if (!masters.has(type) && !masters.has(baseTextType(type))) type = fallback
  const ordinary = masters.get(baseTextType(type))
  const specific = type === baseTextType(type) ? undefined : masters.get(type)
  const result: Level[] = []
  for (let i = 0; i < Math.max(ordinary?.length ?? 0, specific?.length ?? 0); i++) {
    let level = result[i - 1]
    const regular = ordinary?.[i],
      delta = specific?.[i]
    if (regular) level = overlay(level, regular)
    if (delta) level = overlay(level, delta)
    result.push(level)
  }
  return result
}

function styles(data: Binary | undefined, length: number) {
  const paragraphs: { end: number; value: ParagraphStyle }[] = []
  const characters: { end: number; value: CharacterStyle }[] = []
  if (data) {
    const reader = new StyleReader(data)
    try {
      for (let end = 0; end <= length && reader.at < data.length; ) {
        const count = reader.long(),
          level = reader.word()
        if (!count || paragraphs.length >= 100000) break
        end += count
        paragraphs.push({ end, value: { level, ...reader.paragraph() } })
      }
      for (let end = 0; end <= length && reader.at < data.length; ) {
        const count = reader.long()
        if (!count || characters.length >= 100000) break
        end += count
        characters.push({ end, value: reader.character() })
      }
    } catch (error) {
      // Keep readable text when an optional style extension is truncated.
      if (!(error instanceof RangeError)) throw error
    }
  }
  return { paragraphs, characters }
}

export function textBlocks(list: ArtRecord[]) {
  const blocks: ArtRecord[][] = []
  for (const record of list) {
    if (record.type === 3999) blocks.push([])
    blocks.at(-1)?.push(record)
  }
  return blocks
}

export function addText(
  parts: LegacyParts,
  shape: Element,
  block: ArtRecord[],
  opts: Map<number, number>,
  fonts: string[],
  scheme: Colors,
  masters: MasterStyles,
  fallback: number,
  masterKerning?: MasterKerning,
  slideNumber?: number,
  numberPlaceholder = false,
  textBox = block,
  alternate?: Element,
) {
  const text = find(block, 4000)?.utf16() ?? find(block, 4008)?.compressed()
  if (!text) return false
  if (text.length > 1000000) throw Error('PowerPoint text box too large')
  const type = find(block, 3999)?.u32(0) ?? fallback
  const levels = textLevels(masters, type, fallback)
  const positions = textRuler(find(textBox, 4006))
  // SlideNumberMCAtom positions are UTF-16 offsets into the original text.
  // Expand only after splitting styled runs, so multi-digit numbers do not
  // displace subsequent character formatting.
  const fields = new Set<number>()
  if (slideNumber !== undefined) {
    for (const atom of block)
      if (atom.type === 4056 && atom.data.length >= 4) fields.add(atom.data.u32(0))
    if (numberPlaceholder && !fields.size && text.trim() === '*') fields.add(text.indexOf('*'))
  }
  const { paragraphs, characters } = styles(find(block, 4001), text.length)
  const thresholds = masterKerning?.get(baseTextType(type))
  const ranges = fields.size ? undefined : runKerning(alternate, text, characters, fonts)
  let range = 0
  const add = parts.add.bind(parts)
  const body = add(shape, 'txBody')
  const anchor = opts.get(135) ?? 0
  // MS-ODRAW §§2.3.21.9–10, 2.4.5–6. Asian vertical flow keeps
  // East Asian glyphs upright. A quarter turn rotates the entire line.
  const flow = [undefined, 'eaVert', 'vert270', 'vert', undefined, 'vert'][opts.get(136) ?? 0]
  const direction = opts.get(137)
  add(body, 'bodyPr', {
    vert: flow ?? (direction === 1 ? 'vert' : direction === 3 ? 'vert270' : undefined),
    rot: direction === 2 ? 10800000 : undefined,
    anchor: ['t', 'ctr', 'b', 't', 'b', 't', 'ctr', 'b'][anchor],
    wrap: opts.get(133) === 2 ? 'none' : 'square',
    lIns: opts.get(129),
    tIns: opts.get(130),
    rIns: opts.get(131),
    bIns: opts.get(132),
  })
  let pos = 0,
    pi = 0,
    ci = 0
  for (const para of text.split('\r')) {
    while (pi < paragraphs.length && paragraphs[pi].end <= pos) pi++
    const direct = paragraphs[pi]?.value
    const level = direct?.level ?? 0
    const base = levels[level] ?? levels.at(-1)
    const p = { ...base?.paragraph, ...positions[level], ...direct }
    const node = add(body, 'p')
    const margin = p.margin ?? 0
    const pp = add(node, 'pPr', {
      lvl: Math.min(level, 8),
      algn: p.align,
      marL: emu(margin),
      indent: emu((p.indent ?? margin) - margin),
      defTabSz: p.tabSize != null && p.tabSize > 0 ? emu(p.tabSize) : undefined,
    })
    if (p.tabs?.count && para.includes('\t')) {
      const { data, start, count, origin } = p.tabs
      const list = add(pp, 'tabLst')
      for (let i = 0; i < Math.min(count, 128); i++) {
        const at = start + 4 * i
        add(list, 'tab', {
          pos: emu(origin + data.i16(at)),
          algn: ['l', 'ctr', 'r', 'dec'][data.u16(at + 2)] ?? 'l',
        })
      }
    }
    if (p.bullet) {
      if (p.hasFont && p.face != null) add(pp, 'buFont', { typeface: fonts[p.face] })
      if (p.hasSize && p.bulletSize)
        add(pp, p.bulletSize > 0 ? 'buSzPct' : 'buSzPts', {
          val: p.bulletSize > 0 ? p.bulletSize * 1000 : -p.bulletSize * 100,
        })
      if (p.hasColor && p.bulletColor != null)
        add(add(pp, 'buClr'), 'srgbClr', { val: resolveColor(p.bulletColor, scheme) })
      add(pp, 'buChar', { char: p.glyph ?? '•' })
    } else add(pp, 'buNone')
    for (const [key, n] of [
      ['lnSpc', p.line],
      ['spcBef', p.before],
      ['spcAft', p.after],
    ] as const) {
      if (n != null && (n !== 0 || key !== 'lnSpc'))
        add(add(pp, key), n < 0 ? 'spcPts' : 'spcPct', { val: n < 0 ? -n * 12.5 : n * 1000 })
    }
    const end = pos + para.length
    do {
      while (ci < characters.length && characters[ci].end <= pos) ci++
      const style = { ...base?.character, ...characters[ci]?.value }
      while (ranges && range < ranges.length && ranges[range].end <= pos) range++
      const pair = ranges?.[range]
      const stop = Math.min(end, characters[ci]?.end ?? end, pair?.end ?? end)
      let value = text.slice(pos, stop)
      if (fields.size)
        value = value.replace(/\*/g, (star, offset: number) =>
          fields.has(pos + offset) ? String(slideNumber) : star,
        )
      const sz = Math.min(style.size || ([0, 6].includes(type) ? 32 : 18), 1000) * 100
      const pieces = value.split('\v')
      for (const [i, t] of pieces.entries()) {
        if (i) add(add(node, 'br'), 'rPr', { sz })
        // A break can be a run of its own. Its empty fragments are
        // not paragraph marks and must not size the following text.
        if (!t && (stop < end || i < pieces.length - 1)) continue
        const run = t ? add(node, 'r') : node
        const rp = add(run, t ? 'rPr' : 'endParaRPr', {
          sz,
          kern: pair?.kern ?? thresholds?.[level],
          b: style.bold ? 1 : 0,
          i: style.italic ? 1 : 0,
          u: style.underline ? 'sng' : 'none',
          baseline: (style.baseline ?? 0) * 1000,
        })
        const color = resolveColor(style.color ?? 0x01000000, scheme)
        add(add(rp, 'solidFill'), 'srgbClr', { val: color })
        const latin = fonts[style.font ?? 0]
        if (latin) add(rp, 'latin', { typeface: latin })
        if (style.asian != null && fonts[style.asian])
          add(rp, 'ea', { typeface: fonts[style.asian] })
        if (t) parts.text(run, t)
      }
      pos = stop
    } while (pos < end)
    pos = end + 1
  }
  return true
}
