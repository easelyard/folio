export interface ScaleStop {
  type: string | undefined
  value: number
}

export function threshold({ type, value }: ScaleStop, data: number[]) {
  const first = data[0],
    last = data[data.length - 1]
  const percent = Math.max(0, Math.min(1, value / 100))
  switch (type) {
    case 'min':
      return first
    case 'max':
      return last
    case 'num':
      return value
    case 'percent':
      return first + percent * (last - first)
    case 'percentile': {
      const index = percent * (data.length - 1)
      const low = data[Math.floor(index)]
      return low + (index % 1) * (data[Math.ceil(index)] - low)
    }
    default:
      return NaN
  }
}

function blend(a: string, b: string, t: number) {
  const amount = Math.min(1, Math.max(0, t))
  const rgb = [1, 3, 5].map((i) => {
    const x = parseInt(a.slice(i, i + 2), 16),
      y = parseInt(b.slice(i, i + 2), 16)
    return Math.round(x + (y - x) * amount)
      .toString(16)
      .padStart(2, '0')
  })
  return '#' + rgb.join('')
}

// Both SpreadsheetML and BIFF map two or three numeric thresholds
// to equally spaced color stops. The file readers own validation.
export function colorScale(
  sorted: number[],
  controls: ScaleStop[],
  colors: (string | undefined)[],
  clamp = true,
) {
  if (!sorted.length || ![2, 3].includes(colors.length) || controls.length !== colors.length) return
  const stops = controls.map((control) => threshold(control, sorted))
  if (!stops.every(Number.isFinite)) return
  return (value: number) => {
    if (!clamp && (value < stops[0] || value > stops[stops.length - 1])) return
    const i = colors.length === 3 && value > stops[1] ? 1 : 0
    const a = colors[i],
      b = colors[i + 1]
    if (a && b) return blend(a, b, (value - stops[i]) / (stops[i + 1] - stops[i] || 1))
  }
}
