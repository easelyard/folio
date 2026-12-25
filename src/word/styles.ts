import type { Edge } from './model.js'
import { bulletGlyph } from '../fonts/symbols.js'
import { LegacyParts } from '../container/legacy.js'
import {
  embeddedMetrics,
  calibriStack,
  localCjkFallback,
  scriptFor,
  themeFace,
  substitute,
} from '../fonts/family.js'
import { children, get, type NodeRef, type Parts } from '../container/package.js'

// WordprocessingML uses qualified attributes. Read by local name to support
// both strict and transitional namespaces and arbitrary prefix choices.
export function value(n: NodeRef, key = 'val') {
  if (!n) return
  return (
    n.getAttribute('w:' + key) ?? Array.from(n.attributes).find((a) => a.localName === key)?.value
  )
}

export function number(s: string | undefined, fallback = 0) {
  const n = Number(s)
  return Number.isFinite(n) ? n : fallback
}

export const twips = (s: string | undefined, fallback = 0) => number(s, fallback * 15) / 15
export const enabled = (n: NodeRef) =>
  !!n && !['false', 'off', '0', 'none'].includes(value(n) ?? '')
export function property(list: NodeRef[], key: string) {
  for (const props of list) {
    const n = get(props, key)
    if (n) return n
  }
}
export function setting(list: NodeRef[], tag: string, key = 'val') {
  for (const n of list) {
    const result = value(get(n, tag), key)
    if (result != null) return result
  }
}

export function hex(s?: string) {
  if (s && /^[\da-f]{6}$/i.test(s)) return '#' + s
}

// ST_HighlightColor names are Word's sixteen colors, not CSS names.
const highlights = new Map(
  Object.entries({
    black: '#000000',
    blue: '#0000ff',
    cyan: '#00ffff',
    green: '#00ff00',
    magenta: '#ff00ff',
    red: '#ff0000',
    yellow: '#ffff00',
    white: '#ffffff',
    darkBlue: '#000080',
    darkCyan: '#008080',
    darkGreen: '#008000',
    darkMagenta: '#800080',
    darkRed: '#800000',
    darkYellow: '#808000',
    darkGray: '#808080',
    lightGray: '#c0c0c0',
  }),
)

export interface Font {
  border?: Edge
  vertical?: boolean
  face: string
  size: number
  ink: string
  underline?: string
  underlineColor?: string
  leading: number
  ascent?: number
  eastAsianCell?: boolean
  japanese?: boolean
  legacyCell?: ReturnType<typeof eastAsianCell>
  fixedJapanese?: boolean
  pgothic?: boolean
  strike: boolean
  background?: string
  shift: number
  spacing: number
  widthScale: number
}

// Windows FontFamily cell metrics in 2048 units/em. Word's automatic
// East Asian lines add 15% of the family line spacing on each side.
function eastAsianCell(ascent: number, descent: number) {
  const line = ascent + descent
  return {
    ascent: (ascent + 0.15 * line) / 2048,
    descent: descent / 2048,
    leading: (1.3 * line) / 2048,
    eastAsianCell: true,
  }
}
const yahei = eastAsianCell(2167, 536)
const meiryo = eastAsianCell(2171, 901)
// Yu faces use OS/2 Win metrics. The weights share a pitch but have
// different baselines. Explicit Light and Medium are separate families.
const yuMincho = eastAsianCell(2038, 598)
const yuCells = new Map([
  ['yu gothic', eastAsianCell(2017, 619)],
  ['yu gothic light', eastAsianCell(2026, 610)],
  ['yu gothic medium', eastAsianCell(2028, 608)],
  ['yu gothic bold', eastAsianCell(2024, 612)],
  ['yu mincho', yuMincho],
  ['yu mincho light', yuMincho],
  ['yu mincho demibold', eastAsianCell(2005, 631)],
])
const calibri = { ascent: 1950 / 2048, leading: 2500 / 2048 }
// Aptos v2.01 sets USE_TYPO_METRICS. The win bounds include extra
// clipping clearance and are not the natural baseline pitch.
const aptos = { ascent: 1923 / 2048, leading: (1923 + 577) / 2048 }

