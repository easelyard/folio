import type { FontMetricWarning, OpenOptions } from '../api.js'
import { fontAvailable, measureBounds } from './probe.js'
import { invokeWarning } from '../warnings.js'
import { japaneseFamily, localCjkFallback, type LineMetrics } from './family.js'
import { metricFace, textCell, type FontIdentity, type MeasuredFont } from './metrics.js'

type Fonts = ReadonlyMap<string, string>
type BrowserCell = LineMetrics & { externalLeading: number }
const cells = new WeakMap<Fonts, DocumentCells>()
// A larger power of two keeps common design units exact and reduces
// rounding of fractional line gaps below the browser's font size limit.
const em = 4096
const limit = 512

// 1lh measures the normal line including external leading. The three empty
// inline blocks expose the parent font's bounds without measuring glyph ink.
// Local offsets ignore transforms and their differences ignore generated content.
function normalCell(font: string) {
  let box: HTMLSpanElement | undefined
  try {
    if (typeof document === 'undefined' || !document.body) return
    box = document.createElement('span')
    box.style.cssText =
      'all:initial!important;position:fixed!important;display:block!important;visibility:hidden!important;' +
      'pointer-events:none!important;contain:layout style paint!important;overflow:hidden!important;' +
      'width:0!important;white-space:pre!important;height:1lh!important'
    box.style.setProperty('font', font, 'important')
    if (!box.style.fontSize) return
    const zoom = document.body.currentCSSZoom
    if (zoom > 0 && zoom !== 1) box.style.setProperty('zoom', String(1 / zoom), 'important')
    // Older engines need a line of text to supply the normal line height.
    if (box.style.height !== '1lh') box.textContent = '\u200b'
    const mark = (align: string) => {
      const span = document.createElement('span')
      span.style.cssText =
        'all:initial!important;display:inline-block!important;height:0!important;width:0!important;overflow:hidden!important'
      span.style.setProperty('vertical-align', align, 'important')
      return span
    }
    const top = mark('text-top')
    const baseline = mark('baseline')
    const bottom = mark('text-bottom')
    box.append(top, baseline, bottom)
    document.body.appendChild(box)
    const height = box.offsetHeight / em
    const leading = (bottom.offsetTop - top.offsetTop) / em
    const ascent = (baseline.offsetTop - top.offsetTop) / em
    if (
      height >= 0.5 &&
      height <= 3 &&
      leading >= 0.5 &&
      leading <= 3 &&
      ascent > 0 &&
      ascent <= leading
    )
      return { ascent, leading, externalLeading: Math.max(0, height - leading) }
  } catch {
    // The host may only provide a canvas.
  } finally {
    box?.remove()
  }
}

function measure(c: CanvasRenderingContext2D | null | undefined, font: string) {
  const normal = normalCell(font)
  if (!c) return normal
  try {
    c.font = font
    const { fontAscent: ascent, fontDescent: descent } = measureBounds(c, 'Hg', 1 / em)
    if (ascent !== undefined && descent !== undefined && ascent > 0 && descent >= 0) {
      const leading = ascent + descent
      if (leading >= 0.5 && leading <= 3) {
        const height = normal ? normal.leading + normal.externalLeading : leading
        return { ascent, leading, externalLeading: Math.max(0, height - leading) }
      }
    }
  } catch {
    // Keep the CSS line box if detailed canvas metrics are disabled.
  }
  return normal
}

function primaryFont(name: string, bold = false, italic = false) {
  const faces = japaneseFamily(name) ?? [name]
  return (italic ? 'italic ' : '') + (bold ? 'bold ' : '') + em + 'px "' + faces.join('", "') + '"'
}

// CJK fallback glyphs often have identical advances. Require two glyphs
// whose ink is independent of the fallback, and check that the fallback
// stacks actually produce different glyphs without the selected face.
function coversCjk(c: CanvasRenderingContext2D, primary: string) {
  const style = primary.slice(0, primary.indexOf('"'))
  function same(prefix: string, glyph: string) {
    c.font =
      prefix + '"MS Gothic", "Microsoft YaHei", "Malgun Gothic", "Noto Sans CJK JP", sans-serif'
    const a = measureBounds(c, glyph)
    c.font = prefix + '"MS Mincho", "SimSun", "Batang", "Noto Serif CJK JP", serif'
    const b = measureBounds(c, glyph)
    return (
      a.advance === b.advance &&
      a.inkLeft === b.inkLeft &&
      a.inkRight === b.inkRight &&
      a.inkAscent === b.inkAscent &&
      a.inkDescent === b.inkDescent
    )
  }
  // A subset may only include one script. Stop at two independent
  // matches, without depending on the text in the current paragraph.
  let matches = 0,
    fallback = false
  for (const glyph of '中文日本あア한글') {
    if (!same(primary, glyph)) fallback = true
    else if (!same(style, glyph) && ++matches === 2) return true
  }
  // Indistinguishable fallbacks cannot establish coverage either way.
  if (!matches && fallback) return false
}

