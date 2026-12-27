import {
  embeddedMetrics,
  japaneseFamily,
  substitute,
  type DesignCell,
  type LineMetrics,
} from './family.js'

export type { DesignCell } from './family.js'

// Keep the requested name for CSS and document lookups. The canonical
// family only identifies known metrics, never the browser's fallback.
export interface FontIdentity {
  readonly name: string
  /** The unavailable request when Word or PowerPoint substitutes a known face. */
  readonly missingName?: string
  readonly family?: ReturnType<typeof metricFamily>
  readonly alias?: string
  readonly bold: boolean
  readonly italic: boolean
  readonly embedded?: DesignCell
}

// All lengths are logical CSS pixels. The host supplies the resolved
// CSS stack, tracking and horizontal scale, independent of ink and style.
export interface MeasuredFont {
  readonly identity: FontIdentity
  readonly face: string
  readonly size: number
  readonly spacing: number
  readonly widthScale: number
  readonly kerning?: CanvasFontKerning
  readonly forceLargeEm?: boolean
}

function metricFamily(name: string, bold: boolean) {
  const family = japaneseFamily(name)?.[0]
  if (bold && family === 'Yu Gothic') return 'Yu Gothic Bold'
  if (bold && family === 'Yu Mincho') return 'Yu Mincho Demibold'
  if (family) return family
  if (/^(Microsoft YaHei|微软雅黑)$/i.test(name)) return 'Microsoft YaHei'
  if (/^(Microsoft JhengHei|微軟正黑體)$/i.test(name)) return 'Microsoft JhengHei'
  if (/^(Malgun Gothic|맑은 고딕)$/i.test(name)) return 'Malgun Gothic'
  if (name === '바탕') return 'Batang'
  if (/^MS UI Gothic$/i.test(name)) return 'MS UI Gothic'
  if (/^BIZ UDPゴシック$/i.test(name)) return 'BIZ UDPGothic'
  if (/^(SimSun|宋体)$/i.test(name)) return 'SimSun'
  if (/^(NSimSun|新宋体)$/i.test(name)) return 'NSimSun'
  if (/^(SimHei|黑体)$/i.test(name)) return 'SimHei'
  if (/^(KaiTi|楷体)$/i.test(name)) return 'KaiTi'
  if (/^(FangSong|仿宋)$/i.test(name)) return 'FangSong'
  if (name === '等线') return 'DengXian'
  if (/^Calibri(?: Light)?$/i.test(name)) return 'Calibri'
  if (/^Cambria$/i.test(name)) return 'Cambria'
  if (/^Cambria Math$/i.test(name)) return 'Cambria Math'
  if (/^Georgia$/i.test(name)) return 'Georgia'
  if (/^Century$/i.test(name)) return 'Century'
  if (/^Courier New$/i.test(name)) return 'Courier New'
  if (/^Aptos$/i.test(name)) return 'Aptos'
  if (/^Aptos Display$/i.test(name)) return 'Aptos Display'
  if (/^(Times New Roman|Liberation Serif)$/i.test(name)) return 'Times New Roman'
  if (/^Aptos Narrow$/i.test(name)) return 'Aptos Narrow'
  if (/^Arial$/i.test(name)) return 'Arial'
  if (/^Verdana$/i.test(name)) return 'Verdana'
  if (/^Lucida Sans Typewriter$/i.test(name)) return 'Lucida Sans Typewriter'
  if (/^Wingdings$/i.test(name)) return 'Wingdings'
  if (/^Symbol$/i.test(name)) return 'Symbol'
  return asianNames.get(name.toLowerCase())
}

export function fontIdentity(
  name: string,
  fonts?: ReadonlyMap<string, string>,
  bold = false,
  italic = false,
): FontIdentity {
  const alias = substitute(fonts, name)
  return {
    name,
    family: metricFamily(name.trim(), bold),
    alias,
    bold,
    italic,
    embedded: alias ? embeddedMetrics(fonts, name, bold, italic) : undefined,
  }
}

