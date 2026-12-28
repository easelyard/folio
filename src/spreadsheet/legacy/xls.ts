import { setTextFormat } from '../textFormat.js'
import {
  displayText,
  indexedLookup,
  sheetWarnings,
  richCells,
  setCellRotation,
  shrinkToFit,
  hideZeros,
  type CellRun,
  sheetMetrics,
  rowPixels,
  setRowPitch,
  sheetIndent,
} from '../typography.js'
import { WrappedRows } from '../rowHeight.js'
import { workbookStream } from '../../container/encryption/legacy.js'
import type { Cell, Sheet } from '../../api.js'
import { extendedFills, workbookColors } from './colors.js'
import { ConditionalFills } from './conditional.js'
import { DrawingStream, drawingData, sheetPictures } from './pictures.js'
import { pictureStore } from '../../container/officeArt.js'
import { Binary, encrypted } from '../../container/binary.js'
import { formatCellNumber } from '../../render/numbers.js'
import {
  basePixels,
  columnPixels,
  digitWidth,
  cellProfile,
  alignmentStyles,
  resolveCenters,
  readingOrder,
  validIndex,
  indexed,
  wrapCell,
} from '../grid.js'

type Style = Partial<CSSStyleDeclaration>
type XF = {
  indent: number
  centerAcross: boolean
  style: Style
  format: number
  pitch?: number
  below: number
  rotation: number
  shrink: boolean
}
type Label = {
  text: string
  formats?: Uint16Array
  runs?: CellRun[]
  pitch?: number
  lastPitch?: number
  below?: number
}
type Font = {
  name: string
  size: number
  style: Style
  pitch?: number
  below?: number
  estimated?: true
}
type RunTable = { remaining: number }
type FaceAt = (index: number) => Font | undefined

const errors: Record<number, string> = {
  0: '#NULL!',
  7: '#DIV/0!',
  15: '#VALUE!',
  23: '#REF!',
  29: '#NAME?',
  36: '#NUM!',
  42: '#N/A',
}

function* records(book: Binary, start: number, verified = false) {
  let depth = 0
  for (let pos = start; pos + 4 <= book.length; ) {
    const type = book.u16(pos),
      size = book.u16(pos + 2)
    if (type === 0x2f && !verified) throw encrypted() // FilePass
    if (type === 0x809) depth++
    if (type === 0x0a && --depth <= 0) return
    const part = book.slice(pos + 4, size)
    pos += 4 + size
    if (depth > 1) continue // nested chart substream
    const parts = [part]
    while (pos + 4 <= book.length && book.u16(pos) === 0x3c) {
      const length = book.u16(pos + 2)
      if (parts.length > 65536) throw Error('Excessive BIFF continuations')
      parts.push(book.slice(pos + 4, length))
      pos += length + 4
    }
    yield { type, part, parts }
  }
}

// MS-XLS XLUnicodeRichExtendedString: CONTINUE carries a new width flag
// only when splitting the character array, never in formatting/phonetic data.
class Strings {
  private index = 0
  constructor(
    private parts: Binary[],
    private offset = 0,
  ) {}
  private get current() {
    const part = this.parts[this.index]
    if (!part) throw Error('Incomplete BIFF string')
    return part
  }
  private byte() {
    while (this.offset === this.current.length) {
      this.index++
      this.offset = 0
    }
    return this.current.u8(this.offset++)
  }
  private word() {
    return this.byte() + this.byte() * 256
  }
  read(short = false) {
    return this.characters(short ? this.byte() : this.word(), this.byte())
  }
  private characters(left: number, flags: number) {
    let wide = !!(flags & 1)
    let text = ''
    let decoder: TextDecoder | undefined
    while (left) {
      if (this.offset === this.current.length) {
        this.index++
        this.offset = 0
        wide = !!(this.byte() & 1)
      }
      const step = wide ? 2 : 1
      const count = Math.min(left, Math.floor((this.current.length - this.offset) / step))
      if (!count) throw Error('Invalid BIFF character boundary')
      if (wide && (count < left || decoder)) {
        // A wide CONTINUE boundary may separate the UTF-16 surrogates.
        decoder ??= new TextDecoder('utf-16le', { ignoreBOM: true })
        text += decoder.decode(this.current.slice(this.offset, count * 2).data, {
          stream: count < left,
        })
      } else if (wide) text += this.current.utf16(this.offset, count)
      else {
        if (decoder) text += decoder.decode()
        text += this.current.compressed(this.offset, count)
      }
      left -= count
      this.offset += count * step
    }
    return text
  }

