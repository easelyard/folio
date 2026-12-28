import { documentCells } from './fallback.js'
import {
  biz,
  bizBold,
  bizMono,
  deviceJapaneseWidths,
  japaneseAdvance,
  ligatures,
  type JapaneseWidths,
} from './japaneseWidths.js'
import { sourceMetrics, type DesignCell, type FontIdentity, type MeasuredFont } from './metrics.js'
import { romanMetrics } from './romanAdvances.js'

export interface MeasuredAsian extends JapaneseWidths {
  readonly design?: { ascii: number[]; em: number }
  readonly cell?: DesignCell
  readonly fallback?: string
  readonly simulatedBold?: boolean
}

// These SimSun symbols keep their source cells under substitution.
// Punctuation compression leaves the bullet at half a cell.
export function classicSymbolWidth(
  text: string,
  { family, alias, embedded }: FontIdentity,
  compressed: boolean,
  missing?: boolean,
) {
  if (family !== 'SimSun' || alias || embedded) return
  if (/^—+$/u.test(text)) return text.length
  if (text === '•' && (!compressed || missing)) return 0.5
  if (compressed) return
  if (/^(?:[“”‘’]|[”’]—+)$/u.test(text)) return text.length
}

// The localized name can have an independent registration. Preserve
// caller-supplied faces and CSS subsets under either spelling.
export function missingAsian(
  identity: FontIdentity,
  fonts: ReadonlyMap<string, string>,
  english: string,
  localized: string,
) {
  const name = identity.name.trim().toLowerCase() === localized.toLowerCase() ? english : localized
  const cells = documentCells(fonts)
  return (
    !fonts.has(name.toLowerCase()) &&
    cells.missingCjk(identity) &&
    cells.missingCjk({ ...identity, name })
  )
}

// These cuts have independent local and document registrations. A
// Japanese profile can serve multiple hosts by converting the shared
// 1/256-em widths back to the face's original design units.
export function deviceAsianWidths(
  identity: FontIdentity,
  fonts: ReadonlyMap<string, string>,
  verified: boolean | 'grid' = false,
) {
  const { alias, embedded, bold, family } = identity
  if (!family) return
  const cut = deviceJapaneseWidths.get(family)
  if (!cut) return
  const [localized, regular] = cut
  const table = (bold && regular.bold) || regular
  const simulatedBold = bold && !regular.bold && family !== 'Yu Gothic UI Semibold'
  const compressed =
    simulatedBold &&
    (family === 'Yu Gothic UI Light' ||
      family === 'Yu Gothic UI Semilight' ||
      family === 'Yu Gothic Light')
  if (alias || embedded || !missingAsian(identity, fonts, family, localized)) {
    if (!verified || (verified !== 'grid' && (!compressed || !table.fractional))) return
    const cells = documentCells(fonts)
    const target = alias ?? identity.name.trim()
    if (alias || embedded) {
      if (!alias || !embedded || !cells.supplied.has(alias)) return
    } else if (fonts.has(localized.toLowerCase()) || fonts.has(family.toLowerCase())) return
    if (verified === 'grid') {
      const other = target.toLowerCase() === localized.toLowerCase() ? family : localized
      if (!cells.localFamily(other) && !cells.missingCjk({ ...identity, name: other })) return
    }
    if (alias || !cells.localFamily(target)) {
      if (verified === 'grid') return
      // A single, static light cut must supply both slant and weight.
      const cuts = cells.registeredCuts(target)
      if (!cuts?.has(0) || cuts.size !== 1 || !cells.matchesAscii(target, 0, table, true)) return
    }
    if (
      !cells.matchesAscii(target, 2 * Number(bold) + Number(identity.italic), table, true) ||
      !cells.coversCjk({ ...identity, name: target })
    )
      return
  }
  return {
    em: table.em,
    units(ch: string) {
      return japaneseAdvance(ch, table) * (table.em / 256)
    },
    simulatedBold,
    compressed,
  }
}

// Chinese and Japanese text share the full-em glyph path. Convert
// ASCII to the existing 1/256 em units while retaining the design
// grid for Word's two-stage horizontal scaling.
function cjk(average: number, units: number[]) {
  return { em: 2048, average, ascii: units.map((v) => v / 8), design: { ascii: units, em: 2048 } }
}