// Nominal source metrics in em, before a host adds line spacing. Aptos
// uses OS/2 typo metrics. Windows cell bounds exclude any extra leading
// a host may add, and are independent of the text's visible ink.
// Keep measured digit advances at design precision until host rounding.
export const cell = (ascent: number, descent: number, em = 2048): Readonly<LineMetrics> => ({
  ascent: ascent / em,
  leading: (ascent + descent) / em,
})
const aptos = cell(1923, 577)
const calibri = cell(1950, 550)
const segoeUI = cell(2210, 514)
// Cambria Math's typo ascender plus line gap (1593 + 353) matches
// Cambria's Windows ascent for ordinary text.
const cambria = cell(1946, 455)
// These traditional Chinese and Japanese faces share a one-em Windows
// cell. The Chinese group also reports separate external leading.
const fullEm = cell(220, 36, 256)
const chinese = { ...fullEm, externalLeading: 36 / 256 }
const biz = cell(1802, 246)
const kyokasho = cell(1802, 567)
const dengXian = cell(1659, 475)
const jhengHei = cell(2203, 521)
const chineseUI = cell(2080, 521)
// Variable and regional Noto faces can expose typographic bounds on
// Linux. Keep the verified Windows cells independent of the CSS name.
const notoSans = { ...cell(1160, 288, 1000), unitsPerEm: 1000 }
const notoSerif = { ...cell(1151, 286, 1000), unitsPerEm: 1000 }

// Keep named weights and regional families distinct for device selection
// even when their cells coincide. The default is 2048 design units.
export const asianDesignCells = {
  HGPSoeiKakugothicUB: fullEm,
  Batang: { ...cell(879, 145, 1024), unitsPerEm: 1024 },
  'Noto Sans JP': notoSans,
  'Noto Sans SC': notoSans,
  'Noto Serif JP': notoSerif,
  'Noto Sans CJK JP': notoSans,
  'Noto Sans CJK KR': notoSans,
  'Noto Sans CJK SC': notoSans,
  'Noto Sans CJK TC': notoSans,
  'Noto Sans CJK HK': notoSans,
  'Noto Sans Mono CJK JP': notoSans,
  'Noto Sans Mono CJK KR': notoSans,
  'Noto Sans Mono CJK SC': notoSans,
  'Noto Sans Mono CJK TC': notoSans,
  'Noto Sans Mono CJK HK': notoSans,
  'Noto Serif CJK JP': notoSerif,
  'Noto Serif CJK KR': notoSerif,
  'Noto Serif CJK SC': notoSerif,
  'Noto Serif CJK TC': notoSerif,
  'Noto Serif CJK HK': notoSerif,
  'BIZ UDGothic': biz,
  'BIZ UDPGothic': biz,
  'BIZ UDMincho Medium': biz,
  'BIZ UDPMincho Medium': biz,
  'UD Digi Kyokasho N': kyokasho,
  'UD Digi Kyokasho NK': kyokasho,
  'UD Digi Kyokasho NP': kyokasho,
  'Meiryo UI': cell(2171, 430),
  'Yu Gothic UI': segoeUI,
  'Yu Gothic UI Light': segoeUI,
  'Yu Gothic UI Semibold': segoeUI,
  'Yu Gothic UI Semilight': segoeUI,
  'Yu Gothic': { ...cell(2017, 619), digit: 1139 / 2048 },
  'Yu Gothic Light': cell(2026, 610),
  'Yu Gothic Medium': cell(2028, 608),
  'Yu Gothic Bold': cell(2024, 612),
  'Yu Mincho': cell(2038, 598),
  'Yu Mincho Light': cell(2038, 598),
  'Yu Mincho Demibold': cell(2005, 631),
  DengXian: dengXian,
  'DengXian Light': dengXian,
  'Microsoft JhengHei Light': jhengHei,
  'Microsoft JhengHei UI': chineseUI,
  'Microsoft JhengHei UI Light': chineseUI,
  'Microsoft YaHei UI': chineseUI,
  'Microsoft YaHei Light': { ...cell(2080, 536), externalLeading: 108 / 2048 },
  'Microsoft YaHei UI Light': cell(2167, 521),
} as const
const asianNames = new Map(
  (Object.keys(asianDesignCells) as (keyof typeof asianDesignCells)[]).map((name) => [
    name.toLowerCase(),
    name,
  ]),
)

