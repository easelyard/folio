import { t } from './labels.js'

const px = (value) => value + 'px'

// Clear only the pixels outside the reading window. Paper geometry stays put.
export function pageReader(doc, stage, onPage) {
  let compact = doc.kind.startsWith('doc')
  const list = document.createElement('div')
  list.className = 'page-list'
  const pages = Array.from({ length: doc.pageCount }, (_, index) => {
    const size = doc.pageSize(index)
    const element = document.createElement('section')
    element.className = 'page'
    element.setAttribute('aria-label', t('pageLabel', index))
    element.dataset.page = index
    list.append(element)
    return { size, element, top: 0, height: 0, offset: 0, index }
  })
  stage.replaceChildren(list)
  let zoom,
    scale = 1,
    active,
    current = 0,
    version = 0
  const cache = new Map()
  const visible = new Set()
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const page = pages[Number(entry.target.dataset.page)]
        if (entry.isIntersecting) {
          visible.add(page)
          if (!page.canvas) draw(page)
        } else {
          visible.delete(page)
          page.canvas = null
          page.element.replaceChildren()
        }
      }
    },
    { root: stage, rootMargin: '60% 0px' },
  )

  function highlight(page) {
    const items = page.element.querySelectorAll('.text span')
    for (const span of items) {
      const hit =
        active?.index === page.index && +span.dataset.start < active.end && +span.dataset.end > active.start
      const text = span.textContent
      if (!hit && !span.firstElementChild) continue
      span.textContent = text
      if (hit) {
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
  function textLayer(items) {
    const layer = document.createElement('div')
    layer.className = 'text'
    let start = 0
    for (const { text, x, y, width, height } of items) {
      const span = document.createElement('span')
      span.textContent = text
      span.dataset.start = start
      span.dataset.end = start += text.length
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

  async function draw(page, first = false) {
    const { size, element, index } = page
    const canvas = document.createElement('canvas')
    page.canvas = canvas
    const ratio = Math.min(Math.max(1.5, devicePixelRatio * scale), 3200 / Math.max(size.width, size.height))
    canvas.width = Math.max(1, Math.round(size.width * ratio))
    canvas.height = Math.max(1, Math.round(size.height * ratio))
    try {
      const items = await doc.renderPage(index, canvas, { compact })
      if (page.canvas !== canvas) return
      cache.set(index, items.map((t) => t.text).join(''))
      const layer = textLayer(items)
      layer.style.transform = 'scale(' + scale + ')'
      layer.style.transformOrigin = '0 0'
      layer.style.width = px(size.width)
      layer.style.height = px(size.height)
      canvas.style.height = px(size.height * scale)
      canvas.style.top = layer.style.top = px(-page.top * scale)
      element.replaceChildren(canvas, layer)
      highlight(page)
    } catch {
      if (first && page.canvas === canvas) throw Error('Cannot display first page')
      if (page.canvas === canvas) element.textContent = t('pageFailed', index)
    }
  }
  function scroll() {
    const atEnd = stage.scrollTop > 0 && stage.scrollTop + stage.clientHeight >= stage.scrollHeight - 1
    const y = atEnd
      ? stage.scrollHeight
      : stage.scrollTop + Math.min(stage.clientHeight * 0.33, pages[0].height * 0.5)
    let left = 0,
      right = pages.length
    while (left + 1 < right) {
      const mid = (left + right) >> 1
      if (pages[mid].offset <= y) left = mid
      else right = mid
    }
    current = left
    onPage(current, scale)
  }
  function layout() {
    const anchor = pages[current]
    const y = Math.min(stage.clientHeight * 0.33, anchor.height * 0.5)
    const point = (stage.scrollTop + y - anchor.offset) / scale + anchor.top
    const initial = anchor.height === 0
    const padding = parseFloat(getComputedStyle(list).paddingLeft)
    const maxWidth = pages.reduce((m, p) => Math.max(m, p.size.width), 1)
    scale = zoom ?? Math.min(1.2, Math.max(0.04, (stage.clientWidth - padding * 2) / maxWidth))
    list.classList.toggle('folded', compact)
    for (const page of pages) {
      const { size, element } = page
      page.top = compact ? Math.max(0, size.top - 13) : 0
      page.height = (size.height - page.top - (compact ? Math.max(0, size.bottom - 13) : 0)) * scale
      element.style.width = px(size.width * scale)
      element.style.height = px(page.height)
    }
    for (const page of pages) page.offset = page.element.offsetTop
    if (!initial && stage.scrollTop > 0)
      stage.scrollTop = Math.max(0, anchor.offset + Math.max(0, (point - anchor.top) * scale) - y)
    for (const page of visible) draw(page)
    scroll()
  }
  function go(index) {
    if (!Number.isInteger(index) || !pages[index]) return
    stage.scrollTop = pages[index].offset - 6
    current = index
    onPage(index, scale)
  }
  stage.onscroll = scroll
  layout()
  for (const page of pages) observer.observe(page.element)
  let width = stage.clientWidth
  const resize = new ResizeObserver(() => {
    if (width !== stage.clientWidth) {
      width = stage.clientWidth
      layout()
    }
  })
  resize.observe(stage)
  return {
    ready: draw(pages[0], true),
    go,
    mode(value) {
      if (value === compact) return
      compact = value
      cache.clear()
      active = undefined
      version++
      layout()
    },
    zoom(value) {
      zoom = value
      layout()
    },
    async search(query, signal) {
      const matches = []
      const generation = version
      const scratch = document.createElement('canvas')
      for (const page of pages) {
        if (signal.aborted || version !== generation) return []
        const { index, size } = page
        if (!cache.has(index)) {
          const s = 500 / Math.max(size.width, size.height)
          scratch.width = Math.max(1, Math.round(size.width * s))
          scratch.height = Math.max(1, Math.round(size.height * s))
          try {
            const items = await doc.renderPage(index, scratch, { compact })
            if (signal.aborted || version !== generation) return []
            cache.set(index, items.map((t) => t.text).join(''))
          } catch {
            continue
          }
          await new Promise((r) => setTimeout(r, 0))
        }
        for (const match of cache.get(index).matchAll(query)) {
          matches.push({ index, start: match.index, end: match.index + match[0].length })
          if (matches.length === 10000) return matches
        }
      }
      return matches
    },
    async focus(hit) {
      active = hit
      for (const p of visible) highlight(p)
      if (!hit) return
      const p = pages[hit.index]
      go(p.index)
      if (!p.element.querySelector('canvas')) await draw(p)
      if (active === hit)
        p.element.querySelector('.hit')?.scrollIntoView({ block: 'center', inline: 'nearest' })
    },
    destroy() {
      version++
      resize.disconnect()
      observer.disconnect()
      stage.onscroll = null
      for (const page of pages) page.canvas = null
      cache.clear()
      visible.clear()
    },
  }
}