// Browser advances at 2048 px, kerning disabled. GDI averages are
// independent of the mean of the ASCII subset. JhengHei and JhengHei
// UI have the same printable ASCII advances in both weights.
// prettier-ignore
const jheng = cjk(959, [
  512, 623, 852, 1307, 1187, 1803, 1763, 500, 657, 657, 916, 1510, 472, 884, 472, 854,
  1187, 1187, 1187, 1187, 1187, 1187, 1187, 1187, 1187, 1187, 472, 472, 1510, 1510, 1510, 992,
  2112, 1419, 1258, 1368, 1546, 1115, 1075, 1513, 1562, 582, 776, 1273, 1035, 1977, 1649, 1667,
  1231, 1667, 1315, 1171, 1150, 1515, 1367, 2056, 1296, 1215, 1256, 657, 830, 657, 1510, 918,
  586, 1121, 1295, 1019, 1298, 1154, 682, 1298, 1247, 531, 530, 1090, 531, 1897, 1246, 1292,
  1295, 1298, 762, 934, 743, 1246, 1050, 1587, 1002, 1062, 996, 657, 516, 657, 1510,
])
// prettier-ignore
const jhengBold = cjk(987, [
  512, 988, 946, 1308, 1220, 1848, 1808, 557, 719, 719, 952, 1531, 521, 889, 521, 904,
  1220, 1220, 1220, 1220, 1220, 1220, 1220, 1220, 1220, 1220, 521, 521, 1531, 1531, 1531, 983,
  2111, 1472, 1320, 1373, 1579, 1140, 1105, 1537, 1614, 628, 858, 1337, 1072, 2032, 1687, 1671,
  1281, 1671, 1365, 1197, 1207, 1548, 1409, 2121, 1356, 1264, 1289, 719, 883, 719, 1531, 918,
  628, 1148, 1325, 1036, 1325, 1171, 747, 1325, 1280, 564, 569, 1147, 564, 1947, 1282, 1316,
  1325, 1325, 808, 967, 789, 1282, 1108, 1656, 1087, 1112, 1021, 719, 596, 719, 1531,
])
// prettier-ignore
const deng = cjk(916, [
  561, 582, 744, 1223, 1079, 1024, 1533, 454, 598, 598, 842, 1366, 449, 1024, 449, 774,
  1079, 1079, 1079, 1079, 1079, 1079, 1079, 1079, 1079, 1079, 449, 449, 1366, 1366, 1366, 899,
  1944, 1303, 1144, 1270, 1408, 1030, 976, 1386, 1420, 506, 697, 1133, 951, 1772, 1492, 1551,
  1130, 1551, 1181, 1053, 1060, 1367, 1254, 1873, 1180, 1119, 1167, 598, 763, 598, 1366, 850,
  528, 1026, 1175, 927, 1176, 1052, 603, 1176, 1127, 458, 458, 963, 458, 1723, 1127, 1174,
  1175, 1176, 694, 832, 651, 1128, 954, 1433, 902, 959, 938, 598, 476, 598, 1366,
])
// prettier-ignore
const dengBold = cjk(934, [
  563, 622, 896, 1211, 1137, 1024, 1684, 529, 680, 680, 889, 1422, 494, 1024, 494, 847,
  1137, 1137, 1137, 1137, 1137, 1137, 1137, 1137, 1137, 1137, 494, 494, 1422, 1422, 1422, 909,
  1955, 1375, 1237, 1272, 1469, 1060, 1029, 1428, 1506, 597, 812, 1251, 1001, 1893, 1571, 1548,
  1197, 1548, 1275, 1115, 1130, 1440, 1314, 1978, 1268, 1182, 1202, 680, 829, 680, 1422, 850,
  591, 1069, 1234, 963, 1234, 1088, 706, 1234, 1192, 535, 535, 1075, 535, 1814, 1195, 1223,
  1234, 1234, 758, 883, 740, 1195, 1039, 1549, 1026, 1041, 951, 680, 570, 680, 1422,
])

// A 20 pt Word run of 20 repetitions, bracketed by fixed anchors,
// resolves PMingLiU's 1024-unit grid. Width scales from 75% to 133%
// confirm a half-em average and one extra unit in synthetic bold.
const ming: MeasuredAsian = {
  em: 1024,
  average: 512,
  simulatedBold: true,
  fallback: '"新細明體", "Times New Roman", "Liberation Serif", "Noto Serif CJK TC", serif',
  cell: { ascent: 820 / 1024, leading: 1, unitsPerEm: 1024 },
  symbols: {
    '¥': 605 / 4,
    '·': 211 / 4,
    '‘': 256,
    '’': 256,
    '“': 256,
    '”': 256,
    '–': 256,
    '—': 256,
    '…': 256,
  },
  // prettier-ignore
  ascii: [
    266, 321, 392, 481, 481, 801, 749, 173, 321, 321, 481, 543, 241, 321, 241, 267,
    481, 481, 481, 481, 481, 481, 481, 481, 481, 481, 267, 267, 543, 543, 543, 427,
    886, 694, 642, 642, 694, 588, 535, 694, 694, 321, 374, 694, 588, 855, 694, 694,
    535, 694, 642, 535, 588, 694, 694, 908, 694, 694, 588, 321, 267, 321, 452, 481,
    321, 427, 481, 427, 481, 427, 321, 481, 481, 267, 267, 481, 267, 749, 481, 481,
    481, 481, 321, 374, 267, 481, 481, 694, 481, 481, 427, 462, 193, 462, 520,
  ].map((v) => v / 4),
}

