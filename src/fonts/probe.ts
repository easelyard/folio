import { readyFont } from './ready.js'

// Bounds of the selected canvas font, relative to the current baseline.
// Fixed-size probes supply their own logical units per sample pixel.
// Keep the pen advance separate from the glyph's visible extent.
export interface TextBounds {
  readonly advance: number
  readonly fontAscent?: number
  readonly fontDescent?: number
  readonly inkAscent?: number
  readonly inkDescent?: number
  readonly inkLeft?: number
  readonly inkRight?: number
}

export function measureBounds(c: CanvasRenderingContext2D, text: string, unit = 1): TextBounds {
  const m = c.measureText(text)
  const bound = (v: number) => (Number.isFinite(v) ? v * unit : undefined)
  return {
    advance: m.width * unit,
    fontAscent: bound(m.fontBoundingBoxAscent),
    fontDescent: bound(m.fontBoundingBoxDescent),
    inkAscent: bound(m.actualBoundingBoxAscent),
    inkDescent: bound(m.actualBoundingBoxDescent),
    inkLeft: bound(m.actualBoundingBoxLeft),
    inkRight: bound(m.actualBoundingBoxRight),
  }
}

// Supply a CSS prefix ending in a comma, without the fallback stack.
// Equal kana advances alone cannot distinguish two full-em substitutes.
export function fontAvailable(c: CanvasRenderingContext2D, primary: string, kana?: string) {
  if (readyFont(primary, c.canvas) !== primary) return false
  const sample = kana ? kana + '0' : 'Wim03'
  c.save()
  try {
    c.letterSpacing = '0px'
    c.font = readyFont(primary + (kana ? 'monospace, "Noto Sans CJK JP"' : 'monospace'), c.canvas)
    const a = c.measureText(sample)
    c.font = readyFont(primary + (kana ? 'sans-serif, "Noto Serif CJK JP"' : 'serif'), c.canvas)
    const b = c.measureText(sample)
    return (
      a.width > 0 &&
      a.width === b.width &&
      (!kana ||
        (a.actualBoundingBoxLeft === b.actualBoundingBoxLeft &&
          a.actualBoundingBoxRight === b.actualBoundingBoxRight &&
          a.actualBoundingBoxAscent === b.actualBoundingBoxAscent &&
          a.actualBoundingBoxDescent === b.actualBoundingBoxDescent))
    )
  } finally {
    c.restore()
  }
}

// Synthetic emboldening can expand the ink on every side without
// changing the advance. Test several proportional glyphs individually:
// quantized bounds and angled strokes can grow by different amounts.
export function syntheticBold(c: CanvasRenderingContext2D, primary: string) {
  c.save()
  try {
    c.letterSpacing = '0px'
    c.fontKerning = 'none'
    c.textRendering = 'auto'
    if (!fontAvailable(c, primary)) return false
    const sample = ['h', 'i', 'W', '0']
    c.font = primary + 'monospace'
    const regular = sample.map((ch) => c.measureText(ch))
    if (regular.every((m) => m.width === regular[0].width)) return false
    c.font = 'bold ' + primary + 'serif'
    // An upright stroke can already reach the rounded side bearing.
    // Require expansion on every vertical edge and on both sides of
    // all but one glyph. No horizontal edge may move inward.
    let fixed = 0
    return sample.every((ch, i) => {
      const a = regular[i]
      const b = c.measureText(ch)
      return (
        a.width > 0 &&
        a.width === b.width &&
        b.actualBoundingBoxLeft >= a.actualBoundingBoxLeft &&
        b.actualBoundingBoxRight >= a.actualBoundingBoxRight &&
        ((b.actualBoundingBoxLeft > a.actualBoundingBoxLeft &&
          b.actualBoundingBoxRight > a.actualBoundingBoxRight) ||
          ++fixed <= 1) &&
        b.actualBoundingBoxAscent > a.actualBoundingBoxAscent &&
        b.actualBoundingBoxDescent > a.actualBoundingBoxDescent
      )
    })
  } catch {
    return false
  } finally {
    c.restore()
  }
}
