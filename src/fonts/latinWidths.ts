import type { DesignCell, FontIdentity } from './metrics.js'

// Printable ASCII in native design units, independent of the substitute
// used to paint the glyphs. The first entry is an ordinary space.
export interface LatinWidths {
  readonly em: number
  readonly ascii: readonly number[]
  readonly average: number
  readonly simulatedBold?: boolean
  readonly classicPair?: DesignCell['classicPair']
}

// CSS advances with kerning off at 2048 px, checked in Word with repeated
// characters at 18 pt. The italic and simulated bold cuts use the same base.
// prettier-ignore
const centuryAscii = [
  /* U+0020 */  569,  606,  797, 1139, 1139, 1706, 1669,  418,  682,  682, 1024, 1241,
  /* U+002C */  569,  682,  569,  569, 1139, 1139, 1139, 1139, 1139, 1139, 1139, 1139,
  /* U+0038 */ 1139, 1139,  569,  569, 1241, 1241, 1241,  909, 1509, 1479, 1479, 1479,
  /* U+0044 */ 1593, 1479, 1366, 1593, 1706,  834, 1139, 1593, 1366, 1933, 1669, 1593,
  /* U+0050 */ 1366, 1593, 1479, 1290, 1366, 1669, 1479, 2009, 1442, 1442, 1251,  682,
  /* U+005C */ 1241,  682, 1241, 1024,  682, 1139, 1139,  909, 1176, 1024,  682, 1100,
  /* U+0068 */ 1251,  645,  606, 1214,  645, 1821, 1251, 1024, 1176, 1139,  909,  948,
  /* U+0074 */  797, 1251, 1100, 1593, 1100, 1100,  985,  682, 1241,  682, 1241,
]

// Group the measured pair adjustments by design value. Canvas separates
// words, so pairs involving a space were measured in tracked Word runs.
function pairs(em: number, groups: [number, ...string[]][]) {
  const map = new Map<string, number>()
  for (const [delta, ...names] of groups) for (const name of names) map.set(name, delta / em)
  return (left: number, right: number) => map.get(String.fromCharCode(left, right)) ?? 0
}

const century: LatinWidths = {
  ascii: centuryAscii,
  em: 2048,
  average: 951, // Truncated OS/2 weighted Latin average.
  simulatedBold: true,
  // prettier-ignore
  classicPair: pairs(2048, [
    [-264, 'P,', 'P.', 'V,', 'V.'],
    [-227, 'AV', 'F,', 'F.', 'VA', 'W,', 'W.', 'Y,', 'Y-', 'Y.', 'Ya', 'Ye', 'Yo'],
    [-227, 'Yp', 'Yq', 'Yv', 'v,', 'v.', 'y,', 'y.'],
    [-188, 'AW', 'AY', 'LV', 'LY', 'T,', 'T-', 'T.', 'Te', 'To', 'V-', 'Va', 'Ve'],
    [-188, 'Vo', 'Vy', 'WA', 'Y:', 'Y;', 'YA', 'Yu', 'w,', 'w.'],
    [-166, 'Tc'],
    [-152, 'Av', 'Aw', 'Ay', 'FA', 'LW', 'PA', 'V:', 'V;', 'Vr', 'Vu', 'Wa', 'Wy'],
    [-152, 'r,', 'r.'],
    [-145, 'Tu', 'Tw'],
    [-127, 'Ta', 'Tr', 'Ts'],
    [-113, ' A', '11', 'A ', 'AT', 'LT', 'Ly', 'T:', 'T;', 'TA', 'We', 'Wo', 'Wr'],
    [-113, 'Wu'],
    [-106, 'Ty'],
    [-90, 'Vi', 'Yi'],
    [-76, ' Y', 'RV', 'RW', 'RY', 'W-', 'W:', 'W;', 'Wi'],
    [-51, 'Ti'],
    [-37, 'L ', 'P ', 'Ry', 'r-'],
  ]),
}

export function latinWidths({ family, alias, embedded }: FontIdentity) {
  if (!alias && !embedded && family === 'Century') return century
}
