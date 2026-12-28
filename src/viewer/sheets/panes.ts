export interface Viewport {
  edge: 'left' | 'right'
  dx: number
  dy: number
  width: number
  height: number
  gutter: number
  top: number
  frozenWidth: number
  frozenHeight: number
}

export interface Span {
  offset: number
  size: number
  shift: number
  clip: number
}

// The frozen part moves with the viewport. A scroll hides the leading
// strip of the other part behind it. Keep one span until they diverge.
export function spans(
  start: number,
  size: number,
  fixed: number,
  scroll: number,
  extent: number,
): Span[] | undefined {
  const end = start + size
  const pinned = fixed > 0 && start < fixed
  if (extent <= 0 || start >= scroll + extent || end <= (pinned ? 0 : fixed + scroll)) return
  if (!fixed || !scroll) return [{ offset: 0, size, shift: 0, clip: 0 }]
  if (!pinned) return [{ offset: 0, size, shift: 0, clip: Math.max(0, fixed + scroll - start) }]
  const cut = Math.min(size, fixed - start)
  const result = [{ offset: 0, size: cut, shift: scroll, clip: 0 }]
  if (end > fixed + Math.max(0, scroll))
    result.push({ offset: cut, size: size - cut, shift: 0, clip: Math.max(0, scroll) })
  return result
}

export function paneBox(kind: string, x: Span, y: Span) {
  const box = document.createElement('div')
  box.className = kind
  box.style.width = x.size - x.clip + 'px'
  box.style.height = y.size - y.clip + 'px'
  return box
}

// Preserve the full cell's layout and paint in each visible pane. Only
// the original gets gridcell semantics. Copies route clicks to its address.
export function clipMerge(
  nodes: DocumentFragment,
  cell: HTMLElement,
  bounds: { row: number; col: number; left: number; upper: number; w: number; h: number },
  viewport: Viewport,
  scale: number,
) {
  const { edge, dx, dy, width, height, gutter, top, frozenWidth, frozenHeight } = viewport
  const { row, col, left, upper, w, h } = bounds
  const horizontal = spans(left, w, frozenWidth, dx, width - gutter)
  const vertical = spans(upper, h, frozenHeight, dy, height - top)
  if (!horizontal || !vertical) {
    cell.remove()
    return
  }
  for (const x of horizontal)
    for (const y of vertical) {
      const box = paneBox('merge-clip', x, y)
      box.style[edge] = gutter + left + x.offset + x.shift + x.clip + 'px'
      box.style.top = top + upper + y.offset + y.shift + y.clip + 'px'
      box.style.zIndex = String(
        (left < frozenWidth && !x.offset ? 2 : 0) + (upper < frozenHeight && !y.offset ? 4 : 0),
      )
      let part = cell
      if (x.offset || y.offset) {
        part = cell.cloneNode(true) as HTMLElement
        box.setAttribute('aria-hidden', 'true')
        box.dataset.row = String(row)
        box.dataset.col = String(col)
      }
      // A wrapped cell is scaled around its far edge, inside the clip.
      part.style[edge] = (w - x.offset - x.clip) * scale - w + 'px'
      part.style.top = (h - y.offset - y.clip) * scale - h + 'px'
      box.append(part)
      nodes.append(box)
    }
}
