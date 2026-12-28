import type { OfficeDocument, SlideFrame } from '../../api.js'
import { minZoom, maxZoom } from '../protocol.js'
import type { Preset } from './zoom.js'
import { button, element, input } from './dom.js'
import { t } from './labels.js'
import { pageNumber, type Reader } from './reader.js'

export function bindControls(
  getReader: () => Reader | undefined,
  changeView: (compact: boolean) => void,
) {
  const page = input('page')
  const fit = button('fit')
  let nextZoom: Preset | undefined
  let index = 0,
    count = 0,
    scale = 1,
    frames: readonly SlideFrame[] | undefined
  button('compact').onclick = () => changeView(true)
  button('paper').onclick = () => changeView(false)
  button('previous').onclick = () => getReader()?.go(index - 1)
  button('next').onclick = () => getReader()?.go(index + 1)
  fit.onclick = () => {
    if (nextZoom) getReader()?.zoom(nextZoom === 'actual' ? 1 : nextZoom)
  }
  button('larger').onclick = () => getReader()?.zoom(Math.min(maxZoom, scale * 1.2))
  button('smaller').onclick = () => getReader()?.zoom(Math.max(minZoom, scale / 1.2))
  page.onfocus = () => page.select()
  page.onchange = () => {
    // Treat step numbers as labels. 1.10 and 1.1 identify different builds.
    if (frames) {
      const value = page.value.trim().replace(',', '.')
      const target = frames.findIndex(
        (f, i) => value === String(f.slideIndex + 1) || value === pageNumber(i, frames),
      )
      if (target >= 0) getReader()?.go(target)
    } else if (page.value && page.validity.valid) getReader()?.go(page.valueAsNumber - 1)
    page.value = pageNumber(index, frames)
  }
  page.onkeydown = (e) => {
    if (e.key === 'Enter') page.blur()
  }
  return {
    reset(doc: OfficeDocument, steps?: readonly SlideFrame[]) {
      const workbook = 'sheets' in doc
      const total = workbook ? doc.sheets.length : doc.pageCount
      frames = steps
      count = frames?.length ?? total
      element('modes').hidden = !doc.kind.startsWith('doc')
      element('slides').hidden = !('storyboard' in doc)
      button('storyboard').setAttribute('aria-pressed', String(!!frames))
      button('original').setAttribute('aria-pressed', String(!frames))
      element('pages').hidden = button('thumbnails').hidden = workbook
      element('tabs').hidden = !workbook
      page.type = frames ? 'text' : 'number'
      page.inputMode = frames ? 'decimal' : 'numeric'
      page.setAttribute('aria-label', t(frames ? 'stepNumber' : 'page'))
      element('total').textContent = page.max = String(total)
    },
    update(next: number, ratio: number, preset?: Preset) {
      index = next
      scale = ratio
      if (document.activeElement !== page) page.value = pageNumber(index, frames)
      button('previous').disabled = index === 0
      button('next').disabled = index + 1 >= count
      const percent = Math.round(scale * 100) + '%'
      if (preset !== nextZoom || fit.textContent !== percent || fit.disabled !== !preset) {
        nextZoom = preset
        fit.textContent = percent
        fit.disabled = !preset
        const pageFit = element('tabs').hidden ? 'pageFit' : 'wholeSheet'
        fit.title = preset ? t(preset === 'page' ? pageFit : preset) : ''
        fit.setAttribute('aria-label', fit.title ? percent + ' · ' + fit.title : percent)
      }
      button('smaller').disabled = scale <= minZoom
      button('larger').disabled = scale >= maxZoom
    },
  }
}
