import type { PageSize } from '../../api.js'
import { fitScales, nextPreset, type Zoom } from '../app/zoom.js'
import { t } from '../app/labels.js'
import {
  maxResults,
  pageNumber,
  type Reader,
  type Position,
  type TextHit,
  type PageDocument,
} from '../app/reader.js'
import { highlight, textLayer } from './text-layer.js'

interface PageSlot {
  index: number
  size: PageSize
  element: HTMLElement
  label?: HTMLElement
  canvas?: HTMLCanvasElement
  top: number
  height: number
  offset: number
}

const px = (value: number) => value + 'px'

// Clear only the pixels outside the reading window. Paper geometry stays put.
export function pageReader(
  doc: PageDocument,
  stage: HTMLElement,
  onPage: Position,
  initial = 0,
  zoom?: Zoom,
): Reader {
  let compact = doc.kind?.startsWith('doc') ?? false
  const slides = Boolean(doc.frames || doc.kind?.startsWith('ppt'))
  const list = document.createElement('div')
  list.className = slides ? 'page-list slides' : 'page-list'
  const pages: PageSlot[] = Array.from({ length: doc.pageCount }, (_, index) => {
    const size = doc.pageSize(index)
    const element = document.createElement('section')
    element.className = 'page'
    const number = pageNumber(index, doc.frames)
    const title = t('pageLabel', number)
    element.setAttribute('aria-label', title)
    let label: HTMLElement | undefined
    if (doc.frames) {
      label = document.createElement('div')
      label.className = 'frame-label'
      label.textContent = doc.frames[index].partial ? title + ' · ' + t('partial') : title
      list.append(label)
    }
    element.dataset.page = String(index)
    list.append(element)
    return { size, element, label, top: 0, height: 0, offset: 0, index }
  })
  stage.replaceChildren(list)
  const widest = pages.reduce((m, p) => Math.max(m, p.size.width), 1)
  const tallest = pages.reduce((m, p) => Math.max(m, p.size.height), 1)
  let fits = fitScales(0)
  let scale = 1,
    active: TextHit | undefined,
    current = initial,
    version = 0
  const cache = new Map<number, string>()
  let lastSwitch: { from: number; to: number } | undefined
  const visible = new Set<PageSlot>()
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const page = pages[Number(entry.target.getAttribute('data-page'))]
        if (entry.isIntersecting) {
          visible.add(page)
          if (!page.canvas) draw(page)
        } else {
          visible.delete(page)
          page.canvas = undefined
          page.element.replaceChildren()
        }
      }
    },
    { root: stage, rootMargin: '60% 0px' },
  )

  async function draw(page: PageSlot, first = false) {
    const { size, element, index } = page
    const canvas = document.createElement('canvas')
    page.canvas = canvas
    const ratio = Math.min(
      Math.max(1.5, devicePixelRatio * scale),
      3200 / Math.max(size.width, size.height),
    )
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
      highlight(element, index, active)
    } catch {
      if (first && page.canvas === canvas) throw Error('Cannot display first page')
      if (page.canvas === canvas)
        element.textContent = t('pageFailed', pageNumber(index, doc.frames))
    }
  }
  function scroll() {
    if (lastSwitch && lastSwitch.to !== stage.scrollTop) lastSwitch = undefined
    const atEnd =
      stage.scrollTop > 0 && stage.scrollTop + stage.clientHeight >= stage.scrollHeight - 1
    const inset = Math.min(stage.clientHeight * 0.33, pages[0].height * 0.5)
    const y = atEnd ? stage.scrollHeight : stage.scrollTop + Math.max(slides ? padding : 0, inset)
    let left = 0,
      right = pages.length
    while (left + 1 < right) {
      const mid = (left + right) >> 1
      if (pages[mid].offset <= y) left = mid
      else right = mid
    }
    current = left
    onPage(current, scale, nextPreset(scale, fits))
  }
  function readingPoint(page: PageSlot, at: number, switching: boolean) {
    const position = (slot: PageSlot, point: number) => slot.offset + (point - slot.top) * scale
    if (switching) {
      // A paper margin can disappear entirely. Preserve progress through
      // the gap between the two bodies instead of scrolling past the next one.
      const start = (p: PageSlot) => position(p, p.size.top)
      const end = (p: PageSlot) => position(p, p.size.height - p.size.bottom)
      const next = at < start(page) ? page : pages[page.index + 1]
      const previous = next && pages[next.index - 1]
      if (previous && at >= end(previous) && at <= start(next) && end(previous) < start(next)) {
        const fraction = (at - end(previous)) / (start(next) - end(previous))
        return () => end(previous) + fraction * (start(next) - end(previous))
      }
    }
    const point = (at - page.offset) / scale + page.top
    return () => position(page, Math.max(page.top, point))
  }
  let padding = 0,
    width = 0,
    height = 0
  const resized = () => width !== stage.clientWidth || height !== stage.clientHeight
  function layout(switching = false) {
    width = stage.clientWidth
    height = stage.clientHeight
    const anchor = pages[current]
    const y = Math.min(height * 0.33, anchor.height * 0.5)
    const from = stage.scrollTop
    const atPageStart =
      !switching && anchor.offset >= from - 1 && anchor.offset <= from + padding + 1
    const locate = readingPoint(anchor, from + y, switching)
    const initial = anchor.height === 0
    padding = parseFloat(getComputedStyle(list).paddingLeft)
    const space = width - padding * 2
    // Slides have a common aspect ratio. Reserve space for the step label,
    // while keeping Word's reading width independent of the viewport height.
    const across = space / widest
    const down = (height - padding * 2 - (anchor.label?.offsetHeight ?? 0)) / tallest
    fits = fitScales(across, compact ? undefined : down, 0.04)
    const automatic = Math.min(1.2, Math.max(0.04, slides ? Math.min(across, down) : across))
    scale = typeof zoom === 'number' ? zoom : ((zoom && fits[zoom]) ?? automatic)
    list.classList.toggle('folded', compact)
    for (const page of pages) {
      const { size, element } = page
      page.top = compact ? Math.max(0, size.top - 13) : 0
      page.height = (size.height - page.top - (compact ? Math.max(0, size.bottom - 13) : 0)) * scale
      element.style.width = px(size.width * scale)
      element.style.height = px(page.height)
    }
    for (const page of pages) page.offset = (page.label ?? page.element).offsetTop
    if (slides || zoom === 'page') {
      // Short pages should still be individually addressable on a tall, narrow screen.
      const last = pages[pages.length - 1]
      const remaining = height - padding - last.height - (last.label?.offsetHeight ?? 0)
      list.style.paddingBottom = px(Math.max(padding, remaining))
    } else list.style.paddingBottom = ''
    // A short document can fit entirely after folding. A switch back
    // without scrolling must recover the position lost to scroll clamping.
    if (switching && lastSwitch?.to === from) stage.scrollTop = lastSwitch.from
    else if (initial || atPageStart || zoom === 'page' || (slides && zoom === undefined))
      stage.scrollTop = anchor.offset - padding
    else if (from > 0) stage.scrollTop = Math.max(0, locate() - y)
    lastSwitch = switching ? { from, to: stage.scrollTop } : undefined
    for (const page of visible) draw(page)
    scroll()
  }
  function go(index: number) {
    if (!Number.isInteger(index) || !pages[index]) return
    stage.scrollTop = pages[index].offset - (slides || zoom === 'page' ? padding : 6)
    current = index
    onPage(index, scale, nextPreset(scale, fits))
  }
  // A taller viewport can clamp scrollTop before ResizeObserver runs.
  // Do not pick a new page using offsets from the previous layout.
  stage.onscroll = () => {
    if (!resized()) scroll()
  }
  layout()
  for (const page of pages) observer.observe(page.element)
  const resize = new ResizeObserver(() => {
    if (resized()) layout()
  })
  resize.observe(stage)
  return {
    ready: draw(pages[initial], true),
    get zoomSetting() {
      return zoom
    },
    go,
    mode(value) {
      if (value === compact) return
      compact = value
      if (compact && zoom === 'page') zoom = 'width'
      cache.clear()
      active = undefined
      version++
      layout(true)
    },
    zoom(value) {
      zoom = value
      layout()
    },
    async search(query, signal) {
      const matches: TextHit[] = []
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
        for (const match of (cache.get(index) ?? '').matchAll(query)) {
          matches.push({ index, start: match.index, end: match.index + match[0].length })
          if (matches.length === maxResults) return matches
        }
      }
      return matches
    },
    async focus(hit) {
      if (hit && !('start' in hit)) return
      active = hit
      for (const p of visible) highlight(p.element, p.index, active)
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
      for (const page of pages) page.canvas = undefined
      cache.clear()
      visible.clear()
    },
  }
}
