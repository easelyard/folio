import { readyFont } from '../fonts/ready.js'
import { uiSemilight } from '../fonts/family.js'
import {
  calibratedWidth,
  sourceMetrics,
  type Calibration,
  type MeasuredFont,
} from '../fonts/metrics.js'
import { fontAvailable, measureBounds } from '../fonts/probe.js'
export { fontAvailable, measureBounds, type TextBounds } from '../fonts/probe.js'

export interface AdvanceOptions {
  readonly start?: number
  readonly maxWidth?: number
  readonly fullEm?: boolean
  readonly calibration?: Calibration
  readonly scaleInk?: boolean
}

// Start/end are pen positions, not glyph bounds. Ink can retain its
// natural advance even when the layout allocates a different interval.
export interface TextAdvance {
  readonly start: number
  readonly end: number
  readonly advance: number
  readonly inkAdvance: number
  readonly inkScale?: number
}

// Some canvas backends round each glyph advance to a CSS pixel. Probe
// independently of the document font and retain no font or text data.
const quantized = new WeakMap<CanvasRenderingContext2D, boolean>()

export function setTextFont(
  c: CanvasRenderingContext2D,
  font: string,
  tracking: number,
  forceLargeEm = false,
) {
  let rounded = quantized.get(c)
  if (rounded === undefined) {
    c.save()
    c.font = '15.375px sans-serif'
    c.letterSpacing = '0px'
    rounded = ['i', 'W', '0', ' ', 'mw'].every((ch) => Number.isInteger(c.measureText(ch).width))
    c.restore()
    quantized.set(c, rounded)
  }
  // Measure and draw with the same resolved face and tracking. Use an
  // integral nominal em so full-width advances normalize exactly.
  let scale = 1
  if (rounded || forceLargeEm) {
    const size = Number(/([\d.]+)px/.exec(font)?.[1])
    if (size > 0 && size < 512) {
      scale = 512 / size
      font = font.replace(/[\d.]+px/, '512px')
    }
  }
  c.font = readyFont(font, c.canvas)
  c.letterSpacing = tracking * scale + 'px'
  return scale
}

const chineseMarks =
  /^(?:N?SimSun|SimHei|KaiTi|FangSong|DengXian|Microsoft (?:YaHei|JhengHei)|Noto (?:Sans|Serif) (?:CJK )?SC)$/
const verticalMarks = new WeakMap<CanvasRenderingContext2D, Map<string, number>>()

// UAX #50 Tu. Chinese fullwidth exclamation and question marks move
// toward the right edge. FE15/FE16 supply the horizontal bearing only.
// Japanese fonts can encode these forms without a vertical substitution.
export function verticalMarkOffset(c: CanvasRenderingContext2D, text: string, font: MeasuredFont) {
  const form = text === '！' ? '\ufe15' : text === '？' ? '\ufe16' : undefined
  if (!form) return 0
  const { family, alias, embedded } = font.identity
  if (alias || embedded || !family || !chineseMarks.test(family)) return 0
  // Both callers have already applied the resolved paint stack.
  const face = c.font.replace(/[\d.]+px/, '512px')
  let cache = verticalMarks.get(c)
  if (!cache) {
    // A host can replace a FontFace between paints without changing the stack.
    verticalMarks.set(c, (cache = new Map()))
    queueMicrotask(() => verticalMarks.delete(c))
  }
  const key = family + '|' + face + form
  let delta = cache.get(key)
  if (delta === undefined) {
    delta = 0
    c.save()
    try {
      c.font = readyFont(face, c.canvas)
      c.letterSpacing = '0px'
      const center = (ch: string) => {
        const { inkLeft, inkRight, advance } = measureBounds(c, ch)
        if (inkLeft === undefined || inkRight === undefined || inkLeft + inkRight <= 0) return 0
        return Math.round(advance) === 512 ? (inkRight - inkLeft) / (2 * 512) : 0
      }
      const start = center(text)
      let end = center(form)
      // Older Chinese faces may lack FE15 and FE16. Approximate their
      // own vertical substitution at the center of the right half-cell.
      if (family === 'SimHei' || family === 'KaiTi' || family === 'FangSong') {
        const primary = face.split(',', 1)[0] + ', '
        if (fontAvailable(c, primary, text) && !fontAvailable(c, primary, form)) end = 0.75
      }
      if (start > 0 && end > 0.5 && end < 1 && end > start) delta = end - start
    } catch {
      // Preserve the original position if the probe is unavailable.
    } finally {
      c.restore()
    }
    if (cache.size === 128) cache.clear()
    cache.set(key, delta)
  }
  return font.size * font.widthScale * delta
}

// Bitmap strikes round glyph advances independently of the canvas backend.
// At design size each of these faces has full-em Han and half-em digits.
export const bitmapFamily = /^(?:N?SimSun|MS UI Gothic|MS P?(?:Gothic|Mincho))$/
const synthetic = new WeakMap<MeasuredFont['identity'], number>()
const installed = new WeakMap<MeasuredFont['identity'], 'named' | 'weight' | null>()

