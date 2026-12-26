import {
  calibratedWidth,
  sourceMetrics,
  type Calibration,
  type MeasuredFont,
} from '../fonts/metrics.js'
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
  c.font = font
  c.letterSpacing = tracking * scale + 'px'
  return scale
}

// The returned precision scale can be reused until the canvas font changes.
export function applyFont(c: CanvasRenderingContext2D, font: MeasuredFont, forceLargeEm = false) {
  const { family, alias, embedded } = font.identity
  // Some hosts set their own kerning while probing shaped and isolated
  // advances. Only override it when the run supplies an explicit mode.
  if (font.kerning !== undefined) c.fontKerning = font.kerning
  // Bitmap strikes can round MS PGothic even on fractional backends.
  return setTextFont(
    c,
    font.face,
    font.spacing,
    forceLargeEm || (!alias && !embedded && family === 'MS PGothic'),
  )
}

// Resolve once per active font, outside the glyph loop. A proportional
// face or an explicit substitute must retain its own class advances.
export function fallbackCalibration(
  c: CanvasRenderingContext2D,
  font: MeasuredFont,
  kind: Exclude<Calibration, 'fixed'>,
  scale?: number,
): Calibration | undefined {
  const { family, alias, embedded } = font.identity
  const pgothic = family === 'MS PGothic' && kind === 'kana'
  if (alias || embedded || (!pgothic && family !== 'Meiryo' && family !== 'Meiryo UI')) return
  c.save()
  try {
    if (pgothic) {
      scale ??= applyFont(c, font)
      const width = c.measureText('かなカナ').width / scale / 4
      return Math.abs(width - (font.size + font.spacing)) < 1 / 64 ? kind : undefined
    }
    const probe = font.face.replace(/[\d.]+px/, '256px')
    const primary = probe.split(',', 1)[0]
    c.letterSpacing = '0px'
    const sample =
      kind === 'digits' ? '0123456789' : 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
    const width = (face: string) => {
      c.font = face
      return c.measureText(sample).width
    }
    if (width(primary + ', monospace') === width(primary + ', sans-serif')) return
    c.font = probe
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
  const width = c.measureText(text).width / scale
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

export function paintAdvance(
  c: CanvasRenderingContext2D,
  text: string,
  font: MeasuredFont,
  x: number,
  baseline: number,
  advance?: TextAdvance,
  scale = applyFont(c, font),
) {
  const left = x + (advance?.start ?? 0)
  const stretch = advance?.inkScale ?? font.widthScale
  if (stretch === 0) return
  if (stretch === 1) return paintText(c, text, left, baseline, scale)
  c.save()
  c.translate(left, 0)
  c.scale(stretch, 1)
  paintText(c, text, 0, baseline, scale)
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
  c.scale(1 / scale, 1 / scale)
  c.fillText(text, x * scale, y * scale, limit === undefined ? undefined : limit * scale)
  c.restore()
}
