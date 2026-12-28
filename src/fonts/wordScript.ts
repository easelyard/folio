import type { ScriptMetrics } from './family.js'
import { deviceMetrics } from './device.js'
import { textCell, type FontIdentity, type LineFont } from './metrics.js'

// OS/2 ySuperscriptYSize and ySubscriptYSize coincide in these local
// faces. A supplied face can specify different sizes for each script.
function design(rise: number, drop: number, size = 1331, em = 2048): ScriptMetrics {
  return { superSize: size / em, superOffset: rise / em, subSize: size / em, subOffset: drop / em }
}

const aptos = design(717, 154, 1229)
const times = design(928, 293)
const calibri = design(976, 286)
const century = design(527, 135)
const arial = design(977, 283)
const local = new Map<string, ScriptMetrics>([
  ['aptos', aptos],
  ['yu mincho', aptos],
  ['times new roman', times],
  ['meiryo', times],
  ['verdana', times],
  ['tahoma', times],
  ['pristina', times],
  ['calibri', calibri],
  ['corbel', calibri],
  ['century', century],
  ['century schoolbook', century],
  ['arial', arial],
  ['segoe ui emoji', arial],
  ['segoe ui symbol', arial],
  ['nirmala text', arial],
  ['cambria', design(503, 156)],
  ['arial narrow', design(523, 147)],
  ['consolas', design(977, 287)],
  ['garamond', design(469, 189)],
  ['book antiqua', design(496, 184)],
  ['bell mt', design(715, 155, 1230)],
  ['dubai', design(350, 75, 600, 1000)],
  ['lucida handwriting', design(790, 790, 1065)],
])

type ScriptCell = Pick<LineFont, 'ascent' | 'leading'> & {
  eastAsianCell?: boolean
  descent?: number
}

// Word measures the two cells separately on the 600 dpi print grid.
// Only the original ascent includes external leading. East Asian padding
// is computed at the device size, before conversion back to half points.
function extent(
  face: FontIdentity,
  cell: ScriptCell | undefined,
  halfPoints: number,
  sub: boolean,
  base: boolean,
) {
  const em = Math.round((halfPoints * 600) / 144)
  const source = textCell(face)
  const device = face.embedded?.windows ? undefined : deviceMetrics(face, em)
  const ascent = cell?.ascent ?? 1
  const descent = cell?.ascent === undefined ? 0.25 : cell.leading - cell.ascent
  const pad = cell?.eastAsianCell && cell.descent !== undefined ? descent - cell.descent : 0
  let pixels: number
  if (sub) {
    pixels = device?.descent ?? Math.round(em * (descent - pad))
    if (pad) {
      const height = (device?.ascent ?? Math.round(em * (ascent - pad))) + pixels
      pixels += Math.round(0.15 * height)
    }
  } else if (device && source && !pad) {
    pixels = device.ascent + (base && ascent > source.ascent ? device.externalLeading : 0)
  } else {
    pixels = Math.round(em * (base ? ascent : (source?.ascent ?? ascent - pad)))
  }
  return Math.round((pixels * 144) / 600)
}

// Word uses the same half-point geometry for ordinary scripts and note
// marks. An unusable rise (including zero in Yu Gothic and the oversized
// MS Mincho offset) selects the 60% fallback for both scripts.
export function wordScript(face: FontIdentity, base: number, subscript: boolean) {
  const { name, family, embedded } = face
  const key = (family ?? name.trim()).toLowerCase()
  const metrics = embedded ? embedded.script : local.get(key)
  const em = base * 1.5
  const rise = metrics ? Math.round(em * metrics.superOffset) : 0
  const valid = metrics && rise > 0 && rise >= Math.floor(em / 4) && rise <= em * 0.75
  const scale = valid ? (subscript ? metrics.subSize : metrics.superSize) : 0.6
  const size = Math.max(1, Math.round(em * scale))
  const offset = subscript
    ? Math.round(em * (valid ? metrics.subOffset : 0.2))
    : valid
      ? rise
      : em - size

  // Only the shift depends on the cell. Browser-only faces supply these
  // bounds lazily once Word selects the run's Latin or East Asian slot.
  function shift(cell?: ScriptCell) {
    const space =
      extent(face, cell, em, subscript, true) - extent(face, cell, size, subscript, false)
    return (Math.max(0, Math.min(offset, space)) * (subscript ? -2 : 2)) / 3
  }
  return { size: (size * 2) / 3, shift }
}
