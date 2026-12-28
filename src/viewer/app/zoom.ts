import { maxZoom, minZoom } from '../protocol.js'

export type Fit = 'width' | 'page'
export type Zoom = number | Fit
export type Preset = 'actual' | Fit

// Keep automatic fits responsive. Do not offer a sheet overview so small
// that it would fall outside the reader's manual zoom range.
export function fitScales(width: number, height?: number, minimum = minZoom) {
  const available = (value: number) => (value >= minimum && value <= maxZoom ? value : undefined)
  return {
    width: available(width),
    page: height === undefined ? undefined : available(Math.min(width, height)),
  }
}

// Each click should change the displayed percentage, including when a
// landscape page fits both dimensions at the same scale.
export function nextPreset(scale: number, fits: ReturnType<typeof fitScales>): Preset | undefined {
  const percent = Math.round(scale * 100)
  const width = Math.round((fits.width ?? 0) * 100)
  const page = Math.round((fits.page ?? 0) * 100)
  if (percent === 100 && width && width !== 100) return 'width'
  if ((percent === 100 || percent === width) && page && page !== 100 && page !== width)
    return 'page'
  if (percent !== 100) return 'actual'
}
