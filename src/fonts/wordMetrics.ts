import type { DesignCell, FontIdentity } from './metrics.js'

// Word retains the line pitch of older releases of these Windows faces.
// Design units per 2048 em, in regular, italic, bold, bold italic order.
type Variant = [ascent: number, descent: number, pitch: number]

// A simulated style uses the bare cell, even when the installed face's
// horizontal header still includes the regular style's external leading.
function single(ascent: number, descent: number, pitch: number, italic = false): Variant[] {
  const regular: Variant = [ascent, descent, pitch]
  const simulated: Variant = [ascent, descent, ascent + descent]
  return [regular, italic ? regular : simulated, simulated, simulated]
}

const variants = new Map<string, Variant[]>([
  [
    'century gothic',
    [
      [1989, 451, 2511],
      [1989, 451, 2511],
      [2032, 451, 2511],
      [2060, 451, 2511],
    ],
  ],
  [
    'bookman old style',
    [
      [1831, 473, 2404],
      [1791, 475, 2404],
      [1927, 473, 2404],
      [1929, 473, 2404],
    ],
  ],
  [
    'book antiqua',
    [
      [1967, 578, 2545],
      [1889, 573, 2469],
      [1891, 543, 2469],
      [1888, 575, 2469],
    ],
  ],
  [
    'century schoolbook',
    [
      [2019, 442, 2462],
      [1985, 441, 2462],
      [1978, 441, 2462],
      [2018, 443, 2462],
    ],
  ],
  ['haettenschweiler', single(1884, 246, 2185)],
  ['monotype corsiva', single(1618, 620, 2298, true)],
  ['lucida handwriting', single(1964, 666, 2825)],
  ['lucida calligraphy', single(1900, 666, 2788)],
])

export function wordPitch(
  { name, alias, embedded, bold, italic }: FontIdentity,
  authored: string,
  cell: DesignCell,
) {
  if (name !== authored || (alias && !embedded) || cell.windows || cell.eastAsianUnits) return
  const styles = variants.get(name.trim().toLowerCase())
  if (!styles) return
  const [ascent, descent, pitch] = styles[Number(bold) * 2 + Number(italic)]
  if (cell.ascent !== ascent / 2048 || cell.leading !== (ascent + descent) / 2048) return
  // Only discard a supplied gap for a simulated style that inherited
  // the regular face's historical pitch. Other headers stay authoritative.
  if (
    cell.externalLeading &&
    (pitch !== ascent + descent || cell.leading + cell.externalLeading !== styles[0][2] / 2048)
  )
    return
  return { ascent: (pitch - descent) / 2048, leading: pitch / 2048 }
}
