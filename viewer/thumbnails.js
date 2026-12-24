import { t } from './labels.js'

// Keep the navigation strip dormant until requested. Only draw near the viewport.
export function thumbnails(doc, sidebar, go) {
  let current
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const box = entry.target
        if (!entry.isIntersecting) {
          box.replaceChildren()
          continue
        }
        if (box.childElementCount) continue
        const index = +box.dataset.index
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
    item.setAttribute('aria-label', t('pageLabel', i))
    const box = document.createElement('div')
    box.className = 'thumb'
    box.dataset.index = i
    const { width, height } = doc.pageSize(i)
    box.style.aspectRatio = width + ' / ' + height
    item.append(box, String(i + 1))
    item.onclick = () => go(i)
    sidebar.append(item)
    observer.observe(box)
  }
  return {
    select(index) {
      const next = sidebar.children[index]
      if (!next || current === next) return
      current?.removeAttribute('aria-current')
      current = next
      current.setAttribute('aria-current', 'page')
      current.scrollIntoView({ block: 'nearest', inline: 'nearest', container: 'nearest' })
    },
    destroy() {
      observer.disconnect()
      sidebar.replaceChildren()
    },
  }
}
