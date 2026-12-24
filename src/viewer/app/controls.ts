import { minZoom, maxZoom } from '../protocol.js'
import { button, element, input } from './dom.js'
import type { Reader } from './reader.js'

export function bindControls(
  getReader: () => Reader | undefined,
  changeView: (compact: boolean) => void,
) {
  const page = input('page')
  let index = 0,
    scale = 1
  button('compact').onclick = () => changeView(true)
  button('paper').onclick = () => changeView(false)
  button('previous').onclick = () => getReader()?.go(index - 1)
  button('next').onclick = () => getReader()?.go(index + 1)
  button('fit').onclick = () => getReader()?.zoom()
  button('larger').onclick = () => getReader()?.zoom(Math.min(maxZoom, scale * 1.2))
  button('smaller').onclick = () => getReader()?.zoom(Math.max(minZoom, scale / 1.2))
  page.onfocus = () => page.select()
  page.onchange = () => {
    if (page.value && page.validity.valid) getReader()?.go(page.valueAsNumber - 1)
    else page.valueAsNumber = index + 1
  }
  page.onkeydown = (e) => {
    if (e.key === 'Enter') page.blur()
  }
  return {
    reset(count: number, workbook: boolean, word: boolean) {
      element('modes').hidden = !word
      element('pages').hidden = button('thumbnails').hidden = workbook
      element('tabs').hidden = !workbook
      element('total').textContent = page.max = String(count)
    },
    update(next: number, ratio: number) {
      index = next
      scale = ratio
      if (document.activeElement !== page) page.valueAsNumber = index + 1
      button('previous').disabled = index === 0
      button('next').disabled = index + 1 >= Number(page.max)
      button('fit').textContent = Math.round(scale * 100) + '%'
      button('smaller').disabled = scale <= minZoom
      button('larger').disabled = scale >= maxZoom
    },
  }
}