function familyCell(name: string) {
  if (/^(Microsoft YaHei|微软雅黑)$/i.test(name)) return yahei
  if (/^(Meiryo|メイリオ)$/i.test(name)) return meiryo
}

function cellMetrics(name: string, east: boolean, legacy: boolean) {
  if (!legacy && !east && /^Aptos(?: Display)?$/i.test(name)) return aptos
  // Times New Roman GDI line spacing and its metric-compatible substitute.
  if (!legacy && !east && /^(Times New Roman|Liberation Serif)$/i.test(name))
    return { leading: 2355 / 2048 }
  if (!east) return /^Calibri(?: Light)?$/i.test(name) ? calibri : undefined
  return familyCell(name)
}

function family(
  face: string,
  east: boolean,
  japanese: boolean,
  fonts?: ReadonlyMap<string, string>,
  alternates = '',
) {
  const name = '"' + face.replace(/["\\\r\n]/g, '') + '", ' + localCjkFallback(face)
  if (/Consolas|Courier|Mono/i.test(face)) return name + '"Liberation Mono", monospace'
  if (japanese || /ＭＳ|MS P?Gothic|MS P?Mincho|ゴシック|明朝/i.test(face)) {
    return (
      name +
      alternates +
      (/Mincho|明朝|Serif/i.test(face)
        ? '"Yu Mincho", "Noto Serif CJK JP", serif'
        : '"MS Gothic", "Yu Gothic", Meiryo, "Noto Sans CJK JP", sans-serif')
    )
  }
  const serif = /宋|仿|楷|SimSun|Song|KaiTi|Times|Cambria|Serif/i.test(face)
  const fallback = serif
    ? 'SimSun, "Noto Serif CJK SC", serif'
    : '"Microsoft YaHei", "Noto Sans CJK SC", sans-serif'
  if (east) return name + fallback
  return (
    name +
    (serif ? '"Times New Roman", "Liberation Serif", ' : calibriStack(fonts, face) + 'Arial, ') +
    fallback
  )
}

export function sequence(n: number, type: string) {
  if (type.endsWith('Letter')) {
    let result = ''
    for (let i = Math.min(n, 1e8); i > 0; i = Math.floor((i - 1) / 26))
      result = String.fromCharCode(65 + ((i - 1) % 26)) + result
    return type === 'upperLetter' ? result : result.toLowerCase()
  }
  if (type.endsWith('Roman') && n > 0 && n < 4000) {
    let roman = ''
    for (const [amount, glyph] of [
      [1000, 'M'],
      [900, 'CM'],
      [500, 'D'],
      [400, 'CD'],
      [100, 'C'],
      [90, 'XC'],
      [50, 'L'],
      [40, 'XL'],
      [10, 'X'],
      [9, 'IX'],
      [5, 'V'],
      [4, 'IV'],
      [1, 'I'],
    ] as const) {
      while (n >= amount) {
        roman += glyph
        n -= amount
      }
    }
    return type === 'upperRoman' ? roman : roman.toLowerCase()
  }
  if (/chinese|ideograph/i.test(type) && n > 0 && n < 100) {
    const digits = '零一二三四五六七八九'
    return (
      (n >= 20 ? digits[Math.floor(n / 10)] : '') +
      (n >= 10 ? '十' : '') +
      (n % 10 ? digits[n % 10] : '')
    )
  }
  return type === 'decimalZero' ? String(n).padStart(2, '0') : String(n)
}

export class WordStyles {
  private styles = new Map<string, Element>()
  private normal?: Element
  private defaultTable?: Element
  private defaults: NodeRef
  private lists = new Map<string, Element>()
  private abstracts = new Map<string, Element>()
  private counts = new Map<string, number[]>()
  private theme: NodeRef
  private eastLanguage?: string
  private installedYu = new Map<string, boolean>()
  readonly compressPunctuation: boolean
  readonly noGridCompression: boolean
  readonly noGridHanging: boolean
  readonly balanceWidths: boolean
  readonly strictBreaks: boolean
  readonly compatibilityMode: number
  readonly defaultTabTwips: number
  readonly numberingIndent: boolean
  readonly legacy: boolean
  readonly mathProperties: NodeRef
  readonly fonts?: ReadonlyMap<string, string>

  constructor(
    private pkg: Parts,
    main: string,
  ) {
    this.legacy = pkg instanceof LegacyParts
    const stylePart = pkg.link(main, 'styles')
    const styles = pkg.xml(stylePart)
    this.defaults = get(styles, 'docDefaults')
    for (const style of children(styles, 'style')) {
      this.styles.set(value(style, 'styleId') ?? '', style)
      if (value(style, 'type') === 'table' && ['1', 'true'].includes(value(style, 'default') ?? ''))
        this.defaultTable = style
      if (
        value(style, 'type') === 'paragraph' &&
        ['1', 'true'].includes(value(style, 'default') ?? '')
      )
        this.normal = style
    }
    this.normal ??= this.styles.get('Normal')
    const numbering = pkg.xml(pkg.link(main, 'numbering'))
    for (const n of children(numbering, 'num')) this.lists.set(value(n, 'numId') ?? '', n)
    for (const n of children(numbering, 'abstractNum'))
      this.abstracts.set(value(n, 'abstractNumId') ?? '', n)
    this.theme = get(pkg.xml(pkg.link(main, 'theme')), 'themeElements')
    const settings = pkg.xml(pkg.link(main, 'settings'))
    const tab = number(value(get(settings, 'defaultTabStop')))
    this.defaultTabTwips = Number.isInteger(tab) && tab > 0 && tab <= 32767 ? tab : 720
    this.numberingIndent =
      !enabled(get(settings, 'compat', 'noTabHangInd')) &&
      !enabled(get(settings, 'compat', 'doNotUseIndentAsNumberingTabStop'))
    this.eastLanguage = value(get(settings, 'themeFontLang'), 'eastAsia')
    this.mathProperties = get(settings, 'mathPr')
    this.fonts = pkg.fonts
    this.compressPunctuation = [
      'compressPunctuation',
      'compressPunctuationAndJapaneseKana',
    ].includes(value(get(settings, 'characterSpacingControl')) ?? '')
    this.noGridCompression =
      this.legacy && enabled(get(settings, 'compat', 'doNotUseEastAsianBreakRules'))
    this.noGridHanging = this.legacy && enabled(get(settings, 'compat', 'doNotWrapTextWithPunct'))
    this.balanceWidths = enabled(get(settings, 'compat', 'balanceSingleByteDoubleByteWidth'))
    this.strictBreaks = enabled(get(settings, 'strictFirstAndLastChars'))
    const mode = children(get(settings, 'compat'), 'compatSetting').find(
      (n) =>
        value(n, 'name') === 'compatibilityMode' &&
        value(n, 'uri') === 'http://schemas.microsoft.com/office/word',
    )
    this.compatibilityMode = number(value(mode))
    // ECMA-376 docDefaults leaves missing defaults to the host. Use the
    // modern Word Normal profile only without a styles part or legacy mode.
    if (!this.legacy && !stylePart && !styles && (!mode || this.compatibilityMode >= 15)) {
      this.defaults = new DOMParser().parseFromString(
        '<docDefaults><rPrDefault><rPr><rFonts ascii="Aptos" hAnsi="Aptos"/><sz val="24"/></rPr></rPrDefault>' +
          '<pPrDefault><pPr><spacing line="278" lineRule="auto" after="160"/></pPr></pPrDefault></docDefaults>',
        'application/xml',
      ).documentElement
    }
  }

  private chain(id?: string, fallback?: Element) {
    const styles: Element[] = []
    let style = this.styles.get(id ?? '') ?? fallback
    while (style && styles.length < 24 && !styles.includes(style)) {
      styles.push(style)
      style = this.styles.get(value(get(style, 'basedOn')) ?? '')
    }
    return styles
  }

  table(id?: string) {
    return this.chain(id, this.defaultTable)
  }

  paint(n: NodeRef, key: 'fill' | 'color') {
    const prefix = key === 'fill' ? 'themeFill' : 'theme'
    const mapped = value(n, key === 'fill' ? 'themeFill' : 'themeColor')
    const aliases: Record<string, string> = {
      text1: 'dk1',
      text2: 'dk2',
      background1: 'lt1',
      background2: 'lt2',
      dark1: 'dk1',
      dark2: 'dk2',
      light1: 'lt1',
      light2: 'lt2',
    }
    const base = mapped && children(get(this.theme, 'clrScheme', aliases[mapped] ?? mapped))[0]
    const rgb = base && hex(base.getAttribute('lastClr') ?? base.getAttribute('val') ?? undefined)
    if (!rgb) return hex(value(n, key))
    const shade = parseInt(value(n, prefix + 'Shade') ?? 'ff', 16) / 255
    const tint = parseInt(value(n, prefix + 'Tint') ?? 'ff', 16) / 255
    if (!Number.isFinite(shade + tint)) return rgb
    return rgb.replace(/[0-9A-F]{2}/gi, (pair) =>
      Math.round(Math.max(0, Math.min(255, 255 - (255 - parseInt(pair, 16) * shade) * tint)))
        .toString(16)
        .padStart(2, '0'),
    )
  }

  paragraph(p: Element, table: NodeRef[] = []) {
    const direct = get(p, 'pPr')
    const styles = this.chain(value(get(direct, 'pStyle')), this.normal)
    const props: NodeRef[] = [
      direct,
      ...styles.map((n) => get(n, 'pPr')),
      ...table.map((n) => get(n, 'pPr')),
      get(this.defaults, 'pPrDefault', 'pPr'),
    ]
    const runs = [
      ...styles.map((n) => get(n, 'rPr')),
      ...table.map((n) => get(n, 'rPr')),
      get(this.defaults, 'rPrDefault', 'rPr'),
    ]
    const list = props.map((n) => get(n, 'numPr'))
    const id = setting(list, 'numId') ?? '0'
    const depth = Math.max(0, Math.min(8, Math.floor(number(setting(list, 'ilvl')))))
    const instance = this.lists.get(id)
    const abstract = this.abstracts.get(value(get(instance, 'abstractNumId')) ?? '')
    const override = (i: number) =>
      children(instance, 'lvlOverride').find((n) => value(n, 'ilvl') === String(i))
    const baseLevel = (i: number) =>
      children(abstract, 'lvl').find((n) => value(n, 'ilvl') === String(i))
    const level = (i: number) => get(override(i), 'lvl') ?? baseLevel(i)
    const current = level(depth)
    let legacyIndents: NodeRef[] | undefined
    let marker = ''
    const markerStyle = get(current, 'rPr')
    if (id !== '0' && current) {
      const levelProps = get(current, 'pPr')
      if (this.legacy) {
        // MS-DOC §2.4.6.3 Part 3: list PAPX applies after paragraph
        // formatting, except when sprmPIlfo preserves the paragraph indents.
        const source = list.find((n) => get(n, 'numId'))
        legacyIndents =
          value(source, 'preserveIndent') === '1' ? props.slice() : [levelProps, ...props]
      }
      props.splice(1, 0, levelProps)
      const counts = this.counts.get(id) ?? []
      // MS-OI29500 §2.1.282: restart at the named level or higher.
      // Zero preserves the counter. lvlRestart belongs to the abstract level.
      for (let i = depth + 1; i < counts.length; i++) {
        const restart = number(value(get(baseLevel(i), 'lvlRestart')), i)
        if (depth < (restart >= 0 && restart <= i ? restart : i)) delete counts[i]
      }
      for (let i = 0; i <= depth; i++) {
        const start = number(
          value(get(override(i), 'startOverride')) ?? value(get(level(i), 'start')),
          1,
        )
        if (counts[i] == null) counts[i] = start
        else if (i === depth) counts[i]++
      }
      this.counts.set(id, counts)
      const format = value(get(current, 'numFmt'))
      const label = value(get(current, 'lvlText')) ?? '%' + (depth + 1) + '.'
      if (format === 'bullet') {
        const family = get(markerStyle, 'rFonts')
        marker = bulletGlyph(
          label,
          value(family, 'ascii') ?? value(family, 'hAnsi') ?? value(family, 'eastAsia'),
        )
      } else if (format !== 'none')
        marker = label.replace(/%([1-9])/g, (_, index) =>
          sequence(counts[index - 1] ?? 1, value(get(level(index - 1), 'numFmt')) ?? 'decimal'),
        )
    }
    // MS-DOC §2.6.2: sprmPFContextualSpacing defaults off, including lists.
    const contextual = enabled(property(props, 'contextualSpacing'))
    function sameStyle(other: Element | null) {
      if (!contextual || other?.localName !== 'p') return false
      const adjacent = get(other, 'pPr')
      return value(get(adjacent, 'pStyle')) === value(get(direct, 'pStyle'))
    }
    return {
      props,
      runs,
      marker,
      markerStyle,
      legacyIndents,
      suffix: value(get(current, 'suff')) ?? 'tab',
      justification: value(get(current, 'lvlJc')) ?? 'start',
      compactBefore: sameStyle(p.previousElementSibling),
      compactAfter: sameStyle(p.nextElementSibling),
    }
  }

  run(direct: NodeRef, inherited: NodeRef[]) {
    const style = this.chain(value(get(direct, 'rStyle')))
    return [direct, ...style.map((n) => get(n, 'rPr')), ...inherited]
  }

  private yuCell(name: string, bold: boolean) {
    const face = name.toLowerCase()
    let key = face.replace(/^游ゴシック/, 'yu gothic').replace(/^游明朝/, 'yu mincho')
    if (bold && key === 'yu gothic') key += ' bold'
    if (bold && key === 'yu mincho') key += ' demibold'
    const cell = yuCells.get(key)
    if (!cell) return
    // Probe only the requested family, once. If the fallback changes
    // the advance, the browser is drawing a substitute.
    if (!this.installedYu.has(face)) {
      const c = document.createElement('canvas').getContext('2d')
      if (!c) return
      c.font = '256px "' + face + '", monospace'
      const width = c.measureText('Wim03').width
      c.font = '256px "' + face + '", serif'
      this.installedYu.set(face, width > 0 && width === c.measureText('Wim03').width)
    }
    return this.installedYu.get(face) ? cell : undefined
  }

  font(props: NodeRef[], east: boolean, link = false, reference = false): Font {
    const script = scriptFor(
      setting(props, 'lang', 'eastAsia') ?? this.eastLanguage ?? setting(props, 'lang'),
    )
    const japanese = script === 'Jpan'
    // MS-DOC §2.6.1. Resolve the East Asian LID through direct and
    // inherited CHPX without changing the font selected for the run.
    const japaneseText = this.legacy
      ? east &&
        this.compressPunctuation &&
        Number(props.find((p) => p?.hasAttribute('lid1'))?.getAttribute('lid1')) === 0x0411
      : east && japanese
    let name: string | undefined
    for (const p of props) {
      const fonts = get(p, 'rFonts')
      if (!fonts) continue
      // MS-OI29500 §2.1.88. Resolve the run slot at this style level
      // before using hAnsi as a fallback for an unspecified ASCII face.
      name = value(fonts, east ? 'eastAsia' : 'ascii')
      let ref = value(fonts, east ? 'eastAsiaTheme' : 'asciiTheme')
      if (!east && !name) {
        name = value(fonts, 'hAnsi')
        ref ??= value(fonts, 'hAnsiTheme')
      }
      if (ref) {
        // ST_Theme selects the scheme slot independently of the run slot.
        const major = ref.startsWith('major')
        const themeEast = ref.endsWith('EastAsia') || (east && !/(?:Ascii|HAnsi)$/.test(ref))
        name = themeFace(this.theme, major, themeEast, script) || name
        if (!name && themeEast !== east) name = themeFace(this.theme, major, east, script)
      }
      if (name) break
    }
    name ||= !east
      ? 'Calibri'
      : japanese
        ? 'MS Gothic'
        : script === 'Hang'
          ? 'Malgun Gothic'
          : script === 'Hant'
            ? 'Microsoft JhengHei'
            : 'SimSun'
    const alias = substitute(this.pkg.fonts, name)
    const base = Math.max(1, Math.min(600, (number(setting(props, 'sz'), 22) * 2) / 3))
    const vertical = setting(props, 'vertAlign')
    const shift =
      reference || vertical === 'superscript'
        ? base * 0.35
        : vertical === 'subscript'
          ? -base * 0.2
          : 0
    const size = reference ? (base * 7) / 12 : shift ? base * 0.67 : base
    const normalized = name.normalize('NFKC')
    const fixedJapanese = /^MS ?(?:Gothic|Mincho|ゴシック|明朝)$/i.test(normalized)
    const japaneseFace = east && japanese && !this.legacy && !alias
    const pgothic = japaneseFace && /^MS ?P(?:Gothic|ゴシック)$/i.test(normalized)
    let alternates = ''
    if (pgothic) alternates = /ゴシック/.test(normalized) ? '"MS PGothic", ' : '"ＭＳ Ｐゴシック", '
    if (japaneseFace && /^HGP創英角ゴシックUB$/i.test(normalized))
      alternates = '"Noto Sans CJK JP Black", "Noto Sans JP Black", '
    const bold = enabled(property(props, 'b')),
      italic = enabled(property(props, 'i'))
    const embedded =
      !east && alias ? embeddedMetrics(this.pkg.fonts, name, bold, italic) : undefined
    const yu = east && !alias && /^(?:Yu |游)/i.test(name) ? this.yuCell(name, bold) : undefined
    const face =
      (italic ? 'italic ' : '') +
      (bold ? 'bold ' : '') +
      size +
      'px ' +
      (alias ? '"' + alias + '", ' : '') +
      family(name, east, japanese, this.pkg.fonts, alternates)
    const percent = number(setting(props, 'w')?.replace(/%$/, ''), 100)
    const underline = property(props, 'u')
    const shd = property(props, 'shd')
    const background =
      highlights.get(setting(props, 'highlight') ?? '') ??
      (shd && value(shd) !== 'nil'
        ? this.paint(shd, value(shd) === 'solid' ? 'color' : 'fill')
        : undefined)
    return {
      face,
      size,
      shift: shift + (number(setting(props, 'position')) * 2) / 3,
      ink: hex(setting(props, 'color')) ?? (link ? '#0563c1' : '#000000'),
      strike: enabled(property(props, 'strike')),
      underline: underline
        ? enabled(underline)
          ? (value(underline) ?? 'single')
          : undefined
        : link
          ? 'single'
          : undefined,
      underlineColor: this.paint(underline, 'color'),
      fixedJapanese,
      japanese: japaneseText,
      pgothic,
      // Fixed MS Gothic and MS Mincho have a one-em cell before Word's
      // East Asian leading. Explicit grids and fixed lines override this.
      leading:
        east && fixedJapanese
          ? 1.3
          : east || japanese
            ? 1.2
            : face.endsWith(', serif')
              ? 1.125
              : 1.05,
      ...(embedded ?? yu ?? cellMetrics(name, east, this.legacy)),
      legacyCell: this.legacy && !alias ? familyCell(name) : undefined,
      background,
      spacing: twips(setting(props, 'spacing')),
      widthScale: percent >= 1 && percent <= 600 ? percent / 100 : 1,
    }
  }
}