// Yu Gothic Medium has its own Latin advances. Synthetic bold in
// Word uses the same widths plus one design unit per glyph.
export const yuMedium: MeasuredAsian = {
  em: 2048,
  fractional: true,
  simulatedBold: true,
  ligatures: ligatures(1346, 1247, 1245, 1890, 1888),
  // prettier-ignore
  ascii: [
    /* U+0020 */  584,  688,  840, 1188, 1190, 1647, 1470,  455,  778,  778,  981, 1479,  530,  877,  530,  985,
    /* U+0030 */ 1137, 1137, 1137, 1137, 1137, 1137, 1137, 1137, 1137, 1137,  580,  580, 1479, 1479, 1479, 1079,
    /* U+0040 */ 1763, 1331, 1391, 1399, 1524, 1266, 1243, 1491, 1528,  608,  817, 1415, 1221, 1882, 1534, 1499,
    /* U+0050 */ 1356, 1499, 1374, 1286, 1282, 1513, 1331, 1905, 1329, 1331, 1253,  778, 1184,  778, 1034, 1024,
    /* U+0060 */ 1024, 1135, 1184, 1063, 1182, 1137,  702, 1120, 1188,  545,  606, 1087,  543, 1763, 1188, 1145,
    /* U+0070 */ 1184, 1182,  750, 1038,  719, 1188, 1001, 1585, 1001, 1001,  932,  778,  776,  778, 1442,
  ],
}

type Cuts = [localized: string, plain: MeasuredAsian, bold?: MeasuredAsian]

function singleWeight(family: string): [string, Cuts] {
  const [localized, plain] = deviceJapaneseWidths.get(family)!
  return [family, [localized, { ...plain, simulatedBold: true }]]
}

const cuts = new Map<string, Cuts>([
  ['BIZ UDGothic', ['BIZ UDゴシック', bizMono]],
  ['BIZ UDPGothic', ['BIZ UDPゴシック', biz, bizBold]],
  ['BIZ UDMincho Medium', ['BIZ UD明朝 Medium', { ...bizMono, simulatedBold: true }]],
  singleWeight('BIZ UDPMincho Medium'),
  singleWeight('Yu Gothic UI Light'),
  singleWeight('Yu Gothic UI Semilight'),
  ['Yu Gothic UI Semibold', deviceJapaneseWidths.get('Yu Gothic UI Semibold')!],
  ['UD Digi Kyokasho NK', deviceJapaneseWidths.get('UD Digi Kyokasho NK')!],
  ['Yu Gothic Medium', ['游ゴシック Medium', yuMedium]],
  ['DengXian', ['等线', deng, dengBold]],
  ['Microsoft JhengHei', ['微軟正黑體', jheng, jhengBold]],
  ['Microsoft JhengHei UI', ['微軟正黑體 UI', jheng, jhengBold]],
  ['PMingLiU', ['新細明體', ming]],
])
const yahei: MeasuredAsian[] = []

// JhengHei and its UI cut share a 1428/2048 em .notdef advance.
// Keep private characters with actual fallback ink on the browser path.
export function privateWidths(
  { identity, face }: MeasuredFont,
  fonts: ReadonlyMap<string, string>,
) {
  const { family, alias, embedded, italic, bold } = identity
  if (!family || alias || embedded || italic) return
  const cut = cuts.get(family)
  if (!cut || cut[1] !== jheng) return
  const advance = 1428 / 2048
  const symbols: Record<string, number> = {}
  let widths: MeasuredAsian | undefined
  return (segment: string) => {
    // The first segment can contain the whole token. Keep a mark
    // or joiner together with its base and leave it to normal shaping.
    const ch = segment[0]
    if (!/\p{Private_Use}/u.test(ch) || /^.[\p{M}\p{Grapheme_Extend}\u200d]/u.test(segment)) return
    if (!symbols[ch]) {
      if (
        !missingAsian(identity, fonts, family, cut[0]) ||
        !documentCells(fonts).missingBox(face, ch, advance)
      )
        return
      symbols[ch] = 256 * advance
    }
    return (widths ??= { ...(bold ? jhengBold : jheng), symbols })
  }
}

