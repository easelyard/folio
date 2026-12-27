import { documentCells } from './fallback.js'
import { cambriaWidths, extendedLatin, latinWidths, type LatinWidths } from './latinWidths.js'
import type { FontIdentity } from './metrics.js'
import { missingAsian } from './wordAsianWidths.js'

type Fonts = ReadonlyMap<string, string>

// High ANSI marks that can use a different face and line cell.
// Only consider families and marks with known Word fallback choices.
const shapes = '▪○◦■●▶‣'
const wordMarks = new Map([
  ['bell mt', '·' + shapes],
  ['cambria', shapes],
  ['century gothic', shapes],
  ['french script mt', shapes],
  ['freestyle script', shapes + '‧▲◆✓★→−↑↓↔↕◎◇'],
  ['juice itc', shapes + '‧▲◆✓★→↑↓↔↕◎◇'],
  ['times new roman', '‧‣◆✓★◎◇'],
  ['lucida sans typewriter', '·‧‣◦○▲◆✓★→−↑↓↔↕◎◇'],
  ['consolas', '‧‣◆✓★◎◇'],
  ['cascadia code', '‧‣★'],
  ['calibri', '∙‧‣◦○▲◆✓★→↑↓↔↕◎◇∞'],
])

const extendedRange = /[\u0100-\u024f\u1e00-\u1eff]/u
const isExtended = (ch: string) => extendedRange.test(ch) && extendedLatin().includes(ch)
const candidates = new Set(Array.from(wordMarks.values()).join(''))
export function wordSymbolCandidate(ch: string) {
  return candidates.has(ch) || extendedRange.test(ch)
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
  if (!wordMarks.get(source)?.includes(ch) && !letter) return
  const writer = source === 'lucida sans typewriter'
  if (writer && ch === '·' && italic && !bold) return
  const cells = documentCells(fonts)
  // A Latin subset of Carlito can send extended letters and
  // symbols to Arial. Preserve the caller's own face declarations.
  if (source === 'calibri' && (letter || '∙◦○→↑↓↔↕∞'.includes(ch)))
    return cells.missingLatin(identity) && !cells.declaredCss('Carlito') ? 'Calibri' : undefined
  const widths = latinWidths(identity, fonts, false)
  if (!registered && cells.missingLatin(identity)) {
    if (ch !== '·' && widths?.symbols?.[ch]) return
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
    } else if (!cells.missingSymbol(identity, ch)) return
  }
  if (letter) return writer || source === 'cascadia code' ? 'Calibri' : 'Cambria'
  if (ch === '·') return writer ? 'Calibri' : 'Cambria'
  if (ch === '‧' && source !== 'times new roman') return 'Microsoft YaHei'
  if (ch === '▲' && source === 'calibri') return 'Arial'
  if ('▶◆−◎◇'.includes(ch)) return 'Cambria Math'
  if (writer && '◦○▲→↑↓↔↕'.includes(ch)) return 'Courier New'
  if (
    writer ||
    '✓★'.includes(ch) ||
    (ch === '‣' && /^(?:century gothic|calibri|consolas|cascadia code)$/.test(source))
  )
    return 'Segoe UI Symbol'
  return 'Times New Roman'
}

