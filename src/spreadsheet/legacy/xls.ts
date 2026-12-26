import { rowFloors, rowPixels, rowMetrics, setRowPitch } from '../typography.js'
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
  cellFamily,
  alignmentStyles,
  validIndex,
  indexed,
  wrapCell,
} from '../grid.js'

type Style = Partial<CSSStyleDeclaration>
type XF = { style: Style; format: number; pitch?: number }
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
    let left = short ? this.byte() : this.word()
    const flags = this.byte()
    let wide = !!(flags & 1)
    const runs = flags & 8 ? this.word() : 0
    const extra = flags & 4 ? this.word() + this.word() * 65536 : 0
    let text = ''
    while (left) {
      if (this.offset === this.current.length) {
        this.index++
        this.offset = 0
        wide = !!(this.byte() & 1)
      }
      const step = wide ? 2 : 1
      const count = Math.min(left, Math.floor((this.current.length - this.offset) / step))
      if (!count) throw Error('Invalid BIFF character boundary')
      text += wide
        ? this.current.utf16(this.offset, count)
        : this.current.compressed(this.offset, count)
      left -= count
      this.offset += count * step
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
    return text
  }
}

// BIFF reserves font index 4 without a corresponding FONT record.
function xfFont(fonts: Binary[], index: number) {
  return fonts[index > 4 ? index - 1 : index]
}

