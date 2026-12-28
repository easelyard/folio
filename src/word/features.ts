import { applyFont, paintAdvance } from '../render/advances.js'
import { prepareText } from '../render/pages.js'
import type { CaseSpan } from './model.js'
import type { Font } from './styles.js'

export const latin = /^[\x20-\x7e\p{Script=Latin}]+$/u

// Canvas only inherits OpenType settings from a connected element when
// selecting a font. Keep the CSS private and fixed for each combination
// of ligature, alternate and number settings. Remove it before yielding control.
export class FeatureHost {
  private host?: HTMLElement
  private root?: ShadowRoot
  private blocked = false
  private letterFont?: Font
  private readonly verified = new Set<string>()
  private remaining = 4_194_304
  private readonly contexts = new Map<string, CanvasRenderingContext2D | undefined>()

  isolatedRoot() {
    if (this.blocked) return
    try {
      if (!this.root) {
        if (
          !document.body?.isConnected ||
          typeof CSS === 'undefined' ||
          !CSS.supports?.('font-feature-settings', '"calt" 0')
        ) {
          this.blocked = true
          return
        }
        const host = document.createElement('div')
        this.host = host
        host.inert = true
        host.style.cssText =
          'all:initial!important;position:fixed!important;visibility:hidden!important;contain:strict!important;pointer-events:none!important;opacity:0!important;overflow:hidden!important;width:0!important;height:0!important'
        this.root = host.attachShadow({ mode: 'closed' })
        document.body.appendChild(host)
      }

      return this.root
    } catch {
      this.blocked = true
    }
  }

  context(settings: string) {
    if (this.blocked) return
    if (this.contexts.has(settings)) return this.contexts.get(settings)
    try {
      const root = this.isolatedRoot()
      if (!root) return
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 1
      // An inline canvas creates a line box that can load a pending default font.
      canvas.style.display = 'block'
      canvas.style.fontFeatureSettings = settings
      if (!canvas.style.fontFeatureSettings) return
      root.appendChild(canvas)
      const c = canvas.getContext('2d') ?? undefined
      if (c) prepareText(c, 'alphabetic')
      this.contexts.set(settings, c)
      return c
    } catch {
      // A detached document or a host policy may only allow plain canvas.
      this.blocked = true
    }
  }

  close() {
    this.host?.remove()
    this.remaining = 4_194_304
    this.contexts.clear()
    this.letterFont = undefined
    this.verified.clear()
    this.host = undefined
    this.root = undefined
  }

  // The feature canvas is reused across lines. Match the caller's
  // direction before measuring neutral glyphs such as paired brackets.
  private paintContext(settings: string, direction: CanvasDirection) {
    const src = this.context(settings)
    if (src && src.direction !== direction) {
      src.direction = direction
      this.letterFont = undefined
    }
    return src
  }

  // Each fitted Latin span changes only the horizontal scale. Select
  // the face once and keep each glyph at the origin assigned by layout.
  paintLetters(
    c: CanvasRenderingContext2D,
    text: string,
    font: Font,
    spans: readonly CaseSpan[],
    x: number,
    y: number,
  ) {
    const scale = applyFont(c, font)
    const src = font.features && this.paintContext(font.features, c.direction)
    if (src) {
      applyFont(src, font)
      // Check each glyph once for the current font. An isolated digit
      // can still change shape under the document's number settings.
      if (this.letterFont !== font) {
        this.letterFont = font
        this.verified.clear()
      }
    }
    for (const span of spans) {
      // A fitted span can contain a whole standard ligature.
      const ch = text.slice(span.start, span.end)
      const left = x + span.x
      if (src && !this.verified.has(ch) && latin.test(ch)) {
        if (!sameInk(c.measureText(ch), src.measureText(ch))) {
          this.paint(c, ch, span.font, left, y)
          continue
        }
        this.verified.add(ch)
      }
      paintAdvance(c, ch, span.font, left, y, undefined, scale)
    }
  }

  paint(c: CanvasRenderingContext2D, text: string, font: Font, x: number, y: number) {
    const scale = applyFont(c, font)
    const src = font.features && latin.test(text) && this.paintContext(font.features, c.direction)
    if (src) {
      const factor = applyFont(src, font)
      const desired = src.measureText(text)
      if (!sameInk(c.measureText(text), desired)) {
        // Prefer native text whenever one of the two Canvas settings
        // reproduces both advance and ink bounds for the whole run.
        c.save()
        try {
          c.textRendering = c.textRendering === 'optimizeSpeed' ? 'auto' : 'optimizeSpeed'
          if (sameInk(c.measureText(text), desired))
            return paintAdvance(c, text, font, x, y, undefined, scale)
        } finally {
          c.restore()
        }
        if (this.paintTile(c, src, text, font, x, y, desired, factor)) return
      }
    }
    paintAdvance(c, text, font, x, y, undefined, scale)
  }

  // Rasterize a differing run in device pixels. Preserve the fractional
  // origin and any rotation, then composite at 1:1 under the caller's clip.
  private paintTile(
    c: CanvasRenderingContext2D,
    src: CanvasRenderingContext2D,
    text: string,
    font: Font,
    x: number,
    y: number,
    m: TextMetrics,
    scale: number,
  ) {
    const t = c.getTransform()
    const left = x - (m.actualBoundingBoxLeft * font.widthScale) / scale
    const right = x + (m.actualBoundingBoxRight * font.widthScale) / scale
    const top = y - m.actualBoundingBoxAscent / scale
    const bottom = y + m.actualBoundingBoxDescent / scale
    function extent(a: number, b: number, d: number, limit: number) {
      const start = Math.max(
        0,
        Math.floor(d + Math.min(a * left, a * right) + Math.min(b * top, b * bottom)) - 2,
      )
      const end = Math.min(
        limit,
        Math.ceil(d + Math.max(a * left, a * right) + Math.max(b * top, b * bottom)) + 2,
      )
      return [start, end - start]
    }
    const [x0, w] = extent(t.a, t.c, t.e, c.canvas.width)
    const [y0, h] = extent(t.b, t.d, t.f, c.canvas.height)
    if (!(w > 0 && h > 0 && w <= 4096 && h <= 4096 && w * h <= 1048576)) return false
    const canvas = src.canvas
    if (w > canvas.width || h > canvas.height) {
      // Bound the total retained backing stores across all variants.
      const extra = w * h - canvas.width * canvas.height
      if (extra > this.remaining) return false
      this.remaining -= extra
      // Shrink first when switching aspect ratios so the intermediate
      // dimensions never allocate more pixels than either final size.
      if (h < canvas.height) canvas.height = h
      canvas.width = w
      if (h > canvas.height) canvas.height = h
      prepareText(src, 'alphabetic')
      src.direction = c.direction
    } else src.clearRect(0, 0, w, h)
    src.fillStyle = c.fillStyle
    src.setTransform(t.a, t.b, t.c, t.d, t.e - x0, t.f - y0)
    paintAdvance(src, text, font, x, y)
    src.resetTransform()
    c.save()
    try {
      c.resetTransform()
      c.drawImage(canvas, 0, 0, w, h, x0, y0, w, h)
    } finally {
      c.restore()
    }
    return true
  }
}

function sameInk(a: TextMetrics, b: TextMetrics) {
  return (
    a.width === b.width &&
    a.actualBoundingBoxLeft === b.actualBoundingBoxLeft &&
    a.actualBoundingBoxRight === b.actualBoundingBoxRight &&
    a.actualBoundingBoxAscent === b.actualBoundingBoxAscent &&
    a.actualBoundingBoxDescent === b.actualBoundingBoxDescent
  )
}
