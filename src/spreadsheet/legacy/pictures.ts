import { anchoredPicture, type AnchorMap, type AnchorEnd } from '../anchors.js'
import { refreshFonts } from '../../fonts/ready.js'
import { Binary } from '../../container/binary.js'
import { find, options, records } from '../../container/officeArt.js'
import { LegacyParts } from '../../container/legacy.js'
import { flag, freeform, presets, shapePaint } from '../../drawing/officeArt.js'
import { sheetShape } from '../drawings.js'
import { Images, renderBitmap } from '../../drawing/images.js'
import type { Picture, TextItem } from '../../api.js'

// BIFF splits the OfficeArt stream around Obj/TxO records and at record size
// boundaries. Reassemble only the drawing payloads before following containers.
export function drawingData(parts: Binary[]) {
  if (!parts.length) return
  if (parts.length === 1) return parts[0]
  const data = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0))
  let offset = 0
  for (const part of parts) {
    data.set(part.data, offset)
    offset += part.length
  }
  return new Binary(data)
}

// Continue belongs to its preceding BIFF record. Only accept an Obj tail
// beginning with a shape container inside the declared DgContainer. Confirm
// the exact boundary when walking the assembled OfficeArt hierarchy.
export class DrawingStream {
  parts: Binary[] = []
  length = 0
  resumed = new Set<number>()
  labels = new Map<number, string>()
  append(type: number, parts: Binary[]) {
    const [head] = parts
    if (type === 0x1b6) {
      let left = head.length >= 14 ? head.u16(10) : 0
      let value = ''
      for (let i = 1; left && i < parts.length; i++) {
        const chunk = parts[i]
        if (!chunk.length || chunk.u8(0) > 1) return
        const wide = chunk.u8(0) === 1
        const count = Math.min(left, Math.floor((chunk.length - 1) / (wide ? 2 : 1)))
        value += wide ? chunk.utf16(1, count) : chunk.compressed(1, count)
        left -= count
      }
      if (value && !left) this.labels.set(this.length, value)
      return
    }
    if (type === 0x5d) {
      const root = this.parts[0],
        first = parts[1]
      if (
        !root ||
        root.length < 8 ||
        root.u16(0) !== 15 ||
        root.u16(2) !== 0xf002 ||
        !first ||
        first.length < 8 ||
        first.u16(0) !== 15 ||
        first.u16(2) !== 0xf004 ||
        this.length + 8 + first.u32(4) > 8 + root.u32(4)
      )
        return
      this.resumed.add(this.length)
      parts = parts.slice(1)
    }
    for (const chunk of parts) {
      this.length += chunk.length
      if (this.length > 64000000 || this.parts.length >= 100000)
        throw Error('Workbook drawing too large')
      this.parts.push(chunk)
    }
  }
}

