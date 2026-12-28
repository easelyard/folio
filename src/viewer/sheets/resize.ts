import { t } from '../app/labels.js'
import type { Axis } from './layout.js'
import { columnName } from './axis.js'

export function separator(
  axis: Axis,
  index: number,
  size: number,
  scale: number,
  apply: (axis: Axis, index: number, value?: number) => void,
  rtl = false,
) {
  const col = axis === 'column'
  const sign = rtl ? -1 : 1
  const handle = document.createElement('span')
  const label =
    (col ? columnName(index) : String(index + 1)) + ' · ' + t(col ? 'colSize' : 'rowSize')
  const min = col ? 20 : 12
  const max = 4096
  const clamp = (value: number) => Math.max(min, Math.min(max, value))
  handle.className = 'divider-handle ' + axis
  handle.dataset.index = String(index)
  handle.tabIndex = 0
  handle.title = label
  handle.setAttribute('role', 'separator')
  handle.setAttribute('aria-label', label)
  handle.setAttribute('aria-orientation', col ? 'vertical' : 'horizontal')
  handle.setAttribute('aria-valuenow', String(Math.round(size)))
  handle.setAttribute('aria-valuemin', String(Math.min(min, Math.round(size))))
  handle.setAttribute('aria-valuemax', String(max))
  handle.ondblclick = (e) => {
    e.preventDefault()
    apply(axis, index)
  }
  handle.onkeydown = (e) => {
    e.stopPropagation()
    if (e.key === 'Enter') apply(axis, index)
    else if (e.key === (col ? 'ArrowRight' : 'ArrowDown'))
      apply(axis, index, clamp(size + sign * 8))
    else if (e.key === (col ? 'ArrowLeft' : 'ArrowUp')) apply(axis, index, clamp(size - sign * 8))
    else return
    e.preventDefault()
  }
  handle.onpointerdown = (down) => {
    if (down.button !== 0 || !down.isPrimary) return
    const coordinate = (e: PointerEvent) => (col ? e.clientX : e.clientY)
    const start = coordinate(down)
    const bounds = handle.getBoundingClientRect()
    const line = document.createElement('div')
    line.className = 'resize-guide ' + axis
    // The guide lives inside the zoomed grid. Pointer coordinates are viewport pixels.
    const edge = (col ? (rtl ? bounds.left : bounds.right) : bounds.bottom) / scale
    const next = (e: PointerEvent) => clamp(size + (sign * (coordinate(e) - start)) / scale)
    const clear = () => {
      handle.classList.remove('dragging')
      line.remove()
      handle.onpointermove =
        handle.onpointerup =
        handle.onlostpointercapture =
        handle.onpointercancel =
          null
    }
    handle.setPointerCapture(down.pointerId)
    handle.classList.add('dragging')
    handle.onpointermove = (e) => {
      if (Math.abs(coordinate(e) - start) < 2 && !line.isConnected) return
      line.style[col ? 'left' : 'top'] = edge + sign * (next(e) - size) + 'px'
      if (!line.isConnected) handle.append(line)
    }
    handle.onpointerup = (e) => {
      clear()
      if (Math.abs(coordinate(e) - start) >= 2) apply(axis, index, Math.round(next(e)))
    }
    handle.onlostpointercapture = handle.onpointercancel = clear
  }
  return handle
}
