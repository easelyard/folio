import { refreshFonts } from '../fonts/ready.js'
import type { TextItem, PageSize, Pages } from '../api.js'
export type PaintContext = {
  compact: boolean
  canvas: CanvasRenderingContext2D
  items: TextItem[]
  inverse: DOMMatrix
}

// A display canvas can inherit CSS text properties even after reset().
// Set spacing before the first font assignment so Chromium uses it too.
export function prepareText(c: CanvasRenderingContext2D, baseline: CanvasTextBaseline) {
  c.letterSpacing = '0px'
  c.wordSpacing = '0px'
  c.fontKerning = 'auto'
  c.textRendering = 'auto'
  c.fontStretch = 'normal'
  c.fontVariantCaps = 'normal'
  c.textAlign = 'left'
  c.textBaseline = baseline
  c.direction = 'ltr'
}

// One detached, untransformed measurement context per page render.
const measurements = new WeakMap<PaintContext, CanvasRenderingContext2D>()
export function layoutCanvas(page: PaintContext) {
  const prior = measurements.get(page)
  if (prior) return prior
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1
  const c = canvas.getContext('2d')
  if (!c) throw Error('Canvas unavailable')
  prepareText(c, 'alphabetic')
  measurements.set(page, c)
  return c
}

// Record line fragments in logical page space, including nested shape transforms.
export function record(
  page: PaintContext,
  text: string,
  x: number,
  y: number,
  width: number,
  height: number,
) {
  if (!text || width <= 0 || height <= 0) return
  const m = page.inverse.multiply(page.canvas.getTransform())
  const dx = width * m.a,
    dy = width * m.b
  const ex = height * m.c,
    ey = height * m.d
  page.items.push({
    text,
    x: m.a * x + m.c * y + m.e + Math.min(0, dx) + Math.min(0, ex),
    y: m.b * x + m.d * y + m.f + Math.min(0, dy) + Math.min(0, ey),
    width: Math.abs(dx) + Math.abs(ex),
    height: Math.abs(dy) + Math.abs(ey),
  })
}

const pending = new WeakMap<HTMLCanvasElement, Promise<TextItem[]>>()

export function pages(
  pageCount: number,
  size: (index: number) => PageSize,
  paint: (index: number, page: PaintContext) => Promise<void>,
): Pages {
  function pageSize(index: number) {
    if (!Number.isInteger(index) || index < 0 || index >= pageCount)
      throw RangeError('Invalid page index')
    return { ...size(index) }
  }
  async function draw(index: number, target: HTMLCanvasElement, compact: boolean) {
    refreshFonts()
    const { width, height } = pageSize(index)
    const c = target.getContext('2d')
    if (!c || !target.width || !target.height) throw Error('Canvas unavailable')
    c.reset()
    const ratio = Math.min(target.width / width, target.height / height)
    c.save()
    c.translate((target.width - width * ratio) / 2, (target.height - height * ratio) / 2)
    c.scale(ratio, ratio)
    c.beginPath()
    c.rect(0, 0, width, height)
    c.clip()
    const items: TextItem[] = []
    try {
      await paint(index, { compact, canvas: c, items, inverse: c.getTransform().inverse() })
      return items
    } finally {
      c.restore()
    }
  }
  return {
    pageCount,
    pageSize,
    async renderPage(index, target, { compact = false } = {}) {
      const previous = pending.get(target)
      const task = previous
        ? previous.catch(() => {}).then(() => draw(index, target, compact))
        : draw(index, target, compact)
      pending.set(target, task)
      try {
        return await task
      } finally {
        if (pending.get(target) === task) pending.delete(target)
      }
    },
  }
}
