import { windowsCell, type DesignCell, type FontIdentity } from './metrics.js'
import deviceData from './data/deviceData.json' with { type: 'json' }

const { deltas, digits, profiles } = deviceData
const styles = new Map<string, number[]>(
  deviceData.styles as unknown as readonly [string, number[]][],
)

// Decode each distinct device profile once, only when requested. Deltas
// advance a packed cell with 16 bits of ascent and 8 each of descent and
// external leading. The first delta supplies the entire 8 ppem cell.
const cache: Uint32Array[] = []
function unpack(profile: string) {
  const cells = new Uint32Array(256 - 8)
  let value = 0
  let extra = cells.length / 2
  for (let i = 0; i < cells.length; i++) {
    const pair = digits.indexOf(profile[i >> 1])
    const code = i & 1 ? pair & 7 : pair >> 3
    let index = code
    if (code === 7) {
      index = digits.indexOf(profile[extra++])
      if (!index) index = digits.length + digits.indexOf(profile[extra++])
    }
    value += deltas[index]
    cells[i] = value
  }
  return cells
}

// The caller supplies the selected face and an integral grid em. Private
// faces use their own Windows bounds and exact VDMX entries only.
// Worksheets can supply a measured design for a missing Office face.
export function deviceMetrics(
  identity: FontIdentity,
  em: number,
  sheet?: readonly number[],
  fallback?: DesignCell,
) {
  if (!Number.isInteger(em) || em < 8 || em > 255) return
  const { family, name, bold, italic, alias, embedded } = identity
  if (alias && !embedded) return
  // Liberation Serif shares a design cell with Times New Roman, but its
  // device values were not measured. Require the selected name here.
  const face = family && family !== 'Times New Roman' ? family : name.trim()
  const variants = embedded ? undefined : (sheet ?? styles.get(face.toLowerCase()))
  if (!variants) {
    const cell = windowsCell(identity) ?? fallback
    if (!cell?.unitsPerEm) return
    // GDI rounds the scale to 16.16 before rounding design distances.
    // For power-of-two em sizes this is already exact.
    const units = cell.unitsPerEm
    const scale = Math.round((em * 65536) / units) / 65536
    const pixels = (ratio: number) => Math.round(Math.round(ratio * units) * scale)
    const exact = embedded?.vdmx?.get(em)
    return {
      ascent: exact?.[0] ?? pixels(cell.ascent),
      descent: exact?.[1] ?? pixels(cell.leading - cell.ascent),
      externalLeading: pixels(cell.externalLeading ?? 0),
    }
  }
  const id = variants[Number(bold) * 2 + Number(italic)]
  const cells = (cache[id] ??= unpack(profiles[id]))
  const cell = cells[em - 8]
  return { ascent: cell >>> 16, descent: (cell >>> 8) & 255, externalLeading: cell & 255 }
}
