import { reveal } from '../app/dom.js'
import { t } from '../app/labels.js'
import { pageNumber, type PageDocument } from '../app/reader.js'

// Keep the navigation strip dormant until requested. Only draw near the viewport.
export function thumbnails(doc: PageDocument, sidebar: HTMLElement, go: (index: number) => void) {
  let current: Element | undefined
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const box = entry.target as HTMLElement
        if (!entry.isIntersecting) {
          box.replaceChildren()
          continue
        }
        if (box.childElementCount) continue
        const index = Number(box.dataset.index)
        const { width, height } = doc.pageSize(index)
        const ratio = Math.min(256 / width, 410 / height)
        const canvas = document.createElement('canvas')
        canvas.width = Math.max(1, Math.round(width * ratio))
        canvas.height = Math.max(1, Math.round(height * ratio))
        box.append(canvas)
        doc.renderPage(index, canvas).catch(() => canvas.remove())
      }
    },
    { root: sidebar, rootMargin: '200px' },
  )
  for (let i = 0; i < doc.pageCount; i++) {
    const item = document.createElement('button')
    const number = pageNumber(i, doc.frames)
    item.setAttribute('aria-label', t('pageLabel', number))
    const box = document.createElement('div')
    box.className = 'thumb'
    box.dataset.index = String(i)
    const { width, height } = doc.pageSize(i)
    box.style.aspectRatio = width + ' / ' + height
    item.append(box, number)
    item.onclick = () => go(i)
    sidebar.append(item)
    observer.observe(box)
  }
  return {
    select(index: number) {
      const next = sidebar.children[index]
      if (!next || current === next) return
      current?.removeAttribute('aria-current')
      current = next
      current.setAttribute('aria-current', 'page')
      reveal(sidebar, current)
    },
    destroy() {
      observer.disconnect()
      sidebar.replaceChildren()
    },
  }
}
