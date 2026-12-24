import { Binary } from '../../container/binary.js'
import { LegacyParts, rgb } from '../../container/legacy.js'

export type Properties = Map<number, Binary>

// MS-DOC §2.6: spra (top three bits) determines the operand size.
// Unknown modifiers can be skipped without losing later properties.
export function modifiers(data: Binary, start = 0, props: Properties = new Map()) {
  for (let i = start; i + 2 <= data.length; ) {
    const op = data.u16(i)
    i += 2
    let size = [1, 1, 2, 4, 2, 2, -1, 3][op >>> 13]
    if (size < 0) {
      if (op === 0xd608 || op === 0xd606) {
        if (i + 2 > data.length) break
        size = data.u16(i) - 1
        i += 2
      } else {
        if (i >= data.length) break
        size = data.u8(i++)
        // Extended PChgTabs encodes the actual length in its two counts.
        if (op === 0xc615 && size === 255) {
          if (i >= data.length) break
          const at = i + 1 + 4 * data.u8(i)
          if (at >= data.length) break
          size = at - i + 1 + 3 * data.u8(at)
        }
      }
    }
    if (size < 0 || size > data.length - i) break
    if (size) props.set(op, data.slice(i, size))
    i += size
  }
  return props
}

export interface FormatRun {
  start: number
  end: number
  style?: number
  props: Properties
}

// PlcBteChpx/Papx indexes 512-byte formatting key pages by physical file
// offset. Paragraph formatting belongs to the paragraph mark, not the start.
export function formatting(doc: Binary, index: Binary, paragraph: boolean, data?: Binary) {
  const result: FormatRun[] = []
  const count = Math.floor((index.length - 4) / 8)
  const visited = new Set<number>()
  let budget = 16_000_000
  for (let i = 0; i < count; i++) {
    const offset = (index.u32(4 * (count + 1 + i)) & 0x3fffff) * 512
    if (visited.has(offset) || offset + 512 > doc.length) continue
    visited.add(offset)
    const page = doc.slice(offset, 512)
    const n = page.u8(511)
    const stride = paragraph ? 13 : 1
    if ((n + 1) * 4 + n * stride > 511) continue
    for (let j = 0; j < n; j++) {
      const start = page.u32(j * 4),
        end = page.u32(j * 4 + 4)
      if (start >= end || start >= doc.length) continue
      const run: FormatRun = { start, end, props: new Map() }
      let p = page.u8((n + 1) * 4 + j * stride) * 2
      if (p && p < 510) {
        let bytes = page.u8(p++)
        if (paragraph) bytes = bytes ? bytes * 2 - 1 : page.u8(p++) * 2
        if (p + bytes <= 511 && bytes >= (paragraph ? 2 : 0)) {
          if (paragraph) run.style = page.u16(p)
          modifiers(page.slice(p, bytes), paragraph ? 2 : 0, run.props)
          const huge = run.props.get(0x6646) ?? run.props.get(0x6645)
          if (huge && data) {
            const at = huge.u32(0)
            if (at + 2 <= data.length) {
              const length = data.u16(at)
              if ((budget -= length) < 0) throw Error('Too many paragraph properties')
              if (at + 2 + length <= data.length)
                modifiers(data.slice(at + 2, length), 0, run.props)
            }
          }
        }
      }
      if (result.length >= 400000) throw Error('Too many Word format runs')
      result.push(run)
    }
  }
  result.sort((a, b) => a.start - b.start)
  return (offset: number) => {
    let lo = 0,
      hi = result.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (result[mid].start <= offset) lo = mid + 1
      else hi = mid
    }
    const run = result[lo - 1]
    return run && offset < run.end ? run : undefined
  }
}

function fontNames(table: Binary) {
  const fonts: string[] = []
  // SttbfFfn stores variable-sized FFN records, not ordinary counted strings.
  for (let i = 4; i + 40 <= table.length && fonts.length < table.u16(0); ) {
    const size = 1 + table.u8(i)
    if (size < 40 || i + size > table.length) break
    fonts.push(table.utf16(i + 40, Math.floor((size - 40) / 2)).split('\0')[0])
    i += size
  }
  return fonts
}

const shades = [
  '',
  '000000',
  '0000FF',
  '00FFFF',
  '00FF00',
  'FF00FF',
  'FF0000',
  'FFFF00',
  'FFFFFF',
  '000080',
  '008080',
  '008000',
  '800080',
  '800000',
  '808000',
  '808080',
  'C0C0C0',
]