export const sourceMetrics = {
  ...asianDesignCells,
  Arial: { ...cell(1854, 434), digit: 0.556, externalLeading: 67 / 2048, averageWidth: 904 / 2048 },
  Verdana: { ...cell(2059, 430), digit: 0.636, averageWidth: 1041 / 2048 },
  Tahoma: { averageWidth: 910 / 2048 },
  'Lucida Sans Typewriter': { ...cell(1900, 420), externalLeading: 86 / 2048 },
  Wingdings: cell(1841, 432),
  Symbol: cell(2059, 450),
  'Aptos Narrow': { digit: 0.506 },
  Calibri: {
    ...calibri,
    digit: 1038 / 2048,
    averageWidth: 1067 / 2048,
  },
  Cambria: { ...cambria, averageWidth: 1260 / 2048 },
  'Cambria Math': cambria,
  Georgia: { ...cell(1878, 449), averageWidth: 901 / 2048 },
  Century: cell(2019, 442),
  'Courier New': { ...cell(1705, 615), averageWidth: 1229 / 2048 },
  Aptos: { ...aptos, digit: 1094 / 2048, averageWidth: 1148 / 2048 },
  'Aptos Display': { ...aptos, digit: 1071 / 2048 },
  'Times New Roman': { ...cell(1825, 443), externalLeading: 87 / 2048, averageWidth: 821 / 2048 },
  'Microsoft YaHei': { ...cell(2167, 536), digit: 1201 / 2048 },
  'Microsoft JhengHei': { ...jhengHei, digit: 1187 / 2048 },
  'Malgun Gothic': { ...cell(2229, 495), digit: 1128 / 2048, boldDigit: 1187 / 2048 },
  SimSun: { ...chinese, digit: 0.5 },
  NSimSun: chinese,
  SimHei: chinese,
  KaiTi: chinese,
  FangSong: chinese,
  'MS Gothic': fullEm,
  'MS UI Gothic': fullEm,
  'MS PGothic': fullEm,
  'MS Mincho': fullEm,
  'MS PMincho': fullEm,
  Meiryo: { ...cell(2171, 901), digit: 0.621 },
} as const

// These regular-face averages belong to the exact family. Faces with
// equivalent vertical metrics can have different average character widths.
const averages = new Map<string, number>([
  ['consolas', 1126 / 2048],
  ['ink free', 557 / 1000],
])
for (const [name, profile] of Object.entries(sourceMetrics))
  if ('averageWidth' in profile) averages.set(name.toLowerCase(), profile.averageWidth)

export function averageWidthEm(
  { name, alias, embedded, bold, italic }: FontIdentity,
  simulated = false,
) {
  if (embedded) return embedded.averageWidth
  if (!alias && (!bold || simulated) && !italic) return averages.get(name.trim().toLowerCase())
}

function hasProfile(name: string): name is keyof typeof sourceMetrics {
  return Object.hasOwn(sourceMetrics, name)
}

// Caller aliases refer to actual replacement faces. A private embedded
// face keeps its decoded metrics regardless of its generated CSS name.
export function metricFace(identity: FontIdentity) {
  return identity.alias && !identity.embedded
    ? fontIdentity(identity.alias, undefined, identity.bold, identity.italic)
    : identity
}

export function sourceCell({ family, embedded, alias }: FontIdentity) {
  if (embedded) return embedded
  if (!alias && family && hasProfile(family)) {
    const face = sourceMetrics[family]
    if ('ascent' in face) return face
  }
}

// Nominal cells verified at multiple em sizes. Match full family names
// only. A Windows substitution is not evidence for the requested face.
const segoeScript = cell(2230, 1014)
const designCells = new Map<string, DesignCell>([
  ['arial black', cell(2254, 634)],
  ['bahnschrift', cell(1626 + 410, 422)],
  ['candara', calibri],
  ['candara light', calibri],
  ['comic sans ms', cell(2257, 597)],
  ['consolas', cell(1884, 514)],
  ['constantia', calibri],
  ['corbel', calibri],
  ['corbel light', calibri],
  ['ebrima', { ...segoeUI, externalLeading: 57 / 2048 }],
  ['franklin gothic medium', cell(1877, 445)],
  ['gabriola', { ...cell(2800 + 2867, 1296, 4096), unitsPerEm: 4096 }],
  ['impact', cell(2066, 432)],
  ['ink free', { ...cell(910, 328, 1000), unitsPerEm: 1000 }],
  ['leelawadee ui', segoeUI],
  ['lucida console', cell(1616, 432)],
  ['lucida sans unicode', cell(2246, 901)],
  ['microsoft sans serif', cell(1888, 430)],
  ['mv boli', cell(2333, 967)],
  ['palatino linotype', cell(2150, 613)],
  ['segoe print', { ...cell(2555, 1014), externalLeading: 46 / 2048 }],
  ['segoe script', segoeScript],
  ['segoe ui', segoeUI],
  ['segoe ui black', segoeUI],
  ['segoe ui light', segoeUI],
  ['segoe ui semibold', segoeUI],
  ['segoe ui semilight', segoeUI],
  ['segoe ui symbol', segoeUI],
  ['sylfaen', cell(2062, 635)],
  ['tahoma', cell(2049, 423)],
  ['trebuchet ms', cell(1923, 455)],
])