// MingLiU and PMingLiU share the same vertical cell in all
// WordprocessingML compatibility modes. Their Latin widths differ.
export function missingMingCell(identity: FontIdentity, fonts: ReadonlyMap<string, string>) {
  if (identity.alias || identity.embedded || identity.family) return
  const name = identity.name.trim()
  const proportional = /^(?:PMingLiU|新細明體)$/i.test(name)
  if (!proportional && !/^(?:MingLiU|細明體)$/i.test(name)) return
  if (
    missingAsian(
      identity,
      fonts,
      proportional ? 'PMingLiU' : 'MingLiU',
      proportional ? '新細明體' : '細明體',
    )
  )
    return ming.cell
}

const bizFamilies = ['BIZ UDMincho Medium', 'BIZ UDPMincho Medium', 'BIZ UDGothic'] as const
const localized = new Map(bizFamilies.map((family) => [cuts.get(family)![0].toLowerCase(), family]))

// These exact localized names identify the same Word menu cuts. Keep
// the original spelling for document lookups, diagnostics and CSS.
export function localizedAsian(
  identity: FontIdentity,
  fonts: ReadonlyMap<string, string>,
): FontIdentity {
  if (identity.alias || identity.embedded || identity.family) return identity
  const family = localized.get(identity.name.trim().toLowerCase())
  if (!family || fonts.has(family.toLowerCase())) return identity
  const [name, cut] = cuts.get(family)!
  if (
    missingAsian(identity, fonts, family, name) ||
    documentCells(fonts).matchesMenu(identity, family, cut, sourceMetrics[family])
  )
    return { ...identity, family }
  return identity
}

// The typographic family without “Medium” is absent from Word's
// menu. Treat it as unavailable only for a verified local grouping.
export function groupedMincho(identity: FontIdentity, fonts: ReadonlyMap<string, string>) {
  if (identity.alias || identity.embedded || identity.family) return false
  const match = /^BIZ UD(P?)(?:Mincho|明朝)$/i.exec(identity.name.trim())
  if (!match) return false
  const family = match[1] ? 'BIZ UDPMincho Medium' : 'BIZ UDMincho Medium'
  return (
    !fonts.has(family.toLowerCase()) &&
    documentCells(fonts).matchesMenu(
      identity,
      family,
      cuts.get(family)![1],
      sourceMetrics[family],
      true,
    )
  )
}

export function measuredAsianWidths(
  identity: FontIdentity,
  fonts: ReadonlyMap<string, string>,
  scaled: boolean,
): MeasuredAsian | undefined {
  const { family, alias, embedded, bold, italic } = identity
  if (alias || embedded) return
  if (family === 'Microsoft YaHei') {
    if (italic || !missingAsian(identity, fonts, family, '微软雅黑')) return
    const metrics = romanMetrics(fonts, identity, false)
    if (!metrics) return
    return (yahei[Number(bold)] ??= cjk(
      bold ? 1040 : 987,
      Array.from({ length: 95 }, (_, i) => metrics.units(String.fromCharCode(i + 32))),
    ))
  }
  const name = identity.name.trim()
  const key = family ?? (/^(?:PMingLiU|新細明體)$/i.test(name) ? 'PMingLiU' : undefined)
  if (!key) return
  const entry = cuts.get(key)
  if (!entry || (italic && entry[1] !== ming && (entry[1] !== yuMedium || bold))) return
  const [localized, plain, heavy] = entry
  const cut: MeasuredAsian = bold ? (heavy ?? plain.bold ?? plain) : plain
  // Synthetic bold adds a design unit even when the original cut
  // is installed. Keep other local releases on browser measurement.
  if (
    bold &&
    (key === 'BIZ UDMincho Medium' ||
      key === 'BIZ UDPMincho Medium' ||
      key === 'Yu Gothic Medium') &&
    documentCells(fonts).matchesMenu(identity, key, plain, sourceMetrics[key])
  )
    return plain
  // Semilight can resolve as weight 350 of a registered UI family.
  if (
    key === 'Yu Gothic UI Semilight' &&
    !documentCells(fonts).missingCjk({ ...identity, name: 'Yu Gothic UI' })
  )
    return
  if (missingAsian(identity, fonts, key, localized)) return cut
  if (scaled && cut.design) {
    const cells = documentCells(fonts)
    if (
      cells.localFamily(name) &&
      cells.matchesAdvances(name, bold, italic, cut.design) &&
      cells.coversCjk(identity)
    )
      return cut
  }
}
