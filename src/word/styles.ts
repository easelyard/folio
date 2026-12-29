import type { Edge } from './model.js'
import { menuBidiUnits } from '../fonts/bidiMetrics.js'
import latinData from '../fonts/data/latinWidthData.json' with { type: 'json' }

const { arialAscii } = latinData
import {
  measuredAsianWidths,
  privateWidths,
  missingAsian,
  missingMingCell,
  localizedAsian,
  type MeasuredAsian,
} from '../fonts/wordAsianWidths.js'
import { wordMode } from '../fonts/registry.js'
import {
  latinWidths,
  missingCalibri,
  missingOfficeWidths,
  wordKernedWidths,
  wordNotoWidths,
  wordSubstituteWidths,
  registeredLatin,
  missingBatangChe,
  missingKoreanWidths,
  nirmalaWidths,
  officeStyle,
  type LatinWidths,
} from '../fonts/latinWidths.js'
import {
  wordMathWidths,
  cambriaScriptWidths,
  calibriLetter,
  wordPictograph,
  wordSymbolCandidate,
  wordSymbolFace,
  wordSymbolSlot,
} from '../fonts/wordSymbols.js'
import {
  greekFallback,
  linkedScripts,
  japaneseHan,
  japaneseSlot,
  usesAscii,
  fontSelector,
  regionalFace,
  markerFallback,
  pinyinVowels,
  defaultEastFace,
  japaneseSubstitute,
} from './fontSlots.js'
import { WordFontResolver, type FontRequest } from './fontResolution.js'
import { sequence } from './sequence.js'
import { bulletGlyph, symbolSlot } from '../fonts/symbols.js'
import { documentCells, officeSubstitute, warningCells } from '../fonts/fallback.js'
import { officeCell, substitutePitch, wordPitch } from '../fonts/wordMetrics.js'
import { wordScript } from '../fonts/wordScript.js'
import { LegacyParts } from '../container/legacy.js'
import {
  aptosPrefix,
  eastLanguage,
  latinFallback,
  localCjkFallback,
  scriptFor,
  substitute,
  themeFace,
  wordAlternates,
  type LineMetrics,
  type WordAlternates,
} from '../fonts/family.js'
import {
  averageWidthEm,
  asianFamilyCell,
  asianMetrics,
  eastAsianCell,
  fontIdentity,
  metricFace,
  sourceCell,
  textCell,
  sourceMetrics,
  type DesignCell,
  type FontIdentity,
  type LineFont,
  type MeasuredFont,
} from '../fonts/metrics.js'
import { attr, children, get, type NodeRef, type Parts } from '../container/package.js'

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

