import { documentCells } from './fallback.js'
import latinData from './data/latinWidthData.json' with { type: 'json' }

const { calibriBases } = latinData
import {
  cambriaKerning,
  cambriaWidths,
  greekLetters,
  greekWidths,
  greekAccents,
  mathOperators,
  extendedLatin,
  latinWidths,
  type LatinWidths,
} from './latinWidths.js'
import type { FontIdentity } from './metrics.js'
import { missingAsian } from './wordAsianWidths.js'

type Fonts = ReadonlyMap<string, string>

// Word assigns one cell per emoji presentation. Regional indicators
// and tag flags are variable. Older engines may not support Unicode sets.
const emojiSequence = (() => {
  try {
    return new RegExp('^\\p{RGI_Emoji}$', 'v')
  } catch {
    return undefined
  }
})()
// Design widths per 2048 units in Segoe UI Symbol without VS16.
const textPictographs: Readonly<Record<string, number>> = {
  '☀': 1726,
  '❤': 1990,
  '⚙': 1726,
  '☝': 1024,
  '⏱': 1852,
  '♻': 1806,
}
export function wordPictograph(segment: string, { alias, embedded, name, family }: FontIdentity) {
  if (
    alias ||
    embedded ||
    segment.length > 48 ||
    !/^(?:\p{Extended_Pictographic}|[0-9#*]\ufe0f\u20e3)/u.test(segment)
  )
    return
  const face = family ?? name.trim()
  if (
    !/^(?:Arial|Aptos|Cambria|Calibri|Consolas|Courier New|Times New Roman|Microsoft YaHei|SimSun|Yu (?:Gothic(?: Bold)?|Mincho(?: Demibold)?)|MS P?Gothic|Segoe UI(?: Symbol| Emoji)?)$/.test(
      face,
    )
  )
    return
  // Some Japanese faces already carry these glyphs.
  if (
    (face.startsWith('MS ') && /^(?:[☀❤☝]\ufe0e?|✔\ufe0f)$/u.test(segment)) ||
    (face.startsWith('Yu ') && /^[☀☝⚽♻]\ufe0e?$/u.test(segment))
  )
    return
  const text = textPictographs[segment.replace(/\ufe0e$/u, '')]
  if (text && face !== 'Segoe UI Emoji') return { name: 'Segoe UI Symbol', em: text / 2048 }
  if (face === 'Segoe UI Symbol' && !segment.includes('\ufe0f')) return
  if (/^[©®™]|[\ufe0e\u{e0020}-\u{e007f}]/u.test(segment)) return
  // Unicode sets also exclude invalid joiners and partial keycaps.
  if (
    !text &&
    !/^\p{Emoji_Presentation}\ufe0f?$/u.test(segment) &&
    !(
      emojiSequence?.test(segment) ??
      /^(?:\p{Emoji}\ufe0f|\p{Emoji_Modifier_Base}\p{Emoji_Modifier}|[0-9#*]\ufe0f\u20e3)$/u.test(
        segment,
      )
    )
  )
    return
  // A supported family ligature has a narrower cell. The number of
  // adults and children determines the design width.
  const familyGroup = /^[👩👨🧑]\u200d([👩👨🧑]\u200d)?[👧👦🧒](\u200d[👧👦🧒])?$/u.exec(segment)
  const units = familyGroup ? (familyGroup[1] ? 2566 : familyGroup[2] ? 2594 : 2090) : 2812
  return { name: 'Segoe UI Emoji', em: units / 2048 }
}

// High ANSI marks that can use a different face and line cell.
// Only consider families and marks with known Word fallback choices.
const shapes = '▪○◦■●▶‣'
const mathFaces = new Set([
  'cambria',
  'calibri',
  'times new roman',
  'arial',
  'lucida sans typewriter',
  'consolas',
  'cascadia code',
  'freestyle script',
  'juice itc',
])
const wordMarks = new Map([
  ['bell mt', '·' + shapes],
  ['cambria', shapes + '‧★✓'],
  ['arial', '‧‣★✓‐'],
  ['century gothic', shapes],
  ['french script mt', shapes],
  ['freestyle script', shapes + '‧▲◆✓★→−↑↓↔↕◎◇‐‒'],
  ['juice itc', shapes + '‧▲◆✓★→↑↓↔↕◎◇‐‒'],
  ['times new roman', '‧‣◆✓★◎◇'],
  ['lucida sans typewriter', '¯·№‧‣◦○▲◆✓★→−↑↓↔↕◎◇‐‒'],
  ['consolas', '‧‣◆✓★◎◇'],
  ['cascadia code', '‧‣★‒'],
  ['calibri', '∆‐‒∙‧‣◦○▲◆✓★→↑↓↔↕◎◇∞'],
])

const extendedRange = /[\u0100-\u024f\u1e00-\u1eff]/u
const isExtended = (ch: string) => extendedRange.test(ch) && extendedLatin().includes(ch)
const cyrillic = 'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯабвгдеёжзийклмнопрстуфхцчшщъыьэюя'
const calibriLetters = greekLetters + greekAccents + cyrillic
export const calibriLetter = (ch: string) => calibriLetters.includes(ch)
// Test either a single character or a whole token before collecting its parts.
const candidates = new RegExp(
  '[' +
    Array.from(wordMarks.values()).join('') +
    Object.keys(mathOperators).join('') +
    calibriLetters +
    ']',
  'u',
)
export function wordSymbolCandidate(text: string) {
  return candidates.test(text) || extendedRange.test(text)
}

export function wordSymbolFace(
  identity: FontIdentity,
  fonts: Fonts,
  ch: string,
  registered = false,
) {
  const { alias, embedded, bold, italic } = identity
  if (!registered && (alias || embedded)) return
  const name = identity.name.trim()
  const source = name.toLowerCase()
  const letter =
    /^(?:freestyle script|juice itc|lucida sans typewriter|cascadia code|calibri)$/.test(source) &&
    isExtended(ch)
  const operator = mathFaces.has(source) && !!mathOperators[ch]
  const alphabetic =
    source === 'calibri'
      ? calibriLetter(ch)
      : greekLetters.includes(ch) &&
        /^(?:freestyle script|juice itc|lucida sans typewriter)$/.test(source)
  if (!operator && !alphabetic && !wordMarks.get(source)?.includes(ch) && !letter) return
  const writer = source === 'lucida sans typewriter'
  // Typewriter Italic alone covers both marks. Its other cuts use Calibri.
  const calibriMark = writer && '·¯'.includes(ch)
  if (calibriMark && italic && !bold) return
  const cells = documentCells(fonts)
  // A Latin subset of Carlito can send extended letters and
  // symbols to Arial. Preserve the caller's own face declarations.
  if (source === 'calibri' && (letter || alphabetic || '∆‐‒∙◦○→↑↓↔↕∞'.includes(ch)))
    return cells.missingLatin(identity) && !cells.declaredCss('Carlito') ? 'Calibri' : undefined
  const widths = latinWidths(identity, fonts, false)
  if (!registered && cells.missingLatin(identity)) {
    // Typewriter's substitute widths alone omit the fallback line cell.
    if (!'·¯№'.includes(ch) && widths?.symbols?.[ch]) return
  } else {
    if (!registered) {
      if (!cells.localFamily(name)) return
      if (
        widths &&
        (writer || ch !== '·') &&
        !cells.matchesAscii(name, Number(bold) * 2 + Number(italic), widths)
      )
        return
    }
    // Cascadia can compose letters missing from its Windows
    // repertoire even with independent CSS tails.
    if (letter && !registered && source === 'cascadia code') {
      if (widths?.symbols?.[ch]) return
    } else if (!cells.missingSymbol(identity, ch, operator || ch === '‐')) return
  }
  if (operator || ch === '‐' || ch === '№') return 'Cambria Math'
  if (ch === '‒') return writer || source === 'cascadia code' ? 'Courier New' : 'Times New Roman'
  if (alphabetic) return writer ? 'Courier New' : 'Cambria'
  if (letter) return writer || source === 'cascadia code' ? 'Calibri' : 'Cambria'
  if (calibriMark) return 'Calibri'
  if (ch === '·') return 'Cambria'
  if (ch === '‧' && source !== 'times new roman') return 'Microsoft YaHei'
  if (ch === '▲' && source === 'calibri') return 'Arial'
  if ('▶◆−◎◇'.includes(ch)) return 'Cambria Math'
  if (writer && '◦○▲→↑↓↔↕'.includes(ch)) return 'Courier New'
  if (
    writer ||
    '✓★'.includes(ch) ||
    (ch === '‣' && /^(?:century gothic|calibri|consolas|cascadia code|arial)$/.test(source))
  )
    return 'Segoe UI Symbol'
  return 'Times New Roman'
}

// Unaccented capitals and lowercase in greekLetters order.
// prettier-ignore
const calibriGreek = [
  [
    1185, 1114, 851, 1156, 1000, 959, 1276, 1356, 516, 1064, 1173, 1751,
    1322, 1007, 1356, 1276, 1058, 939, 998, 998, 1555, 1063, 1536, 1360,
    1162, 1088, 914, 1072, 933, 712, 1100, 1089, 562, 931, 948, 1126,
    919, 770, 1080, 1132, 1042, 841, 1089, 793, 1109, 1334, 873, 1449,
    1426,
  ],
  [
    1185, 1114, 851, 1156, 1000, 959, 1276, 1344, 516, 1064, 1173, 1751,
    1320, 1007, 1340, 1276, 1058, 939, 998, 998, 1556, 1063, 1536, 1360,
    1157, 1081, 913, 1072, 933, 712, 1076, 1144, 562, 931, 948, 1102,
    919, 770, 1051, 1132, 1042, 841, 1089, 793, 1109, 1339, 873, 1449,
    1426,
  ],
  [
    1241, 1148, 839, 1183, 999, 979, 1292, 1385, 546, 1120, 1216, 1790,
    1349, 1008, 1385, 1292, 1090, 962, 1014, 1064, 1641, 1128, 1654, 1394,
    1210, 1117, 957, 1091, 937, 746, 1114, 1116, 586, 983, 996, 1154,
    965, 789, 1101, 1186, 1086, 833, 1115, 804, 1123, 1432, 923, 1511,
    1470,
  ],
  [
    1241, 1148, 839, 1183, 999, 979, 1292, 1377, 546, 1120, 1216, 1790,
    1344, 1008, 1369, 1292, 1090, 962, 1014, 1064, 1641, 1128, 1654, 1394,
    1197, 1111, 957, 1091, 937, 746, 1095, 1167, 586, 983, 996, 1134,
    965, 789, 1080, 1186, 1086, 833, 1115, 804, 1123, 1432, 923, 1511,
    1470,
  ],
]

// Cyrillic in the same four cuts as the Greek substitute, in cyrillic order.
// prettier-ignore
const calibriCyrillic = [
  [
    1185, 1101, 1114, 880, 1319, 1000, 1000, 1640, 970, 1314, 1314, 1112,
    1251, 1751, 1276, 1356, 1273, 1058, 1092, 998, 1080, 1428, 1063, 1308,
    1138, 1778, 1822, 1259, 1560, 1088, 1122, 1800, 1137, 981, 1091, 981,
    708, 1143, 1019, 1019, 1411, 866, 1107, 1107, 950, 1045, 1385, 1095,
    1080, 1066, 1076, 866, 793, 927, 1278, 887, 1109, 960, 1492, 1534,
    1098, 1364, 962, 907, 1478, 971,
  ],
  [
    1185, 1101, 1114, 880, 1319, 1000, 1000, 1640, 970, 1314, 1314, 1112,
    1251, 1751, 1276, 1340, 1273, 1058, 1070, 998, 1080, 1428, 1063, 1308,
    1138, 1778, 1822, 1259, 1560, 1088, 1122, 1801, 1137, 1053, 1091, 981,
    841, 1077, 978, 978, 1610, 866, 1053, 1053, 950, 1045, 1385, 1079,
    1051, 1066, 1053, 852, 1620, 916, 1443, 887, 1095, 960, 1590, 1633,
    1098, 1364, 955, 907, 1476, 971,
  ],
  [
    1241, 1138, 1148, 885, 1378, 999, 999, 1705, 987, 1335, 1335, 1153,
    1288, 1790, 1292, 1385, 1290, 1090, 1084, 1014, 1121, 1482, 1128, 1347,
    1166, 1837, 1898, 1309, 1635, 1133, 1103, 1871, 1176, 1011, 1090, 1013,
    726, 1192, 1031, 1031, 1509, 874, 1140, 1140, 1013, 1077, 1461, 1117,
    1101, 1094, 1099, 857, 798, 970, 1383, 941, 1151, 1000, 1563, 1616,
    1143, 1458, 1013, 895, 1542, 1020,
  ],
  [
    1241, 1138, 1148, 885, 1378, 999, 999, 1705, 987, 1335, 1335, 1153,
    1288, 1790, 1292, 1369, 1290, 1090, 1062, 1014, 1121, 1482, 1128, 1347,
    1166, 1837, 1898, 1309, 1635, 1133, 1103, 1872, 1176, 1081, 1090, 1013,
    863, 1096, 1006, 1006, 1695, 874, 1080, 1080, 1013, 1077, 1461, 1107,
    1080, 1094, 1081, 843, 1646, 963, 1503, 941, 1136, 1000, 1629, 1683,
    1143, 1458, 1009, 895, 1540, 1020,
  ],
]

// Kerning after Greek capitals in Calibri. Each row gives the
// affected pairs followed by regular, italic, bold and bold italic adjustments.
// prettier-ignore
const capitalPairs: [string, number, number, number, number][] = [
  ['ΑΘΑΟΑΌΔΘΔΟΔΌΛΘΛΟΛΌΆΘΆΟΆΌ', -29, -26, -46, -35],
  ['ΑΤΔΤΛΤΆΤ', -164, -152, -170, -155],
  ['ΑΥΑΎΑΫΔΥΔΎΔΫΛΥΛΎΛΫΆΥΆΎΆΫ', -144, -151, -154, -174],
  ['ΒΑΒΔΒΛΒΆ', -22, -22, -26, -26],
  ['ΒΖ', -22, -20, -25, -20],
  ['ΒΤ', -47, -47, -44, -44],
  ['ΒΥΒΎΒΫ', -53, -53, -59, -59],
  ['ΒΧ', -44, -43, -48, -46],
  ['ΕΑΕΔΕΛΕΆΈΑΈΔΈΛΈΆ', -20, -18, -20, -15],
  ['ΕΖΈΖ', -10, 0, -10, 0],
  ['ΕΘΕΟΕΌΈΘΈΟΈΌ', -33, -33, -35, -35],
  ['ΕοΕόΈοΈό', -37, -37, -35, -35],
  ['ΖΑΖΔΖΛΖΆ', -11, 0, -12, 0],
  ['ΖΘΖΟΖΌ', -27, -24, -40, -30],
  ['ΖοΖό', -31, -29, -31, -26],
  ['ΘΑΘΔΘΛΘΆΟΑΟΔΟΛΟΆΌΑΌΔΌΛΌΆ', -26, -23, -38, -29],
  ['ΘΖΟΖΌΖ', -41, -21, -41, -17],
  ['ΘΤΟΤΌΤ', -52, -53, -40, -43],
  ['ΘΥΘΎΘΫΟΥΟΎΟΫΌΥΌΎΌΫ', -51, -36, -56, -48],
  ['ΘΧΟΧΌΧ', -61, -53, -64, -59],
  ['ΚΘΚΟΚΌ', -88, -97, -85, -90],
  ['ΚοΚό', -64, -40, -55, -41],
  ['ΡΑΡΔΡΛΡΆ', -151, -126, -138, -122],
  ['ΡΖ', -29, -37, -26, -31],
  ['ΡΤ', -9, -11, -6, -7],
  ['ΡΥΡΎΡΫ', -12, -12, -15, -15],
  ['ΡΧ', -33, -50, -38, -48],
  ['ΡοΡό', -40, -37, -30, -23],
  ['ΤΑΤΔΤΛΤΆ', -160, -158, -160, -155],
  ['ΤΘΤΟΤΌ', -55, -54, -49, -45],
  ['ΤΤ', 29, 31, 26, 31],
  ['ΤοΤό', -178, -176, -167, -162],
  ['ΥΑΥΔΥΛΥΆΎΑΎΔΎΛΎΆΫΑΫΔΫΛΫΆ', -143, -118, -149, -134],
  ['ΥΖΎΖΫΖ', -12, 0, -15, 0],
  ['ΥΘΥΟΥΌΎΘΎΟΎΌΫΘΫΟΫΌ', -56, -37, -69, -49],
  ['ΥοΥόΎοΎόΫοΫό', -154, -121, -171, -132],
  ['ΧΘΧΟΧΌ', -60, -59, -79, -77],
  ['ΧοΧό', -42, -42, -48, -48],
]

function calibriKerning(cut: number) {
  const pairs = new Map<string, number>()
  for (const [names, ...adjustments] of capitalPairs)
    for (let i = 0; i < names.length; i += 2)
      pairs.set(names.slice(i, i + 2), adjustments[cut] / 2048)
  return (left: number, right: number) => pairs.get(String.fromCharCode(left, right)) ?? 0
}

function letters(cut: number, cambria = false) {
  const result: Record<string, number> = cambria
    ? { Ł: [1105, 1077, 1138, 1094][cut], ł: [632, 604, 701, 684][cut] }
    : { Ł: cut >= 2 ? 886 : 880, ł: cut >= 2 ? 540 : 507 }
  for (const ch of extendedLatin()) {
    if (result[ch]) continue
    const base = ch.normalize('NFD')[0]
    result[ch] = cambria
      ? cambriaWidths[cut].ascii[base.charCodeAt(0) - 32]
      : calibriBases[cut]['ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'.indexOf(base)]
  }
  return result
}

function same(chars: string, units: number) {
  return Object.fromEntries(Array.from(chars, (ch) => [ch, units]))
}

// Only substitute slots use these design advances. A true glyph on
// the requested face always terminates the substitution.
function metrics({ name, bold, italic }: FontIdentity): LatinWidths | undefined {
  const cut = Number(bold) * 2 + Number(italic)
  const base = { em: 2048, ascii: [], yen: 0 }
  if (name === 'Times New Roman')
    return {
      ...base,
      ascii: [512],
      average: [821, 823, 874, 844][cut],
      symbols: {
        ...same('○■●', 1237),
        ...same('◦▪', 726),
        ...same('↑↓↕‒', 1024),
        ...same('→↔', 2048),
        '▲': 2027,
        '‧': 512,
        '‣': 717,
        '−': [1155, 1382, 1167, 1241][cut],
      },
    }
  if (name === 'Calibri') {
    const pair = calibriKerning(cut)
    return {
      classicPair: pair,
      substitutePair: pair,
      ...base,
      ascii: [463],
      average: bold ? 1098 : 1067,
      symbols: {
        ...letters(cut),
        '¯': bold ? 799 : 807,
        ...greekWidths(calibriGreek[cut]),
        ...Object.fromEntries(Array.from(cyrillic, (ch, i) => [ch, calibriCyrillic[cut][i]])),
        '∆': bold ? 1183 : 1156,
        '‐': 627,
        '‒': 1038,
        ...same('·∙', bold ? 548 : 517),
        ...same('→↑↓', 1854),
        '◦': 725,
        '○': 1126,
        '∞': bold ? 1716 : 1747,
        '↔': bold ? 2683 : 2638,
        '↕': bold ? 1574 : 1592,
      },
    }
  }
  if (name === 'Microsoft YaHei')
    return {
      ...base,
      average: bold ? 1040 : 987,
      symbols: {
        ...same('↑↓', 1024),
        ...same('◎◇◆', 1229),
        '‧': bold ? 586 : 493,
        '◦': 788,
        '○': 1237,
        '▲': 2027,
        '★': 1671,
        '→': 2048,
        '−': bold ? 1559 : 1519,
      },
    }
  if (name === 'Courier New')
    return { ...base, average: 1229, symbols: same('◦○▲→−↑↓↔↕‒' + greekLetters, 1229) }
  if (name === 'Arial') return { ...base, average: bold ? 980 : 904, symbols: { '▲': 2027 } }
  // A carried Cambria substitution retains its cut for geometric
  // shapes. Nonregular cuts use the measured missing-glyph advance.
  if (name === 'Cambria') {
    const body = cambriaWidths[cut]
    return {
      ...body,
      symbols: {
        ...body.symbols,
        ...letters(cut, true),
        ...same('⟨⟩', cut === 0 ? 736 : 1348),
        ...same('◦◎◇▲◆', cut === 0 ? 1711 : 1348),
        '↑': cut === 2 ? 1006 : 959,
      },
    }
  }
  if (name === 'Cambria Math') return mathSymbols()
  if (name === 'Segoe UI Symbol')
    return {
      ...base,
      average: 1444,
      simulatedBold: true,
      symbols: {
        ...same('◦○▲◆◇◎', 1764),
        ...same('↑↓↕', 967),
        '·': 444,
        '‧': 444,
        '↔': 1765,
        '‣': 832,
        '✓': 1534,
        '★': 1706,
        '→': 1767,
        '−': 1400,
      },
    }
}

// Only known substitutes enter this cache. The profile also records
// the marks for which an adjacent glyph can use the same substitute.
const symbolMetrics = new Map<string, LatinWidths>()
function symbolWidths(identity: FontIdentity) {
  const key = identity.name + (2 * Number(identity.bold) + Number(identity.italic))
  const prior = symbolMetrics.get(key)
  if (prior) return prior
  const widths = metrics(identity)
  if (widths) symbolMetrics.set(key, widths)
  return widths
}

// Cambria Math has one upright cut. Word adds synthetic weight
// during layout, leaving the shared design advances unchanged.
function mathSymbols(): LatinWidths {
  return {
    em: 2048,
    ascii: [],
    yen: 0,
    average: 1260,
    simulatedBold: true,
    symbols: {
      ...cambriaWidths[0].symbols,
      '№': 2127,
      ...letters(0, true),
      '×': 1463,
      ...same('◇◆▲◎', 1711),
      ...same('↑↓↕', 959),
      '↔': 1886,
      '−': 1530,
    },
  }
}

// Measured Greek pair adjustments of the upright mathematical cut.
// prettier-ignore
const greekPairs: [number, string][] = [
  [-182, 'ΥΑΥΔΥΛΥαΥοΥςΥσΥφ'],
  [-166, 'Το'],
  [-162, 'ΓΑΓΔΓΛΤΑΤΔΤΛΥρ'],
  [-152, 'ΥεΥω'],
  [-143, 'ΡΑΡΔΡΛ'],
  [-141, 'ΓσΤαΨΑΨΔΨΛΨφ'],
  [-131, 'ΨοΨω'],
  [-121, 'ΑΤΑΥΑΨΓαΓοΓρΓςΓφΓωΔΤΔΥΔΨΛΤΛΥΛΨΥτΥχΨσ'],
  [-111, 'ΓεΥΦΦΥΨς'],
  [-100, 'ΚτΤεΤρΤσΤφΤωΥμΥπΨα'],
  [-90, 'ΑτΔτΚΘΚΟΚΦΚψΛτΡαΡδΡρΡσΡωΦΣΦΧΦλΧτΨδ'],
  [-80, 'ΓμΡλΡφΣτΤδΤμΤςΥδΥηΥκΥψΧΦλτχλψλ'],
  [-70, 'ΘΥΚγΚυΟΥΡςζτλννλ'],
  [-59, 'ΑγΔγΘΑΘΔΘΛΘΣΚδΚςΛγΟΑΟΔΟΛΟΣΤιΥΘΥΟΥιΥυΧιζνοχ'],
  [-49, 'ΑνΑχΓΦΓδΔνΔχΚσΚφΛνΛχΦΑΦΔΦΛδχζγ'],
  [-47, 'ΧΘΧΟ'],
  [-45, 'Κο'],
  [-43, 'ΘΧΟΧ'],
  [-41, 'ΘΖΟΖΧο'],
  [-39, 'ΑΦΒχΓκΔΦΘλΚκΚμΚωΛΦΝΑΝΔΝΛΟλΡοΣΦΣχΤΦΤκΥζΦΖΦΤΧυΧψβτγρζςζψλχογφχχδωχ'],
  [-33, 'ΑΘΑΟΔΘΔΟΖΘΖΟΛΘΛΟ'],
  [-29, 'ΘΤΚαΚθΞλΟΤΤΘΤΟβχδγζσλψρχ'],
  [-27, 'ΒΑΒΔΒΛ'],
  [-23, 'ΒΧ'],
  [-18, 'ΑψΓΘΓΟΓΩΓπΔψΚιΛψΣλΤζγδδπδτζαζδζοζυζφζωυχχεχω'],
  [-16, 'ΑοΔοΛοΡΧ'],
  [-14, 'ΒΖΒΤΕΑΕΔΕΛ'],
  [-12, 'ΝΧ'],
  [-10, 'ΕοΚΤ'],
  [-8, 'ΑθΑυΒΥΔθΔυΕΧΛθΛυτδχα'],
  [12, 'ΑΩΓΖΔΩΕΤΛΩκακδνξνρ'],
  [23, 'ΑλΔλΚΖΛλΣΞΤΧΤηΤπΤτΤυΥΤνανςνσπππτσντττχ'],
  [33, 'ΑΣΓξΔΣΚΣΚΧΚλΛΣΤΤΧΑΧΔΧΛΧΣγτνονφσχχυ'],
  [43, 'ΑΧΓΤΓΥΓυΔΧΛΧΤΥΧΤΩΑΩΔΩΛγπκοκςκσκφκωνωσγτν'],
  [53, 'ιλλλτγχχ'],
  [63, 'κλπγ'],
]
// The regular Cambria text face shares the Greek pairs above.
// Both italic cuts share one table. Include the pairs with quotes
// when the entire word can be measured in this face.
// prettier-ignore
const greekQuotations: [number, string][] = [
  [-272, '”Α”Δ”Λ’Α’Δ’Λ'],
  [-250, '“Α“Δ“Λ‘Α‘Δ‘Λ'],
  [-190, 'Α”Α’Δ”Δ’Λ”Λ’'],
  [-180, 'Α“Α‘Δ“Δ‘Λ“Λ‘'],
  [-100, 'ω“ω‘'],
  [-59, 'ο“ο”ο‘ο’'],
  [-39, 'ρ“ρ‘ω”ω’'],
  [43, 'Τ”Τ’'],
  [84, 'Γ”Γ’“Τ‘Τ'],
]
// prettier-ignore
const greekItalic: [number, string][] = [
  [-231, '”Α”Δ”Λ’Α’Δ’Λ'],
  [-219, '“Α“Δ“Λ‘Α‘Δ‘Λ'],
  [-215, 'Υα'],
  [-195, 'ΓαΥρ'],
  [-190, 'Α”Α’Δ”Δ’Λ”Λ’'],
  [-184, 'ΑΥΓΑΓΔΓΛΔΥΛΥΥσΥφΥωλτ'],
  [-180, 'Α“Α‘Δ“Δ‘Λ“Λ‘'],
  [-174, 'ΓρΓωΚτ'],
  [-172, 'ΑΤΔΤΛΤ'],
  [-164, 'ΤαΥπΥτΥχΥςΧτ'],
  [-163, 'ΑΨΔΨΛΨ'],
  [-160, 'ΤΑΤΔΤΛλν'],
  [-154, 'ΓσΤωΦΥζτ'],
  [-153, 'ΤρΥΑΥΔΥΛ'],
  [-143, 'ΓφΚΦΤσΥεΥο'],
  [-139, 'Το'],
  [-133, 'ΓτΥι'],
  [-123, 'ΑτΓοΔτΛτΤμΥηΥψΦΤΨΑΨΔΨΛζωτδ'],
  [-122, 'Τς'],
  [-113, 'ΑγΓςΔγΚγΛγΡΑΡΔΡΛΤιΥδΥμΦΧζγζφτω'],
  [-110, 'ΧΦ'],
  [-102, 'Τφζο'],
  [-100, 'λυλψ'],
  [-93, 'τα'],
  [-92, 'ΑΦΓδΓεΓιΓπΔΦΘΥΛΦΟΥΡρΣτΤπΥΦζαζσζψ'],
  [-82, 'ΑχΓΩΓγΔχΚδΛχΡδΤγΤδΤεΤτΥυδτζνζςκδσττρυτχδωτω“ω”ω‘ω’'],
  [-80, 'ΓμΚω'],
  [-76, 'ΑΘΑΟΔΘΔΟΛΘΛΟΧΘΧΟ'],
  [-74, 'ΚΘΚΟ'],
  [-72, 'Ψστσφτ'],
  [-71, 'ΒΥΣΦ'],
  [-70, 'ΚφΦΣ'],
  [-68, 'ΘΤΟΤ'],
  [-62, 'Ψα'],
  [-61, 'ΓΦΖΤΘΧΟΧΡαΡσΥΘΥΟΦΖΧψΨδΨωζδζυσπτφυγ'],
  [-59, 'Χο'],
  [-51, 'ΑνΑψΓΖΓΘΓΟΓχΔνΔψΚθΚοΚψΚςΛνΛψΡωΡςΤΦΤχΥκΦΑΦΔΦΛΨοΨφβτγρλχνρξαοτρττοττυχωγ'],
  [-45, 'ΡΧ'],
  [-42, 'Ρλχα'],
  [-41, 'ΑΩΑθΑυΓΤΓκΓυΓψΔΩΔθΔυΚαΚιΚσΚυΛΩΛθΛυΡφΣΘΣΟΣχΤκΤυΤψΦλΧιΨςδγδχκακοκωξδξοξσξφξωπτργρχρ“ρ”ρ‘ρ’υπφγφχφ“φ”φ‘φ’χλχσχωψλωχ'],
  [-40, 'ΘΣΚκΟΣΤζΥζΧυδπ'],
  [-39, 'ΝΑΝΔΝΛ'],
  [-31, 'ΒΤΕΤΕοΘΑΘΔΘΛΟΑΟΔΟΛΡοκσ'],
  [-29, 'ΖΘΖΟΤΘΤΟ'],
  [-25, 'ΑοΔοΘΖΛοΟΖχε'],
  [-20, 'ΒΨΕΘΕΟαδκφνδνλνξογοχτγυλυ”υ’'],
  [-12, 'ΒΧΝΧ'],
  [-10, 'ΚΤΤΧΧΤ'],
  [10, 'ΒΑΒΔΒΛ'],
  [16, 'ΡΘΡΟ'],
  [20, 'ΚΧΞλ'],
  [40, 'ΚΣΧΣχυ'],
  [41, 'Γ”Γ’ΓϊΕϊΖϊΞϊΤϊΥϊ'],
  [51, 'ΚλΚϊΧϊ'],
  [60, 'ιλχχϊλ'],
  [61, 'ζϊ'],
]
// prettier-ignore
const greekBold: [number, string][] = [
  [-272, '”Α”Δ”Λ’Α’Δ’Λ'],
  [-246, 'Υρ'],
  [-240, '“Α“Δ“Λ‘Α‘Δ‘Λ'],
  [-236, 'ΓΑΓΔΓΛΥφ'],
  [-227, 'ΤΑΤΔΤΛ'],
  [-215, 'ΓαΥσΥωΨΑΨΔΨΛ'],
  [-205, 'ΓρΤρΥς'],
  [-195, 'Υοζτ'],
  [-188, 'ΡΑΡΔΡΛ'],
  [-184, 'ΓφΓωΤαΤφΤωΥΑΥΔΥΛΥαΥμΥπΥτ'],
  [-180, 'Α”Α’Δ”Δ’Λ”Λ’Το'],
  [-166, 'ΑΤΔΤΛΤ'],
  [-164, 'ΓοΓσΤσΤςΥεΥιΥυΥχ'],
  [-160, 'Α“Α‘Δ“Δ‘Λ“Λ‘'],
  [-154, 'ΥψΧτ'],
  [-153, 'ζυ'],
  [-143, 'ζν'],
  [-133, 'ΑΨΓςΔΨΚτΛΨΤεΤτΥδΥκλτ'],
  [-123, 'ΑΥΓδΓεΓτΔΥΛΥΡλΡρΤγΤιΤμΤυΨφζγ'],
  [-120, 'ζψ'],
  [-113, 'ΤΦΤδΤχΨαΨωζοζς'],
  [-112, 'ΧΦ'],
  [-103, 'τρ'],
  [-102, 'ΑγΑτΓΦΔγΔτΚγΛγΛτΡφΤπΥΦΥηΦΥΦΧΨοΨσζωτδτστφχλ'],
  [-92, 'ΑνΔνΘΥΛνΟΥΡδΡωΤηΥΘΥΟΦΑΦΔΦΛΨςζδ'],
  [-82, 'ΓΘΓΟΓΩΓιΓμΓπΓυΘλΚΦΚυΟλΡαΡσΣτΤψΥζΦΤΨδζαζσζφλντατοψλ'],
  [-76, 'ΘΑΘΔΘΛΟΑΟΔΟΛ'],
  [-72, 'ΡςΤζΤκΦλΧΘΧΟξδξστωχαωτςω'],
  [-71, 'ΑΦΔΦΛΦ'],
  [-68, 'ΘΧΟΧ'],
  [-62, 'γρνρχδ'],
  [-61, 'Χυβτδτνλςδ'],
  [-60, 'ΣΦ'],
  [-59, 'ΚΘΚΟ'],
  [-57, 'ΤΘΤΟ'],
  [-52, 'χφ'],
  [-51, 'ΑυΓΖΓκΔυΖΤΚδΚθΚςΛυΡοΧΤδγδχκςξαξφργρχυλυτωγςαςσςφ'],
  [-47, 'ΘΤΟΤ'],
  [-43, 'ΑΘΑΟΔΘΔΟΛΘΛΟ'],
  [-42, 'χω'],
  [-41, 'ΑχΑψΓΤΓγΓηΓχΔχΔψΕΤΘΣΚΨΚαΚιΚκΚσΚφΚψΚωΛχΛψΟΣΣχΤΧΤξΥΤΥξΦΖΦΣΧοΧψβχγδδπδ“δ‘κακδκοκσκφκωλυλχλψνσνφξοξωοτοχο“ο”ο‘ο’ρττνττυπυχφτωπωχω“ω”ω‘ω’ςο'],
  [-39, 'ΝΑΝΔΝΛ'],
  [-35, 'ΘΖΚοΟΖ'],
  [-33, 'ΒΧ'],
  [-31, 'ΒΥΖΘΖΟχο'],
  [-27, 'ΑοΒΑΒΔΒΛΔοΛο'],
  [-21, 'χεχσχς'],
  [-20, 'ΑθΒχΔθΕΘΕΟΚμΛθΧιαφαςνςογυγφχ'],
  [-18, 'ΤΖ'],
  [-16, 'ΡΧ'],
  [-14, 'ΒΖΒΤΕΑΕΔΕΛΡΘΡΟ'],
  [-12, 'ΝΧ'],
  [-10, 'ΕοΚΤαδ'],
  [20, 'ΕϊΧΣΧϊζϊιλυ“υ‘'],
  [41, 'ΖϊΚΣΚΧΚλπγ'],
  [51, 'Κϊχχ'],
  [61, 'ΓϊΤϊ'],
  [82, 'Γ”Γ’Τ”Τ’Υϊ“Τ‘Τϊλ'],
]

// Cambria advances in the same Cyrillic order as Calibri above.
// prettier-ignore
const cambriaCyrillic = [
  [
    1276, 1227, 1252, 1094, 1341, 1178, 1178, 1890, 1112, 1417, 1417, 1331,
    1388, 1670, 1406, 1338, 1381, 1163, 1152, 1214, 1229, 1595, 1170, 1376,
    1282, 1898, 1898, 1499, 1741, 1223, 1174, 1886, 1292, 1000, 1108, 1071,
    915, 1143, 999, 999, 1462, 938, 1208, 1208, 1106, 1145, 1378, 1206,
    1087, 1161, 1139, 903, 1047, 1032, 1403, 990, 1167, 1087, 1640, 1640,
    1264, 1532, 1053, 963, 1571, 1087,
  ],
  [
    1205, 1210, 1221, 1085, 1309, 1164, 1164, 1847, 1051, 1387, 1387, 1302,
    1379, 1622, 1370, 1273, 1352, 1137, 1105, 1175, 1143, 1510, 1116, 1345,
    1202, 1866, 1866, 1461, 1732, 1204, 1124, 1835, 1247, 1077, 1013, 1014,
    874, 1063, 936, 936, 1794, 864, 1096, 1096, 1016, 1122, 1434, 1109,
    1038, 1096, 1079, 887, 1636, 942, 1490, 920, 1116, 1029, 1556, 1576,
    1123, 1471, 1013, 904, 1491, 1061,
  ],
  [
    1335, 1319, 1334, 1119, 1392, 1183, 1183, 1926, 1104, 1498, 1498, 1380,
    1459, 1733, 1478, 1424, 1448, 1257, 1174, 1309, 1266, 1622, 1267, 1475,
    1396, 2080, 2107, 1611, 1935, 1314, 1169, 1994, 1380, 1096, 1161, 1140,
    967, 1224, 1087, 1087, 1607, 982, 1291, 1291, 1211, 1247, 1440, 1268,
    1166, 1231, 1223, 960, 1067, 1087, 1534, 1076, 1257, 1222, 1793, 1819,
    1312, 1646, 1105, 1010, 1619, 1173,
  ],
  [
    1258, 1261, 1280, 1083, 1335, 1150, 1150, 1880, 1082, 1443, 1443, 1353,
    1416, 1676, 1415, 1383, 1399, 1221, 1130, 1234, 1203, 1668, 1200, 1416,
    1333, 2003, 2019, 1513, 1827, 1263, 1152, 1905, 1309, 1167, 1129, 1129,
    967, 1136, 1021, 1021, 2209, 1047, 1197, 1197, 1182, 1220, 1660, 1203,
    1106, 1199, 1170, 926, 1774, 1024, 1654, 989, 1197, 1168, 1733, 1733,
    1210, 1622, 1064, 961, 1566, 1181,
  ],
]

// Regular, italic and bold. Bold italic shares the italic pairs.
// prettier-ignore
const cyrillicPairs: [number, string, string, string][] = [
  [-367, '', '', 'УдУл'],
  [-315, '', '”Л’Л', ''],
  [-305, '', '', 'УЛ'],
  [-295, '', 'ГЛ', 'ГЛ“Л‘Л'],
  [-285, '“Л‘Л', 'РЛУЛ“Л‘Л', 'Гд'],
  [-274, '', '', 'ГлРЛУя'],
  [-272, '”А’А', '', '”А’А'],
  [-264, '', 'Гл', 'УАУДУеУоУс'],
  [-254, 'Уд', '', ''],
  [-250, '“А‘А', '', ''],
  [-246, '', 'Ул', ''],
  [-244, '“Д”Л‘Д’Л', '', 'ГДЪТЪЪЬТЬЪ”Л’Л'],
  [-240, '', '', '“А‘А'],
  [-233, 'УАУДУЛ', 'ГДУДЪТЪЪЬТЬЪ', 'ТлУа'],
  [-231, '', '”А’А', ''],
  [-227, '', '', 'ТА'],
  [-224, '', '', 'ГА'],
  [-223, 'ГЛУлУяЪТЬТ', 'АЧ', 'АЧТяУф'],
  [-219, '', '“А‘А', ''],
  [-215, '', 'Рл', ''],
  [-213, 'Гл', '”Д’Д', 'РДРдРлТЛТд'],
  [-205, '', 'Тл', ''],
  [-203, 'ГДГдРЛТлУаУеУёУоУс”Д”е”ё”о”с”ф’Д’е’ё’о’с’ф', 'УА', 'УвУгУиУйУкУмУнУпУцУшУщУыУьУю“Д”Д‘Д’Д'],
  [-193, '', 'ГАРД', ''],
  [-192, '', 'ЪЧЬЧ', ''],
  [-190, 'А”А’', 'А”А’', ''],
  [-188, '', '', 'РА'],
  [-182, 'ТдУф', 'ГаГвГеГоГсГф', 'ГфКчТфЪЧЬЧгл'],
  [-180, 'А“А‘', 'А“А‘', 'А”А’ГеГоГсТеТоТс'],
  [-172, '', 'АТАЪТЛУаУвУеУоУсУф“Д‘Д', 'АЪУр'],
  [-166, 'ТеТёТоТс', '', 'АТ'],
  [-162, 'АЧГАГеГёГоГсРДТАЪЪЬЪ', 'Гё”а”в”е”о”с”ф’а’в’е’о’с’ф', 'ЖчТДУх”е”о”с’е’о’с'],
  [-160, 'Та', 'ТА', 'А“А‘ГаТа'],
  [-152, 'РлТЛФД', '', 'гдудул'],
  [-150, '', 'Гя', ''],
  [-144, '', '', 'Гя'],
  [-143, 'РА', '', ''],
  [-141, 'РдТДТфФд', '', 'ГёУёФДФЛФдтдъчьч'],
  [-139, '', 'ТаТвТеТоТсТф', ''],
  [-131, 'КчФЛЪЧЬЧ', 'ГдГэТДУяул', '”ф’ф'],
  [-130, '', 'ФТФЪ', ''],
  [-123, '', 'Уё', ''],
  [-121, 'АТГяУвУгУиУйУкУмУнУпУхУцУшУщУыУьУюф“ф‘“е“ё“о“с“ф‘е‘ё‘о‘с‘ф', 'ТяУд”ё’ё', 'Тэ'],
  [-120, '', 'ЖФКФъъьъ', ''],
  [-113, '', 'АФРА', ''],
  [-111, 'ГфТяФХуд', 'ЖаЖвЖеЖоЖсЖфКаКвКеКоКсКфТэ', 'ОДТёФХХФЭДЮДтлътъъьтьъ'],
  [-110, '', 'ФЛФУХФ', ''],
  [-102, '', 'Тж', ''],
  [-101, '', '', 'УОУС'],
  [-100, 'ОДОЛУрФАФУЭДЭЛЮДЮЛгдглтлъуъчъъьуьчьъ', 'ЖчКчСФУх“а“в“е“о“с“ф‘а‘в‘е‘о‘с‘ф', 'БЧГФОЛФТФЪЭЛЮЛодрдэдюд“е“о“с”а‘е‘о‘с’а'],
  [-92, '', '', 'Ау'],
  [-90, 'ЖчХутд', 'ЖёКёОДТдЭДЮДо”о’р”р’ф”ф’ъчьчэ”э’ю”ю’', 'ТФТЯФАФУХу'],
  [-86, '', 'Ау', ''],
  [-84, 'Ау', '', ''],
  [-81, '', '', 'Тч'],
  [-80, 'АЪГаулф”ф’ътьт”а’а', 'РУУкУнУпУрУтУюФДо“о‘р“р‘ф“ф‘э“э‘ю“ю‘', 'ГэТжбдф“ф‘ъуьу“ф”ё‘ф’ё'],
  [-79, '', '', 'КФ'],
  [-76, '', 'АОАСХОХС', 'ОАЭАЮА'],
  [-75, '', 'ГЯ', ''],
  [-72, '', 'СОСС', 'ХОХС'],
  [-70, 'ТхУОУСФЖФТФЪфд', 'БЧЖОЖСЖуКОКСКуРЗФЖФХ', 'ГвГгГиГйГкГмГнГпГцГшГщГыГьГюОУТвТгТиТйТкТмТнТпТхТцТшТщТыТьТюЭУЮУачдч'],
  [-69, '', '', 'АФЖФ'],
  [-68, '', 'ОТОЪЭТЭЪЮТЮЪ', 'ОХЭХЮХ'],
  [-66, 'Тр', '', 'Трау'],
  [-61, '', 'ВТВЪЗТЗЪОХЭХЮХ', ''],
  [-60, '', 'ЖдЖжКдКжОУЭУЮУ', 'ГЯГрЗЧ'],
  [-59, 'АФКеКёКоКсОАОЖОУТЯХФЭАЭЖЭУЮАЮЖЮУа“а”а‘а’бдо“о”о‘о’р“р”р‘р’э“э”э‘э’ю“ю”ю‘ю’', 'ВЧЖбЗЧКбУОУСХаХвХеХоХсХфъуьу', 'РфСФХЪ'],
  [-57, '', '', 'ТОТС'],
  [-55, '', 'Ху', ''],
  [-53, '', '', 'хехёхохс'],
  [-51, '', '', 'РеРёРоРс'],
  [-50, '', 'ГФФЗЦЧЩЧЪъЬъ', 'ГОГС'],
  [-49, 'ГЯЗОЗСКФКбТуодрдэдюд', 'АдЕДЁДРЖРдСъТФ“Ф‘Ф', 'ВЧЖОЖСЖЧЖуКОКСКЧКеКёКоКсРаТтТуФЖФЗЪтЪъЬтЬъа“а”а‘а’жчкекёкокскчфдф”ф’“ё‘ё'],
  [-48, '', '', 'ОЪЭЪЮЪ'],
  [-47, 'ХОХС', '', 'ОТЭТЮТ'],
  [-45, 'хехёхохс', 'РХ', ''],
  [-44, '', '', 'уауеуёуоус'],
  [-43, 'ОХЭХЮХуа', '', 'АОАСоуруэуюу'],
  [-41, 'ГФЕуЁуРаХеХёХоХсаууеуёуоус', 'ТкТнТпТрТтТю', 'ЕуЁуХеХёХоХсехёхо“о”о‘о’р“р”р‘р’э“э”э‘э’ю“ю”ю‘ю’'],
  [-40, '', 'ГкГнГпГрГтГюОЛТЯЭЛЮЛпътъ', 'ГхГчОЖТъЭЖЮЖ'],
  [-39, 'ГОГСГвГгГиГйГкГмГнГпГцГшГщГыГьГюЖОЖСЖФЖуЗТКОКСКуРеРёРоРсРфачтяфтфх“Ф‘Ф', 'БъГУЪФЬФбжбъжажвжежёжожсжфзчкдожржфжхдэжюж', 'БтБъЕДЁДЗЪКбКуРУСтСъТТТЪУТУЪЦЧЩЧбжбтбъвчгажежёжожсжфкфожржтетётотсуффжфтфъхфэжюж'],
  [-35, '', 'ХкХнХпХрХтХю', 'еуёуохрхэхюх'],
  [-33, 'АОАС', '', 'ВХ'],
  [-31, 'Суоуохрурхэуэхюуюх', 'ЕТЕЪЕаЕвЕеЕоЕсЕфЁТЁЪЁаЁвЁеЁоЁсЁфОАРаРвРеРоРсРфСаСвСеСоСсСфТхЭАЮАохрхфхэхюх', 'СОСССу'],
  [-30, '', 'ГхОЖФлЭЖЮЖ', 'Гтгя'],
  [-29, 'ВЧГрГчЗФКфОТОЪТОТСТФТвТгТиТйТкТмТнТпТцТшТщТыТьТэТюЭТЭЪЮТЮЪгфотоъртръфъхацчщчэтэъютюъ', 'БФТОТСЦФЩФждпуту', 'БОБСЗТКфРЖРЗгегёгогсгфзчтфха'],
  [-28, '', 'ГОГСФА', ''],
  [-27, 'ВА', '', 'АеАёАоАсВА'],
  [-26, '', 'оъръфъэъюъ', ''],
  [-25, 'ехёх', 'АаАвАеАоАсАфоуруфуэуюу', ''],
  [-24, '', 'ВХЗХ', ''],
  [-23, 'ВХ', '', ''],
  [-20, 'ВуХреуёу', 'АкАнАпАрАтАюЕОЕСЁОЁСЖЧКЧСТСЪСкСнСпСрСтСюкаквкекёкокскфхахвхехохсхфхх', 'ВуЕОЕСЁОЁСХртяхч'],
  [-18, 'БтГтГхГэЗЧЗЪТчФаЦФЩФбъжежёжожсжфзчкекёкокскфожржуффжхфэжюж', 'ЦдЩдвчвъ', 'ЗОЗСКдЪОЪСЬОЬСфхцчщч'],
  [-16, 'АеАёАоАсРХ', '', 'РХ'],
  [-15, '', 'уд', 'отоъртръэтэъютюъ'],
  [-14, 'ВТЕАЁА', 'ехёх', 'ВТВЪЕАЁАРОРССеСёСоСс'],
  [-12, 'СОСС', '', 'сесёсосс'],
  [-10, 'ЕеЕёЕоЕсЁеЁёЁоЁс', 'ТХХТХЪауиуйулумунусасвсесосссфуаувуеуоусуфухчушуыуяу', 'АрЕеЕёЕоЕсЁеЁёЁоЁс'],
  [2, 'АЖАЛРЖРОРСРУСтСъТХТжТтТъФЗЪОЪСЪФЬОЬСЬФбжбтвтвчвъгагегёгогсгяоаратетётотстттфтъфаъеъёъоъсъфьеьёьоьсьфэаюа“О“С‘О‘С', '', ''],
  [10, '', 'ВАЗАсу', ''],
  [12, 'БъЕЖЕХЁЖЁХЖдКЛКдЦЧЩЧдчутуъхлхч', '', ''],
  [16, '', 'РОРС', ''],
  [20, '', 'ВуЗуФаФвФеФоФсФф', 'у“у‘'],
  [23, 'АжАлБФВЪГъЕЛЁЛЖАЖДЖЖЖЛЖХЖЧЖЯЖхКЧКжКлРЗРФСФУЖЦЛЦдЦлЩЛЩдЩлЪтЪъЬтЬъжлкдтухд', '', 'ЦДЩД'],
  [30, '', 'клхл', ''],
  [31, 'у”у’', 'ОуЭуЮу', 'у”у’'],
  [33, 'БОБСБЧЕДЁДЖжЖлКХУТжджжжчкжклкч', 'УЖЦДЩД', ''],
  [43, 'АДГТГУГЪКДКЖКЯТТТЪУЪХТХЪЦДЩДгтгъдл', '', ''],
  [55, '', 'Ру', ''],
  [63, 'СЖХЖХЛ', '', ''],
  [74, 'АдХД', '', ''],
  [82, '', 'ХЖ', ''],
  [84, 'Т”Т’“Т“Ъ”Т”Ъ‘Т‘Ъ’Т’Ъ', '', ''],
]

// Classic Cambria Italic uses a different set of pair adjustments.
// Measured over repeated pairs, in the same 2048-unit em.
const classicCyrillic: Readonly<Record<string, number>> = {
  ГА: -148,
  ГД: -148,
  ГЛ: -227,
  ГС: -4,
  ГО: -5,
  ГЯ: -26,
  АТ: -163,
  АФ: -73,
  АЧ: -117,
  АЪ: -163,
  ТА: -125,
  ТО: -21,
  ТС: -22,
  Те: -146,
  То: -146,
  ФХ: -46,
  ФТ: -83,
  ФУ: -55,
  ЦЧ: 5,
  кл: 6,
  фх: -14,
  ту: -39,
}

function addGreek(target: Map<string, number>, rows: [number, string][]) {
  for (const [amount, names] of rows)
    for (let i = 0; i < names.length; i += 2) target.set(names.slice(i, i + 2), amount / 2048)
}
const cambriaProfiles: LatinWidths[] = []
const unaccented = new Map(Array.from(greekAccents, (ch) => [ch, ch.normalize('NFD')[0]]))

export function cambriaScriptWidths({ bold, italic }: FontIdentity, modern: boolean) {
  const cut = Number(bold) * 2 + Number(italic)
  const index = cut + (modern ? 4 : 0)
  const cached = cambriaProfiles[index]
  if (cached) return cached
  const widths = cambriaWidths[cut]
  let greek: Map<string, number> | undefined
  const cyrillicPair = cambriaKerning(italic ? 2 : bold ? 3 : 1, cyrillicPairs)
  // Accented letters generally use the same pairs as the base.
  // Diaeresis above iota needs clearance in bold and italic.
  const base = (ch: string) =>
    cut && (ch === 'ΐ' || ch === 'ϊ') ? 'ϊ' : (unaccented.get(ch) ?? ch)
  const pair = (left: number, right: number) => {
    if (left < 128 || right < 128) return widths.classicPair!(left, right)
    if ((left >= 0x400 && left < 0x500) || (right >= 0x400 && right < 0x500)) {
      if (!modern && cut === 1) {
        const value = classicCyrillic[String.fromCharCode(left, right)]
        if (value !== undefined) return value / 2048
      }
      return cyrillicPair(left, right)
    }
    if (!greek) {
      greek = new Map()
      addGreek(greek, italic ? greekItalic : bold ? greekBold : greekPairs)
      if (!cut) addGreek(greek, greekQuotations)
      // Classic italic has lighter pair adjustments.
      if (!modern && cut === 1) {
        greek.set('Υα', -153 / 2048)
        greek.set('ΑΤ', -162 / 2048)
        greek.set('ΤΑ', -151 / 2048)
      }
    }
    const first = String.fromCharCode(left)
    const second = String.fromCharCode(right)
    // A leading accent can block a pair with the preceding letter.
    if (
      'ΈΉΊΌΎ'.includes(second) ||
      (second === 'Ώ' && (!modern || cut !== 0)) ||
      (second === 'Ά' && (bold || (modern && italic)))
    )
      return 0
    return greek.get(base(first) + base(second)) ?? 0
  }
  return (cambriaProfiles[index] = {
    ...widths,
    symbols: {
      ...widths.symbols,
      ...Object.fromEntries(Array.from(cyrillic, (ch, i) => [ch, cambriaCyrillic[cut][i]])),
      ...same('‘’', [453, 437, 481, 467][cut]),
      ...same('“”', [769, 751, 815, 817][cut]),
      // Classic Word uses a wider capital omega with tonos in regular.
      ...(!modern && !cut ? { Ώ: 1549 } : {}),
    },
    classicPair: pair,
    substitutePair: pair,
  })
}

let authoredMath: LatinWidths | undefined

// Use shared text advances for a missing or verified Cambria Math
// cut. Slide layout also applies per-character device rounding.
export function wordMathWidths(identity: FontIdentity, fonts: Fonts, device = false) {
  const { name, alias, embedded } = identity
  if (alias || embedded) return
  const cells = documentCells(fonts)
  if (cells.declaredCss(name)) return
  const missing = cells.missingLatin(identity)
  const cut = device ? 2 * Number(identity.bold) + Number(identity.italic) : 0
  if (
    !missing &&
    !cells.matchesSymbolFace(
      name,
      'Wim0(+⇒№ψλ',
      [1887, 569, 1704, 1134, 850, 1530, 1773, 2127, 1473, 999],
      cut,
    )
  )
    return
  const table = (authoredMath ??= mathText())
  if (device && !missing) {
    // Synthetic styles share one upright design. Check both cuts and
    // pair positioning before replacing an installed face's shaping.
    if (
      !cells.matchesAscii(name, 0, table, true) ||
      !cells.matchesAscii(name, cut, table, true) ||
      !cells.matchesClassic(identity, table)
    )
      return
  }
  return table
}

// ASCII metrics follow regular Cambria except for parentheses and
// the wider mathematical operators.
function mathText(): LatinWidths {
  const regular = cambriaWidths[0]
  const ascii = [...regular.ascii]
  for (const ch of '()') ascii[ch.charCodeAt(0) - 32] = 850
  for (const ch of '+=') ascii[ch.charCodeAt(0) - 32] = 1530
  for (const ch of '<>') ascii[ch.charCodeAt(0) - 32] = 1534
  const math = mathSymbols()
  const pairs = new Map<string, number>()
  addGreek(pairs, greekPairs)
  const pair = (left: number, right: number) =>
    pairs.get(String.fromCharCode(left, right)) ?? regular.substitutePair!(left, right)
  return {
    ...regular,
    ...math,
    ascii,
    yen: regular.yen,
    classicPair: pair,
    substitutePair: pair,
    symbols: {
      ...math.symbols,
      ...same('¬±÷', 1530),
      ...same('‘’', 453),
      ...same('“”', 769),
      '€': 1287,
      '¯': 583,
      '…': 1540,
    },
  }
}

export function wordSymbolSlot(identity: FontIdentity, fonts: Fonts, ch: string, authored: string) {
  const { alias, embedded, name } = identity
  if (alias || embedded) return
  const cells = documentCells(fonts)
  if (cells.declaredCss(name) || (name === 'Calibri' && cells.declaredCss('Carlito'))) return
  const widths = symbolWidths(identity)
  if (!widths) return
  // The host normally measures a present substitute. Matching Cambria
  // cuts and Segoe UI Symbol use design advances for carried glyphs,
  // including fractional sizes that round differently on the canvas.
  const use =
    cells.missingLatin(identity) ||
    (name === 'Cambria' && ch !== '·' && cells.matchesOffice(identity, widths)) ||
    (name === 'Segoe UI Symbol' &&
      cells.matchesSymbolFace(name, 'Wim0★→', [1913, 496, 1764, 1104, 1706, 1767])) ||
    (name === 'Times New Roman' && cells.localFamily(name) && cells.missingSymbol(identity, ch)) ||
    (name === 'Cambria Math' &&
      cells.matchesOffice({ ...identity, bold: false, italic: false }, cambriaWidths[0]))
  if (use && name === 'Microsoft YaHei' && !missingAsian(identity, fonts, name, '微软雅黑')) return
  return {
    widths: use ? widths : undefined,
    symbols: authored.trim().toLowerCase() === name.toLowerCase() ? undefined : widths.symbols,
  }
}