// A named Semilight face can be hidden even when the UI family exposes
// weight 350. Leave the original stack and weight alone if neither exists.
export function installedFace(c: CanvasRenderingContext2D, { identity }: MeasuredFont) {
  const prior = installed.get(identity)
  if (prior !== undefined) return prior
  const { family, alias, embedded } = identity
  if (!family || alias || embedded) return null
  const ui = uiSemilight(family)
  const names = ui?.names ?? [family]
  const face = fontAvailable(c, '512px "' + names.join('", "') + '", ')
    ? 'named'
    : ui && fontAvailable(c, ui.weight + ' 512px "' + ui.base.join('", "') + '", ')
      ? 'weight'
      : null
  installed.set(identity, face)
  return face
}

// Some backends widen every visible glyph when synthesizing bold. Keep
// the heavier outlines but remove only a verified, uniform advance. Word
// adds its own simulation spacing and PowerPoint rounds its own positions.
function boldExpansion(c: CanvasRenderingContext2D, font: MeasuredFont) {
  const prior = synthetic.get(font.identity)
  if (prior !== undefined) return prior
  c.save()
  try {
    c.letterSpacing = '0px'
    c.font = readyFont(font.face.replace(/[\d.]+px/, '512px'), c.canvas)
    const extra = c.measureText('山').width - 512
    const expansion =
      extra > 0 && c.measureText('0').width === 256 + extra && installedFace(c, font)
        ? extra / 512
        : 0
    synthetic.set(font.identity, expansion)
    return expansion
  } finally {
    c.restore()
  }
}

// The returned precision scale can be reused until the canvas font changes.
export function applyFont(c: CanvasRenderingContext2D, font: MeasuredFont, forceLargeEm = false) {
  const { family, alias, embedded, bold } = font.identity
  // Some hosts set their own kerning while probing shaped and isolated
  // advances. Only override it when the run supplies an explicit mode.
  if (font.kerning !== undefined) c.fontKerning = font.kerning
  const local = !alias && !embedded
  const strikes = local && !!family && bitmapFamily.test(family)
  const extra = strikes && bold ? boldExpansion(c, font) * font.size : 0
  let face = font.face
  if (local && family === 'Yu Gothic UI Semilight' && installedFace(c, font) === 'weight') {
    const ui = uiSemilight(family)!
    face = face.replace(
      /(?:(?:bold|350) )?([\d.]+px) /,
      ui.weight + ' $1 ' + (face.includes(ui.stack) ? '' : ui.stack),
    )
  }
  return setTextFont(c, face, font.spacing - extra, forceLargeEm || strikes || font.forceLargeEm)
}

// Resolve once per active font, outside the glyph loop. A proportional
// face or an explicit substitute must retain its own class advances.
export function fallbackCalibration(
  c: CanvasRenderingContext2D,
  font: MeasuredFont,
  kind: Exclude<Calibration, 'fixed'>,
): Calibration | undefined {
  const { family, alias, embedded } = font.identity
  if (alias || embedded || (family !== 'Meiryo' && family !== 'Meiryo UI')) return
  c.save()
  try {
    const probe = font.face.replace(/[\d.]+px/, '256px')
    const primary = probe.split(',', 1)[0]
    c.letterSpacing = '0px'
    const sample =
      kind === 'digits' ? '0123456789' : 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
    const width = (face: string) => {
      c.font = readyFont(face, c.canvas)
      return c.measureText(sample).width
    }
    if (width(primary + ', monospace') === width(primary + ', sans-serif')) return
    c.font = readyFont(probe, c.canvas)
    if (kind === 'kana')
      return family === 'Meiryo UI' &&
        Array.from('かなカナ').every((ch) => Math.abs(c.measureText(ch).width - 256) < 1 / 64)
        ? kind
        : undefined
    const measured = c.measureText(sample).width
    if (kind === 'digits')
      return measured < sample.length * 256 * sourceMetrics.Meiryo.digit ? kind : undefined
    const noto = primary.replace(/"[^"]+"$/, '"Noto Sans CJK JP"')
    if (measured === width(noto + ', monospace') && measured === width(noto + ', sans-serif'))
      return kind
  } finally {
    c.restore()
  }
}

export function measureAdvance(
  c: CanvasRenderingContext2D,
  text: string,
  font: MeasuredFont,
  options?: AdvanceOptions,
  scale = applyFont(c, font),
): TextAdvance {
  let width = c.measureText(text).width / scale
  // Synthetic bold expands only visible glyphs, while letter spacing
  // applies to every character. Canvas can ignore wordSpacing entirely.
  const extra = font.identity.bold && synthetic.get(font.identity)
  if (extra && text.includes(' ')) width += (text.match(/ /g)?.length ?? 0) * extra * font.size
  const em = font.size + font.spacing
  const natural = (options?.fullEm && Math.abs(width - em) < 1 / 64 ? em : width) * font.widthScale
  return layoutAdvance(text, font, natural, options, width)
}

