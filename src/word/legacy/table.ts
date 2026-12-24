import type { Binary } from '../../container/binary.js'
import { rgb, type LegacyParts } from '../../container/legacy.js'
import { border, borderSides, shades, type Properties } from './properties.js'

// MS-DOC §2.6.3, CSSA and ItcFirstLim. Retain only the final setting
// for each side of each cell. Cell ranges are half-open and bounded by 63.
function cellOverrides(props: Properties, count: number) {
  const defaults = [0, 108, 0, 108]
  const margins = new Map<number, number>()
  const edges = new Map<number, Binary>()
  for (const { op, data } of props.cellOps ?? []) {
    const padding = op === 0xd634 || op === 0xd632
    if (data.length !== (padding ? 6 : op === 0xd62f ? 11 : 7)) continue
    const first = data.u8(0),
      limit = data.u8(1),
      mask = data.u8(2)
    if (limit > 63 || first >= limit) continue
    if (padding) {
      const unit = data.u8(3),
        width = data.u16(4)
      if (mask > 15 || (unit === 0 ? width !== 0 : unit !== 3 || width > 31680)) continue
    }
    if (op === 0xd634 && (first !== 0 || limit !== 1)) continue
    const rule = padding ? undefined : data.slice(3)
    for (let side = 0; side < 4; side++) {
      if (!(mask & (1 << side))) continue
      if (op === 0xd634) {
        defaults[side] = data.u16(4)
        continue
      }
      for (let i = first; i < Math.min(count, limit); i++) {
        const key = i * 4 + side
        if (rule) edges.set(key, rule)
        else margins.set(key, data.u16(4))
      }
    }
  }
  return { defaults, margins, edges }
}

export function tableRow(parts: LegacyParts, row: Element, props: Properties) {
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
  const def = props.get(0xd608)
  const count = def?.u8(0) ?? 0
  const hasGrid =
    def &&
    count > 0 &&
    count <= 63 &&
    count === cells.length &&
    def.length >= 3 + 2 * count &&
    cells.every((_, i) => def.i16(3 + 2 * i) >= def.i16(1 + 2 * i))
  const info = parts.add(row, 'tblPrEx')
  // TDefTable coordinates already include the leading half-gap.
  const gap = Math.max(0, props.get(0x9602)?.i16(0) ?? 0)
  const left = props.get(0x9601)
  const origin = left ? left.i16(0) - gap : hasGrid ? def.i16(1) : -gap
  parts.add(info, 'tblInd', { type: 'dxa', w: origin })
  const logical = props.get(0x548a)
  const align = logical
    ? ['start', 'center', 'end'][logical.u16(0)]
    : ['left', 'center', 'right'][props.get(0x5400)?.u16(0) ?? -1]
  if (align) parts.add(info, 'jc', { val: align })
  const rtl = !!(props.get(0x560b)?.u16(0) || props.get(0x5664)?.u16(0))
  if (rtl) parts.add(info, 'bidiVisual')
  const sides = rtl ? ['top', 'right', 'bottom', 'left'] : borderSides
  const { defaults, margins, edges } = cellOverrides(props, cells.length)
  const padding = parts.add(info, 'tblCellMar')
  for (const [j, side] of sides.entries()) parts.add(padding, side, { type: 'dxa', w: defaults[j] })
  // TableBordersOperand describes the row's four edges and both
  // internal rules. Preserve these as row exceptions for the grid sweep.
  const modern = props.get(0xd613)
  const rules = modern?.length === 48 ? modern : props.get(0xd605)
  if (rules && (rules.length === 24 || rules.length === 48)) {
    const group = parts.add(info, 'tblBorders')
    const stride = rules.length / 6
    for (const [j, side] of [...sides, 'insideH', 'insideV'].entries())
      parts.add(group, side, border(rules.slice(j * stride, stride)))
  }
  for (const [i, cell] of cells.entries()) {
    const cp = parts.add(cell, 'tcPr')
    if (hasGrid) parts.add(cp, 'tcW', { type: 'dxa', w: def.i16(3 + 2 * i) - def.i16(1 + 2 * i) })
    const at = 3 + 2 * count + 20 * i
    let group: Element | undefined, mar: Element | undefined
    for (const [j, side] of sides.entries()) {
      const key = i * 4 + j
      const margin = margins.get(key)
      if (margin != null)
        parts.add((mar ??= parts.add(cp, 'tcMar')), side, { type: 'dxa', w: margin })
      const direct = edges.get(key)
      const data =
        direct ?? (hasGrid && at + 20 <= def.length ? def.slice(at + 4 + j * 4, 4) : undefined)
      // An empty TC80 slot inherits the row. An explicit range operand
      // can instead clear a border, including with an all-zero Brc80.
      if (!data || (!direct && data.u32(0) === 0)) continue
      const rule = border(data)
      const colors = props.get(0xd61a + j)
      if (!direct && colors && 4 * i + 4 <= colors.length && !colors.u8(4 * i + 3))
        rule.color = rgb(colors.u32(4 * i))
      parts.add((group ??= parts.add(cp, 'tcBorders')), side, rule)
    }
    const color = fill(i)
    if (color) {
      parts.add(cp, 'shd', { fill: color })
    } else {
      // A table style may refer to an unavailable background. Keep white
      // direct text readable on the paper when no shading was resolved.
      for (const ink of cell.getElementsByTagName('color'))
        if (ink.getAttribute('val')?.toLowerCase() === 'ffffff') ink.setAttribute('val', '000000')
    }
  }
  const height = props.get(0x9407)?.i16(0)
  const together = (props.get(0x3466) ?? props.get(0x3403))?.u8(0)
  if (height || together || props.has(0x3404)) {
    const tr = parts.add(row, 'trPr')
    if (height)
      parts.add(tr, 'trHeight', { val: Math.abs(height), hRule: height < 0 ? 'exact' : 'atLeast' })
    if (together) parts.add(tr, 'cantSplit')
    if (props.get(0x3404)?.u8(0)) parts.add(tr, 'tblHeader')
  }
}
