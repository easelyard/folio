import { Binary } from '../../container/binary.js'
import { find, options, records } from '../../container/officeArt.js'
import { renderBitmap } from '../../drawing/images.js'
import type { Picture } from '../../api.js'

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

export function sheetPictures(
  parts: Binary[],
  picture: (index: number) => Uint8Array | undefined,
  rowHeight: (i: number) => number,
  columnWidth: (i: number) => number,
) {
  const pictures: Picture[] = []
  let rows = 0,
    columns = 0,
    budget = 2000000
  function collect(container: Binary, depth: number) {
    if (depth > 40) throw Error('Too many nested workbook drawings')
    for (const record of records(container)) {
      if (record.type === 0xf003 || record.type === 0xf002) {
        collect(record.data, depth + 1)
        continue
      }
      if (record.type !== 0xf004) continue
      const shape = records(record.data)
      const anchor = find(shape, 0xf010)
      const id = options(shape).get(260)
      if (!id || !anchor || anchor.length < 18) continue
      const image = picture(id)
      if (!image) continue
      // MS-XLS OfficeArtClientAnchorSheet: horizontal offsets are 1/1024
      // column widths, vertical offsets are 1/256 row heights.
      const col = anchor.u16(2),
        row = anchor.u16(6)
      const right = anchor.u16(10),
        bottom = anchor.u16(14)
      if (col >= 256 || right < col || bottom < row || right > 256) continue
      const x = (columnWidth(col) * anchor.u16(4)) / 1024
      const y = (rowHeight(row) * anchor.u16(8)) / 256
      let width = (columnWidth(right) * anchor.u16(12)) / 1024 - x
      let height = (rowHeight(bottom) * anchor.u16(16)) / 256 - y
      budget -= right - col + bottom - row + 1
      if (budget < 0) throw Error('Too many workbook picture anchors')
      for (let i = col; i < right; i++) width += columnWidth(i)
      for (let i = row; i < bottom; i++) height += rowHeight(i)
      if (width <= 0 || height <= 0 || width > 50000 || height > 50000) continue
      rows = Math.max(rows, bottom + (anchor.u16(16) ? 1 : 0))
      columns = Math.max(columns, Math.min(256, right + (anchor.u16(12) ? 1 : 0)))
      pictures.push({
        row,
        col,
        x,
        y,
        width,
        height,
        render: (canvas) => renderBitmap(canvas, image),
      })
    }
  }
  const data = drawingData(parts)
  if (data) collect(data, 0)
  return { pictures, rows, columns }
}