// USE_TYPO_METRICS incorporates the line gap above the baseline.
// For Bahnschrift this also matches the Windows cell. Gabriola and
// Sitka Text have distinct text and grid metrics.
const sitkaText = { ...cell(1703 + 563, 547, 2250), unitsPerEm: 2250 }
const ebrimaBold = { ...cell(2056, 498), externalLeading: 59 / 2048 }
const scriptBold = { ...segoeScript, externalLeading: 45 / 2048 }
const semiboldItalic = { ...segoeUI, externalLeading: 9 / 2048 }

export function textCell(selected: FontIdentity): DesignCell | undefined {
  const source = sourceCell(selected)
  if (source || selected.alias) return source
  const name = selected.name.trim().toLowerCase()
  if (name === 'sitka text') return sitkaText
  if (name === 'ebrima' && selected.bold) return ebrimaBold
  if (name === 'segoe script' && selected.bold) return scriptBold
  if (name === 'segoe ui semibold' && selected.italic) return semiboldItalic
  return designCells.get(name)
}

// Office adds 15% of the family pitch on each side of an East Asian
// cell, rounded in the typeface's design units before scaling.
export function eastAsianCell(
  { ascent, leading, eastAsianUnits, unitsPerEm }: DesignCell,
  units = eastAsianUnits ?? unitsPerEm ?? 2048,
) {
  // Recover the face's integer pitch before rounding half units.
  const pitch = leading * units
  const pad = Math.round(0.15 * (eastAsianUnits || unitsPerEm ? Math.round(pitch) : pitch)) / units
  return {
    ascent: ascent + pad,
    descent: leading - ascent,
    leading: leading + 2 * pad,
    eastAsianCell: true,
  }
}
const yahei = eastAsianCell(sourceMetrics['Microsoft YaHei'])
const jhenghei = eastAsianCell(sourceMetrics['Microsoft JhengHei'])
const malgun = eastAsianCell(sourceMetrics['Malgun Gothic'])
const meiryo = eastAsianCell(sourceMetrics.Meiryo)
const eastAsianFullEm = eastAsianCell(sourceMetrics.SimSun, 256)
const asianCells = new Map(
  Object.entries(asianDesignCells).map(([name, cell]) => [name, eastAsianCell(cell)]),
)

export function asianFamilyCell({ family }: FontIdentity) {
  if (family === 'Microsoft YaHei') return yahei
  if (family === 'Microsoft JhengHei') return jhenghei
  if (family === 'Malgun Gothic') return malgun
  if (family === 'Meiryo') return meiryo
}

export function asianMetrics(identity: FontIdentity) {
  const { family, alias } = identity
  if (alias || !family) return
  if (/^(?:N?SimSun|SimHei|FangSong|KaiTi|MS UI Gothic|MS P?(?:Gothic|Mincho))$/.test(family))
    return eastAsianFullEm
  return asianCells.get(family) ?? asianFamilyCell(identity)
}

// The spreadsheet grid uses Windows bounds before device-specific rounding.
const aptosWindows = cell(2068, 563)
const windowsCells = new Map<string, DesignCell>([
  ['aptos', aptosWindows],
  ['aptos display', aptosWindows],
  ['aptos narrow', aptosWindows],
  // The Song extensions share the Windows cell, but have distinct
  // glyph coverage and no extra line gap.
  ['simsun-extb', fullEm],
  ['simsun-extg', fullEm],
  ['宋体-extb', fullEm],
  ['宋体-extg', fullEm],
  ['gabriola', cell(4880, 2660, 4096)],
  ['sitka text', { ...cell(2580, 670, 2250), unitsPerEm: 2250 }],
])
for (const family of [
  'Yu Gothic',
  'Yu Gothic Light',
  'Yu Gothic Medium',
  'Yu Gothic Bold',
  'Yu Mincho',
  'Yu Mincho Light',
  'Yu Mincho Demibold',
] as const)
  windowsCells.set(family.toLowerCase(), { ...sourceMetrics[family], externalLeading: 645 / 2048 })