// The declared em also sets character indents, before superscript or
// subscript reduces the displayed glyphs.
export function runSize(props: NodeRef[], complex = false) {
  // An authored rPrDefault with no size falls back to ten points.
  const halfPoints = number(setting(props, complex ? 'szCs' : 'sz'), 20)
  return { halfPoints, em: Math.max(1, Math.min(600, (halfPoints * 2) / 3)) }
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

export interface Font extends MeasuredFont, LineFont {
  border?: Edge
  rtl?: boolean
  syntheticItalic?: boolean
  vertical?: boolean
  caps?: 'all' | 'small'
  capitalMetrics?: 'profile' | 'classic'
  spaceAverage?: number
  pictographEm?: number
  pictographSlot?: Font
  symbolGlyph?: string
  ink: string
  underline?: string
  underlineColor?: string
  underlineScope?: number
  eastAsianCell?: boolean
  japanese?: boolean
  japaneseLanguage?: boolean
  japaneseLatin?: boolean
  koreanLanguage?: boolean
  chineseLanguage?: 'Hans' | 'Hant'
  eastAsianLanguage?: boolean
  chinese?: boolean
  fullWidthSymbols?: boolean
  markScript?: string
  latinOnly?: boolean
  regional?: boolean
  yenSign?: boolean
  latinWidths?: LatinWidths
  localLatin?: LatinWidths
  registeredLatin?: boolean
  measuredMarks?: LatinWidths
  cambriaScripts?: LatinWidths
  bidiUnits?: ReturnType<typeof menuBidiUnits>
  wordSymbol?: LatinWidths['symbols']
  markSource?: Font
  measuredAsian?: MeasuredAsian
  partialLatin?: { symbols: string[]; widths: LatinWidths }
  legacyLid?: number
  legacyCell?: ReturnType<typeof eastAsianCell>
  legacyTextCell?: LineMetrics
  fixedJapanese?: boolean
  pgothic?: boolean
  noLigatures?: boolean
  features?: string
  openTypePairs?: boolean
  classicPair?: DesignCell['classicPair']
  pairSize?: number
  modernKerning?: boolean
  unscaledKern?: boolean
  strike: boolean
  background?: string
  shift: number
  referenceSize?: number
  noteMark?: boolean
  // Undefined keeps unprofiled metrics on their own diagnostic path.
  declaredPreset?: FontIdentity | null
  highPreset?: FontIdentity | null
}

// The case effects are mutually exclusive. Character styles toggle;
// paragraph/table styles and direct formatting set the value (MS-OI29500
// §§2.1.230, 2.1.258). Binary Word encodes inversion explicitly.
function capitalization(layers: NodeRef[], legacy: boolean): Font['caps'] {
  let result: 'caps' | 'smallCaps' | undefined
  for (let i = layers.length - 1; i >= 0; i--) {
    const layer = layers[i]
    if (!layer) continue
    const upper = get(layer, 'caps')
    const small = get(layer, 'smallCaps')
    if (!upper && !small) continue
    const style = layer.parentElement
    const toggle = !legacy && style?.localName === 'style' && value(style, 'type') === 'character'
    for (const tag of ['smallCaps', 'caps'] as const) {
      const node = tag === 'caps' ? upper : small
      if (!node || (toggle && !enabled(node))) continue
      const invert = toggle || (legacy && node.hasAttribute('legacyInvert'))
      if (invert ? result !== tag : enabled(node)) result = tag
      else if (result === tag) result = undefined
    }
  }
  if (result) return result === 'caps' ? 'all' : 'small'
}

const fullEm = asianMetrics(fontIdentity('SimSun'))!
const batang = asianMetrics(fontIdentity('Batang'))

// A symbol bullet may be painted with a Unicode substitute. Its top
// clearance still comes from the numbering font, independent of the glyph.
export function markerAscent(font: Font) {
  if (font.ascent !== undefined) return font.size * font.ascent
  const { family, alias } = font.identity
  // For Japanese numbering in Latin-only faces, Word substitutes an
  // East Asian cell. SimSun and MS Gothic share the same ascent.
  if (
    !alias &&
    font.japanese &&
    (family === 'Arial' || family === 'Calibri' || family === 'Times New Roman')
  )
    return font.size * fullEm.ascent
  if (!alias && (family === 'Wingdings' || family === 'Symbol'))
    return font.size * sourceMetrics[family].ascent
}

// Word infers East Asian layout from the default font slot, before
// Normal or direct run formatting. Omitted run defaults use the minor
// theme. An empty rPrDefault clears it.
function defaultEastAsianLayout(defaults: NodeRef) {
  if (!defaults) return true
  const fonts = get(defaults, 'rPr', 'rFonts')
  if (/^(?:major|minor)EastAsia$/.test(value(fonts, 'eastAsiaTheme') ?? '')) return true
  const name = value(fonts, 'eastAsia')?.trim()
  if (!name || name.length > 256) return false
  // Word recognizes its regional defaults here. Other East Asian
  // faces, including proportional MS fonts, do not activate layout.
  const family = fontIdentity(name).family ?? name
  return /^(?:SimSun|SimHei|DengXian|MS Mincho|MS Gothic|Yu Gothic|Batang|Gulim|굴림|P?MingLiU|新?細明體)$/i.test(
    family,
  )
}

function paintFamily(face: string) {
  return '"' + face.replace(/["\\\r\n]/g, '') + '", ' + localCjkFallback(face)
}

function family(
  face: string,
  east: boolean,
  japanese: boolean,
  fonts?: ReadonlyMap<string, string>,
  alternates = '',
  office?: LatinWidths['office'],
) {
  const name = paintFamily(face)
  if (face === 'Segoe UI Emoji' && !substitute(fonts, face))
    return name + '"Segoe UI Symbol", "Segoe UI", sans-serif'
  if (east && face === 'Batang' && !substitute(fonts, face))
    return name + '"바탕", "Noto Serif CJK KR", serif'
  if (east && face === 'Malgun Gothic' && !substitute(fonts, face))
    return name + '"맑은 고딕", "Noto Sans CJK KR", sans-serif'
  // A foundry name such as Monotype does not imply fixed pitch.
  if (office === 'script')
    return (
      name + '"URW Chancery L", "Apple Chancery", "Times New Roman", "Liberation Serif", cursive'
    )
  if (office === 'serif') return name + '"Times New Roman", "Liberation Serif", serif'
  if (office === 'sans')
    return name + latinFallback(fonts, face, 'sans') + '"Liberation Sans", sans-serif'
  if (office === 'mono' || /Consolas|Courier|Mono/i.test(face))
    return name + '"Liberation Mono", monospace'
  if (japanese || /ＭＳ|MS P?Gothic|MS P?Mincho|ゴシック|明朝/i.test(face)) {
    return (
      name +
      (east ? '' : latinFallback(fonts, face)) +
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
    (serif ? '"Times New Roman", "Liberation Serif", ' : latinFallback(fonts, face, 'sans')) +
    fallback
  )
}

export class WordStyles {
  private styles = new Map<string, Element>()
  private normal?: Element
  private defaultTable?: Element
  private readonly defaultRun: NodeRef
  private readonly defaultParagraph: NodeRef
  private lists = new Map<string, Element>()
  private abstracts = new Map<string, Element>()
  private counts = new Map<string, number[]>()
  readonly theme: NodeRef
  private eastLanguage?: string
  private readonly eastTheme?: FontRequest[]
  private readonly noLeading: boolean
  private readonly yenSign: boolean
  private readonly defaultKerning: CanvasFontKerning
  private readonly authoredRunDefaults: boolean
  readonly compressPunctuation: boolean
  readonly noPunctuationKerning: boolean
  readonly useFELayout: boolean
  readonly westernLayout: boolean
  readonly scriptSpacing: boolean
  readonly compressKana: boolean
  readonly noGridCompression: boolean
  readonly noGridHanging: boolean
  readonly balanceWidths: boolean
  readonly additiveSpacing: boolean
  readonly strictBreaks: boolean
  readonly compatibilityMode: number
  readonly defaultTabTwips: number
  readonly normalSize: number
  readonly hangingTab: boolean
  readonly numberingIndent: boolean
  readonly legacy: boolean
  readonly mathProperties: NodeRef
  readonly fonts?: ReadonlyMap<string, string>
  private readonly alternates?: WordAlternates
  private readonly reportPresets: boolean
  private readonly usedAsian = new WeakMap<Document, Set<string>>()
  private readonly resolver: WordFontResolver

  constructor(
    private pkg: Parts,
    main: string,
  ) {
    this.legacy = pkg instanceof LegacyParts
    const styles = pkg.xml(pkg.link(main, 'styles'))
    const defaults = get(styles, 'docDefaults')
    // Word supplies Normal properties only for omitted defaults. Even an
    // empty rPrDefault or pPrDefault replaces its own set of properties.
    const resolve = (node: NodeRef, tag: string, fallback: string) =>
      node || this.legacy
        ? get(node, tag)
        : new DOMParser().parseFromString(fallback, 'application/xml').documentElement
    const run = get(defaults, 'rPrDefault')
    this.authoredRunDefaults = !!run
    this.defaultRun = resolve(run, 'rPr', '<rPr><sz val="24"/><szCs val="24"/></rPr>')
    this.defaultParagraph = resolve(
      get(defaults, 'pPrDefault'),
      'pPr',
      '<pPr><spacing line="278" lineRule="auto" after="160"/></pPr>',
    )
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
    this.eastLanguage = value(get(settings, 'themeFontLang'), 'eastAsia')
    // Word selects East Asian theme faces once for the document. An
    // explicit theme language prefers a script entry to the generic ea
    // face. Run language still governs text shaping and line breaking.
    if (!this.legacy) {
      const lang = eastLanguage(this.eastLanguage)
      const script = scriptFor(lang)
      this.eastTheme = ['minorFont', 'majorFont'].map((slot) => {
        const major = slot === 'majorFont'
        const group = get(this.theme, 'fontScheme', slot)
        const entry = children(group, 'font').find((font) => attr(font, 'script') === script)
        const regional = attr(entry, 'typeface')
        const generic = attr(get(group, 'ea'), 'typeface')
        const name = lang ? regional || generic : generic || regional
        return {
          name: name || defaultEastFace(script, major, !!this.theme),
          declared: !!name,
          themed: true,
        }
      })
    }
    this.mathProperties = get(settings, 'mathPr')
    this.fonts = pkg.fonts
    this.reportPresets = !!warningCells(pkg.fonts)
    this.alternates = pkg.fonts && wordAlternates.get(pkg.fonts)
    this.noPunctuationKerning = enabled(get(settings, 'noPunctuationKerning'))
    const compression = value(get(settings, 'characterSpacingControl'))
    this.compressKana = compression === 'compressPunctuationAndJapaneseKana'
    this.compressPunctuation = compression === 'compressPunctuation' || this.compressKana
    const eastDefault = !this.legacy && defaultEastAsianLayout(run)
    this.useFELayout =
      enabled(get(settings, 'compat', 'useFELayout')) || (this.compressPunctuation && eastDefault)
    // An explicit rPrDefault with no East Asian font clears the minor
    // theme. useFELayout can still select regional break rules, but it
    // cannot restore the missing slot for punctuation or script gaps.
    const cleared = !eastDefault && !value(get(this.defaultRun, 'rFonts'), 'eastAsia')?.trim()
    this.westernLayout = !this.legacy && this.compressPunctuation && (!this.useFELayout || cleared)
    // Automatic DE/DN spacing also applies when compression is disabled.
    this.scriptSpacing = this.legacy || eastDefault || (this.useFELayout && !this.westernLayout)
    this.noGridCompression =
      this.legacy && enabled(get(settings, 'compat', 'doNotUseEastAsianBreakRules'))
    this.noGridHanging = this.legacy && enabled(get(settings, 'compat', 'doNotWrapTextWithPunct'))
    this.balanceWidths = enabled(get(settings, 'compat', 'balanceSingleByteDoubleByteWidth'))
    this.additiveSpacing =
      !this.legacy && enabled(get(settings, 'compat', 'doNotUseHTMLParagraphAutoSpacing'))
    this.yenSign = !this.legacy && enabled(get(settings, 'compat', 'doNotLeaveBackslashAlone'))
    this.strictBreaks = enabled(get(settings, 'strictFirstAndLastChars'))
    this.compatibilityMode = wordMode(settings) ?? 0
    // Mode 15 keeps external leading and treats hanging indents as tab stops.
    const modern = !this.legacy && this.compatibilityMode >= 15
    this.noLeading = !modern && enabled(get(settings, 'compat', 'noLeading'))
    this.hangingTab = modern || !enabled(get(settings, 'compat', 'noTabHangInd'))
    this.numberingIndent =
      modern || !enabled(get(settings, 'compat', 'doNotUseIndentAsNumberingTabStop'))
    this.defaultKerning = this.legacy ? 'none' : this.compatibilityMode >= 14 ? 'normal' : 'auto'
    this.resolver = new WordFontResolver(
      this.fonts,
      this.alternates,
      this.legacy,
      this.compatibilityMode,
      this.noLeading,
    )
    const normal = this.chain(undefined, this.normal).map((style) => get(style, 'rPr'))
    this.normalSize = runSize([...normal, this.defaultRun]).em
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

  // ST_Shd specifies foreground coverage over the fill. Its four
  // fractional eighths use truncated names (pct12, pct37, pct62, pct87).
  shading(n: NodeRef) {
    const pattern = value(n)
    if (!n || pattern === 'nil') return
    if (pattern === 'solid') return this.paint(n, 'color') ?? '#000000'
    const fill = this.paint(n, 'fill')
    if (!pattern || !/^pct(?:[1-9]?5|[1-9]0|12|37|62|87)$/.test(pattern)) return fill
    const amount = Number(pattern.slice(3))
    const coverage = amount % 25 === 12 ? amount + 0.5 : amount
    const ink = this.paint(n, 'color') ?? '#000000'
    const paper = fill ?? '#ffffff'
    return paper.replace(/[\da-f]{2}/gi, (pair, index) => {
      const a = parseInt(pair, 16),
        b = parseInt(ink.slice(index, index + 2), 16)
      return Math.floor((a * (100 - coverage) + b * coverage) / 100)
        .toString(16)
        .padStart(2, '0')
    })
  }

  paragraph(p: Element, table: NodeRef[] = []) {
    const direct = get(p, 'pPr')
    const styles = this.chain(value(get(direct, 'pStyle')), this.normal)
    const props: NodeRef[] = [
      direct,
      ...styles.map((n) => get(n, 'pPr')),
      ...table.map((n) => get(n, 'pPr')),
      this.defaultParagraph,
    ]
    const runs = [
      ...styles.map((n) => get(n, 'rPr')),
      ...table.map((n) => get(n, 'rPr')),
      this.defaultRun,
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
    let markerSlot: ReturnType<typeof symbolSlot>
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
        const name = value(family, 'ascii') ?? value(family, 'hAnsi') ?? value(family, 'eastAsia')
        const face = name && this.resolver.resolveFace(name).name
        marker = bulletGlyph(label, face)
        if (label.length === 1) markerSlot = symbolSlot(label.charCodeAt(0), face)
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
      markerSlot,
      markerLevel: current,
      legacyIndents,
      suffix: value(get(current, 'suff')) ?? 'tab',
      justification: value(get(current, 'lvlJc')) ?? 'start',
      compactBefore: sameStyle(p.previousElementSibling),
      compactAfter: sameStyle(p.nextElementSibling),
    }
  }

  // Preserve the run's line cell, tracking and decorations. The symbol
  // font alone supplies the advance and the painted glyph.
  symbolFont(font: Font, slot: ReturnType<typeof symbolSlot>): Font {
    if (!slot || !this.fonts || substitute(this.fonts, slot.name)) return font
    const { name, glyph } = slot
    const { bold, italic } = font.identity
    if (!documentCells(this.fonts).hasSymbol(name, glyph, bold, italic)) return font
    const face =
      (italic ? 'italic ' : '') +
      (bold ? 'bold ' : '') +
      font.size +
      'px "' +
      name +
      '", sans-serif'
    return {
      ...font,
      identity: fontIdentity(name, this.fonts, bold, italic),
      face,
      symbolGlyph: glyph,
      declaredPreset: undefined,
      highPreset: undefined,
      forceLargeEm: true,
      kerning: 'none',
      caps: undefined,
      latinWidths: undefined,
      localLatin: undefined,
      partialLatin: undefined,
      cambriaScripts: undefined,
      bidiUnits: undefined,
      measuredAsian: undefined,
      fixedJapanese: false,
      pgothic: false,
      classicPair: undefined,
    }
  }

  run(direct: NodeRef, inherited: NodeRef[]) {
    const style = this.chain(value(get(direct, 'rStyle')))
    return [direct, ...style.map((n) => get(n, 'rPr')), ...inherited]
  }

  // MS-OI29500 §2.1.88. Each slot inherits independently. A theme
  // reference overrides a literal name only at the same style level.
  private fontName(props: NodeRef[], slot: 'ascii' | 'hAnsi' | 'eastAsia' | 'cs', script: string) {
    const east = slot === 'eastAsia'
    for (const p of props) {
      const fonts = get(p, 'rFonts')
      if (!fonts) continue
      let name = value(fonts, slot)
      let ref = value(fonts, slot + 'Theme')
      if (slot === 'cs') ref ??= value(fonts, 'cstheme')
      if (this.legacy && slot === 'ascii' && !name) {
        name = value(fonts, 'hAnsi')
        ref ??= value(fonts, 'hAnsiTheme')
      }
      if (ref) {
        // ST_Theme selects the scheme slot independently of the run slot.
        const major = ref.startsWith('major')
        if (
          !this.legacy &&
          !this.theme &&
          (slot === 'ascii' || slot === 'hAnsi') &&
          /^(?:major|minor)(?:Ascii|HAnsi)$/.test(ref)
        )
          return { name: major ? 'Aptos Display' : 'Aptos', declared: false }
        if (ref.endsWith('Bidi')) {
          const cs = get(this.theme, 'fontScheme', major ? 'majorFont' : 'minorFont', 'cs')
          name = cs?.getAttribute('typeface') || name
        } else {
          const themeEast = ref.endsWith('EastAsia') || (east && !/(?:Ascii|HAnsi)$/.test(ref))
          if (themeEast && this.eastTheme) {
            const themed = this.eastTheme[Number(major)]
            if (themed.declared || (!name && east)) return themed
          } else name = themeFace(this.theme, major, themeEast, script) || name
          if (!name && themeEast !== east) name = themeFace(this.theme, major, east, script)
        }
      }
      if (name) return { name, declared: true }
    }
    // The complex-script slot defaults to Times New Roman. Authored
    // run defaults also select it for the other omitted slots.
    if (slot === 'cs' || (!this.legacy && this.authoredRunDefaults))
      return { name: 'Times New Roman', declared: false }
    if (east && this.eastTheme) return this.eastTheme[0]
    const minor = !this.legacy && themeFace(this.theme, false, east, script)
    if (minor) return { name: minor, declared: true }
    return { name: this.defaultFace(east, script), declared: false }
  }

  private defaultFace(east: boolean, script: string) {
    if (!east) return this.legacy ? 'Calibri' : 'Aptos'
    if (script === 'Jpan') return 'MS Gothic'
    if (script === 'Hang') return 'Malgun Gothic'
    if (script === 'Hant') return 'Microsoft JhengHei'
    return 'SimSun'
  }

  private language(props: NodeRef[]) {
    return setting(props, 'lang', 'eastAsia') ?? this.eastLanguage ?? setting(props, 'lang')
  }

  // Paired spaces switch to a half cell only for a Japanese face used
  // by this document. Word counts hidden runs and field instructions.
  spaceAverage(doc: Document, asian: Font, average: number) {
    const { family, alias, embedded } = asian.identity
    if (
      average === 0.5 ||
      !asian.japanese ||
      !asian.eastAsianCell ||
      !family ||
      alias ||
      embedded ||
      (this.fonts && documentCells(this.fonts).declaredCss(asian.identity.name))
    )
      return average
    let used = this.usedAsian.get(doc)
    if (!used) {
      used = new Set()
      this.usedAsian.set(doc, used)
      // Walk the XML once without materializing the story string. Charge
      // for structure as well as text, retaining the Western average if
      // no matching use is found within the scan budget.
      const walk = doc.createTreeWalker(doc.documentElement)
      let budget = 2_000_000,
        paragraph: Element | undefined,
        inherited: NodeRef[] = []
      for (let node = walk.nextNode(); node; node = walk.nextNode()) {
        if (--budget < 0) break
        if (node.nodeType !== Node.TEXT_NODE && node.nodeType !== Node.CDATA_SECTION_NODE) continue
        const text = node.nodeValue ?? ''
        if ((budget -= text.length + 16) < 0) break
        const t = node.parentElement,
          r = t?.parentElement
        if (
          !t ||
          (t.localName !== 't' && t.localName !== 'instrText') ||
          r?.localName !== 'r' ||
          t.namespaceURI !== doc.documentElement.namespaceURI ||
          !japaneseSlot(text, true)
        )
          continue
        const p = r.closest('*|p')
        if (!p) continue
        if (paragraph !== p) {
          paragraph = p
          inherited = this.chain(value(get(p, 'pPr', 'pStyle')), this.normal).map((n) =>
            get(n, 'rPr'),
          )
          inherited.push(this.defaultRun)
        }
        if ((budget -= 128) < 0) break
        const props = this.run(get(r, 'rPr'), inherited)
        if (!japaneseSlot(text, setting(props, 'rFonts', 'hint') === 'eastAsia')) continue
        const face = this.fontName(props, 'eastAsia', scriptFor(this.language(props)))
        const key = face && fontIdentity(face.name).family
        if (key) used.add(key)
      }
    }
    return used.has(family) ? 0.5 : average
  }

  complexRun(props: NodeRef[]) {
    if (this.legacy) return
    if (enabled(property(props, 'rtl'))) return 'rtl'
    if (enabled(property(props, 'cs'))) return 'cs'
  }

  runFonts(props: NodeRef[], link: boolean, rotate: boolean, scope?: number, reading = false) {
    const language = this.language(props)
    const script = scriptFor(language)
    const complex = this.complexRun(props)
    const options = { link, rotate, complex: !!complex }
    const make = (name: FontRequest, east = false) => {
      const font = this.createFont(props, name, east, script, options)
      if (complex === 'rtl') font.rtl = true
      if (scope && font.underline && !complex) font.underlineScope = scope
      return font
    }
    const ascii = this.fontName(props, complex ? 'cs' : 'ascii', script)
    const latin = make(ascii)
    const linked =
      !this.legacy &&
      !rotate &&
      this.fonts &&
      ascii.name === latin.identity.name &&
      !substitute(this.alternates?.names, ascii.name)
        ? linkedScripts(
            latin,
            this.fonts,
            (name) => make({ name, declared: false }),
            complex === 'rtl' ? setting(props, 'lang', 'bidi') : undefined,
          )
        : undefined
    if (complex) return { latin, asian: latin, latinOnly: true, slot: linked }
    const east = this.fontName(props, 'eastAsia', script)
    let asian = make(east, true)
    if (this.legacy) {
      const latinOnly =
        this.balanceWidths &&
        /^Times New Roman$/i.test(asian.identity.name) &&
        setting(props, 'rFonts', 'ascii') === setting(props, 'rFonts', 'hAnsi') &&
        setting(props, 'rFonts', 'asciiTheme') === setting(props, 'rFonts', 'hAnsiTheme')
      return { latin, asian, latinOnly }
    }
    const high = this.fontName(props, 'hAnsi', script)
    const same = high.name.toLowerCase() === ascii.name.toLowerCase()
    // MS-OI29500 §2.1.88. An East Asian Times New Roman request
    // with equal ASCII and high ANSI uses only the Latin slot.
    // It can still need fallback ink, without automatic DE/DN gaps.
    const latinOnly = same && /^Times New Roman$/i.test(east.name)
    if (latinOnly) {
      const id = latin.identity
      const cells = this.fonts && documentCells(this.fonts)
      if (
        !cells ||
        rotate ||
        id.alias ||
        id.embedded ||
        !id.family ||
        !regionalFace(id.family, true) ||
        cells.declaredCss(id.name)
      )
        return { latin, asian: latin, latinOnly: true, slot: linked }
      latin.latinOnly = true
      asian = latin
    }

    // Construct a distinct high ANSI face only if a character uses it.
    // Decorations applied to the run after resolution carry over too.
    let ansi: Font | undefined = same ? latin : undefined
    const highAnsi = () => {
      const { bold, italic } = latin.identity
      if (
        same &&
        high.declared !== ascii.declared &&
        latin.declaredPreset !== undefined &&
        latin.highPreset === undefined
      )
        latin.highPreset = high.declared
          ? (this.resolver.preset(
              high,
              this.resolver.resolveFace(high.name, bold, italic),
              latin.identity,
            ) ?? null)
          : null
      if (!ansi) {
        if (this.alternates) {
          const first = this.resolver.resolveFace(ascii.name, bold, italic)
          const next = this.resolver.resolveFace(high.name, bold, italic)
          // Equal CSS subsets can still have different charset fallbacks.
          if (first.name === next.name && !first.stack && !next.stack) {
            if (latin.declaredPreset !== undefined)
              latin.highPreset = this.resolver.preset(high, next, latin.identity) ?? null
            return (ansi = latin)
          }
        }
        const { ink, underline, underlineColor, border } = latin
        ansi = Object.assign(make(high), { ink, underline, underlineColor, border })
      }
      return ansi
    }
    // A real fallback slot keeps ascent, advance and paint together.
    let symbols: Map<string, Font> | undefined
    let calibriAlphabet: Font | undefined
    const ansiGlyph = (ch: string) => {
      const font = highAnsi()
      // Calibri's Greek and Cyrillic substitute shares its advances in
      // classic and modern documents. Keep each word in one shaped run.
      if (!this.fonts) return font
      const alphabetic =
        font.identity.family === 'Calibri' &&
        calibriLetter(ch) &&
        !font.identity.alias &&
        !font.identity.embedded
      if (alphabetic && calibriAlphabet) return calibriAlphabet
      // The high ANSI SimSun slot has the same gaps as its East Asian
      // counterpart. Preserve embedded and caller-supplied glyphs.
      const fallback =
        font.identity.family === 'SimSun' &&
        greekFallback(ch) &&
        !font.identity.alias &&
        !font.identity.embedded &&
        !rotate &&
        !documentCells(this.fonts).declaredCss(font.identity.name)
      if (!fallback && ((!alphabetic && this.compatibilityMode < 12) || !wordSymbolCandidate(ch)))
        return font
      const prior = symbols?.get(ch)
      if (prior) return prior
      const { identity, ink, underline, underlineColor, border, declaredPreset, highPreset } = font
      if ((identity.missingName ?? identity.name) !== high.name) return font
      const name = fallback
        ? 'Cambria'
        : wordSymbolFace(identity, this.fonts, ch, font.registeredLatin)
      const cache = (symbols ??= new Map())
      if (!name) {
        cache.set(ch, font)
        return font
      }
      const slot = Object.assign(make({ name, declared: false }), {
        ink,
        underline,
        underlineColor,
        border,
        declaredPreset: highPreset === undefined ? declaredPreset : highPreset,
      })
      if (slot.identity.name === name) {
        const profile = wordSymbolSlot(slot.identity, this.fonts, ch, identity.name)
        if (profile?.widths) {
          slot.latinWidths = profile.widths
          if (!profile.symbols) slot.markSource = font
        }
        slot.wordSymbol = profile?.symbols
      }
      if (alphabetic && slot.markSource) calibriAlphabet = slot
      cache.set(ch, slot)
      return slot
    }
    const hint = setting(props, 'rFonts', 'hint') === 'eastAsia'
    const charset = hint && substitute(this.alternates?.charsets, east.name)
    const chinese = /^zh(?:-|$)/i.test(language ?? '')
    if (chinese || latin.japaneseLanguage || latin.koreanLanguage) latin.eastAsianLanguage = true
    if (chinese && !latinOnly) latin.chineseLanguage = script === 'Hant' ? 'Hant' : 'Hans'
    if (latin.japaneseLanguage && !latinOnly) latin.japaneseLatin = true
    // A hinted quote or em dash selects the East Asian slot. Without
    // the hint a Chinese quote and number can share a high ANSI token.
    const symbolFont = hint
      ? this.compressPunctuation && (chinese || asian.japanese) && asian
      : same && latin
    if (symbolFont && !latinOnly && this.fonts) {
      const id = symbolFont.identity
      if (id.family === 'SimSun' && !id.alias && !id.embedded)
        symbolFont.fullWidthSymbols = missingAsian(id, this.fonts, 'SimSun', '宋体')
    }
    // A Latin-only run can still need an individual symbol fallback.
    const ordinarySlot = latinOnly
      ? (text: string) => (text.charCodeAt(0) >= 128 ? ansiGlyph(text[0]) : latin)
      : fontSelector(
          latin,
          asian,
          ansiGlyph,
          hint,
          chinese,
          charset === 'Microsoft YaHei' || charset === 'Microsoft JhengHei',
        )
    // Resolve the whole grapheme before selecting its paint face and pitch.
    let pictographs: Map<string | number, Font> | undefined
    const slot = (segment: string) => {
      if (linked && /[\u0590-\u06ff]/u.test(segment[0])) return linked(segment)
      const source = ordinarySlot(segment)
      if (!this.fonts || rotate || source.identity.missingName) return source
      // East Asian hints can split a keycap or BMP modifier sequence
      // across slots. Preserve the original face for those combinations.
      if (
        hint &&
        !latinOnly &&
        /^(?:[0-9#*]\ufe0f\u20e3|[\u2000-\u27bf]\p{Emoji_Modifier})$/u.test(segment)
      )
        return source
      const glyph = wordPictograph(segment, source.identity)
      if (!glyph || documentCells(this.fonts).declaredCss(source.identity.name)) return source
      const cache = (pictographs ??= new Map())
      // A plain BMP symbol keeps its hinted slot for adjacent spaces,
      // even when a different face paints it. VS16 selects emoji instead.
      const hinted = hint && !latinOnly && segment.length === 1 && source === asian
      const key = hinted ? segment : glyph.em
      const prior = cache.get(key)
      if (prior) return prior
      const { ink, underline, underlineColor, border } = source
      let face = Object.assign(make({ name: glyph.name, declared: true }), {
        ink,
        underline,
        underlineColor,
        border,
      })
      if (
        !face.identity.embedded &&
        !face.identity.alias &&
        face.identity.name === glyph.name &&
        !documentCells(this.fonts).declaredCss(glyph.name)
      ) {
        // Superscripts and subscripts share the surrounding baseline.
        if (latin.referenceSize) face = { ...face, shift: latin.shift }
        face.pictographEm = glyph.em
        if (hinted) face.pictographSlot = source
        face.caps = undefined
      }
      cache.set(key, face)
      return face
    }
    const { alias, embedded, name } = asian.identity
    // Preserve a Ming theme slot's regional fallback even when the
    // missing face uses SimSun for its ink.
    const family =
      east.themed && /^P?MingLiU$/.test(east.name) && (name === east.name || name === 'SimSun')
        ? east.name
        : asian.identity.family
    if (alias || !family || embedded) return { latin, asian, slot }
    const cells = this.fonts && documentCells(this.fonts)
    const registered = cells?.declaredCss(name)
    if (chinese && !latinOnly && cells && !registered) asian.chinese = true
    // The language also selects hanging marks without compression.
    if (this.useFELayout && !latinOnly && (asian.chinese || asian.japanese))
      asian.markScript = script
    if (registered) return { latin, asian, slot }
    const fallback = regionalFace(family, latinOnly)
    // Hinted Pinyin vowels in these Western cuts take the Chinese slot.
    const pinyin = reading && chinese && (family === 'Arial' || family === 'Calibri')
    const privateUse =
      hint && this.fonts && !rotate && !latinOnly && privateWidths(asian, this.fonts)
    if (!fallback && !privateUse) return { latin, asian, slot }
    const westernSlot =
      /^(?:Aptos|Georgia|Calibri|Century|Cambria|Arial|Times New Roman|Verdana)$/.test(family)
    const missingKanji =
      (east.themed || (latinOnly && (chinese || family === 'Meiryo'))) && japaneseSubstitute(family)

    // Resolve only an East Asian grapheme that needs another face.
    // Preserve the original request and any decorations applied later.
    let first: Font | undefined
    let second: Font | undefined
    let missing: Font | undefined
    let keepAsian: boolean | undefined
    const select = (segment: string) => {
      const chosen = slot(segment)
      if (chosen !== asian || (latinOnly && segment.charCodeAt(0) < 128)) return chosen
      const measuredAsian = privateUse && privateUse(segment)
      if (measuredAsian) return (missing ??= { ...asian, measuredAsian })
      const name =
        missingKanji &&
        cells &&
        /^[\u3400-\u9fff]$/u.test(segment) &&
        (cells.missingIdeograph(asian.identity, segment) ??
          (cells.missingCjk(asian.identity) && !japaneseHan(segment)))
          ? missingKanji
          : pinyin && pinyinVowels.test(segment)
            ? 'SimSun'
            : fallback?.(segment[0])
      if (!name) return asian
      if (first?.identity.name === name) return first
      if (second?.identity.name === name) return second
      // The Western cuts can have independent CJK registrations.
      // Check coverage once, preserving every CSS subset.
      if (westernSlot) {
        if (keepAsian === undefined) {
          const face = asian.identity
          keepAsian =
            !cells ||
            face.name.trim().toLowerCase() !== family.toLowerCase() ||
            !(cells.localFamily(face.name) || cells.missingLatin(face)) ||
            cells.coversCjk(face) !== false
        }
        if (keepAsian) return asian
      }
      const { ink, underline, underlineColor, border, declaredPreset } = asian
      // The fallback for Greek is a proportional Western face.
      const fallbackFace = make({ name, declared: false }, name !== 'Cambria')
      const face = Object.assign(fallbackFace, {
        // The classic East Asian slot drops the high ANSI pairs.
        ...(fallbackFace.cambriaScripts && this.compatibilityMode < 15
          ? { kerning: 'none' as const }
          : {}),
        latinOnly,
        regional: westernSlot,
        chinese: asian.chinese,
        markScript: asian.markScript,
        ...(latinOnly ? { japanese: false } : {}),
        ink,
        underline,
        underlineColor,
        border,
        declaredPreset,
      })
      if (first) second = face
      else first = face
      return face
    }
    return { latin, asian, slot: select, latinOnly }
  }

  markerFont(level: NodeRef, inherited: NodeRef[], text: string) {
    const props = [get(level, 'rPr'), ...inherited]
    const format = value(get(level, 'numFmt'))
    const script = scriptFor(this.language(props))
    // A symbol slot uses its declared face even when its searchable
    // Unicode equivalent would select a different font.
    const symbol = format === 'bullet' && text !== value(get(level, 'lvlText'))
    const hint =
      format === 'decimalEnclosedCircle' || setting(props, 'rFonts', 'hint') === 'eastAsia'
    const east = !symbol && japaneseSlot(text, hint)
    const slot = east ? 'eastAsia' : symbol || usesAscii(text) ? 'ascii' : 'hAnsi'
    const name = this.fontName(props, slot, script)
    const label = format === 'bullet' ? 'bullet' : 'number'
    const marker = this.createFont(props, name, east, script, { link: false, label })
    if (!this.fonts || symbol || marker.identity.name !== name.name) return marker
    const fallback = markerFallback(marker, text, east, this.fonts)
    if (!fallback) return marker
    const face = this.createFont(
      props,
      { name: fallback, declared: false },
      fallback === 'SimSun' || fallback === 'Microsoft YaHei',
      script,
      { link: false, label },
    )
    face.declaredPreset = marker.declaredPreset
    return face
  }

  font(props: NodeRef[], east: boolean, link = false, reference = false): Font {
    const script = scriptFor(this.language(props))
    const name = this.fontName(props, east ? 'eastAsia' : 'ascii', script)
    return this.createFont(props, name, east, script, { link, reference })
  }

  private createFont(
    props: NodeRef[],
    request: FontRequest,
    east: boolean,
    script: string,
    options: {
      link: boolean
      rotate?: boolean
      complex?: boolean
      reference?: boolean
      label?: 'bullet' | 'number'
    },
  ): Font {
    const { link, rotate, complex, reference, label } = options
    // MS-DOC §2.6.1. Resolve the East Asian LID through direct and
    // inherited CHPX without changing the font selected for the run.
    const legacyLid =
      this.legacy && east
        ? Number(props.find((p) => p?.hasAttribute('lid1'))?.getAttribute('lid1')) || undefined
        : undefined
    const japanese = script === 'Jpan'
    const japaneseText = this.legacy
      ? this.compressPunctuation && legacyLid === 0x0411
      : east && japanese
    // w:rtl and w:cs use their own size and emphasis cascade,
    // even for Latin text. Paragraph direction alone has no effect.
    // Bullets take emphasis only from the level, while numbers
    // also inherit the paragraph mark's emphasis.
    const emphasis = label === 'bullet' ? [props[0]] : props
    const bold = enabled(property(emphasis, complex ? 'bCs' : 'b')),
      italic = enabled(property(emphasis, complex ? 'iCs' : 'i'))
    const resolved = this.resolver.resolveFace(request.name, bold, italic)
    const choice = fontIdentity(resolved.name, this.pkg.fonts, bold, italic)
    const primary =
      !east &&
      !resolved.stack &&
      resolved.name === request.name &&
      !substitute(this.alternates?.names, request.name)
        ? officeSubstitute(choice, this.fonts)
        : choice
    // Shape the substitute as a direct selection, retaining the source for warnings.
    const authored = primary.missingName ? primary.name : request.name
    let name = primary.name
    const requested =
      this.fonts && !rotate && !this.legacy && this.compatibilityMode >= 12 && !resolved.stack
        ? localizedAsian(primary, this.fonts)
        : primary
    const percent = number(setting(props, 'w')?.replace(/%$/, ''), 100)
    const widthScale = percent >= 1 && percent <= 600 ? percent / 100 : 1
    const measuredAsian =
      this.fonts && !rotate && !resolved.stack && (this.legacy || this.compatibilityMode >= 12)
        ? measuredAsianWidths(requested, this.fonts, widthScale !== 1)
        : undefined
    const missingCell = measuredAsian?.cell && eastAsianCell(measuredAsian.cell)
    // The Word pitch of Segoe UI Emoji matches Segoe UI Symbol, even
    // where a browser reports a different line box for the color font.
    const emojiCell =
      !this.legacy &&
      !east &&
      !resolved.stack &&
      name === authored &&
      name === 'Segoe UI Emoji' &&
      !requested.alias &&
      !requested.embedded &&
      this.fonts &&
      !documentCells(this.fonts).declaredCss(name)
        ? textCell(fontIdentity('Segoe UI Symbol'))
        : undefined
    const inferred =
      !emojiCell && name === authored && (missingCell ?? this.resolver.missingFace(requested, east))
    let identity = requested
    const bare = this.noLeading || (!this.legacy && widthScale !== 1)
    let fixedWidths: LatinWidths | undefined
    let retained: LatinWidths | undefined
    let missingPitch: LineMetrics | undefined = emojiCell
    // Retain verified Latin measurements only for inferred substitutes.
    // Leave explicit aliases, alternates and CSS subsets authoritative.
    if (
      typeof inferred === 'string' &&
      !this.legacy &&
      this.fonts &&
      !substitute(this.fonts, inferred)
    ) {
      // Keep the existing substitute for ink and punctuation,
      // but take the requested face's vertical cell.
      const ming = missingMingCell(requested, this.fonts)
      if (ming) missingPitch = eastAsianCell(ming)
      const pitch = !east && substitutePitch(requested, bare)
      if (pitch && documentCells(this.fonts).missingLatin(requested)) {
        missingPitch = pitch
        if (this.compatibilityMode >= 12) retained = latinWidths(requested, this.fonts, false)
      } else if (this.compatibilityMode >= 12) {
        // A missing BatangChe uses Batang's cell but keeps the original
        // substitute for painting fixed-width Latin ink.
        fixedWidths = missingBatangChe(identity, this.fonts)
      }
    }
    if (typeof inferred === 'string' && !retained) {
      name = fixedWidths && east ? 'Batang' : inferred
      // Keep the requested Latin identity for automatic script gaps.
      // The substitute's average width belongs to its ink alone.
      if (!fixedWidths || east) identity = fontIdentity(name, this.pkg.fonts, bold, italic)
    }
    const { alias, family: key } = identity
    // Binary runs may name the same face in different languages. Keep
    // its shared cell separate from the font used for glyph advances.
    let legacyTextCell: LineMetrics | undefined
    if (this.legacy && !east) {
      const cell = asianMetrics(identity)
      const ea = cell && setting(props, 'rFonts', 'eastAsia')
      if (ea) {
        const other = fontIdentity(ea, this.pkg.fonts, bold, italic)
        // A missing FFN shared by both slots also shares the cell
        // of its resolved substitute. Don't infer a cell for CSS.
        const cells =
          ea === authored &&
          name !== authored &&
          !resolved.stack &&
          this.fonts &&
          documentCells(this.fonts)
        const shared = cells && !cells.loadedCss(name) && cells.missingLatin(other)
        if (!other.alias && (other.family === key || shared)) legacyTextCell = cell
      }
    }
    const { halfPoints, em: base } = runSize(props, complex)
    // §17.3.2.19 uses a half-point threshold in the run cascade. Zero
    // cancels inherited kerning. DOC defaults it off (MS-DOC §2.6.1).
    const shapeLatin = !east && (!alias || !!identity.embedded)
    const modern = !this.legacy && this.compatibilityMode >= 15
    const direct = shapeLatin && !this.legacy && !rotate && name === authored && this.fonts
    // Older DOCX uses classic pairs even without a compatibility setting.
    // An authored rPrDefault cancels implicit kerning. Only opt in known
    // Latin faces, keeping CSS, aliases and embedded cuts authoritative.
    const classic =
      !modern &&
      !!direct &&
      !alias &&
      !resolved.stack &&
      !asianMetrics(identity) &&
      !documentCells(direct).declaredCss(name) &&
      (/^(?:Calibri|Arial|Cambria|Times New Roman)$/.test(key ?? '') ||
        !!latinWidths(identity, direct, false, false))
    const registered =
      direct && (classic || this.compatibilityMode >= 12)
        ? registeredLatin(identity, direct, modern)
        : undefined
    const local = ((!alias && !identity.embedded) || !!registered) && !rotate
    const shape = modern && (shapeLatin || (japaneseText && local))
    // In classic DOCX a supplied face or an alternate still inherits
    // the run defaults, independently of any measured width profile.
    const classicSubstitute =
      !this.legacy &&
      !modern &&
      !east &&
      !rotate &&
      (alias || resolved.name !== request.name) &&
      !asianMetrics(identity)
    const useRunDefaults =
      this.authoredRunDefaults && (((shape || classic) && local) || classicSubstitute)
    // Authored run defaults also suppress implicit kerning of
    // Chinese punctuation, independently of the Latin shaping mode.
    const chineseDefaults =
      east &&
      local &&
      !this.legacy &&
      this.useFELayout &&
      this.authoredRunDefaults &&
      /^zh(?:-|$)/i.test(this.language(props) ?? '')
    // DOCX numbering keeps ligatures but ignores pair kerning, even
    // when the level explicitly sets the threshold.
    const kern =
      label && !east
        ? 0
        : number(setting(props, 'kern'), useRunDefaults || chineseDefaults ? 0 : -1)
    let kerning: CanvasFontKerning = east ? 'auto' : this.defaultKerning
    if (Number.isInteger(kern) && kern >= 0 && kern <= 3277)
      kerning = kern > 0 && halfPoints >= kern ? 'normal' : 'none'
    const spacing = twips(setting(props, 'spacing'))
    let noLigatures: boolean | undefined
    let features: string | undefined
    let openTypePairs = false
    if (shape) {
      // w14:cntxtAlts is independent of contextual ligatures.
      const ligatures =
        setting(props, 'ligatures')?.toLowerCase() ?? (useRunDefaults ? 'none' : 'standard')
      // Tracking suppresses optional ligatures even when explicitly
      // requested. Contextual alternates still follow their own switch.
      const has = (key: string) => !spacing && (ligatures === 'all' || ligatures.includes(key))
      const standard = has('standard')
      const contextual = enabled(property(props, 'cntxtAlts'))
      const clig = has('contextual')
      const dlig = has('discretional')
      const hlig = has('historical')
      const form = local ? setting(props, 'numForm') : undefined
      const spacingMode = local ? setting(props, 'numSpacing') : undefined
      const figures = form === 'lining' ? 'lnum' : form === 'oldStyle' ? 'onum' : undefined
      const digits =
        spacingMode === 'proportional' ? 'pnum' : spacingMode === 'tabular' ? 'tnum' : undefined
      const openType = standard || contextual || clig || dlig || hlig || !!figures || !!digits
      // Kana pairs and classic Latin pairs use opposite shaping modes.
      // Tracking suppresses ligatures, but contextual alternates and
      // number features can still select OpenType, even without digits.
      openTypePairs = local && kerning !== 'none' && openType
      if (shapeLatin) {
        noLigatures = !standard
        if (openType) {
          features = `"liga" ${+standard}, "clig" ${+clig}, "dlig" ${+dlig}, "hlig" ${+hlig}, "calt" ${+contextual}`
          if (figures) features += ', "' + figures + '" 1'
          if (digits) features += ', "' + digits + '" 1'
        }
      }
    }
    const legacyKern = !registered && identity.embedded?.legacyKern
    if (shapeLatin) {
      if (!modern) noLigatures = this.legacy || classic || this.compatibilityMode >= 12
      // Faces with only classic kern pairs need tracking or legacy shaping.
      if (!noLigatures && !spacing && legacyKern) kerning = 'none'
      else if ((classic || this.compatibilityMode >= 12) && kerning === 'auto') kerning = 'normal'
    }
    // In classic DOCX the Yu families have no legacy Latin pairs.
    // Modern Yu Mincho regular and demibold need an active OpenType feature.
    if (
      direct &&
      local &&
      !resolved.stack &&
      !registered &&
      kerning === 'normal' &&
      !openTypePairs &&
      (key === 'Yu Mincho' ||
        key === 'Yu Mincho Demibold' ||
        (!modern &&
          (key === 'Yu Mincho Light' ||
            key === 'Yu Gothic' ||
            key === 'Yu Gothic Light' ||
            key === 'Yu Gothic Medium' ||
            key === 'Yu Gothic Bold'))) &&
      documentCells(direct).localFamily(name)
    )
      kerning = 'none'
    const wordFonts =
      shapeLatin &&
      !rotate &&
      name === authored &&
      (this.legacy || this.compatibilityMode >= 12) &&
      this.fonts
    const noto = wordFonts
      ? wordNotoWidths(identity, wordFonts, modern, typeof inferred === 'object')
      : undefined
    if (noto) missingPitch = officeCell(identity, true)
    const selected = metricFace(identity)
    const cell =
      fixedWidths && !alias
        ? batang
        : typeof inferred === 'object'
          ? (wordPitch(selected, authored, inferred, bare) ?? inferred)
          : (missingCell ??
            missingPitch ??
            this.resolver.cellMetrics(selected, east, authored, bare, !!registered))
    const vertical = reference ? 'superscript' : setting(props, 'vertAlign')
    const lifted = vertical === 'superscript' || vertical === 'subscript'
    const subscript = vertical === 'subscript'
    const ink = lifted && !this.legacy ? wordScript(selected, base, subscript) : undefined
    const measure = !cell && !sourceCell(selected)
    let shift = (number(setting(props, 'position')) * 2) / 3
    let size = base
    if (ink) {
      size = ink.size
      if (!measure) shift += ink.shift(cell)
    } else if (lifted) {
      size = reference ? (base * 7) / 12 : base * 0.67
      shift += base * (subscript ? -0.2 : 0.35)
    }
    const fixedJapanese = !alias && (key === 'MS Gothic' || key === 'MS Mincho')
    const pgothic = !alias && key === 'MS PGothic'
    const alternates =
      east && japanese && !this.legacy && !alias && key === 'HGPSoeiKakugothicUB'
        ? '"Noto Sans CJK JP Black", "Noto Sans JP Black", '
        : ''
    let widths: LatinWidths | undefined = noto
    if (!widths && wordFonts && !resolved.stack && name === request.name)
      widths =
        missingOfficeWidths(identity, wordFonts, modern) ??
        (this.legacy ? missingCalibri(identity, wordFonts) : undefined)
    if (!widths && shapeLatin && this.fonts) {
      if (this.legacy) {
        // A missing Roman FFN can infer Cambria. Use its classic advances
        // only if both faces are missing, keeping CSS and explicit alternates.
        if (
          (key === 'Cambria' || key === 'Century') &&
          local &&
          (name === request.name ||
            (inferred === 'Cambria' && documentCells(this.fonts).missingLatin(requested))) &&
          !resolved.stack &&
          documentCells(this.fonts).missingLatin(identity)
        )
          widths = latinWidths(identity, this.fonts, kerning === 'normal', false)
        else widths = nirmalaWidths(identity) ?? missingKoreanWidths(identity, this.fonts)
      } else if (classic || this.compatibilityMode >= 12)
        widths =
          registered?.widths ??
          (direct && !resolved.stack ? missingCalibri(identity, direct) : undefined) ??
          retained ??
          fixedWidths ??
          (direct && !resolved.stack && kerning === 'normal'
            ? wordKernedWidths(identity, modern)
            : undefined) ??
          latinWidths(identity, this.fonts, kerning === 'normal', modern)
    }
    // In an unkerned run Arial and Liberation Sans agree on the
    // printable ASCII advances. Preserve either local or supplied cut.
    if (
      !widths &&
      !this.legacy &&
      key === 'Arial' &&
      shapeLatin &&
      local &&
      name === authored &&
      !resolved.stack &&
      !alias &&
      !identity.embedded &&
      kerning === 'none' &&
      widthScale === 1 &&
      this.fonts
    ) {
      const cells = documentCells(this.fonts)
      if (
        !this.fonts.has('liberation sans') &&
        cells.missingLatin(identity) &&
        cells.missingLatin({ ...identity, name: 'Liberation Sans' })
      ) {
        const ascii = arialAscii[Number(bold)]
        widths = {
          em: 2048,
          ascii,
          average: bold ? 980 : sourceMetrics.Arial.averageWidth * 2048,
          yen: ascii[16],
        }
      }
    }
    const cells = widths && this.fonts && documentCells(this.fonts)
    const missingLatin = !registered && cells?.missingWordLatin(identity)
    const office =
      missingLatin && (name === authored || name === substitute(this.alternates?.names, authored))
        ? widths?.office
        : undefined
    // A missing fixed-pitch Ming face still owns the theme slot.
    // Keep it ahead of the substitute on the paint stack.
    const stack =
      east && request.themed && !resolved.stack && missingPitch && name !== authored
        ? [authored, name]
        : resolved.stack
    const target = stack?.at(-1) ?? name
    const paintAlias = stack ? substitute(this.fonts, target) : alias
    const face =
      (italic ? 'italic ' : '') +
      (bold ? 'bold ' : '') +
      size +
      'px ' +
      (stack?.slice(0, -1).map(paintFamily).join('') ?? '') +
      (paintAlias ? '"' + paintAlias + '", ' : '') +
      (!east && !stack && name === authored ? aptosPrefix(this.fonts, identity) : '') +
      (measuredAsian?.fallback
        ? paintFamily(target) + measuredAsian.fallback
        : family(target, east, japanese, this.pkg.fonts, alternates, office))
    const underline = property(props, 'u')
    const background =
      highlights.get(setting(props, 'highlight') ?? '') ?? this.shading(property(props, 'shd'))
    const font: Font = {
      identity,
      face,
      size,
      kerning,
      noLigatures,
      features,
      openTypePairs,
      measuredAsian,
      // Bitmap strikes can change individual advances at text sizes.
      // Select the same outline scale for measurement and painting.
      forceLargeEm:
        local &&
        ((!key && /^(BatangChe|바탕체)$/i.test(name.trim())) ||
          (key === 'Cambria' && !east && !registered && !resolved.stack)) &&
        !!this.fonts &&
        documentCells(this.fonts).localFamily(name),
      registeredLatin: !!registered,
      modernKerning: modern && shapeLatin && !legacyKern,
      unscaledKern:
        shapeLatin && widthScale !== 1 && kerning === 'normal' && (this.legacy || legacyKern),
      caps: capitalization(props, this.legacy),
      referenceSize: ink ? base : undefined,
      shift,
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
      japaneseLanguage: japanese,
      koreanLanguage: script === 'Hang',
      yenSign: this.yenSign && japanese && !east,
      legacyLid,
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
      ...cell,
      legacyCell: this.legacy && !alias ? asianFamilyCell(identity) : undefined,
      legacyTextCell,
      background,
      // Word adds tracking after scaling the glyphs. Canvas applies
      // letter spacing inside the horizontal transform.
      // Balanced DOC doubles tracking in the East Asian slot, independent
      // of the run language and punctuation compression.
      spacing:
        (this.balanceWidths && (this.legacy ? east : japaneseText) ? 2 * spacing : spacing) /
        widthScale,
      widthScale,
    }
    if (
      modern &&
      shapeLatin &&
      local &&
      !resolved.stack &&
      name === authored &&
      key === 'Cambria Math' &&
      this.fonts
    ) {
      font.latinWidths = wordMathWidths(identity, this.fonts)
      if (font.latinWidths && widthScale !== 1) font.pairSize = size * widthScale
    }
    if (widths && cells && this.fonts) {
      // The verified marks share design precision and synthetic weight
      // with Latin letters, including an adjacent trailing space.
      if (
        !missingLatin &&
        widths.symbols?.['•'] &&
        (key === 'Cambria' || widths.simulatedBold) &&
        (registered || cells.matchesOffice(identity, widths))
      )
        font.measuredMarks = widths
      const local =
        !noto &&
        !missingLatin &&
        (name === authored || (key === 'Cambria' && !retained)) &&
        officeStyle(
          identity,
          this.fonts,
          widths,
          kerning === 'normal',
          modern,
          widthScale !== 1,
          registered,
        )
      if (typeof local === 'object') font.partialLatin = local
      else if (
        missingLatin ||
        noto ||
        local === 'fallback' ||
        (local === 'verified' &&
          (kerning === 'normal' || widthScale !== 1 || (!noLigatures && !!widths.ligatures)))
      ) {
        if (local === 'verified') font.localLatin = widths
        else font.latinWidths = missingLatin ? wordSubstituteWidths(widths) : widths
        // Tracked runs using an inferred face keep classic pair sizes.
        // Otherwise Cambria's pairs scale with the glyphs in modern Word.
        if (
          modern &&
          (name === authored || (key === 'Cambria' && !spacing)) &&
          widths.substitutePair &&
          widthScale !== 1
        )
          font.pairSize = size * widthScale
      } else if (local === 'exact') {
        // Modern runs with standard ligatures ignore classic-only pairs.
        // When not kerning, still round the scaled glyphs in design units.
        if (
          // Georgia has no kerning pairs. Keep per-glyph rounding even
          // when a scaled run meets the kerning threshold.
          (widthScale !== 1 && (kerning !== 'normal' || key === 'Georgia')) ||
          (modern && openTypePairs && !widths.substitutePair && !spacing) ||
          // Lato has no classic pairs. For classic faces, only restore
          // space kerning after checking both the cut and two pairs.
          (kerning === 'normal' &&
            !openTypePairs &&
            ((!modern && widths.ligatures && !widths.substitutePair) ||
              cells.matchesClassic(identity, widths, !!registered)))
        )
          font.localLatin = widths
      } else if (
        !widths.office &&
        !widths.substitutePair &&
        modern &&
        (kerning === 'normal' || widthScale !== 1) &&
        cells.matchesClassic(identity, widths)
      )
        font.localLatin = widths
    }
    if (
      key === 'Cambria' &&
      !rotate &&
      !this.legacy &&
      !registered &&
      !alias &&
      !identity.embedded &&
      !resolved.stack &&
      (font.measuredMarks || font.latinWidths) &&
      !cells?.declaredCss(name)
    )
      font.cambriaScripts = cambriaScriptWidths(identity, modern)
    if (
      direct &&
      (modern || classic) &&
      !stack &&
      !registered &&
      !font.caps &&
      !font.spacing &&
      !font.shift
    ) {
      const units = menuBidiUnits(name.trim(), italic, font.kerning === 'normal')
      if (units && documentCells(direct).missingBidi(identity, direct)) font.bidiUnits = units
    }
    if (measure) return this.resolver.unprofiled(font, east, authored, false, ink?.shift)
    // Word can save an inferred substitute as an FFN alternate or
    // charset. Attribute the diagnostic to the original, used face.
    const missing =
      inferred ||
      (this.legacy &&
        (resolved.charset ?? name) !== authored &&
        !alias &&
        !substitute(this.fonts, resolved.charset) &&
        this.resolver.available(authored) === false)
    if (east && typeof inferred === 'string') {
      if (this.reportPresets && request.declared)
        font.declaredPreset = fontIdentity(authored, this.fonts, bold, italic)
      return font
    }
    if (missing) return this.resolver.unprofiled(font, east, authored, true)
    if (this.reportPresets)
      font.declaredPreset = this.resolver.preset(request, resolved, identity) ?? null
    if (
      (font.caps === 'small' || this.balanceWidths) &&
      direct &&
      !alias &&
      !identity.embedded &&
      !resolved.stack &&
      !documentCells(direct).declaredCss(name)
    ) {
      if (this.balanceWidths && !bold && !italic)
        font.spaceAverage = averageWidthEm(identity) ?? (key?.startsWith('Yu ') ? 0.5 : undefined)
      if (font.caps === 'small') {
        if (key?.startsWith('Yu ')) font.capitalMetrics = 'profile'
        else if (
          classic &&
          !registered &&
          kerning === 'normal' &&
          /^(?:Arial|Calibri|Cambria|Times New Roman)$/.test(key ?? '')
        )
          font.capitalMetrics = 'classic'
        else if (key === 'Cambria' && font.latinWidths) font.capitalMetrics = 'profile'
      }
    }
    return font
  }
}