  label(table: RunTable, trailing = false): Label {
    const length = this.word(),
      flags = this.byte()
    let runs = flags & 8 ? this.word() : 0
    const extra = flags & 4 ? this.word() + this.word() * 65536 : 0
    const result: Label = { text: this.characters(length, flags) }
    // RSTRING carries the count after the characters. Its BIFF8
    // formatting entries use the same layout as rich shared strings.
    if (
      trailing &&
      !(flags & 8) &&
      (this.offset < this.current.length || this.index + 1 < this.parts.length)
    )
      runs = this.word()
    // Keep unformatted text readable after either run budget is exhausted.
    if (runs && runs <= 4096 && runs <= table.remaining) {
      table.remaining -= runs
      // A shared string need not occur in any cell. Defer font selection
      // until the first reference while consuming its records in order.
      result.formats = new Uint16Array(2 * runs)
      for (let i = 0; i < result.formats.length; i++) result.formats[i] = this.word()
      runs = 0
    }
    for (let n = 4 * runs + extra; n > 0; ) {
      const take = Math.min(n, this.current.length - this.offset)
      this.offset += take
      n -= take
      if (n) {
        this.index++
        this.offset = 0
      }
    }
    return result
  }

  // MS-XLS §§2.5.129, 2.5.132. Offsets count UTF-16 code units. A
  // leading unformatted range and missing fonts inherit the cell XF.
  static formats(label: Label, fonts: FaceAt) {
    const records = label.formats
    if (!records) return
    label.formats = undefined
    const { text } = label
    const runs: CellRun[] = []
    let start = 0,
      font: Font | undefined,
      pitch = 0,
      lastPitch = 0,
      below = 0
    function append(end: number) {
      if (end <= start) return
      const value = displayText(text.slice(start, end))
      if (value.includes('\n')) below = lastPitch = 0
      lastPitch = Math.max(lastPitch, font?.pitch ?? 0)
      below = Math.max(below, font?.below ?? 0)
      pitch = Math.max(pitch, font?.pitch ?? 0)
      runs.push({ text: value, style: font?.style ?? {} })
    }
    for (let i = 0; i < records.length; i += 2) {
      const next = records[i],
        index = records[i + 1]
      if (next === text.length) continue
      if (
        next > text.length ||
        (i && next <= start) ||
        (/[\uD800-\uDBFF]/.test(text[next - 1]) && /[\uDC00-\uDFFF]/.test(text[next]))
      )
        return
      append(next)
      start = next
      font = xfFont(fonts, index)
    }
    append(text.length)
    if (
      !runs.length ||
      runs.length > 4096 ||
      runs.map((r) => r.text).join('') !== displayText(text)
    )
      return
    label.runs = runs
    label.pitch = pitch
    label.lastPitch = lastPitch
    label.below = below
  }
}

// BIFF reserves font index 4 without a corresponding FONT record.
function xfFont(fonts: FaceAt, index: number) {
  if (index === 4 || index > 1022) return
  return fonts(index > 4 ? index - 1 : index)
}

