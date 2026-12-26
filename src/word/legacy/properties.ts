import { borderTypes } from '../borderStyles.js'
import { Binary } from '../../container/binary.js'
import { LegacyParts, rgb } from '../../container/legacy.js'
import { wordAlternates } from '../../fonts/family.js'
import { WordFontTable } from '../../fonts/registry.js'

// MS-OSHARED §2.2.1.3. Numbered list levels and footnotes use MSONFC.
export const numberFormats = new Map([
  [0x00, 'decimal'],
  [0x01, 'upperRoman'],
  [0x02, 'lowerRoman'],
  [0x03, 'upperLetter'],
  [0x04, 'lowerLetter'],
  [0x0e, 'decimalFullWidth'],
  [0x12, 'decimalEnclosedCircle'],
  [0x14, 'aiueoFullWidth'],
])

export type Properties = Map<number, Binary> & {
  // These operands may repeat for disjoint sides or ranges of one row.
  cellOps?: { op: number; data: Binary }[]
}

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
    if (size) {
      const operand = data.slice(i, size)
      if (op === 0xd634 || op === 0xd632 || op === 0xd620 || op === 0xd62f) {
        const ops = (props.cellOps ??= [])
        if (ops.length >= 1024) throw Error('Excessive table modifiers')
        ops.push({ op, data: operand })
      }
      props.set(op, operand)
    }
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

function fontNames(table: Binary, aliases?: LegacyParts['fonts']) {
  const fonts: string[] = []
  const metadata = new WordFontTable()
  // MS-DOC §§2.9.80, 2.9.82, 2.9.286. SttbfFfn counts variable-sized
  // FFNs. The alternate index counts UTF-16 units from the primary name.
  const count = table.length >= 4 ? Math.min(table.u16(0), WordFontTable.limit) : 0
  for (let i = 4; i + 40 <= table.length && fonts.length < count; ) {
    const size = 1 + table.u8(i)
    if (size < 40 || i + size > table.length) break
    const names = table.utf16(i + 40, Math.floor((size - 40) / 2))
    const [primary, alt] = names.split('\0', 2)
    fonts.push(primary)
    const index = table.u8(i + 5)
    const alternate = index === primary.length + 1 && names.includes('\0', index) ? alt : undefined
    metadata.add(
      primary,
      alternate,
      table.u8(i + 4).toString(16),
      (table.u8(i + 1) & 0x70) === 0x10,
    )
    i += size
  }
  if (aliases && metadata.declared.size) wordAlternates.set(aliases, metadata)
  return fonts
}

