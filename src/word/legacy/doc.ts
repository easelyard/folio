import { wordStreams } from '../../container/encryption/legacy.js'
import { floatingPictures } from './pictures.js'
import { Binary, encrypted, type Streams } from '../../container/binary.js'
import { blip, LegacyParts } from '../../container/legacy.js'
import {
  boxBorders,
  DocProperties,
  formatting,
  modifiers,
  numberFormats,
  type Properties,
} from './properties.js'
import { tableRow } from './table.js'
import { wordDocument } from '../document.js'

interface Piece {
  start: number
  end: number
  offset: number
  step: number
  props?: Properties
  text: string
}

// Prm0 encodes a single property by index (MS-DOC §2.9.215).
const pieceToggles = new Map([
  [0x41, 0x0800],
  [0x5a, 0x083a],
  [0x5b, 0x083b],
  [0x75, 0x0855],
])

// MS-DOC Clx/Pcdt. CPs index UTF-16 code units in logical story order.
// File offsets can move backwards, and compressed offsets are stored doubled.
function pieces(doc: Binary, clx: Binary) {
  const prcs: Properties[] = []
  let i = 0
  while (i < clx.length && clx.u8(i) === 1) {
    const bytes = clx.u16(i + 1)
    prcs.push(modifiers(clx.slice(i + 3, bytes)))
    i += 3 + bytes
  }
  if (i >= clx.length || clx.u8(i) !== 2) throw Error('Missing Word piece table')
  const plc = clx.slice(i + 5, clx.u32(i + 1))
  const count = (plc.length - 4) / 12
  if (!Number.isInteger(count) || count < 1 || count > 200000 || plc.u32(0) !== 0)
    throw Error('Invalid Word piece table')
  const result: Piece[] = []
  const western = new TextDecoder('windows-1252')
  for (let n = 0; n < count; n++) {
    const start = plc.u32(4 * n),
      end = plc.u32(4 * n + 4)
    const pcd = 4 * (count + 1) + n * 8
    const fc = plc.u32(pcd + 2),
      prm = plc.u16(pcd + 6)
    const step = fc & 0x40000000 ? 1 : 2
    const offset = (fc & 0x3fffffff) / (step === 1 ? 2 : 1)
    if (end < start || end > 16_000_000 || !Number.isInteger(offset))
      throw Error('Invalid Word text range')
    const text =
      step === 1
        ? western.decode(doc.slice(offset, end - start).data)
        : doc.utf16(offset, end - start)
    let props = prm & 1 ? prcs[prm >>> 1] : undefined
    if (!(prm & 1)) {
      const op = pieceToggles.get((prm >>> 1) & 0x7f)
      if (op) props = new Map([[op, plc.slice(pcd + 7, 1)]])
    }
    result.push({ start, end, offset, step, text, props })
  }
  return result
}

function inlinePicture(parts: LegacyParts, run: Element, data: Binary, offset: number) {
  // PICF followed by OfficeArtInlineSpContainer (shape plus BLIP or BSE).
  if (offset + 68 > data.length) return
  const size = data.u32(offset)
  if (size < 68 || offset + size > data.length) return
  const pic = data.slice(offset, size)
  const width = (pic.i16(28) * 635 * (pic.u16(32) || 1000)) / 1000
  const height = (pic.i16(30) * 635 * (pic.u16(34) || 1000)) / 1000
  if (!(width > 0 && height > 0)) return
  let pos = pic.u16(4)
  if (pic.u16(6) === 0x66 && pos < size) pos += pic.u8(pos) + 1
  for (let i = 0; i < 16 && pos + 8 <= size; i++) {
    const type = pic.u16(pos + 2),
      bytes = pic.u32(pos + 4)
    if (pos + 8 + bytes > size) return
    if (type === 0xf007 && bytes >= 36) {
      pos += 8 + 36 + pic.u8(pos + 8 + 33)
      continue
    }
    const image = blip(type, pic.u16(pos) >>> 4, pic.slice(pos + 8, bytes))
    if (image) {
      const inline = parts.add(parts.add(run, 'drawing'), 'inline')
      parts.add(inline, 'extent', { cx: width, cy: height })
      parts.image(inline, image)
      return
    }
    pos += 8 + bytes
  }
}

