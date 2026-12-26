import type { FontMetricWarning, OpenOptions } from '../api.js'
import { fontAvailable, measureBounds } from './probe.js'
import { invokeWarning } from '../warnings.js'
import { japaneseFamily, type LineMetrics } from './family.js'
import type { FontIdentity } from './metrics.js'

type Fonts = ReadonlyMap<string, string>
type BrowserCell = LineMetrics & { externalLeading: number }
const cells = new WeakMap<Fonts, DocumentCells>()
const em = 2048
const limit = 512

// CSS normal includes external leading. The inline span supplies the
// font box and a zero-height inline block marks its baseline when the
// canvas only exposes advances. Offsets ignore ancestor transforms.
function normalCell(font: string) {
  if (typeof document === 'undefined' || !document.body) return
  const box = document.createElement('span')
  try {
    box.style.cssText =
      'all:initial;position:fixed;display:block;visibility:hidden;pointer-events:none;contain:layout style paint;width:0;white-space:pre;overflow:hidden'
    box.style.font = font
    if (!box.style.fontSize) return
    const span = box.appendChild(document.createElement('span'))
    span.style.cssText = 'all:inherit;position:static;display:inline;contain:none'
    span.textContent = '\u200b'
    const mark = box.appendChild(document.createElement('span'))
    mark.style.cssText = 'all:initial;display:inline-block;height:0;width:0;visibility:hidden'
    document.body.appendChild(box)
    const height = box.offsetHeight / em
    const leading = span.offsetHeight / em
    const ascent = (mark.offsetTop - span.offsetTop) / em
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
    box.remove()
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

class DocumentCells {
  private readonly presence = new Map<string, boolean>()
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

  fallback({ alias, name, bold, italic }: FontIdentity, stack?: string, authored = name) {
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
    this.warn(authored.trim(), reason, cell ? 'browser' : 'estimate')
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

export function fallbackCell(
  fonts: Fonts | undefined,
  identity: FontIdentity,
  stack?: string,
  authored?: string,
) {
  return fonts && documentCells(fonts).fallback(identity, stack, authored)
}