function xfStyle(
  xf: Binary,
  fonts: Binary[],
  palette: string[],
  mdw: number,
  aliases?: ReadonlyMap<string, string>,
): XF {
  const style: Style = {}
  let pitch
  const color = (index: number) => (palette[index] ? '#' + palette[index] : undefined)
  const font = xfFont(fonts, xf.u16(0))
  let name = ''
  if (font && font.length >= 16) {
    name = new Strings([font], 14).read(true)
    const family = cellFamily(name, aliases)
    if (family) style.fontFamily = family
    const size = Math.max(1, Math.min(400, font.u16(0) / 20))
    style.fontSize = size + 'pt'
    pitch = rowMetrics(name, size, aliases, font.u16(6) >= 600, !!(font.u16(2) & 2))?.pitch
    setRowPitch(style, pitch)
    if (font.u16(6) >= 600) style.fontWeight = 'bold'
    if (font.u16(2) & 2) style.fontStyle = 'italic'
    const decoration = [font.u8(10) ? 'underline' : '', font.u16(2) & 8 ? 'line-through' : '']
      .join(' ')
      .trim()
    if (decoration) style.textDecoration = decoration
    const ink = color(font.u16(4))
    if (ink) style.color = ink
  }
  const alignment = xf.u8(6)
  const horizontal = ['', 'left', 'center', 'right', '', 'justify', 'center', 'justify'][
    alignment & 7
  ]
  if (horizontal) style.textAlign = horizontal
  style.verticalAlign = ['top', 'middle', 'bottom'][(alignment >> 4) & 7] ?? 'bottom'
  if (xf.u8(8) & 15) style.paddingLeft = (xf.u8(8) & 15) + 'em'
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
  if (alignment & 8) wrapCell(style, name, mdw, aliases)
  return { style, format: xf.u16(2), pitch }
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
  const strings: string[] = [],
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
      case 0xfc: {
        const count = part.u32(4)
        if (count > 1_000_000) throw Error('Too many shared strings')
        const stream = new Strings(parts, 8)
        for (let i = 0; i < count; i++) strings.push(stream.read())
        break
      }
      case 0x22:
        date1904 = !!part.u16(0)
        break
      case 0x31:
        fonts.push(part)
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
  const normal = xfFont(fonts, xfs[0]?.u16(0) ?? 0) ?? fonts[0]
  const mdw =
    normal && normal.length >= 16
      ? digitWidth(
          new Strings([normal], 14).read(true),
          normal.u16(0) / 20,
          aliases,
          normal.u16(6) >= 600,
          !!(normal.u16(2) & 2),
        )
      : 7
  const styles = xfs.map((xf) => xfStyle(xf, fonts, palette, mdw, aliases))
  const automatic = styles[0]?.pitch
  const color = workbookColors(palette, theme)
  for (const [index, fill] of extendedFills(xfs, check, extensions, color))
    styles[index].style.backgroundColor = fill
  let fillBudget = 10000000
  const picture = pictureStore(drawingData(group))
  const offsets = new Set<number>()
  const wrapped = new WrappedRows(256)
  const sheets: Sheet[] = tabs.map(({ name, offset }) => {
    if (offsets.has(offset) || book.u16(offset) !== 0x809) throw Error('Invalid worksheet offset')
    offsets.add(offset)
    const cells = new Map<number, Cell>()
    const columnStyles = new Map<number, Style>()
    const fixed = new Set<number>()
    const heights = new Map<number, number>(),
      widths = new Map<number, number>()
    let rows = 1,
      columns = 1
    let storedHeight = 20,
      defaultHeight = automatic ?? 20,
      defaultWidth = basePixels(8, mdw)
    let showGridLines = true
    let frozen = false,
      splitX = 0,
      splitY = 0
    let pending: Cell | undefined
    const rowHeight = (i: number) => heights.get(i) ?? defaultHeight
    const columnWidth = (i: number) => widths.get(i) ?? defaultWidth
    const merges: Binary[] = []
    const drawing = new DrawingStream()
    const conditional = new ConditionalFills(color)
    function put(row: number, col: number, index: number, value: string | number | boolean | null) {
      if (--budget < 0) throw Error('Workbook too large')
      if (!validIndex(col, 256) || !validIndex(row, 65536)) return
      if (typeof value === 'number' && !Number.isFinite(value)) value = '#NUM!'
      const xf = styles[index]
      const fmt = xf?.format ?? 0
      const cell: Cell =
        typeof value === 'number'
          ? formatCellNumber(String(value), fmt, formats.get(fmt), date1904)
          : value === null
            ? { text: '', blank: true }
            : { text: typeof value === 'boolean' ? (value ? 'TRUE' : 'FALSE') : value }
      const style = xf?.style
      const align = typeof value === 'number' ? 'right' : typeof value === 'boolean' ? 'center' : ''
      cell.style = aligned(style, align)
      if (typeof value === 'number') conditional.remember(cell, value)
      cells.set(row * 256 + col, cell)
      if (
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
      const cell = (v: string | number | boolean | null) => put(p.u16(0), p.u16(2), p.u16(4), v)
      switch (type) {
        case 0xec:
        case 0x5d:
        case 0x1b6:
          drawing.append(type, parts)
          break
        case 0xfd:
          cell(strings[p.u32(6)] ?? '')
          break
        case 0x204:
        case 0xd6:
          cell(new Strings(parts, 6).read())
          break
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
          else if (p.u8(6) === 0) pending = cell('')
          else if (p.u8(6) === 1) cell(!!p.u8(8))
          else if (p.u8(6) === 2) cell(errors[p.u8(8)] ?? '#ERROR!')
          else cell('')
          break
        case 0x207:
          if (pending) pending.text = new Strings(parts).read()
          pending = undefined
          break
        case 0x208: {
          const row = p.u16(0)
          const height = rowPixels((p.u16(6) & 0x7fff) / 20)
          const flags = p.u16(12)
          if (flags & 0x40) fixed.add(row)
          const cached = !fixed.has(row) && height === storedHeight
          const visible = cached && automatic ? automatic : height || defaultHeight
          heights.set(row, flags & 0x20 ? 0 : visible)
          break
        }
        case 0x225: {
          const flags = p.u16(0)
          storedHeight = rowPixels(p.u16(2) / 20)
          defaultHeight = flags & 2 ? 0 : flags & 1 ? storedHeight : (automatic ?? storedHeight)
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
            const style = styles[p.u16(6)]?.style
            if (style && p.u16(6) !== 0) columnStyles.set(i, style)
            else columnStyles.delete(i)
            widths.set(i, p.u16(8) & 1 ? 0 : columnPixels(p.u16(4) / 256, mdw))
          }
          break
        case 0x23e:
          frozen = !!(p.u16(0) & 8)
          showGridLines = !!(p.u16(0) & 2)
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
              cells.set(k, { ...anchor, rowSpan: b - a + 1, colSpan: d - c + 1 })
            } else cells.set(k, { text: '', covered: true, ownerRow: a, ownerCol: c })
          }
        }
      }
    }
    wrapped.fit(cells, heights, fixed, rowHeight, columnWidth)
    const media = sheetPictures(drawing, picture, rowHeight, columnWidth)
    rows = Math.max(rows, media.rows)
    columns = Math.max(columns, media.columns)
    const sheet: Sheet = {
      name,
      rows,
      columns,
      pictures: media.pictures,
      showGridLines,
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
    if (automatic) rowFloors.set(sheet, { standard: automatic })
    return sheet
  })
  const activeSheet = Math.max(
    0,
    tabs.findIndex((t) => t.index === activeTab),
  )
  return { sheets, activeSheet }
}