function sectionProperties(parts: LegacyParts, section: Element, props: Properties) {
  boxBorders(parts, section, props, true)
  const paper = (code: number) => props.get(code)?.u16(0)
  const a4 = paper(0x5026) === 9
  parts.add(section, 'pgSz', {
    w: paper(0xb01f) ?? (a4 ? 11906 : undefined),
    h: paper(0xb020) ?? (a4 ? 16838 : undefined),
  })
  parts.add(section, 'pgMar', {
    left: paper(0xb021),
    right: paper(0xb022),
    top: props.get(0x9023)?.i16(0),
    bottom: props.get(0x9024)?.i16(0),
    header: paper(0xb017),
    footer: paper(0xb018),
  })
  if (props.get(0x3009)?.u8(0) === 0) parts.add(section, 'type', { val: 'continuous' })
  if (props.get(0x300a)?.u8(0)) parts.add(section, 'titlePg')
  const pitch = props.get(0x9031)?.i16(0)
  const type = ['', 'linesAndChars', 'lines', 'snapToChars'][paper(0x5032) ?? 0]
  if (type && pitch && pitch > 0 && pitch <= 31680)
    parts.add(section, 'docGrid', { linePitch: pitch, type })
}

export function binaryWord(
  streams: Streams,
  doc: Binary,
  password?: string,
  aliases?: ReadonlyMap<string, string>,
) {
  if (doc.u16(0) !== 0xa5ec || doc.u16(2) < 0xc1) throw Error('Expected a Word 97–2003 document')
  const flags = doc.u16(10)
  if (flags & 0x8000) throw encrypted()
  let table = streams(flags & 0x200 ? '1Table' : '0Table')
  if (!table) throw Error('Missing Word table stream')
  let data = streams('Data')
  if (flags & 0x100) ({ doc, table, data } = wordStreams(doc, table, data, password))
  // FibRgLw97 and FibRgFcLcb97 follow two counted arrays in the FIB.
  const lw = 34 + 2 * doc.u16(32)
  const pairs = lw + 2 + 4 * doc.u16(lw)
  // MS-DOC §2.5.1. nFibNew supersedes the version in FibBase.
  const cswNew = pairs + 2 + 8 * doc.u16(pairs)
  const version = cswNew + 4 <= doc.length && doc.u16(cswNew) ? doc.u16(cswNew + 2) : doc.u16(2)
  const range = (index: number, tail = false) => {
    if (index >= doc.u16(pairs)) return table.slice(0, 0)
    const i = pairs + 2 + index * 8
    const start = doc.u32(i),
      size = doc.u32(i + 4)
    return !size || start + size > table.length
      ? table.slice(0, 0)
      : table.slice(start, tail ? undefined : size)
  }
  const mainLength = doc.u32(lw + 14)
  const footLength = doc.u32(lw + 18),
    headerLength = doc.u32(lw + 22)
  const text = pieces(doc, range(33))
  if (mainLength > text.at(-1)!.end) throw Error('Missing Word body text')
  const chars = formatting(doc, range(12), false)
  const paras = formatting(doc, range(13), true, data)
  const parts = new LegacyParts(aliases)
  const add = parts.add.bind(parts)
  // DopBase.dxaTab is in twips. Dop2000.Copts starts at byte 508;
  // the word following Copts80 holds the extended compatibility flags.
  const dop = range(31)
  const compatFlags = dop.length >= 544 ? dop.u32(512) : 0
  if (dop.length >= 84) {
    const settings = parts.create('settings', 'settings')
    parts.relate('word', 'settings', 'settings')
    add(settings, 'defaultTabStop', { val: dop.i16(10) })
    // MS-DOC §2.7.16. DopTypography follows Dop95 and the two-byte adt.
    // iJustification occupies bits 1–2, independent of fKerningPunct.
    if (dop.length >= 500) {
      const spacing = (dop.u8(90) >> 1) & 3
      if (spacing === 1 || spacing === 2)
        add(settings, 'characterSpacingControl', {
          val: spacing === 1 ? 'compressPunctuation' : 'compressPunctuationAndJapaneseKana',
        })
    }
    const compat = add(settings, 'compat')
    // MS-DOC §2.7.11. DopBase.copts60 bit P (fDntBlnSbDbWid)
    // has the opposite polarity to the OOXML compatibility setting.
    const copts60 = dop.u16(8)
    if (copts60 & 1) add(compat, 'noTabHangInd')
    if (!(copts60 & (1 << 15))) add(compat, 'balanceSingleByteDoubleByteWidth')
    // MS-DOC §§2.7.3, 2.7.12: Dop95 appends Copts80 after DopBase.
    // fNoExtLeading is bit 19, following the embedded Copts60.
    if (dop.length >= 88 && dop.u32(84) & (1 << 19)) add(compat, 'noLeading')
    // Copts D has inverse polarity. A missing Dop2000 has no such flag.
    if (dop.length >= 544 && !(compatFlags & (1 << 3))) add(compat, 'adjustLineHeightInTable')
    if (compatFlags & (1 << 14)) add(compat, 'doNotWrapTextWithPunct')
    if (compatFlags & (1 << 15)) add(compat, 'doNotUseEastAsianBreakRules')
    // MS-DOC §2.7.13 T controls the tab suffix after a list marker.
    if (compatFlags & (1 << 19)) add(compat, 'doNotUseIndentAsNumberingTabStop')
    if (compatFlags & (1 << 27)) add(compat, 'splitPgBreakAndParaMark')
  }
  const floating = floatingPictures(parts, doc, range(40), range(50))
  const properties = new DocProperties(parts, range(15))
  properties.styles(range(1))
  properties.numbering(range(73, true), range(74))
  const body = add(parts.create('word', 'document'), 'body')
  // FibBase.fFarEast is installation evidence only. Never infer the
  // language of a run from FibBase.lid or the style-name language.
  // Exclude fLoadOverride and the Word 6, Word 97 and alternate FE
  // line-breaking options in Copts (§§2.7.12–13).
  const alternateBreaks =
    dop.length >= 516 && (dop.u32(508) & (1 << 25) || dop.u32(512) & ((1 << 9) | (1 << 20)))
  if (!(flags & 0x6000) && !alternateBreaks) body.setAttribute('legacyWestern', '1')
  const sections = new Map<number, Properties>()
  const sed = range(6)
  const count = Math.floor((sed.length - 4) / 16)
  if (count > 10000) throw Error('Too many Word sections')
  let sectionBytes = 0
  for (let i = 0; i < count; i++) {
    const end = i === count - 1 ? mainLength : sed.u32(4 * i + 4),
      fc = sed.u32(4 * (count + 1) + 12 * i + 2)
    const length = fc + 2 <= doc.length ? doc.u16(fc) : 0
    if ((sectionBytes += length) > 16000000) throw Error('Excessive section properties')
    sections.set(
      end,
      length && fc + 2 + length <= doc.length ? modifiers(doc.slice(fc + 2, length)) : new Map(),
    )
  }
  const headerCP = range(11)
  const headerStart = mainLength + footLength
  const footCP = range(3),
    footRef = range(2)
  if (footRef.length > 600004) throw Error('Too many Word footnotes')
  const refs = new Map<number, number>()
  for (let i = 0; i < Math.floor((footRef.length - 4) / 6); i++) refs.set(footRef.u32(4 * i), i + 1)
  let sectionIndex = 0
  const empty: Properties = new Map()
  let remaining = 20_000_000

  function story(parent: Element, from: number, to: number, main = false) {
    if (from >= to) return
    if ((remaining -= to - from) < 0) throw Error('Excessive Word story length')
    let paragraph: Element | undefined,
      tbl: Element | undefined,
      row: Element | undefined,
      cell: Element | undefined
    const fields: { instruction: string; result: boolean; dynamic: boolean }[] = []
    let hasField = false
    let cp = from
    let lo = 0,
      hi = text.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (text[mid].end <= from) lo = mid + 1
      else hi = mid
    }
    let modifierBudget = 16000000
    function start() {
      return (paragraph ??= add(parent, 'p'))
    }
    function finish(mark: string, format: Properties, style?: number, markProps?: Properties) {
      const p = start()
      if (hasField || fields.length) p.setAttribute('legacyField', '1')
      hasField = false
      const pp = add(p, 'pPr')
      properties.paragraph(pp, format, style)
      // The mark's CHPX supplies numbering glyphs as well as empty-line
      // metrics. It is not part of the formatting of the visible runs.
      if (markProps?.size) properties.character(add(pp, 'rPr'), markProps)
      const tableMark = mark === '\x07'
      const inTable = tableMark || format.get(0x2416)?.u8(0) || format.get(0x6649)?.u32(0)
      if (inTable) {
        tbl ??= add(parent, 'tbl')
        row ??= add(tbl, 'tr')
        const rowEnd =
          format.get(0x2417)?.u8(0) ||
          (tableMark && !cell && row.childElementCount && p.childElementCount === 1 && !format.size)
        if (rowEnd) {
          if (p.childElementCount > 1) add(row, 'tc').append(p)
          else p.remove()
          tableRow(parts, row, format)
          row = cell = undefined
        } else {
          cell ??= add(row, 'tc')
          cell.append(p)
          if (tableMark) cell = undefined
        }
      } else tbl = row = cell = undefined
      if (main && sections.has(cp + 1) && cp + 1 < mainLength) section(add(pp, 'sectPr'), cp + 1)
      paragraph = undefined
    }
    for (let pi = lo; pi < text.length && cp < to; pi++) {
      const piece = text[pi]
      const end = Math.min(to, piece.end)
      while (cp < end) {
        const fc = piece.offset + (cp - piece.start) * piece.step
        const ch = chars(fc)
        const props = ch?.props ?? empty
        const symbol = properties.symbol(props, piece.props)
        const deleted = (piece.props?.get(0x0800) ?? props.get(0x0800))?.u8(0)
        const stop = ch
          ? Math.min(end, cp + Math.max(1, Math.floor((ch.end - fc) / piece.step)))
          : end
        let run: Element | undefined
        const current = () => {
          if (!run) {
            run = add(start(), 'r')
            const rp = add(run, 'rPr')
            properties.character(rp, props)
            if (piece.props) properties.character(rp, piece.props)
          }
          return run
        }
        while (cp < stop) {
          const code = piece.text.charCodeAt(cp - piece.start)
          const field = fields.at(-1)
          if (code === 19 || code === 20 || code === 21) {
            hasField = true
            if (code === 19) {
              if (fields.length >= 64) throw Error('Excessive Word field nesting')
              fields.push({ instruction: '', result: false, dynamic: false })
            } else if (field) {
              if (
                !field.result &&
                fields.length === 1 &&
                /^\s*(PAGE|NUMPAGES|SECTIONPAGES)\b/i.test(field.instruction)
              ) {
                const simple = add(start(), 'fldSimple', { instr: field.instruction })
                const target = add(simple, 'r')
                properties.character(add(target, 'rPr'), props)
                add(target, 't').textContent = '1'
                field.dynamic = true
                run = undefined
              }
              field.result = true
              if (code === 21) fields.pop()
            }
            cp++
            continue
          }
          if (field && !field.result && field.instruction.length < 512)
            field.instruction += String.fromCharCode(code)
          if (fields.some((f) => !f.result || f.dynamic) || deleted === 1 || deleted === 0x81) {
            cp++
            continue
          }
          if (code === 13 || code === 7 || (code === 12 && main && sections.has(cp + 1))) {
            const pap = paras(piece.offset + (cp - piece.start) * piece.step)
            const format = pap?.props ?? empty
            // Complex piece modifiers override the FKP at the paragraph mark.
            let effective = format
            if (piece.props?.size) {
              modifierBudget -=
                format.size +
                piece.props.size +
                (format.cellOps?.length ?? 0) +
                (piece.props.cellOps?.length ?? 0)
              if (modifierBudget < 0) throw Error('Too many paragraph modifiers')
              effective = new Map([...format, ...piece.props])
              if (format.cellOps || piece.props.cellOps)
                effective.cellOps = [...(format.cellOps ?? []), ...(piece.props.cellOps ?? [])]
            }
            finish(
              String.fromCharCode(code),
              effective,
              effective.get(0x4600)?.u16(0) ?? pap?.style,
              props,
            )
            run = undefined
          } else if (code === 12 || code === 14)
            add(current(), 'br', { type: 'page', legacyColumn: code === 14 ? 1 : undefined })
          else if (code === 11) add(current(), 'br')
          else if (code === 8 && main && floating) floating(current(), cp)
          else if (code === 9) add(current(), 'tab')
          else if (code === 1 && data && props.has(0x6a03))
            inlinePicture(parts, current(), data, props.get(0x6a03)!.u32(0))
          else if (code === 2 && main && refs.has(cp))
            add(current(), 'footnoteReference', { id: refs.get(cp) })
          else if (code === 2 && parent.localName === 'footnote') add(current(), 'footnoteRef')
          else if (code === 30) add(current(), 'noBreakHyphen')
          else if (symbol && code === 0x28) add(current(), 'sym', symbol)
          else if (code >= 32) {
            const begin = cp++
            while (cp < stop) {
              const next = piece.text.charCodeAt(cp - piece.start)
              if (next < 32 || (symbol && next === 0x28)) break
              cp++
            }
            add(current(), 't').textContent = piece.text.slice(
              begin - piece.start,
              cp - piece.start,
            )
            continue
          }
          cp++
        }
      }
    }
    if (paragraph) finish('', empty)
  }

  function section(node: Element, end: number) {
    const props = sections.get(end) ?? empty
    sectionProperties(parts, node, props)
    // MS-DOC §§2.7.4, 2.6.4. Word 97/2000 keep the footnote format
    // in Dop97. Later versions use sprmSNfcFtnRef in each section.
    if (footLength) {
      const old = version <= 0x00d9
      const nfc = old ? (dop.length >= 500 ? dop.u16(492) : undefined) : props.get(0x5040)?.u16(0)
      const format = nfc !== undefined && numberFormats.get(nfc)
      if (format) {
        const options = add(node, 'footnotePr')
        add(options, 'numFmt', { val: format })
        const start = old ? dop.u16(2) >>> 2 : props.get(0x503f)?.u16(0)
        if (start && start <= 16383 && (old || !props.get(0x303c)?.u8(0)))
          add(options, 'numStart', { val: start })
      }
    }
    for (let i = 0; i < 6; i++) {
      const j = (6 + sectionIndex * 6 + i) * 4
      if (!headerLength || j + 8 > headerCP.length) continue
      const from = headerCP.u32(j),
        to = headerCP.u32(j + 4)
      if (to <= from + 1 || to > headerLength) continue
      const header = i === 0 || i === 1 || i === 4
      const part = 'header' + j
      const root = parts.create(part, header ? 'hdr' : 'ftr')
      story(root, headerStart + from, headerStart + to - 1)
      const ref = add(node, header ? 'headerReference' : 'footerReference', {
        type: ['even', 'default', 'even', 'default', 'first', 'first'][i],
      })
      parts.connect(ref, part)
    }
    sectionIndex++
  }
  story(body, 0, mainLength, true)
  section(add(body, 'sectPr'), mainLength)
  if (footLength && refs.size) {
    const notes = parts.create('footnotes', 'footnotes')
    parts.relate('word', 'footnotes', 'footnotes')
    for (let i = 0; i < refs.size && i * 4 + 8 <= footCP.length; i++) {
      const a = footCP.u32(i * 4),
        b = footCP.u32(i * 4 + 4)
      if (a < b && b <= footLength)
        story(add(notes, 'footnote', { id: i + 1 }), mainLength + a, mainLength + b)
    }
  }
  return wordDocument(parts, 'word')
}