function fontStyle(
  font: Binary,
  palette: string[],
  aliases?: ReadonlyMap<string, string>,
  report?: ReturnType<typeof sheetWarnings>,
): Font | undefined {
  if (font.length < 16 || !font.u8(14) || 16 + font.u8(14) * (1 + (font.u8(15) & 1)) > font.length)
    return
  const name = new Strings([font], 14).read(true)
  const size = Math.max(1, Math.min(400, font.u16(0) / 20))
  const bold = font.u16(6) >= 600,
    italic = !!(font.u16(2) & 2)
  const {
    display,
    family,
    weight,
    box: metrics,
  } = cellProfile({ name, size, bold, italic, charset: font.u8(12) }, aliases)
  const pitch = metrics?.pitch
  const style: Style = {
    fontFamily: family,
    fontSize: size + 'pt',
    fontWeight: weight ?? (bold ? 'bold' : 'normal'),
    fontStyle: italic ? 'italic' : 'normal',
    lineHeight: pitch ? pitch + 'px' : '1.2',
  }
  const decoration = [font.u8(10) ? 'underline' : '', font.u16(2) & 8 ? 'line-through' : '']
    .join(' ')
    .trim()
  if (decoration) style.textDecoration = decoration
  const ink = palette[font.u16(4)]
  if (ink) style.color = '#' + ink
  const script = font.u16(8)
  if (script === 1 || script === 2) style.verticalAlign = script === 1 ? 'super' : 'sub'
  if (report && family && (display === name || metrics?.warning))
    report.faces.set(style, metrics?.warning ?? name)
  return { name: display, size, style, pitch, below: metrics?.below, estimated: metrics?.estimated }
}

function xfStyle(
  xf: Binary,
  fonts: FaceAt,
  palette: string[],
  mdw: number,
  aliases?: ReadonlyMap<string, string>,
  report?: ReturnType<typeof sheetWarnings>,
): XF {
  const font = xfFont(fonts, xf.u16(0))
  const style: Style = { ...font?.style }
  const warning = font && report?.faces.get(font.style)
  if (warning) report?.faces.set(style, warning)
  if (style.fontWeight === 'normal') delete style.fontWeight
  if (style.fontStyle === 'normal') delete style.fontStyle
  const name = font?.name ?? ''
  if (!font?.pitch) delete style.lineHeight
  const pitch = font?.pitch
  setRowPitch(style, pitch)
  const color = (index: number) => (palette[index] ? '#' + palette[index] : undefined)
  const alignment = xf.u8(6)
  const horizontal = ['', 'left', 'center', 'right', '', 'justify', 'center', 'justify'][
    alignment & 7
  ]
  if (horizontal) style.textAlign = horizontal
  readingOrder(style, xf.u8(8) >>> 6)
  style.verticalAlign = ['top', 'middle', 'bottom'][(alignment >> 4) & 7] ?? 'bottom'
  const edge = xf.u32(10),
    pattern = xf.u32(14)
  const foreground = color(xf.u16(18) & 127)
  if (pattern >>> 26 && foreground) style.backgroundColor = foreground
  const colors = [edge >>> 16, edge >>> 23, pattern, pattern >>> 7]
  for (const [i, side] of (['Left', 'Right', 'Top', 'Bottom'] as const).entries()) {
    const kind = (edge >>> (4 * i)) & 15
    if (!kind) continue
    const width = [5, 6].includes(kind) ? 3 : [2, 8, 10, 12].includes(kind) ? 2 : 1
    const line =
      kind === 6
        ? 'double'
        : [4, 7].includes(kind)
          ? 'dotted'
          : kind === 3 || kind >= 8
            ? 'dashed'
            : 'solid'
    style[`border${side}`] = width + 'px ' + line + ' ' + (color(colors[i] & 127) ?? 'black')
  }
  const rotation = xf.u8(7)
  if (alignment & 8) wrapCell(style, name, mdw, aliases, rotation)
  const shrink = !rotation && !!(xf.u8(8) & 16)
  return {
    style,
    format: xf.u16(2),
    pitch,
    below: font?.below ?? 0,
    rotation,
    shrink,
    indent: xf.u8(8) & 15,
    centerAcross: (alignment & 7) === 6,
  }
}

const float = new DataView(new ArrayBuffer(8))
function rk(raw: number) {
  // MS-XLS RkNumber: signed 30-bit integer or top 30 bits of an IEEE double.
  float.setUint32(0, raw & ~3)
  const n = raw & 2 ? raw >> 2 : float.getFloat64(0)
  return raw & 1 ? n / 100 : n
}