export function sheetPictures(
  stream: DrawingStream,
  picture: (index: number) => Uint8Array | undefined,
  rowHeight: (i: number) => number,
  columnWidth: (i: number) => number,
  fonts?: ReadonlyMap<string, string>,
) {
  const pictures: Picture[] = []
  const anchors: AnchorMap = new Map()
  let rows = 0,
    columns = 0,
    budget = 2000000
  const parts = new LegacyParts(fonts)
  const images = new Images(parts)
  const paint = shapePaint(
    parts,
    ['FFFFFF', '000000', '808080', '000000', 'FFFFFF', '4472C4'],
    picture,
  )
  let tree: Element | undefined
  const data = drawingData(stream.parts)
  if (!data) return { pictures, anchors, rows, columns }
  const base = data.data.byteOffset
  const resumed = new Set(stream.resumed)
  const strict = resumed.size > 0
  let valid = !strict || data.u32(4) === data.length - 8
  function collect(container: Binary, depth: number) {
    if (depth > 40) throw Error('Too many nested workbook drawings')
    let end = 0
    for (const record of records(container)) {
      const start = container.data.byteOffset - base + end
      end += 8 + record.data.length
      if (
        strict &&
        ((depth === 0) !== (record.type === 0xf002) ||
          (depth >= 2 && record.type !== 0xf003 && record.type !== 0xf004))
      ) {
        valid = false
        return
      }
      if (record.type === 0xf003 || record.type === 0xf002) {
        collect(record.data, depth + 1)
        continue
      }
      if (record.type !== 0xf004) continue
      const shape = records(record.data)
      if (strict) {
        const size = shape.reduce((total, item) => total + 8 + item.data.length, 0)
        if (depth < 2 || size !== record.data.length || find(shape, 0xf00a)?.length !== 8) {
          valid = false
          return
        }
        resumed.delete(start)
      }
      const anchor = find(shape, 0xf010)
      if (!anchor || anchor.length < 18) continue
      const opts = options(shape)
      const sp = shape.find((r) => r.type === 0xf00a)
      const kind = sp?.instance
      const flags = sp && sp.data.length === 8 ? sp.data.u32(4) : 0
      if (kind === 202 || flags & 5 || flag(opts, 959, 2, false)) continue
      const id = opts.get(260)
      const image = id ? picture(id) : undefined
      const line = kind === 20 || (kind !== undefined && kind >= 32 && kind <= 40)
      if (
        !image &&
        (!sp ||
          sp.data.length !== 8 ||
          kind === 75 ||
          (!line && kind !== 0 && !presets[sp.instance]))
      )
        continue
      // MS-XLS OfficeArtClientAnchorSheet: horizontal offsets are 1/1024
      // column widths, vertical offsets are 1/256 row heights.
      const col = anchor.u16(2),
        row = anchor.u16(6)
      const right = anchor.u16(10),
        bottom = anchor.u16(14)
      if (col >= 256 || right < col || bottom < row || right > 256) continue
      const fractions = {
        left: anchor.u16(4) / 1024,
        top: anchor.u16(8) / 256,
        right: anchor.u16(12) / 1024,
        bottom: anchor.u16(16) / 256,
      }
      const x = columnWidth(col) * fractions.left
      const y = rowHeight(row) * fractions.top
      let width = columnWidth(right) * fractions.right - x
      let height = rowHeight(bottom) * fractions.bottom - y
      budget -= right - col + bottom - row + 1
      if (budget < 0) throw Error('Too many workbook picture anchors')
      for (let i = col; i < right; i++) width += columnWidth(i)
      for (let i = row; i < bottom; i++) height += rowHeight(i)
      // MS-XLS OfficeArtClientAnchorSheet: mode 0 follows both corners,
      // 2 follows the start only, and 3 fixes the picture to the sheet.
      const mode = anchor.u16(0) & 3
      let marker: AnchorEnd
      if (mode === 3) marker = 'absolute'
      else if (mode === 0) marker = { col: right, row: bottom, fractions }
      const box = { x, y, width, height }
      if (
        width < 0 ||
        height < 0 ||
        (!line && (!width || !height)) ||
        width > 50000 ||
        height > 50000
      )
        continue
      rows = Math.max(rows, bottom + (fractions.bottom ? 1 : 0))
      columns = Math.max(columns, Math.min(256, right + (fractions.right ? 1 : 0)))
      if (image) {
        const item = anchoredPicture(anchors, box, marker, line, (box) => ({
          row,
          col,
          ...box,
          render: (canvas) => renderBitmap(canvas, image),
        }))
        if (item) pictures.push(item)
        continue
      }
      tree ??= parts.create('sheet', 'drawing')
      const node = parts.add(tree, line ? 'cxnSp' : 'sp')
      const pr = parts.add(node, 'spPr')
      parts.add(pr, 'xfrm', {
        flipH: flags & 64 ? 1 : 0,
        flipV: flags & 128 ? 1 : 0,
        rot: Math.round((((opts.get(4) ?? 0) | 0) * 60000) / 65536),
      })
      if (kind === 0) {
        if (!freeform(parts, pr, shape, opts)) continue
      } else parts.add(pr, 'prstGeom', { prst: presets[kind!] ?? 'line' })
      paint.fill(pr, opts, !line, shape)
      paint.outline(pr, opts, true)
      const textbox = find(shape, 0xf00d)
      const label = textbox && stream.labels.get(textbox.data.byteOffset + textbox.length - base)
      if (label) {
        const body = parts.add(node, 'txBody')
        parts.add(body, 'bodyPr', { anchor: 'ctr' })
        for (const line of label.split(/\r?\n/)) {
          const para = parts.add(body, 'p')
          parts.add(para, 'pPr', { algn: 'ctr' })
          const run = parts.add(para, 'r')
          parts.add(run, 'rPr', { sz: 1100 })
          parts.text(run, line)
        }
      }
      const item = anchoredPicture(anchors, box, marker, line, ({ x, y, width, height }) => {
        const textItems: TextItem[] = []
        return {
          textItems,
          row,
          col,
          x,
          y,
          width,
          height,
          async render(canvas) {
            refreshFonts()
            const c = canvas.getContext('2d')
            if (!c) throw Error('Canvas unavailable')
            c.reset()
            c.scale(canvas.width / width, canvas.height / height)
            textItems.length = 0
            await sheetShape(
              { canvas: c, inverse: c.getTransform().inverse(), items: textItems, compact: false },
              images,
              { root: undefined, map: undefined, fonts },
              node,
              width,
              height,
            )
          },
        }
      })
      if (item) pictures.push(item)
    }
    if (strict && end !== container.length) valid = false
  }
  if (valid) collect(data, 0)
  if (!valid || resumed.size) return { pictures: [], anchors: new Map(), rows: 0, columns: 0 }
  return { pictures, anchors, rows, columns }
}
