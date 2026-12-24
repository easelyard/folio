import { bulletGlyph } from '../fonts/symbols.js'
import { LegacyParts } from '../container/legacy.js'
import { calibriStack, scriptFor, themeFace, substitute } from '../fonts/family.js'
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

export interface Font {
  face: string
  size: number
  ink: string
  underline?: string
  underlineColor?: string
  leading: number
  ascent?: number
  eastAsianCell?: boolean
  fixedJapanese?: boolean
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
    leading: (1.3 * line) / 2048,
    eastAsianCell: true,
  }
}
const yahei = eastAsianCell(2167, 536)
const meiryo = eastAsianCell(2171, 901)
const calibri = { ascent: 1950 / 2048, leading: 2500 / 2048 }

function cellMetrics(name: string, east: boolean) {
  if (!east) return /^Calibri(?: Light)?$/i.test(name) ? calibri : undefined
  if (/^(Microsoft YaHei|微软雅黑)$/i.test(name)) return yahei
  if (/^(Meiryo|メイリオ)$/i.test(name)) return meiryo
}

function family(
  face: string,
  east: boolean,
  japanese: boolean,
  fonts?: ReadonlyMap<string, string>,
) {
  const name = '"' + face.replace(/["\\\r\n]/g, '') + '", '
  if (/Consolas|Courier|Mono/i.test(face)) return name + '"Liberation Mono", monospace'
  if (japanese || /ＭＳ|MS P?Gothic|MS P?Mincho|ゴシック|明朝/i.test(face)) {
    return (
      name +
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
  readonly compressPunctuation: boolean
  readonly balanceWidths: boolean
  readonly strictBreaks: boolean
  readonly compatibilityMode: number
  readonly mathProperties: NodeRef
  readonly fonts?: ReadonlyMap<string, string>

  constructor(
    private pkg: Parts,
    main: string,
  ) {
    const styles = pkg.xml(pkg.link(main, 'styles'))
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
    this.eastLanguage = value(get(settings, 'themeFontLang'), 'eastAsia')
    this.mathProperties = get(settings, 'mathPr')
    this.fonts = pkg.fonts
    this.compressPunctuation = [
      'compressPunctuation',
      'compressPunctuationAndJapaneseKana',
    ].includes(value(get(settings, 'characterSpacingControl')) ?? '')
    this.balanceWidths = enabled(get(settings, 'compat', 'balanceSingleByteDoubleByteWidth'))
    this.strictBreaks = enabled(get(settings, 'strictFirstAndLastChars'))
    const mode = children(get(settings, 'compat'), 'compatSetting').find(
      (n) =>
        value(n, 'name') === 'compatibilityMode' &&
        value(n, 'uri') === 'http://schemas.microsoft.com/office/word',
    )
    this.compatibilityMode = number(value(mode))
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
    const level = (i: number) =>
      get(override(i), 'lvl') ??
      children(abstract, 'lvl').find((n) => value(n, 'ilvl') === String(i))
    const current = level(depth)
    let marker = ''
    const markerStyle = get(current, 'rPr')
    if (id !== '0' && current) {
      props.splice(1, 0, get(current, 'pPr'))
      const counts = this.counts.get(id) ?? []
      counts.length = depth + 1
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
    const explicit = property(props, 'contextualSpacing')
    const listDefault = id !== '0' && this.pkg instanceof LegacyParts
    const contextual = explicit ? enabled(explicit) : listDefault
    function sameStyle(other: Element | null) {
      if (!contextual || other?.localName !== 'p') return false
      const adjacent = get(other, 'pPr')
      if (listDefault && !explicit) {
        const adjacentId = setting([get(adjacent, 'numPr'), ...list.slice(1)], 'numId')
        if (!adjacentId || adjacentId === '0') return false
      }
      return value(get(adjacent, 'pStyle')) === value(get(direct, 'pStyle'))
    }
    return {
      props,
      runs,
      marker,
      markerStyle,
      compactBefore: sameStyle(p.previousElementSibling),
      compactAfter: sameStyle(p.nextElementSibling),
    }
  }

  run(direct: NodeRef, inherited: NodeRef[]) {
    const style = this.chain(value(get(direct, 'rStyle')))
    return [direct, ...style.map((n) => get(n, 'rPr')), ...inherited]
  }

  font(props: NodeRef[], east: boolean, link = false, reference = false): Font {
    const script = scriptFor(
      setting(props, 'lang', 'eastAsia') ?? this.eastLanguage ?? setting(props, 'lang'),
    )
    const japanese = script === 'Jpan'
    let name: string | undefined
    for (const p of props) {
      const fonts = get(p, 'rFonts')
      if (!fonts) continue
      const ref = east
        ? value(fonts, 'eastAsiaTheme')
        : (value(fonts, 'asciiTheme') ?? value(fonts, 'hAnsiTheme'))
      const themed = ref ? themeFace(this.theme, ref.startsWith('major'), east, script) : undefined
      name =
        themed || (east ? value(fonts, 'eastAsia') : value(fonts, 'ascii') || value(fonts, 'hAnsi'))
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
    const fixedJapanese = /^MS ?(?:Gothic|Mincho|ゴシック|明朝)$/i.test(name.normalize('NFKC'))
    const bold = enabled(property(props, 'b')),
      italic = enabled(property(props, 'i'))
    const face =
      (italic ? 'italic ' : '') +
      (bold ? 'bold ' : '') +
      size +
      'px ' +
      (alias ? '"' + alias + '", ' : '') +
      family(name, east, japanese, this.pkg.fonts)
    const percent = number(setting(props, 'w')?.replace(/%$/, ''), 100)
    const underline = property(props, 'u')
    const highlight = setting(props, 'highlight')
    const background =
      highlight &&
      /^(yellow|cyan|green|red|blue|magenta|black|white|darkGray|lightGray)$/i.test(highlight)
        ? highlight
        : hex(setting(props, 'shd', 'fill'))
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
      ...cellMetrics(name, east),
      background,
      spacing: twips(setting(props, 'spacing')),
      widthScale: percent >= 1 && percent <= 600 ? percent / 100 : 1,
    }
  }
}
