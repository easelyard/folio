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