// MS-DOC 2.9.179–183. Positions precede the packed TBD bytes.
// Retain deletion ranges until the inherited tab stops are available.
function tabChanges(parts: LegacyParts, node: Element, props: Properties) {
  let tabs: Element | undefined
  for (const [op, data] of props) {
    if ((op !== 0xc60d && op !== 0xc615) || data.length < 2) continue
    const close = op === 0xc615
    const removed = data.u8(0)
    const at = 1 + removed * (close ? 4 : 2)
    if (removed > 64 || at >= data.length) continue
    const added = data.u8(at)
    if (added > 64 || at + 1 + added * 3 > data.length) continue
    tabs ??= parts.add(node, 'tabs')
    for (let i = 0; i < removed; i++) {
      const pos = data.i16(1 + i * 2)
      const radius = close ? Math.max(25, data.i16(1 + (removed + i) * 2) - 1) : 25
      parts.add(tabs, 'tab', { val: 'clear', pos, radius })
    }
    for (let i = 0; i < added; i++) {
      const pos = data.i16(at + 1 + i * 2)
      const descriptor = data.u8(at + 1 + added * 2 + i)
      const val = ['left', 'center', 'right', 'decimal', 'bar', undefined, 'num'][descriptor & 7]
      const leader = ['none', 'dot', 'hyphen', 'underscore', 'underscore', 'middleDot'][
        (descriptor >>> 3) & 7
      ]
      if (val && Math.abs(pos) <= 31680) parts.add(tabs, 'tab', { pos, val, leader })
    }
  }
}

function paragraphBorders(parts: LegacyParts, node: Element, props: Properties) {
  let borders: Element | undefined
  for (const [i, side] of ['top', 'left', 'bottom', 'right'].entries()) {
    const modern = props.get(0xc64e + i)
    const offset = modern?.length === 8 ? 4 : 0
    const data = offset ? modern : props.get(0x6424 + i)
    if (!data) continue
    const type = data.u8(offset + 1)
    const val =
      type === 0 || type === 255
        ? 'none'
        : type === 3
          ? 'double'
          : type === 6
            ? 'dotted'
            : [7, 8, 9, 22, 23].includes(type)
              ? 'dashed'
              : 'single'
    const color = offset ? (data.u8(3) ? 'auto' : rgb(data.u32(0))) : shades[data.u8(2)] || 'auto'
    borders ??= parts.add(node, 'pBdr')
    parts.add(borders, side, {
      val,
      color,
      sz: Math.max(2, data.u8(offset)),
      space: data.u8(offset ? 6 : 3) & 31,
    })
  }
}

export class DocProperties {
  private fonts: string[]
  constructor(
    private parts: LegacyParts,
    fontTable: Binary,
  ) {
    this.fonts = fontNames(fontTable)
  }
  paragraph(node: Element, props: Properties, style?: number) {
    const add = this.parts.add.bind(this.parts)
    if (style !== undefined) add(node, 'pStyle', { val: style })
    if (props.has(0xc60d) || props.has(0xc615)) tabChanges(this.parts, node, props)
    paragraphBorders(this.parts, node, props)
    const align = (props.get(0x2461) ?? props.get(0x2403))?.u8(0)
    if (align !== undefined)
      add(node, 'jc', { val: ['left', 'center', 'right', 'both', 'distribute'][align] })
    for (const [id, tag] of [
      [0x2405, 'keepLines'],
      [0x2406, 'keepNext'],
      [0x2407, 'pageBreakBefore'],
      [0x2431, 'widowControl'],
      [0x246d, 'contextualSpacing'],
    ] as const) {
      const arg = props.get(id)
      if (arg) add(node, tag, { val: arg.u8(0) })
    }
    const left = (props.get(0x845e) ?? props.get(0x840f))?.i16(0)
    const right = (props.get(0x845d) ?? props.get(0x840e))?.i16(0)
    const first = (props.get(0x8460) ?? props.get(0x8411))?.i16(0)
    if (left !== undefined || right !== undefined || first !== undefined)
      add(node, 'ind', { left, right, firstLine: first })
    const before = props.get(0xa413)?.u16(0),
      after = props.get(0xa414)?.u16(0)
    const beforeAutospacing = props.get(0x245b)?.u8(0)
    const afterAutospacing = props.get(0x245c)?.u8(0)
    const line = props.get(0x6412)
    if (
      line ||
      before !== undefined ||
      after !== undefined ||
      beforeAutospacing !== undefined ||
      afterAutospacing !== undefined
    ) {
      const amount = line?.i16(0) ?? 0
      add(node, 'spacing', {
        before,
        after,
        beforeAutospacing,
        afterAutospacing,
        line: amount ? Math.abs(amount) : undefined,
        lineRule: !line ? undefined : line.u16(2) ? 'auto' : amount < 0 ? 'exact' : 'atLeast',
      })
    }
    const list = props.get(0x460b)?.i16(0)
    if (list !== undefined && list >= 0) {
      const num = add(node, 'numPr')
      add(num, 'numId', { val: list })
      add(num, 'ilvl', { val: props.get(0x260a)?.u8(0) ?? 0 })
    }
  }