class DocumentCells {
  private readonly presence = new Map<string, boolean>()
  private readonly coverage = new Map<string, boolean | undefined>()
  private readonly cache = new Map<string, BrowserCell | undefined>()
  private readonly warned = new Set<string>()
  private probe?: CanvasRenderingContext2D | null
  listener?: OpenOptions['onWarning']

  // Word's alternate-name choice depends only on the width probe.
  // Missing fontBoundingBox metrics are not evidence of a missing face.
  available(name: string) {
    if (!name || name.length > 256 || /["\\\p{Cc}]/u.test(name)) return
    return this.present(primaryFont(name))
  }

  private present(font: string) {
    if (typeof document === 'undefined') return
    const key = font.toLowerCase()
    const prior = this.presence.get(key)
    if (prior !== undefined) return prior
    if (this.presence.size >= limit) return
    try {
      if (this.probe === undefined) this.probe = document.createElement('canvas').getContext('2d')
      if (!this.probe) return
      const present = fontAvailable(this.probe, font + ', ')
      this.presence.set(key, present)
      return present
    } catch {
      this.probe = null
    }
  }

  private read(font: string) {
    const key = font.toLowerCase()
    if (this.cache.has(key)) return this.cache.get(key)
    if (this.cache.size >= limit) return
    const cell = measure(this.probe, font)
    this.cache.set(key, cell)
    return cell
  }

  // Only Word asks about coverage, after the run has used a local cell.
  coversCjk({ alias, name, bold, italic }: FontIdentity) {
    const requested = primaryFont(alias ?? name.trim(), bold, italic)
    // Include the authored face and its local alternatives only if the
    // requested face was unavailable. Never probe the generic paint stack.
    const primary = this.presence.get(requested.toLowerCase())
      ? requested + ', '
      : primaryFont(name.trim(), bold, italic) + ', ' + localCjkFallback(name)
    const key = primary.toLowerCase()
    if (this.coverage.has(key)) return this.coverage.get(key)
    if (!this.probe || this.coverage.size >= limit) return
    let covered
    try {
      covered = coversCjk(this.probe, primary)
    } catch {
      // Leave the result unknown when the browser cannot measure glyphs.
    }
    this.coverage.set(key, covered)
    return covered
  }

  warn(
    family: string,
    reason: FontMetricWarning['reason'],
    provenance: FontMetricWarning['provenance'],
  ) {
    if (!this.listener || this.warned.size >= limit) return
    const key = reason + ':' + family.toLowerCase()
    if (this.warned.has(key)) return
    this.warned.add(key)
    invokeWarning(this.listener, { code: 'font-metrics-fallback', family, reason, provenance })
  }

  fallback(
    { alias, name, bold, italic }: FontIdentity,
    stack?: string,
    authored: string | null = name,
  ) {
    const family = name.trim()
    if (!family || family.length > 256 || /["\\\p{Cc}]/u.test(family)) return
    const requested = primaryFont(alias ?? family, bold, italic)
    const present = this.present(requested)
    // A missing family can still be measured through the host's actual
    // paint stack, with the size normalized before caching.
    const font = present ? requested : stack?.replace(/[\d.]+px/, em + 'px')
    const cell = font ? this.read(font) : undefined
    const reason =
      present === false ? 'font-unavailable' : cell ? 'missing-profile' : 'metrics-unavailable'
    if (authored !== null) this.warn(authored.trim(), reason, cell ? 'browser' : 'estimate')
    return cell
  }
}

export function documentCells(fonts: Fonts) {
  let state = cells.get(fonts)
  if (!state) cells.set(fonts, (state = new DocumentCells()))
  return state
}

export function clearCells(fonts: Fonts) {
  cells.delete(fonts)
}

// Some faces supply glyph advances without setting the line's baseline.
// Probe those faces only for diagnostics, using the same document cache.
export function fontWarnings(fonts: Fonts | undefined, profile = textCell) {
  const state = fonts && cells.get(fonts)
  if (!state?.listener) return
  let previous: FontIdentity | undefined
  return ({ identity, face }: MeasuredFont) => {
    if (identity === previous) return
    previous = identity
    if (!profile(metricFace(identity))) state.fallback(identity, face)
  }
}

export function fallbackCell(
  fonts: Fonts | undefined,
  identity: FontIdentity,
  stack?: string,
  // Pass null to measure a layout candidate without reporting it as used.
  authored?: string | null,
) {
  return fonts && documentCells(fonts).fallback(identity, stack, authored)
}
