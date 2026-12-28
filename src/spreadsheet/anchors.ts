import type { Picture } from '../api.js'

export type PictureBox = Pick<Picture, 'x' | 'y' | 'width' | 'height'>
interface EndMarker {
  col: number
  row: number
  fractions?: { left: number; top: number; right: number; bottom: number }
}
export type AnchorEnd = EndMarker | 'absolute' | undefined

type Shift = (index: number, fraction?: number) => number
type Reflow = (cols: Shift, rows: Shift) => Picture | undefined
export type AnchorMap = Map<Picture, Reflow>

// Keep the public picture at its parsed size. Rebuild changed pictures in
// logical sheet pixels so chart labels and shape text can lay out again.
export function anchoredPicture(
  anchors: AnchorMap,
  box: PictureBox,
  end: AnchorEnd,
  line: boolean,
  create: (box: PictureBox, geometry: PictureBox) => Picture | undefined,
  thickness = 2,
) {
  function place(geometry: PictureBox) {
    let { x, y, width, height } = geometry
    // Give horizontal or vertical lines room for their stroke while
    // preserving the endpoint geometry when the sheet is resized.
    if (line && width === 0) {
      x -= thickness / 2
      width = thickness
    }
    if (line && height === 0) {
      y -= thickness / 2
      height = thickness
    }
    if (!(width > 0 && height > 0) || width > 50000 || height > 50000) return
    return create({ x, y, width, height }, geometry)
  }
  const picture = place(box)
  if (!picture || !end) return picture
  const { row, col } = picture
  anchors.set(picture, (cols, rows) => {
    let dx = 0,
      dy = 0,
      dw = 0,
      dh = 0
    if (end === 'absolute') {
      // The viewer adds the resized cell origin. Cancel its movement.
      dx = -cols(col)
      dy = -rows(row)
    } else {
      // DrawingML offsets are fixed. BIFF offsets follow the fraction of
      // the resized cell specified at each corner.
      const f = end.fractions
      const left = cols(col, f?.left),
        top = rows(row, f?.top)
      if (f) {
        dx = left - cols(col)
        dy = top - rows(row)
      }
      dw = cols(end.col, f?.right) - left
      dh = rows(end.row, f?.bottom) - top
    }
    if (!dx && !dy && !dw && !dh) return picture
    const view = place({
      x: box.x + dx,
      y: box.y + dy,
      width: box.width + dw,
      height: box.height + dh,
    })
    if (view && picture.target) view.target = picture.target
    return view
  })
  return picture
}