  character(node: Element, props: Properties) {
    const add = this.parts.add.bind(this.parts)
    const style = props.get(0x4a30)?.u16(0)
    if (style !== undefined) add(node, 'rStyle', { val: style })
    for (const [id, tag] of [
      [0x0835, 'b'],
      [0x0836, 'i'],
      [0x0837, 'strike'],
      [0x083c, 'vanish'],
    ] as const) {
      const arg = props.get(id)?.u8(0)
      if (arg !== undefined && arg !== 128) add(node, tag, { val: arg ? 1 : 0 })
    }
    const size = props.get(0x4a43)?.u16(0)
    if (size) add(node, 'sz', { val: size })
    const family = (op: number) => this.fonts[props.get(op)?.u16(0) ?? -1]
    const ascii = family(0x4a4f),
      eastAsia = family(0x4a50),
      hAnsi = family(0x4a51)
    if (ascii || eastAsia || hAnsi) add(node, 'rFonts', { ascii, eastAsia, hAnsi })
    const cv = props.get(0x6870)
    const ink = cv && !cv.u8(3) ? rgb(cv.u32(0)) : shades[props.get(0x2a42)?.u8(0) ?? 0]
    if (ink) add(node, 'color', { val: ink })
    const highlight = shades[props.get(0x2a0c)?.u8(0) ?? 0]
    if (highlight) add(node, 'shd', { fill: highlight })
    const underline = props.get(0x2a3e)?.u8(0)
    if (underline !== undefined) {
      const styles: Record<number, string> = {
        0: 'none',
        1: 'single',
        2: 'words',
        3: 'double',
        4: 'dotted',
        6: 'thick',
        7: 'dash',
        8: 'dotDash',
        9: 'dotDotDash',
        11: 'wave',
        20: 'dottedHeavy',
        23: 'dashedHeavy',
        27: 'wavyHeavy',
        39: 'dashLong',
        43: 'wavyDouble',
      }
      const ink = props.get(0x6877)
      add(node, 'u', {
        val: styles[underline] ?? 'single',
        color: ink && !ink.u8(3) ? rgb(ink.u32(0)) : undefined,
      })
    }
    if (props.has(0x8840)) add(node, 'spacing', { val: props.get(0x8840)!.i16(0) })
    const script = props.get(0x2a48)?.u8(0)
    if (script !== undefined && script <= 2)
      add(node, 'vertAlign', { val: ['baseline', 'superscript', 'subscript'][script] })
    if (props.has(0x4845)) add(node, 'position', { val: props.get(0x4845)!.i16(0) })
  }

  tableRow(row: Element, props: Properties) {
    const cells = Array.from(row.children).filter((n) => n.localName === 'tc')
    const fill = (index: number) => {
      // MS-DOC Shd (COLORREF foreground, background and pattern) is stored
      // in groups of 22 cells; Shd80 packs two five-bit palette indices.
      const modern = props.get([0xd612, 0xd616, 0xd60c][Math.floor(index / 22)])
      const offset = (index % 22) * 10
      if (modern && offset + 10 <= modern.length) {
        const color = offset + (modern.u16(offset + 8) === 1 ? 0 : 4)
        if (modern.u8(color + 3) === 0) return rgb(modern.u32(color))
      }
      const legacy = props.get(0xd609)
      if (legacy && index * 2 + 2 <= legacy.length) {
        const word = legacy.u16(index * 2)
        return shades[word >>> 10 === 1 ? word & 31 : (word >>> 5) & 31]
      }
    }
    for (const [i, cell] of cells.entries()) {
      const color = fill(i)
      if (color) {
        this.parts.add(this.parts.add(cell, 'tcPr'), 'shd', { fill: color })
      } else {
        // A table style may refer to an unavailable background. Keep white
        // direct text readable on the paper when no shading was resolved.
        for (const ink of cell.getElementsByTagName('color'))
          if (ink.getAttribute('val')?.toLowerCase() === 'ffffff') ink.setAttribute('val', '000000')
      }
    }
    const height = props.get(0x9407)?.i16(0)
    if (height || props.has(0x3404)) {
      const tr = this.parts.add(row, 'trPr')
      if (height) this.parts.add(tr, 'trHeight', { val: Math.abs(height) })
      if (props.get(0x3404)?.u8(0)) this.parts.add(tr, 'tblHeader')
    }
  }