export function binaryWorkbook(
  source: Binary,
  password?: string,
  aliases?: ReadonlyMap<string, string>,
) {
  const book = workbookStream(source, password)
  if (book.u16(0) !== 0x809 || book.u16(4) !== 0x600 || book.u16(6) !== 5)
    throw Error('Expected a BIFF8 workbook')
  const tabs: { name: string; offset: number; index: number }[] = []
  const aligned = alignmentStyles()
  let activeTab = 0,
    tabCount = 0
  const shared: Binary[][] = [],
    fonts: Binary[] = [],
    xfs: Binary[] = []
  const formats = new Map<number, string>()
  const palette = [...indexed]
  const group: Binary[] = []
  const extensions: Binary[] = [],
    theme: Binary[] = []
  let check: Binary | undefined,
    inTheme = false
  let date1904 = false,
    budget = 2_000_000
  for (const { type, part, parts } of records(book, 0, book !== source)) {
    if (--budget < 0) throw Error('Workbook too large')
    if (type !== 0x87f) inTheme = type === 0x896
    switch (type) {
      case 0x87c:
        check = part
        break
      case 0x87d:
        if (extensions.length < 4050) extensions.push(part)
        break
      case 0x896:
      case 0x87f:
        if (inTheme && theme.length <= 128) theme.push(part)
        break
      case 0xeb:
        for (const chunk of parts) group.push(chunk)
        break
      case 0x3d: // Window1.itabCur indexes all BoundSheet8 entries, including hidden sheets.
        if (part.length >= 12) activeTab = part.u16(10)
        break
      case 0x85: // BoundSheet8
        if (part.u8(5) === 0 && !(part.u8(4) & 3))
          tabs.push({
            name: new Strings(parts, 6).read(true),
            offset: part.u32(0),
            index: tabCount,
          })
        tabCount++
        break
      case 0xfc:
        shared.push(parts)
        break
      case 0x22:
        date1904 = !!part.u16(0)
        break
      case 0x31:
        if (fonts.length < 1022) fonts.push(part)
        break
      case 0xe0:
        if (part.length >= 20) xfs.push(part)
        break
      case 0x41e:
        formats.set(part.u16(0), new Strings(parts, 2).read())
        break
      case 0x92:
        for (let i = 0; i < Math.min(56, part.u16(0)); i++)
          palette[i + 8] = Array.from(part.slice(2 + i * 4, 3).data, (x) =>
            x.toString(16).padStart(2, '0'),
          ).join('')
        break
    }
  }
  if (xfs.length > 65536 || tabs.length > 10000) throw Error('Excessive workbook metadata')
  // MS-XLS §2.2.6.1.2.2: Normal references the first style XF.
  const report = sheetWarnings(aliases)
  const faces = indexedLookup(fonts, (font) => fontStyle(font, palette, aliases, report))
  const normal = xfFont(faces, xfs[0]?.u16(0) ?? 0) ?? faces(0)
  const mdw = normal
    ? digitWidth(
        normal.name,
        normal.size,
        aliases,
        normal.style.fontWeight === 'bold',
        normal.style.fontStyle === 'italic',
      )
    : 7
  const table: RunTable = { remaining: 1_000_000 }
  const strings: Label[] = []
  for (const parts of shared) {
    const count = parts[0].u32(4)
    if (strings.length + count > 1_000_000) throw Error('Too many shared strings')
    const stream = new Strings(parts, 8)
    for (let i = 0; i < count; i++) strings.push(stream.label(table))
  }
  const color = workbookColors(palette, theme)
  const fills = extendedFills(xfs, check, extensions, color)
  const indent = sheetIndent(() => normal?.style, mdw, aliases)
  const styleAt = indexedLookup(xfs, (xf, index) => {
    const resolved = xfStyle(xf, faces, palette, mdw, aliases, report)
    const fill = fills.get(index)
    if (fill) resolved.style.backgroundColor = fill
    return resolved
  })
  const automatic = styleAt(0)?.pitch
  let fillBudget = 10000000
  const picture = pictureStore(drawingData(group))
  const offsets = new Set<number>()
  const wrapped = new WrappedRows(256, mdw, aliases)
  const sheets: Sheet[] = tabs.map(({ name, offset }) => {
    if (offsets.has(offset) || book.u16(offset) !== 0x809) throw Error('Invalid worksheet offset')
    offsets.add(offset)
    const cells = new Map<number, Cell>()
    let centers = false
    const columnStyles = new Map<number, Style>()
    const fixed = new Set<number>()
    const heights = new Map<number, number>(),
      widths = new Map<number, number>()
    let rows = 1,
      columns = 1
    let storedHeight = 20,
      defaultHeight = automatic ?? 20,
      defaultWidth = basePixels(8, mdw)
    const automaticHeight = () =>
      normal?.estimated ? Math.max(storedHeight, automatic ?? 0) : (automatic ?? storedHeight)
    // Window2 follows the cell table in a BIFF8 worksheet.
    const indented = new Map<Cell, number>()
    const zeros = new Set<Cell>()
    let showZeros = true
    let showGridLines = true
    let rightToLeft = false
    let frozen = false,
      splitX = 0,
      splitY = 0
    let pending: Cell | undefined
    let pendingStyle: Style | undefined
    const rowHeight = (i: number) => heights.get(i) ?? defaultHeight
    const columnWidth = (i: number) => widths.get(i) ?? defaultWidth
    const merges: Binary[] = []
    const labelHeights = new Map<number, number>()
    const uncached = new Map<number, XF>()
    const descent = normal?.below ?? 0
    const ascent = (automatic ?? 0) - descent
    const drawing = new DrawingStream()
    const conditional = new ConditionalFills(color)
    function put(
      row: number,
      col: number,
      index: number,
      value: string | number | boolean | null,
      label?: Label,
    ) {
      if (--budget < 0) throw Error('Workbook too large')
      if (!validIndex(col, 256) || !validIndex(row, 65536)) return
      if (typeof value === 'number' && !Number.isFinite(value)) value = '#NUM!'
      const xf = styleAt(index)
      const fmt = xf?.format ?? 0
      const cell: Cell =
        typeof value === 'number'
          ? formatCellNumber(String(value), fmt, formats.get(fmt), date1904, zeros)
          : value === null
            ? { text: '', blank: true }
            : { text: typeof value === 'boolean' ? (value ? 'TRUE' : 'FALSE') : value }
      // Formula STRING follows its cell. Resolve its text only at layout.
      if (label) setTextFormat(cell, fmt, formats.get(fmt))
      const style = xf?.style
      if (label?.formats && label.text) Strings.formats(label, faces)
      if (report && rowHeight(row) && columnWidth(col)) report.cell(cell.text, style, label?.runs)
      const align = typeof value === 'number' ? 'right' : typeof value === 'boolean' ? 'center' : ''
      cell.style = aligned(style, align, cell.text)
      if (xf?.centerAcross) {
        cell.centerAcross = 1
        centers = true
      }
      if (xf?.indent && !cell.blank) indented.set(cell, xf.indent)
      setCellRotation(cell, xf?.rotation)
      if (xf?.shrink && !cell.blank) shrinkToFit.add(cell)
      if (typeof value === 'number') conditional.remember(cell, value)
      const key = row * 256 + col
      cells.set(key, cell)
      if (
        !heights.has(row) &&
        xf?.pitch &&
        !xf.rotation &&
        !xf.shrink &&
        !label?.runs &&
        (xf.pitch - xf.below > ascent || xf.below > descent || xf.pitch > defaultHeight)
      )
        uncached.set(key, xf)
      else uncached.delete(key)
      if (xf?.rotation && !heights.has(row) && columnWidth(col))
        wrapped.considerRotation(row * 256 + col, cell)
      else if (
        typeof value === 'string' &&
        style?.whiteSpace === 'pre-wrap' &&
        !fixed.has(row) &&
        !xfs[index].u8(7) &&
        !(xfs[index].u8(8) & 16)
      )
        wrapped.consider(row * 256 + col)
      rows = Math.max(rows, row + 1)
      columns = Math.max(columns, col + 1)
      return cell
    }
    for (const { type, part: p, parts } of records(book, offset)) {
      if (--budget < 0) throw Error('Workbook too large')
      conditional.record(type, p)
      const cell = (v: string | number | boolean | null) =>
        put(p.u16(0), p.u16(2), p.u16(4), v, v === '' ? { text: v } : undefined)
      switch (type) {
        case 0xec:
        case 0x5d:
        case 0x1b6:
          drawing.append(type, parts)
          break
        case 0xfd:
        case 0x204:
        case 0xd6: {
          const label =
            type === 0xfd ? strings[p.u32(6)] : new Strings(parts, 6).label(table, type === 0xd6)
          const target = put(p.u16(0), p.u16(2), p.u16(4), label?.text ?? '', label)
          if (!target || !label?.text) break
          if (label.runs) richCells.set(target, label.runs)
          else if (heights.has(p.u16(0))) break
          const xf = xfs[p.u16(4)]
          if (!xf || xf.u8(7) || xf.u8(8) & 16) break
          // Only the final wrapped line shares its baseline with Normal.
          const font = label.runs ? label : xfFont(faces, xf.u16(0))
          if (!font?.pitch) break
          let extra = normal?.below && font.below ? Math.max(0, normal.below - font.below) : 0
          if (label.runs)
            extra = label.lastPitch
              ? Math.min(extra, Math.max(0, (normal?.pitch ?? 0) - label.lastPitch))
              : 0
          if (label.runs) labelHeights.set(p.u16(0) * 256 + p.u16(2), font.pitch)
          if (extra && target.style?.whiteSpace === 'pre-wrap')
            target.style = { ...target.style, paddingBottom: extra + 'px' }
          break
        }
        case 0x203:
          cell(p.double(6))
          break
        case 0x27e:
          cell(rk(p.u32(6)))
          break
        case 0xbd:
        case 0xbe: {
          const step = type === 0xbd ? 6 : 2
          for (let j = 4, col = p.u16(2); j + step <= p.length - 2; j += step, col++)
            put(p.u16(0), col, p.u16(j), step === 6 ? rk(p.u32(j + 2)) : null)
          break
        }
        case 0x201:
          cell(null)
          break
        case 0x205:
          cell(p.u8(7) ? (errors[p.u8(6)] ?? '#ERROR!') : !!p.u8(6))
          break
        case 6: // FormulaValue is either a number or a tagged result followed by STRING.
          if (p.u16(12) !== 0xffff) cell(p.double(6))
          else if (p.u8(6) === 0) {
            pending = cell('')
            if (report && pending && rowHeight(p.u16(0)) && columnWidth(p.u16(2)))
              pendingStyle = styleAt(p.u16(4))?.style
          } else if (p.u8(6) === 1) cell(!!p.u8(8))
          else if (p.u8(6) === 2) cell(errors[p.u8(8)] ?? '#ERROR!')
          else cell('')
          break
        case 0x207:
          if (pending) {
            pending.text = new Strings(parts).read()
            pending.style = aligned(pending.style, undefined, pending.text)
            report?.cell(pending.text, pendingStyle)
            pendingStyle = undefined
          }
          pending = undefined
          break
        case 0x208: {
          const row = p.u16(0)
          const height = rowPixels((p.u16(6) & 0x7fff) / 20)
          const flags = p.u16(12)
          if (flags & 0x40) fixed.add(row)
          const cached = !fixed.has(row) && height === storedHeight
          const visible = cached && automatic ? automaticHeight() : height || defaultHeight
          heights.set(row, flags & 0x20 ? 0 : visible)
          break
        }
        case 0x225: {
          const flags = p.u16(0)
          storedHeight = rowPixels(p.u16(2) / 20)
          defaultHeight = flags & 2 ? 0 : flags & 1 ? storedHeight : automaticHeight()
          break
        }
        case 0x55:
          defaultWidth = basePixels(p.u16(0), mdw)
          break
        case 0x99:
          defaultWidth = columnPixels(p.u16(0) / 256, mdw)
          break
        case 0x7d:
          for (let i = p.u16(0); i <= Math.min(255, p.u16(2)); i++) {
            if (--budget < 0) throw Error('Excessive column records')
            const style = styleAt(p.u16(6))?.style
            if (style && p.u16(6) !== 0) columnStyles.set(i, style)
            else columnStyles.delete(i)
            widths.set(i, p.u16(8) & 1 ? 0 : columnPixels(p.u16(4) / 256, mdw))
          }
          break
        case 0x23e:
          rightToLeft = !!(p.u16(0) & 0x40)
          frozen = !!(p.u16(0) & 8)
          showGridLines = !!(p.u16(0) & 2)
          showZeros = !!(p.u16(0) & 0x10)
          break
        case 0x41:
          splitX = p.u16(0)
          splitY = p.u16(2)
          break
        case 0xe5:
          merges.push(p)
          break
      }
    }
    for (const [cell, level] of indented) indent(cell, level, rightToLeft)
    if (!showZeros) hideZeros(zeros)
    fillBudget = conditional.apply(cells, fillBudget)
    for (const part of merges) {
      for (let i = 0; i < part.u16(0); i++) {
        const start = 2 + i * 8
        const a = part.u16(start),
          b = part.u16(start + 2),
          c = part.u16(start + 4),
          d = part.u16(start + 6)
        if (c > d || a > b || d >= 256) continue
        rows = Math.max(rows, b + 1)
        columns = Math.max(columns, d + 1)
        for (let row = a; row <= b; row++) {
          if (a !== b) fixed.add(row)
          for (let col = c; col <= d; col++) {
            if (--budget < 0) throw Error('Excessive merged cells')
            const k = row * 256 + col
            if (row === a && col === c) {
              const anchor = cells.get(k) ?? { text: '' }
              delete anchor.blank
              cells.set(k, Object.assign(anchor, { rowSpan: b - a + 1, colSpan: d - c + 1 }))
            } else cells.set(k, { text: '', covered: true, ownerRow: a, ownerCol: c })
          }
        }
      }
    }
    wrapped.skipStoredRotations(heights)
    // Without a ROW record, plain text, numbers and formatted blanks
    // share a baseline with Normal. A late ROW takes precedence.
    const extents = new Map<number, { up: number; down: number }>()
    for (const [index, xf] of uncached) {
      const row = index >>> 8,
        cell = cells.get(index)
      if (
        heights.has(row) ||
        !cell ||
        cell.covered ||
        cell.colSpan ||
        !xf.pitch ||
        !columnWidth(index & 255)
      )
        continue
      const bounds = extents.get(row) ?? { up: ascent, down: descent }
      bounds.up = Math.max(bounds.up, xf.pitch - xf.below)
      bounds.down = Math.max(bounds.down, xf.below)
      extents.set(row, bounds)
    }
    for (const [row, { up, down }] of extents)
      if (rowHeight(row) && rowHeight(row) < up + down) heights.set(row, up + down)
    for (const [index, pitch] of labelHeights) {
      const row = index >>> 8
      const cell = cells.get(index)
      if (!cell || cell.covered || cell.colSpan || fixed.has(row) || !columnWidth(index & 255))
        continue
      if (rowHeight(row) && rowHeight(row) < pitch) heights.set(row, pitch)
    }
    if (centers) resolveCenters(cells, 256, columnWidth)
    wrapped.fit(cells, heights, fixed, rowHeight, columnWidth)
    const media = sheetPictures(drawing, picture, rowHeight, columnWidth, aliases)
    rows = Math.max(rows, media.rows)
    columns = Math.max(columns, media.columns)
    const sheet: Sheet = {
      name,
      rows,
      columns,
      pictures: media.pictures,
      showGridLines,
      rightToLeft,
      rowHeight: (i) => (validIndex(i, rows) ? rowHeight(i) : 0),
      columnWidth: (i) => (validIndex(i, columns) ? columnWidth(i) : 0),
      frozenRows: frozen ? Math.min(splitY, rows) : 0,
      frozenColumns: frozen ? Math.min(splitX, columns) : 0,
      cell(row, col) {
        if (!validIndex(row, rows) || !validIndex(col, columns)) return
        const cell = cells.get(row * 256 + col)
        if (cell) return cell
        const style = columnStyles.get(col)
        if (style) return { text: '', blank: true, style }
      },
      *entries() {
        for (const [key, cell] of cells) {
          const row = key >>> 8,
            col = key & 255
          if (!cell.covered && rowHeight(row) > 0 && columnWidth(col) > 0) yield { row, col, cell }
        }
      },
    }
    if (automatic || media.anchors.size)
      sheetMetrics.set(sheet, { anchors: media.anchors, standard: automatic, grid: wrapped.grid })
    return sheet
  })
  const activeSheet = Math.max(
    0,
    tabs.findIndex((t) => t.index === activeTab),
  )
  return { sheets, activeSheet }
}
