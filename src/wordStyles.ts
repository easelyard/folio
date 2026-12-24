import { children, get, type NodeRef, type Parts } from './package'

// WordprocessingML uses qualified attributes. Read by local name to support
// both strict and transitional namespaces and arbitrary prefix choices.
export function value(n: NodeRef, key = 'val') {
  if (!n) return
  return n.getAttribute('w:' + key) ?? Array.from(n.attributes).find((a) => a.localName === key)?.value
}

export function number(s: string | undefined, fallback = 0) {
  const n = Number(s)
  return Number.isFinite(n) ? n : fallback
}

export const twips = (s: string | undefined, fallback = 0) => number(s, fallback * 15) / 15
export const enabled = (n: NodeRef) => !!n && !['false', 'off', '0', 'none'].includes(value(n) ?? '')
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
  underline: boolean
  strike: boolean
  background?: string
  shift: number
  spacing: number
}

function family(face: string, east: boolean, japanese: boolean) {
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
  return name + (serif ? '"Times New Roman", "Liberation Serif", ' : 'Calibri, Carlito, Arial, ') + fallback
}

export function sequence(n: number, type: string) {
  if (/Letter$/.test(type)) {
    let result = ''
    for (let i = Math.min(n, 1e8); i > 0; i = Math.floor((i - 1) / 26))
      result = String.fromCharCode(65 + ((i - 1) % 26)) + result
    return type === 'upperLetter' ? result : result.toLowerCase()
  }
  if (/Roman$/.test(type) && n > 0 && n < 4000) {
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
      (n >= 20 ? digits[Math.floor(n / 10)] : '') + (n >= 10 ? '十' : '') + (n % 10 ? digits[n % 10] : '')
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
      if (value(style, 'type') === 'paragraph' && ['1', 'true'].includes(value(style, 'default') ?? ''))
        this.normal = style
    }
    this.normal ??= this.styles.get('Normal')
    const numbering = pkg.xml(pkg.link(main, 'numbering'))
    for (const n of children(numbering, 'num')) this.lists.set(value(n, 'numId') ?? '', n)
    for (const n of children(numbering, 'abstractNum')) this.abstracts.set(value(n, 'abstractNumId') ?? '', n)
    this.theme = get(pkg.xml(pkg.link(main, 'theme')), 'themeElements')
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
      get(override(i), 'lvl') ?? children(abstract, 'lvl').find((n) => value(n, 'ilvl') === String(i))
    const current = level(depth)
    let marker = ''
    if (id !== '0' && current) {
      props.splice(1, 0, get(current, 'pPr'))
      const counts = this.counts.get(id) ?? []
      counts.length = depth + 1
      for (let i = 0; i <= depth; i++) {
        const start = number(value(get(override(i), 'startOverride')) ?? value(get(level(i), 'start')), 1)
        if (counts[i] == null) counts[i] = start
        else if (i === depth) counts[i]++
      }
      this.counts.set(id, counts)
      const format = value(get(current, 'numFmt'))
      const label = value(get(current, 'lvlText')) ?? '%' + (depth + 1) + '.'
      if (format === 'bullet') marker = /[\uf000-\uf8ff]/.test(label) ? '•' : label
      else if (format !== 'none')
        marker = label.replace(/%([1-9])/g, (_, index) =>
          sequence(counts[index - 1] ?? 1, value(get(level(index - 1), 'numFmt')) ?? 'decimal'),
        )
    }
    return { props, runs, marker, markerStyle: get(current, 'rPr') }
  }

  run(direct: NodeRef, inherited: NodeRef[]) {
    const style = this.chain(value(get(direct, 'rStyle')))
    return [direct, ...style.map((n) => get(n, 'rPr')), ...inherited]
  }

  font(props: NodeRef[], east: boolean, link = false, reference = false): Font {
    const japanese = /^ja(?:-|$)/i.test(setting(props, 'lang', 'eastAsia') ?? setting(props, 'lang') ?? '')
    const slot = east ? 'eastAsia' : 'ascii'
    let name: string | undefined
    for (const p of props) {
      const fonts = get(p, 'rFonts')
      name = value(fonts, slot) || (!east ? value(fonts, 'hAnsi') : undefined)
      if (name) break
      const ref = value(fonts, slot + 'Theme')
      if (!ref) continue
      const group = get(this.theme, 'fontScheme', ref.startsWith('major') ? 'majorFont' : 'minorFont')
      name =
        get(group, east ? 'ea' : 'latin')?.getAttribute('typeface') ||
        (east
          ? children(group, 'font')
              .find((n) => n.getAttribute('script') === (japanese ? 'Jpan' : 'Hans'))
              ?.getAttribute('typeface')
          : '') ||
        undefined
      if (name) break
    }
    if (name) name = this.pkg.fonts?.get(name.toLowerCase()) ?? name
    const base = Math.max(1, Math.min(600, (number(setting(props, 'sz'), 22) * 2) / 3))
    const vertical = setting(props, 'vertAlign')
    const shift =
      reference || vertical === 'superscript' ? base * 0.35 : vertical === 'subscript' ? -base * 0.2 : 0
    const size = shift ? base * 0.67 : base
    const bold = enabled(property(props, 'b')),
      italic = enabled(property(props, 'i'))
    const face =
      (italic ? 'italic ' : '') +
      (bold ? 'bold ' : '') +
      size +
      'px ' +
      family(name ?? (east ? (japanese ? 'MS Gothic' : 'SimSun') : 'Calibri'), east, japanese)
    const highlight = setting(props, 'highlight')
    const background =
      highlight && /^(yellow|cyan|green|red|blue|magenta|black|white|darkGray|lightGray)$/i.test(highlight)
        ? highlight
        : hex(setting(props, 'shd', 'fill'))
    return {
      face,
      size,
      shift: shift + (number(setting(props, 'position')) * 2) / 3,
      ink: hex(setting(props, 'color')) ?? (link ? '#0563c1' : '#000000'),
      strike: enabled(property(props, 'strike')),
      underline: property(props, 'u') ? enabled(property(props, 'u')) : link,
      background,
      spacing: twips(setting(props, 'spacing')),
    }
  }
}