export const shades = [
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

// MS-DOC §§2.9.16–22. Brc and Brc80 share the width/type bytes,
// but use COLORREF and palette colors respectively.
export const borderSides = ['top', 'left', 'bottom', 'right']
export function border(data: Binary) {
  const modern = data.length === 8
  const offset = modern ? 4 : 0
  const type = data.u8(offset + 1)
  const flags = data.u8(modern ? 6 : 3)
  const color = modern ? (data.u8(3) ? 'auto' : rgb(data.u32(0))) : shades[data.u8(2)] || 'auto'
  return {
    val: borderTypes[type] ?? 'single',
    color,
    sz: Math.max(2, data.u8(offset)),
    space: flags & 31,
    frame: flags & 64 ? 1 : undefined,
  }
}

export function boxBorders(parts: LegacyParts, node: Element, props: Properties, page = false) {
  let borders: Element | undefined
  const flags = page ? (props.get(0x522f)?.u16(0) ?? 0) : 0
  for (const [i, side] of borderSides.entries()) {
    const modern = props.get((page ? 0xd234 : 0xc64e) + i)
    const data = modern?.length === 8 ? modern : props.get((page ? 0x702b : 0x6424) + i)
    if (!data) continue
    const rule = border(data)
    if (page && data.u8(data.length === 8 ? 5 : 1) >= 0x40 && rule.val !== 'nil') continue
    borders ??= page
      ? parts.add(node, 'pgBorders', {
          offsetFrom: flags & 32 ? 'page' : 'text',
          zOrder: flags & 8 ? 'back' : 'front',
          display: ['allPages', 'firstPage', 'notFirstPage'][flags & 7],
        })
      : parts.add(node, 'pBdr')
    // Paragraph left/right operands are logical. Page sides are physical.
    const key = page ? side : side === 'left' ? 'start' : side === 'right' ? 'end' : side
    parts.add(borders, key, rule)
  }
}

export class DocProperties {
  private fonts: string[]
  constructor(
    private parts: LegacyParts,
    fontTable: Binary,
  ) {
    this.fonts = fontNames(fontTable, parts.fonts)
  }

  // MS-DOC §§2.6.1, 2.9.47: CSymbolOperand selects an FFN and a
  // Unicode code unit. Preserve the code for the shared w:sym decoder.
  symbol(props: Properties, piece?: Properties) {
    const data = piece?.get(0x6a09) ?? props.get(0x6a09)
    if (!data) return
    const special = (piece?.get(0x0855) ?? props.get(0x0855))?.u8(0)
    if (special !== undefined && special !== 1 && special !== 0x81) return
    const font = this.fonts[data.u16(0)]
    const code = data.u16(2)
    if (!font || code < 0x20 || (code >= 0xd800 && code <= 0xdfff) || code >= 0xfffe) return
    return { font, char: code.toString(16).padStart(4, '0') }
  }

  paragraph(node: Element, props: Properties, style?: number) {
    const add = this.parts.add.bind(this.parts)
    if (style !== undefined) add(node, 'pStyle', { val: style })
    if (props.has(0x2433) || props.get(0x2434)?.u8(0) === 0)
      node.setAttribute('legacyBreakControl', '1')
    if (props.has(0xc60d) || props.has(0xc615)) tabChanges(this.parts, node, props)
    boxBorders(this.parts, node, props)
    const align = (props.get(0x2461) ?? props.get(0x2403))?.u8(0)
    if (align !== undefined)
      add(node, 'jc', { val: ['left', 'center', 'right', 'both', 'distribute'][align] })
    for (const [id, tag] of [
      [0x2405, 'keepLines'],
      [0x2406, 'keepNext'],
      [0x2407, 'pageBreakBefore'],
      [0x2431, 'widowControl'],
      [0x2433, 'kinsoku'],
      [0x2435, 'overflowPunct'],
      [0x2437, 'autoSpaceDE'],
      [0x2438, 'autoSpaceDN'],
      [0x2441, 'bidi'],
      [0x2447, 'snapToGrid'],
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
    // MS-DOC §2.6.2: both 0 and 0xF801 cancel inherited numbering.
    const ilfo = props.get(0x460b)?.i16(0)
    const list = ilfo === -0x7ff ? 0 : ilfo
    if (list !== undefined && Math.abs(list) <= 0x7fe) {
      const num = add(node, 'numPr')
      // Negative sprmPIlfo selects the same LFO but preserves the
      // paragraph's logical left and first-line indents (§2.6.2).
      if (list < 0) num.setAttribute('preserveIndent', '1')
      add(num, 'numId', { val: Math.abs(list) })
      add(num, 'ilvl', { val: props.get(0x260a)?.u8(0) ?? 0 })
    }
  }

  character(node: Element, props: Properties) {
    const add = this.parts.add.bind(this.parts)
    // Retain both language slots independently through the style cascade.
    // These private attributes never participate in theme font selection.
    const western = props.get(0x4873) ?? props.get(0x486d)
    const asian = props.get(0x4874) ?? props.get(0x486e)
    if (western) node.setAttribute('lid0', String(western.u16(0)))
    if (asian) node.setAttribute('lid1', String(asian.u16(0)))
    if (props.has(0xca78) || props.get(0x286f)?.u8(0) === 1)
      node.setAttribute('legacyBreakControl', '1')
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
    // MS-DOC §§2.6.1, 2.9.327. A piece modifier can override CHPX,
    // including restoring the style (0x80) or inverting it (0x81).
    for (const [id, tag] of [
      [0x083a, 'smallCaps'],
      [0x083b, 'caps'],
    ] as const) {
      const arg = props.get(id)?.u8(0)
      if (arg === undefined || arg & 0x7e) continue
      node.getElementsByTagName(tag)[0]?.remove()
      if (arg !== 0x80) add(node, tag, { val: arg & 1, legacyInvert: arg === 0x81 ? 1 : undefined })
    }
    const size = props.get(0x4a43)?.u16(0)
    if (size) add(node, 'sz', { val: size })
    // MS-DOC §2.6.1 sprmCHpsKern, including an explicit zero override.
    const kern = props.get(0x484b)?.i16(0)
    if (kern !== undefined && kern >= 0 && kern <= 3276) add(node, 'kern', { val: kern })
    // MS-DOC §2.6.1 sprmCCharScale is an unsigned width percentage.
    const scale = props.get(0x4852)?.u16(0)
    if (scale !== undefined && scale >= 1 && scale <= 600) add(node, 'w', { val: scale })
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
        // MS-DOC LVLF: jc occupies the low two bits. ixchFollow
        // follows the nine one-byte placeholder positions.
        const flags = lists.u8(pos + 5)
        const suffix = lists.u8(pos + 15)
        const restart = lists.u8(pos + 26)
        pos += 28
        if (pos + para + ch + 2 > lists.length) return
        const lvl = this.parts.add(list, 'lvl', { ilvl: j })
        this.parts.add(lvl, 'start', { val: start })
        const kind =
          numberFormats.get(fmt) ?? (fmt === 23 ? 'bullet' : fmt === 255 ? 'none' : 'decimal')
        this.parts.add(lvl, 'numFmt', { val: kind })
        if (flags & 8 && restart <= j) this.parts.add(lvl, 'lvlRestart', { val: restart })
        this.parts.add(lvl, 'suff', { val: ['tab', 'space', 'nothing'][suffix] })
        this.parts.add(lvl, 'lvlJc', { val: ['left', 'center', 'right'][flags & 3] })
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
