import { cell, type DesignCell, type FontIdentity } from './metrics.js'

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
  [
    'lucida bright',
    [
      [1900, 432, 2412],
      [1900, 432, 2412],
      [1900, 420, 2412],
      [1900, 420, 2412],
    ],
  ],
  ['haettenschweiler', single(1884, 246, 2185)],
  ['monotype corsiva', single(1618, 620, 2298, true)],
  ['lucida handwriting', single(1964, 666, 2825)],
  ['lucida calligraphy', single(1900, 666, 2788)],
])

// Some browsers expose the old hhea bounds for every style in a family.
// Match all three fields before using the Windows cell for the actual style.
type Header = [ascent: number, descent: number, gap: number, styles?: Variant[]]
const headers = new Map<string, Header>([
  ['century gothic', [2060, 451, 0]],
  ['bookman old style', [1929, 475, 0]],
  ['book antiqua', [1891, 578, 0]],
  ['haettenschweiler', [1802, 246, 137]],
  ['lucida handwriting', [2098, 727, 0]],
  ['microsoft uighur', [1400, 648, 166, single(1400, 648, 2048)]],
  ['pristina', [1536, 915, 0, single(1770, 915, 2685)]],
  [
    'arial narrow',
    [
      1916,
      434,
      0,
      [
        [1888, 431, 2319],
        [1873, 431, 2304],
        [1910, 431, 2341],
        [1916, 434, 2350],
      ],
    ],
  ],
])

// Keep these single-cut headers separate from officeCell. Without a
// verified advance profile the substitute still supplies glyph widths.
const measuredHeaders = new Map<string, Header>([
  ['juice itc', [1903, 532, 0, single(1866, 457, 2435)]],
  ['mistral', [1543, 505, 0, single(1848, 647, 2495)]],
])

// A substitute supplies glyphs and shaping, but a missing family can
// retain its own text bounds in Word. Keep these out of officeCell.
const cascadia = cell(1900, 480)
const substituted = new Map<string, DesignCell>([
  ['cascadia code', cascadia],
  ['cascadia mono', cascadia],
  ['freestyle script', cell(1742, 670)],
  ['french script mt', cell(1709, 625)],
  ['segoe ui variable', cell(2210, 514)],
  ['tempus sans itc', cell(1974, 698)],
])

export function substitutePitch({ name, bold, italic }: FontIdentity, bare: boolean) {
  const key = name.trim().toLowerCase()
  const variant = measuredHeaders.get(key)?.[3]?.[Number(bold) * 2 + Number(italic)]
  if (!variant) return substituted.get(key)
  const [ascent, descent, pitch] = variant
  return cell(bare ? ascent : pitch - descent, descent)
}

// Office can download a face that the browser cannot resolve. These
// verified design bounds are for that case only. Keep Word's historical
// line gap separate so other hosts can use the bare cell.
const office = new Map<string, DesignCell>([
  ['baskerville old face', cell(1805, 531)],
  ['bell mt', cell(1646, 545)],
  ['bodoni mt', cell(1878, 578)],
  ['bradley hand itc', cell(1739, 815)],
  ['broadway', cell(1869, 450)],
  ['copperplate gothic light', cell(1786, 423)],
  ['dubai', { ...cell(1129, 559, 1000), unitsPerEm: 1000 }],
  ['elephant', { ...cell(983, 306, 1000), unitsPerEm: 1000 }],
  ['garamond', cell(1765, 539)],
  ['gill sans mt', cell(1903, 472)],
  ['kristen itc', cell(2105, 680)],
  ['lato', { ...cell(1974, 426, 2000), unitsPerEm: 2000 }],
  ['ms reference sans serif', cell(2059, 430)],
  // USE_TYPO_METRICS keeps the line gap even with noLeading.
  ['nirmala text', cell(1589 + 1766, 459)],
  ['papyrus', cell(2155, 1068)],
  ['rockwell', cell(1937, 468)],
])
const bellBold = cell(1649, 542)
const nirmalaUI = cell(2210, 514)
const noto = cell(2189, 600)

export function officeCell(
  { name, alias, embedded, bold, italic }: FontIdentity,
  measuredLatin = false,
): DesignCell | undefined {
  if (alias || embedded) return
  const key = name.trim().toLowerCase()
  const styles = variants.get(key) ?? headers.get(key)?.[3]
  if (styles) {
    const [ascent, descent] = styles[Number(bold) * 2 + Number(italic)]
    return cell(ascent, descent)
  }
  // Retain this cell only with the matching Latin advances.
  if (measuredLatin && (key === 'noto sans' || key === 'noto serif')) return noto
  if (measuredLatin && key === 'nirmala ui') return nirmalaUI
  if (key === 'bell mt' && bold) return bellBold
  return office.get(key)
}

export function wordPitch(
  { name, alias, embedded, bold, italic }: FontIdentity,
  authored: string,
  cell: DesignCell,
  noLeading = false,
  measured = false,
) {
  if (name !== authored || (alias && !embedded) || cell.windows || cell.eastAsianUnits) return
  const key = name.trim().toLowerCase()
  // Some verified single-weight faces expose their Windows bounds
  // directly. Word still uses the historical pitch for upright text.
  const styles =
    variants.get(key) ?? (measured && !embedded ? measuredHeaders.get(key)?.[3] : undefined)
  const index = Number(bold) * 2 + Number(italic)
  const header = !embedded && (headers.get(key) ?? measuredHeaders.get(key))
  if (header) {
    const [a, d, gap, family = styles] = header
    if (
      family &&
      cell.ascent === a / 2048 &&
      cell.leading === (a + d) / 2048 &&
      cell.externalLeading === gap / 2048
    ) {
      const [ascent, descent, pitch] = family[index]
      const leading = noLeading ? ascent + descent : pitch
      return { ascent: (leading - descent) / 2048, leading: leading / 2048 }
    }
  }
  if (!styles) return
  const [ascent, descent, pitch] = styles[index]
  if (cell.ascent !== ascent / 2048 || cell.leading !== (ascent + descent) / 2048) return
  // Horizontally scaled runs and noLeading omit the historical gap.
  // Keep unrelated gaps authoritative. A matching supplied face can
  // include the current style's historical pitch in its decoded header.
  const leading = noLeading ? ascent + descent : pitch
  if (
    cell.externalLeading &&
    (leading !== ascent + descent ||
      (cell.leading + cell.externalLeading !== styles[0][2] / 2048 &&
        !(embedded && cell.leading + cell.externalLeading === pitch / 2048)))
  )
    return
  return { ascent: (leading - descent) / 2048, leading: leading / 2048 }
}
