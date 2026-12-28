export interface Viewport {
  edge: 'left' | 'right'
  gutter: number
  top: number
  frozenWidth: number
  frozenHeight: number
  left: number
  upper: number
  right: number
  bottom: number
}

// Buffer the movable area, keeping wheel ticks off the layout path until
// one third of the margin remains. Fixed rows and columns are always present.
export function bufferedView(view: Viewport, painted?: Viewport) {
  const { left, upper, right, bottom, frozenWidth, frozenHeight } = view
  // A wheel step is relative to the scrollport, even with wide frozen panes.
  const x = Math.min((right - left + frozenWidth) / 3, 400)
  const y = Math.min(bottom - upper + frozenHeight, 960)
  if (
    painted &&
    frozenWidth === painted.frozenWidth &&
    frozenHeight === painted.frozenHeight &&
    left >= painted.left + x / 3 &&
    right <= painted.right - x / 3 &&
    upper >= painted.upper + y / 3 &&
    bottom <= painted.bottom - y / 3
  )
    return
  return { ...view, left: left - x, upper: upper - y, right: right + x, bottom: bottom + y }
}

export type Pane = (fixedX: boolean, fixedY: boolean) => DocumentFragment

// All four layers share sheet coordinates. The browser sticks each one on
// its fixed axes, including while the main thread is rendering more rows.
export function sheetPanes(grid: HTMLElement) {
  const layers = ['', 'fixed-x', 'fixed-y', 'fixed-x fixed-y'].map((name) => {
    const element = document.createElement('div')
    element.className = ('pane ' + name).trim()
    grid.append(element)
    return { element, nodes: document.createDocumentFragment() }
  })
  const pane: Pane = (x, y) => layers[Number(x) + 2 * Number(y)].nodes
  return {
    pane,
    commit(view: Viewport) {
      grid.style.setProperty('--fixed-width', view.gutter + view.frozenWidth + 'px')
      grid.style.setProperty('--fixed-height', view.top + view.frozenHeight + 'px')
      for (const { element, nodes } of layers) element.replaceChildren(nodes)
    },
  }
}

export interface Span {
  offset: number
  size: number
}

// Cut only at the pane boundary. The opaque sticky layer covers the
// scrolling part as it passes underneath, without scroll-time recropping.
export function spans(start: number, size: number, fixed: number): Span[] {
  const cut = fixed - start
  return cut > 0 && cut < size
    ? [
        { offset: 0, size: cut },
        { offset: cut, size: size - cut },
      ]
    : [{ offset: 0, size }]
}

export function paneBox(kind: string, x: Span, y: Span) {
  const box = document.createElement('div')
  box.className = kind
  box.style.width = x.size + 'px'
  box.style.height = y.size + 'px'
  return box
}

// Preserve the full cell's layout and paint in each visible pane. Only
// the original gets gridcell semantics. Copies route clicks to its address.
export function clipMerge(
  pane: Pane,
  cell: HTMLElement,
  bounds: { row: number; col: number; left: number; upper: number; w: number; h: number },
  viewport: Viewport,
  scale: number,
) {
  const { edge, gutter, top, frozenWidth, frozenHeight } = viewport
  const { row, col, left, upper, w, h } = bounds
  const horizontal = spans(left, w, frozenWidth)
  const vertical = spans(upper, h, frozenHeight)
  for (const x of horizontal)
    for (const y of vertical) {
      const box = paneBox('merge-clip', x, y)
      box.style[edge] = gutter + left + x.offset + 'px'
      box.style.top = top + upper + y.offset + 'px'
      let part = cell
      if (x.offset || y.offset) {
        part = cell.cloneNode(true) as HTMLElement
        box.setAttribute('aria-hidden', 'true')
        box.dataset.row = String(row)
        box.dataset.col = String(col)
      }
      // A wrapped cell is scaled around its far edge, inside the clip.
      part.style[edge] = (w - x.offset) * scale - w + 'px'
      part.style.top = (h - y.offset) * scale - h + 'px'
      box.append(part)
      pane(left + x.offset < frozenWidth, upper + y.offset < frozenHeight).append(box)
    }
}