  styles(table: Binary) {
    const root = this.parts.create('styles', 'styles')
    this.parts.relate('word', 'styles', 'styles')
    const add = this.parts.add.bind(this.parts)
    const defaults = add(add(add(root, 'docDefaults'), 'rPrDefault'), 'rPr')
    // MS-DOC sprmCHps defaults to 20 half-points. Stshif supplies the
    // document font indices before paragraph and character styles apply.
    add(defaults, 'sz', { val: 20 })
    if (table.length < 6) return
    const header = table.u16(0),
      count = table.u16(2),
      base = table.u16(4)
    if (base < 10 || header + 2 > table.length) return
    if (header >= 18)
      add(defaults, 'rFonts', {
        ascii: this.fonts[table.i16(14)],
        eastAsia: this.fonts[table.i16(16)],
        hAnsi: this.fonts[table.i16(18)],
      })
    let pos = header + 2
    // STSH STD records: fixed base, UTF-16 display name, aligned UPX groups.
    for (let i = 0; i < count && pos + 2 <= table.length; i++) {
      const length = table.u16(pos)
      pos += 2
      if (pos + length > table.length) break
      const std = table.slice(pos, length)
      pos += length
      if (length < base + 2) continue
      const kind = std.u16(2) & 15,
        parent = std.u16(2) >>> 4
      if (kind !== 1 && kind !== 2) continue
      const style = this.parts.add(root, 'style', {
        styleId: i,
        type: kind === 1 ? 'paragraph' : 'character',
        default: i === 0 ? 1 : 0,
      })
      if (parent !== 4095 && parent !== i) this.parts.add(style, 'basedOn', { val: parent })
      let at = base + 4 + std.u16(base) * 2
      for (let group = 0; group < (std.u16(4) & 15); group++) {
        at += at % 2
        if (at + 2 > length) break
        const bytes = std.u16(at)
        at += 2
        if (at + bytes > length) break
        const upx = std.slice(at, bytes)
        if (kind === 1 && !group) this.paragraph(this.parts.add(style, 'pPr'), modifiers(upx, 2))
        else this.character(this.parts.add(style, 'rPr'), modifiers(upx))
        at += bytes
      }
    }
  }

  numbering(lists: Binary, overrides: Binary) {
    if (lists.length < 2 || overrides.length < 4) return
    const count = lists.u16(0)
    let pos = 2 + count * 28
    if (pos > lists.length) return
    const root = this.parts.create('numbering', 'numbering')
    this.parts.relate('word', 'numbering', 'numbering')
    for (let i = 0; i < count; i++) {
      const id = lists.u32(2 + i * 28)
      const plain = lists.u8(2 + i * 28 + 26) & 1
      const list = this.parts.add(root, 'abstractNum', { abstractNumId: id })
      for (let j = 0; j < (plain ? 1 : 9); j++) {
        if (pos + 28 > lists.length) return
        const start = lists.u32(pos),
          fmt = lists.u8(pos + 4)
        const ch = lists.u8(pos + 24),
          para = lists.u8(pos + 25)
        pos += 28
        if (pos + para + ch + 2 > lists.length) return
        const lvl = this.parts.add(list, 'lvl', { ilvl: j })
        this.parts.add(lvl, 'start', { val: start })
        const kind =
          ['decimal', 'upperRoman', 'lowerRoman', 'upperLetter', 'lowerLetter'][fmt] ??
          (fmt === 23 ? 'bullet' : fmt === 255 ? 'none' : 'decimal')
        this.parts.add(lvl, 'numFmt', { val: kind })
        this.paragraph(this.parts.add(lvl, 'pPr'), modifiers(lists.slice(pos, para)))
        this.character(this.parts.add(lvl, 'rPr'), modifiers(lists.slice(pos + para, ch)))
        pos += para + ch
        const length = lists.u16(pos)
        pos += 2
        if (pos + 2 * length > lists.length || length > 1024) return
        // MS-DOC LVL uses code units 0..8 as zero-based list placeholders.
        const text = Array.from(lists.utf16(pos, length), (ch) => {
          const level = ch.charCodeAt(0)
          return level <= 8 ? '%' + (level + 1) : ch
        }).join('')
        this.parts.add(lvl, 'lvlText', { val: text })
        pos += 2 * length
      }
    }
    for (let i = 0; i < overrides.u32(0) && 4 + i * 16 + 16 <= overrides.length; i++) {
      const num = this.parts.add(root, 'num', { numId: i + 1 })
      this.parts.add(num, 'abstractNumId', { val: overrides.u32(4 + i * 16) })
    }
  }
}