export function windowsCell(selected: FontIdentity): DesignCell | undefined {
  if (selected.embedded || selected.alias) return selected.embedded?.windows ?? selected.embedded
  let name = selected.family ?? selected.name.trim()
  // Bold on the base Yu Mincho family keeps the regular Windows cell.
  // Only a named Demibold face takes the Demibold bounds.
  if (name === 'Yu Mincho Demibold' && japaneseFamily(selected.name)?.[0] === 'Yu Mincho')
    name = 'Yu Mincho'
  return windowsCells.get(name.toLowerCase()) ?? textCell(selected)
}

// Fallback only. A registered alias supplies the digits ahead of the
// requested family. Host-specific rounding follows conversion from em.
export function digitEm(identity: FontIdentity) {
  if (identity.embedded) return
  const family = identity.alias
    ? metricFamily(identity.alias.trim(), identity.bold)
    : identity.family
  const key = family === 'Meiryo UI' ? 'Meiryo' : family
  if (!key || !hasProfile(key)) return
  const profile = sourceMetrics[key]
  if (identity.bold && 'boldDigit' in profile) return profile.boldDigit
  if ('digit' in profile) return profile.digit
}

// Natural pitch and baseline are independent of canvas ink bounds and
// of the final paragraph advance. Hosts choose their fallback baseline.
export interface LineFont {
  readonly size: number
  readonly leading: number
  readonly ascent?: number
}

export const lineHeight = (font: LineFont, size = font.size) => size * font.leading
export const lineAscent = (font: LineFont, fallback: number, size = font.size) =>
  size * (font.ascent ?? fallback)

// A host can request fixed document cells or a verified substitute's
// missing class advances. Do not estimate arbitrary glyphs from the name.
export type Calibration = 'fixed' | 'kana' | 'digits' | 'latin'

function uiKana(text: string, size: number) {
  if (/^[ぁ-ゖゝ-ゟ]$/u.test(text)) return size * 0.782
  if (text === 'ー') return size * 0.813
  if (/^[ァ-ヺヽ-ヿ]$/u.test(text)) return size * 0.743
  if (text === '、' || text === '。') return Math.round((1360 * (size * 6)) / 2048) / 6
  if (text === '「' || text === '」' || text === '・') return size * 0.5
}

export function calibratedWidth(
  font: MeasuredFont,
  text: string,
  natural: number,
  kind: Calibration,
) {
  const { identity, size, spacing, widthScale } = font
  if (identity.alias || identity.embedded) return natural
  const { family } = identity
  const full = natural === (size + spacing) * widthScale
  if (family === 'Meiryo' || family === 'Meiryo UI') {
    if (kind === 'digits' && /^[0-9.:/]+$/.test(text)) {
      let width = 0
      for (const ch of text) {
        const em =
          ch === '.' ? 0.348 : ch === ':' ? 0.428 : ch === '/' ? 0.453 : sourceMetrics.Meiryo.digit
        width += size * em + spacing
      }
      return width * widthScale
    }
    // Only recover the conservative Roman deficit of a verified narrow
    // substitute. Tracking itself is already in logical pixels.
    if (kind === 'latin' && /^[!-~]+$/.test(text) && /[a-z]/.test(text))
      return natural + Math.max(0, natural - spacing * text.length * widthScale) * 0.04
    if (kind === 'kana' && family === 'Meiryo UI' && full) {
      const width = uiKana(text, size)
      if (width !== undefined) return Math.max(0, width + spacing) * widthScale
    }
  }
  let cells = 0
  if (kind === 'fixed' && (family === 'MS Gothic' || family === 'MS Mincho'))
    cells = /^[ -~]+$/.test(text)
      ? text.length / 2
      : /^[\u3000-\u30ff\u3400-\u9fff\uff01-\uff60]$/u.test(text)
        ? 1
        : 0
  if (!cells || natural <= 0) return natural
  const width = (cells * size + spacing * text.length) * widthScale
  return width > 0 && Math.abs(natural - width) > 1 / 64 ? width : natural
}