// Nominal advances (2048/em) for the bases of Calibri's precomposed
// letters. Order A–Z, a–z in regular, italic, bold, bold italic.
// prettier-ignore
const calibriBases = [
  [
    1185, 1114, 1092, 1260, 1000, 941, 1292, 1276, 516, 653, 1064, 861, 1751,
    1322, 1356, 1058, 1378, 1112, 941, 998, 1314, 1162, 1822, 1063, 998, 959,
    981, 1076, 866, 1076, 1019, 625, 964, 1076, 470, 490, 931, 470, 1636,
    1076, 1080, 1076, 1076, 714, 801, 686, 1076, 925, 1464, 887, 927, 809,
  ],
  [
    1185, 1114, 1070, 1260, 1000, 941, 1292, 1276, 516, 653, 1064, 861, 1751,
    1320, 1340, 1058, 1360, 1112, 926, 998, 1314, 1162, 1823, 1063, 998, 959,
    1053, 1053, 852, 1053, 978, 625, 1053, 1053, 470, 490, 931, 470, 1620,
    1053, 1051, 1053, 1053, 702, 797, 686, 1053, 913, 1464, 887, 916, 809,
  ],
  [
    1241, 1148, 1084, 1291, 999, 940, 1305, 1292, 546, 678, 1120, 866, 1790,
    1349, 1385, 1090, 1405, 1153, 968, 1014, 1337, 1211, 1856, 1128, 1064, 979,
    1011, 1099, 857, 1099, 1031, 648, 971, 1099, 503, 523, 983, 503, 1666,
    1099, 1101, 1099, 1099, 728, 817, 710, 1099, 969, 1526, 941, 970, 814,
  ],
  [
    1241, 1148, 1062, 1291, 999, 940, 1305, 1292, 546, 678, 1120, 866, 1790,
    1344, 1369, 1090, 1387, 1153, 953, 1014, 1337, 1211, 1857, 1128, 1064, 979,
    1081, 1081, 843, 1081, 1006, 648, 1081, 1080, 503, 523, 983, 503, 1646,
    1080, 1080, 1081, 1081, 721, 807, 710, 1080, 961, 1526, 941, 963, 814,
  ],
]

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
      average: [821, 823, 874, 844][cut],
      symbols: {
        ...same('○■●', 1237),
        ...same('◦▪', 726),
        ...same('↑↓↕', 1024),
        ...same('→↔', 2048),
        '▲': 2027,
        '‧': 512,
        '‣': 717,
        '−': [1155, 1382, 1167, 1241][cut],
      },
    }
  if (name === 'Calibri')
    return {
      ...base,
      average: bold ? 1098 : 1067,
      symbols: {
        ...letters(cut),
        ...same('·∙', bold ? 548 : 517),
        ...same('→↑↓', 1854),
        '◦': 725,
        '○': 1126,
        '∞': bold ? 1716 : 1747,
        '↔': bold ? 2683 : 2638,
        '↕': bold ? 1574 : 1592,
      },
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
  if (name === 'Courier New') return { ...base, average: 1229, symbols: same('◦○▲→−↑↓↔↕', 1229) }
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
        ...same('◦◎◇▲◆', cut === 0 ? 1711 : 1348),
        '↑': cut === 2 ? 1006 : 959,
      },
    }
  }
  // Word keeps the ordinary Cambria Math advance when the device
  // would otherwise compress the glyph in simulated bold.
  if (name === 'Cambria Math')
    return {
      ...base,
      average: 1260,
      simulatedBold: true,
      symbols: {
        ...cambriaWidths[0].symbols,
        ...letters(0, true),
        ...same('◇◆▲◎', 1711),
        ...same('↑↓↕', 959),
        '↔': 1886,
        '→': 1716,
        '−': 1530,
      },
    }
  if (name === 'Segoe UI Symbol')
    return {
      ...base,
      average: 1444,
      simulatedBold: true,
      symbols: {
        ...same('◦○▲◆◇◎', 1764),
        ...same('↑↓↕', 967),
        '·': 444,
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

export function wordSymbolSlot(identity: FontIdentity, fonts: Fonts, ch: string, authored: string) {
  const { alias, embedded, bold, name } = identity
  if (alias || embedded) return
  const cells = documentCells(fonts)
  if (cells.declaredCss(name) || (name === 'Calibri' && cells.declaredCss('Carlito'))) return
  const widths = symbolWidths(identity)
  if (!widths) return
  // Ordinarily the host measures a present substitute. A matching
  // Cambria cut can need a different advance for a carried glyph.
  const use =
    cells.missingLatin(identity) ||
    (name === 'Cambria' && ch !== '·' && cells.matchesOffice(identity, widths)) ||
    (name === 'Times New Roman' && cells.localFamily(name) && cells.missingSymbol(identity, ch)) ||
    (bold &&
      name === 'Cambria Math' &&
      cells.matchesOffice({ ...identity, bold: false, italic: false }, cambriaWidths[0]))
  if (use && name === 'Microsoft YaHei' && !missingAsian(identity, fonts, name, '微软雅黑')) return
  return {
    widths: use ? widths : undefined,
    symbols: authored.trim().toLowerCase() === name.toLowerCase() ? undefined : widths.symbols,
  }
}
