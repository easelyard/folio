// SpreadsheetML §18.8.3. Excel applies the tint to lightness in the
// integer 0..240 HLS space, preserving hue and saturation.
export function tint(hex: string, amount: number) {
  if (!amount) return hex
  const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
  const hi = Math.max(...rgb),
    lo = Math.min(...rgb),
    span = hi - lo
  const l = Math.round(((hi + lo) * 120) / 255)
  const s = span ? Math.round((240 * span) / Math.min(hi + lo, 510 - hi - lo)) : 0
  const [r, g, b] = rgb.map((v) => (span ? Math.round(((hi - v) * 40) / span) : 0))
  const hue = hi === rgb[0] ? b - g : hi === rgb[1] ? 80 + r - b : 160 + g - r
  const next = Math.floor(amount < 0 ? l * (1 + amount) : l + (240 - l) * amount)
  const chroma = Math.round((Math.min(next, 240 - next) * s) / 240)
  // The three channels follow the same ramp, separated by a third turn.
  return (
    '#' +
    [80, 0, -80]
      .map((offset) => {
        const h = (hue + offset + 240) % 240
        const ramp = Math.min(40, Math.max(0, Math.min(h, 160 - h)))
        const channel = next - chroma + Math.round((2 * chroma * ramp) / 40)
        return Math.round((channel * 255) / 240)
          .toString(16)
          .padStart(2, '0')
      })
      .join('')
  )
}
