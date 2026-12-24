import type { TextItem } from '../../api.js'
import type { TextHit } from '../app/reader.js'

const px = (value: number) => value + 'px'

export function highlight(element: HTMLElement, index: number, active?: TextHit) {
  const items = element.querySelectorAll<HTMLSpanElement>('.text span')
  for (const span of items) {
    const hit =
      active?.index === index &&
      Number(span.dataset.start) < active.end &&
      Number(span.dataset.end) > active.start
    const text = span.textContent ?? ''
    if (!hit && !span.firstElementChild) continue
    span.textContent = text
    if (hit && active) {
      const from = Math.max(active.start - Number(span.dataset.start), 0)
      const to = active.end - Number(span.dataset.start)
      const mark = document.createElement('mark')
      mark.className = 'hit'
      mark.textContent = text.slice(from, to)
      span.replaceChildren(text.slice(0, from), mark, text.slice(to))
    }
  }
}

const context = document.createElement('canvas').getContext('2d')
export function textLayer(items: TextItem[]) {
  if (!context) throw new Error('Canvas unavailable')
  const layer = document.createElement('div')
  layer.className = 'text'
  let start = 0
  for (const { text, x, y, width, height } of items) {
    const span = document.createElement('span')
    span.textContent = text
    span.dataset.start = String(start)
    start += text.length
    span.dataset.end = String(start)
    context.font = height + 'px sans-serif'
    const ratio = width / (context.measureText(text).width || 1)
    Object.assign(span.style, {
      left: px(x),
      top: px(y),
      fontSize: px(height),
      transform: 'scaleX(' + ratio + ')',
    })
    layer.append(span)
  }
  return layer
}
