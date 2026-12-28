import type { Picture, SheetTarget } from '../../api.js'
import { paneBox, spans, type Pane, type Span, type Viewport } from './panes.js'

interface Piece {
  canvas: HTMLCanvasElement
  left: number
  top: number
}

interface PictureView extends Piece {
  ready: Promise<void>
  pending: boolean
  failed?: boolean
  split?: number
  pieces?: Map<number, Piece>
}

function bitmap(width: number, height: number, cssWidth: number, cssHeight: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  canvas.style.width = cssWidth + 'px'
  canvas.style.height = cssHeight + 'px'
  return canvas
}

// Copy whole bitmap pixels to avoid a second interpolation. Leave the
// fractional inset for CSS to clip at the same zoom as the original.
function crop({ offset, size }: Span, extent: number, pixels: number) {
  const ratio = pixels / extent
  const start = Math.floor(offset * ratio)
  const length = Math.min(pixels, Math.ceil((offset + size) * ratio)) - start
  return { start, length, inset: start / ratio - offset, extent: length / ratio }
}

export function pictureLayer(
  label: (target: SheetTarget) => string,
  follow: (target: SheetTarget) => void,
) {
  const cache = new Map<Picture, PictureView>()
  const visible = new Set<Picture>()
  function load(pic: Picture) {
    const prior = cache.get(pic)
    if (prior) return prior
    const { width, height, target } = pic
    const canvas = bitmap(
      Math.min(2400, Math.ceil(width * 1.5)),
      Math.min(2400, Math.ceil(height * 1.5)),
      width,
      height,
    )
    if (target) {
      canvas.setAttribute('role', 'link')
      canvas.setAttribute('aria-label', label(target))
      canvas.tabIndex = 0
      canvas.onclick = () => follow(target)
    }
    const view: PictureView = {
      canvas,
      left: 0,
      top: 0,
      pending: true,
      ready: pic
        .render(canvas)
        .catch(() => {
          view.failed = true
          canvas.remove()
          view.pieces?.forEach((part) => part.canvas.remove())
        })
        .finally(() => {
          view.pending = false
          if (!visible.has(pic) && cache.get(pic) === view) cache.delete(pic)
        }),
    }
    cache.set(pic, view)
    return view
  }

  // Keep the original bitmap as the first piece and only keyboard target.
  // Each extra piece copies a different part of the same completed render.
  function fragment(pic: Picture, view: PictureView, x: Span, y: Span, rtl: boolean): Piece {
    if (!x.offset && !y.offset) return view
    const key = (x.offset ? 1 : 0) + (y.offset ? 2 : 0)
    const pieces = (view.pieces ??= new Map())
    const prior = pieces.get(key)
    if (prior) return prior
    const source = view.canvas
    const h = crop(x, pic.width, source.width),
      v = crop(y, pic.height, source.height)
    // The span is measured from the leading edge. Crop the matching
    // source pixels without flipping the artwork.
    if (rtl) h.start = source.width - h.start - h.length
    const canvas = bitmap(h.length, v.length, h.extent, v.extent)
    canvas.setAttribute('aria-hidden', 'true')
    if (pic.target) {
      canvas.onclick = source.onclick
      canvas.className = 'picture-link'
    }
    const piece = { canvas, left: h.inset, top: v.inset }
    pieces.set(key, piece)
    view.ready.then(() => {
      if (!view.failed && view.pieces === pieces && cache.get(pic) === view)
        canvas
          .getContext('2d')
          ?.drawImage(source, h.start, v.start, h.length, v.length, 0, 0, h.length, v.length)
    })
    return piece
  }

  function draw(
    pane: Pane,
    pictures: Picture[],
    cols: Float64Array,
    rows: Float64Array,
    viewport: Viewport,
    hit?: Picture,
  ) {
    const { edge, gutter, top, frozenWidth, frozenHeight } = viewport
    visible.clear()
    for (const pic of pictures) {
      const left = cols[pic.col] + pic.x,
        upper = rows[pic.row] + pic.y
      if (
        left >= viewport.right ||
        upper >= viewport.bottom ||
        (left >= frozenWidth && left + pic.width <= viewport.left) ||
        (upper >= frozenHeight && upper + pic.height <= viewport.upper)
      )
        continue
      const horizontal = spans(left, pic.width, frozenWidth)
      const vertical = spans(upper, pic.height, frozenHeight)
      visible.add(pic)
      const view = load(pic)
      if (view.failed) continue
      // Zoom or a smaller viewport can disable a frozen pane.
      const split =
        (horizontal[0].size < pic.width ? 1 : 0) + (vertical[0].size < pic.height ? 2 : 0)
      if (view.split !== split) {
        view.split = split
        view.pieces = undefined
      }
      for (const x of horizontal)
        for (const y of vertical) {
          const piece = fragment(pic, view, x, y, edge === 'right')
          const { canvas } = piece
          canvas.classList.toggle('hit', pic === hit)
          // A translated full-size canvas would extend the scroll range.
          // Keep a single unwrapped canvas for uncropped pictures.
          let element: HTMLElement = canvas
          if (split) {
            element = paneBox('picture-clip', x, y)
            canvas.style[edge] = piece.left + 'px'
            canvas.style.top = piece.top + 'px'
            element.append(canvas)
          }
          element.style[edge] = gutter + left + x.offset + 'px'
          element.style.top = top + upper + y.offset + 'px'
          pane(left + x.offset < frozenWidth, upper + y.offset < frozenHeight).append(element)
        }
    }
    // A drawing can scroll out of view while its labels are still loading.
    // Let search and a quick scroll back share its in-flight render.
    for (const [pic, view] of cache) if (!visible.has(pic) && !view.pending) cache.delete(pic)
  }
  return { cache, draw }
}
