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
  const sample = kana ? kana + '0' : 'Wim03'
  c.save()
  try {
    c.letterSpacing = '0px'
    c.font = primary + (kana ? 'monospace, "Noto Sans CJK JP"' : 'monospace')
    const a = c.measureText(sample)
    c.font = primary + (kana ? 'sans-serif, "Noto Serif CJK JP"' : 'serif')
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