// Reuse a premeasured layout width, e.g. after a host's glyph rounding.
export function layoutAdvance(
  text: string,
  font: MeasuredFont,
  natural: number,
  options?: AdvanceOptions,
  width = font.widthScale ? natural / font.widthScale : 0,
): TextAdvance {
  let advance = options?.calibration
    ? calibratedWidth(font, text, natural, options.calibration)
    : natural
  let inkScale =
    options?.scaleInk && natural > 0 && advance !== natural
      ? (font.widthScale * advance) / natural
      : font.widthScale
  if (options?.maxWidth !== undefined) {
    const limit = Math.max(0, options.maxWidth)
    advance = Math.min(advance, limit)
    if (width * inkScale > limit) inkScale = limit / width
  }
  const start = options?.start ?? 0
  return { start, end: start + advance, advance, inkAdvance: width * inkScale, inkScale }
}

const textGradients = new WeakMap<
  CanvasGradient | CanvasPattern,
  (c: CanvasRenderingContext2D, x: number, y: number, sx: number, sy: number) => CanvasGradient
>()

// The text frame owns the gradient. Keep its resolved stops so fitted
// glyphs never have to resolve document colors a second time.
export function textGradient(
  c: CanvasRenderingContext2D,
  line: readonly [number, number, number, number],
  populate: (brush: CanvasGradient) => void,
) {
  const brush = c.createLinearGradient(...line)
  const stops: [number, string][] = []
  populate({
    addColorStop(pos, color) {
      brush.addColorStop(pos, color)
      stops.push([pos, color])
    },
  })
  const [x, y, x1, y1] = line
  const dx = x1 - x,
    dy = y1 - y
  let last: { u: number; v: number; offset: number; gradient: CanvasGradient } | undefined
  textGradients.set(brush, (c, left, top, sx, sy) => {
    // Canvas samples the brush in glyph coordinates. Project the point
    // (left + sx * X, top + sy * Y) onto the original axis. Scaling the
    // endpoints alone would turn diagonal gradients under horizontal fit.
    const u = dx * sx,
      v = dy * sy,
      offset = (x - left) * dx + (y - top) * dy
    if (last && u === last.u && v === last.v && offset === last.offset) return last.gradient
    const n = u * u + v * v
    const start = offset / n,
      end = (offset + dx * dx + dy * dy) / n
    if (!Number.isFinite(start + end)) return brush
    const gradient = c.createLinearGradient(start * u, start * v, end * u, end * v)
    for (const [pos, color] of stops) gradient.addColorStop(pos, color)
    last = { u, v, offset, gradient }
    return gradient
  })
  return brush
}

function scaleGlyph(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  sx: number,
  sy: number,
  outline = false,
) {
  c.scale(sx, sy)
  function fit(key: 'fillStyle' | 'strokeStyle') {
    const source = c[key]
    const adjust = typeof source !== 'string' && textGradients.get(source)
    if (adjust) c[key] = adjust(c, x, y, sx, sy)
  }
  fit('fillStyle')
  if (outline) fit('strokeStyle')
}

export function paintAdvance(
  c: CanvasRenderingContext2D,
  text: string,
  font: MeasuredFont,
  x: number,
  baseline: number,
  advance?: TextAdvance,
  scale = applyFont(c, font),
  outline = false,
) {
  const left = x + (advance?.start ?? 0)
  const stretch = advance?.inkScale ?? font.widthScale
  if (stretch === 0) return
  // A weight-selected Semilight has no CSS slot left for a synthetic
  // bold. Thicken its own outline so the UI Bold face's wider kana
  // cannot move the pen or change the shape of the selected glyphs.
  const { family, bold } = font.identity
  const simulate =
    bold && family === 'Yu Gothic UI Semilight' && installedFace(c, font) === 'weight'
  if (stretch === 1 && !simulate && !outline) return paintText(c, text, left, baseline, scale)
  // With no rescaling, keep both brushes in the text frame. Moving
  // the origin to the pen would restart gradients at every token.
  if (outline && stretch === 1 && scale === 1) {
    c.fillText(text, left, baseline)
    c.strokeText(text, left, baseline)
    return
  }
  c.save()
  c.translate(left, baseline)
  scaleGlyph(c, left, baseline, stretch / scale, 1 / scale, outline)
  c.fillText(text, 0, 0)
  if (outline) {
    // Undo the precision scale for the pen as well as the glyph.
    c.lineWidth *= scale
    if (scale !== 1) c.setLineDash(c.getLineDash().map((d) => d * scale))
    c.strokeText(text, 0, 0)
  } else if (simulate) {
    c.strokeStyle = c.fillStyle
    c.lineJoin = 'round'
    c.lineWidth = (font.size * scale) / 32
    c.strokeText(text, 0, 0)
  }
  c.restore()
}

export function paintText(
  c: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  scale: number,
  limit?: number,
) {
  if (scale === 1) {
    c.fillText(text, x, y, limit)
    return
  }
  c.save()
  scaleGlyph(c, 0, 0, 1 / scale, 1 / scale)
  c.fillText(text, x * scale, y * scale, limit === undefined ? undefined : limit * scale)
  c.restore()
}
