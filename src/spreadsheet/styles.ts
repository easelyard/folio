import { attr, children, get, num, yes, type NodeRef } from '../container/package.js'
import { japaneseFamily, substitute, themeFace } from '../fonts/family.js'
import {
  readingOrder,
  cellFamily,
  cellProfile,
  digitWidth,
  indexed,
  officeTheme,
  wrapCell,
} from './grid.js'
import {
  sheetIndent,
  gridEm,
  indexedLookup,
  rowMetrics,
  setRowPitch,
  sheetWarnings,
} from './typography.js'
import { numberFormats } from './textFormat.js'
import { tint } from './tint.js'

export function styles(
  root: NodeRef,
  theme: NodeRef,
  aliases: ReadonlyMap<string, string>,
  defaultThemeVersion = 0,
) {
  const scheme = get(theme, 'themeElements', 'clrScheme')
  const colors = [
    'lt1',
    'dk1',
    'lt2',
    'dk2',
    'accent1',
    'accent2',
    'accent3',
    'accent4',
    'accent5',
    'accent6',
    'hlink',
    'folHlink',
  ].map((name) => {
    const node = children(get(scheme, name))[0]
    return attr(node, 'lastClr') ?? attr(node, 'val')
  })
  const palette = children(get(root, 'colors', 'indexedColors'))
  function color(n: NodeRef) {
    const index = num(n, 'indexed', -1)
    const rgb =
      attr(n, 'rgb') ?? colors[num(n, 'theme', -1)] ?? attr(palette[index], 'rgb') ?? indexed[index]
    if (!rgb || !/^(?:[\da-f]{2})?[\da-f]{6}$/i.test(rgb)) return
    return tint('#' + rgb.slice(-6).toLowerCase(), Math.max(-1, Math.min(1, num(n, 'tint'))))
  }
  const fonts = children(get(root, 'fonts'))
  const fills = children(get(root, 'fills'))
  const borders = children(get(root, 'borders'))
  const resolveFormat = numberFormats()
  const codes = new Map(
    children(get(root, 'numFmts')).map((n) => [
      num(n, 'numFmtId'),
      resolveFormat(attr(n, 'formatCode')),
    ]),
  )
  const bases = children(get(root, 'cellStyleXfs'))
  const normal = children(get(root, 'cellStyles'), 'cellStyle').find(
    (n) => attr(n, 'builtinId') === '0',
  )
  const normalXF = bases[num(normal, 'xfId')] ?? get(root, 'cellXfs', 'xf')
  const normalFont = fonts[num(normalXF, 'fontId')] ?? fonts[0]
  // A bold/italic XF often repeats Normal's color. Compare the declaration
  // rather than the resolved RGB: direct black can override theme black.
  const normalInk = get(normalFont, 'color')
  function sameInk(n: NodeRef) {
    if (num(n, 'tint') !== num(normalInk, 'tint')) return false
    const rgb = attr(n, 'rgb')
    if (rgb) return rgb.slice(-6).toLowerCase() === attr(normalInk, 'rgb')?.slice(-6).toLowerCase()
    return (
      num(n, 'theme', -1) === num(normalInk, 'theme', -1) &&
      num(n, 'indexed', -1) === num(normalInk, 'indexed', -1)
    )
  }
  const elements = get(theme, 'themeElements')
  const tail = '"Microsoft YaHei", sans-serif'
  const on = (font: NodeRef, key: string) =>
    !!get(font, key) && !['0', 'false', 'none'].includes(attr(get(font, key), 'val') ?? '')
  function profile(
    font: NodeRef,
    defaultName = 'Calibri',
    defaultSize = 11,
  ): {
    name: string
    display: string
    family?: string
    weight?: string
    size: number
    box: ReturnType<typeof rowMetrics>
    digit?: number
  } {
    const role = attr(get(font, 'scheme'), 'val')
    const charset = num(get(font, 'charset'), 'val')
    const size = Math.min(400, Math.max(1, num(get(font, 'sz'), 'val', defaultSize)))
    const stored = attr(get(font, 'name') ?? get(font, 'rFont'), 'val') || defaultName
    let name = stored,
      display = stored
    if (role === 'major' || role === 'minor') {
      const major = role === 'major'
      name = officeTheme(defaultThemeVersion)
        ? major
          ? 'Cambria'
          : 'Calibri'
        : themeFace(elements, major, false, 'Latn')?.trim() || stored
      // Theme pitch and Normal digits generally follow the Latin face.
      // For Aptos, a regional charset can select another metric family.
      if (/^Aptos(?: Narrow)?$/i.test(name) && !substitute(aliases, name)) {
        if (charset === 128) {
          // Shift-JIS distinguishes Roman, modern fixed-width and
          // proportional faces, even with the same cached font name.
          const family = num(get(font, 'family'), 'val')
          name = family === 3 ? 'MS Gothic' : family === 1 ? 'MS PMincho' : 'MS PGothic'
          if (!substitute(aliases, stored)) display = name
        }
        if (charset === 134) name = 'SimSun'
        if (charset === 136) {
          // Traditional Chinese fallback varies by system. Approximate
          // the measured grid metrics without assuming a specific face.
          const em = gridEm(size)
          return {
            name,
            display,
            family: cellFamily(display, aliases, tail),
            size,
            box: { pitch: (Math.round(em * 1.23) + 1) / 2, below: undefined },
            digit: Math.round(em * 0.54) / 2,
          }
        }
      }
    }
    return cellProfile(
      { name, size, bold: on(font, 'b'), italic: on(font, 'i'), charset },
      aliases,
      display,
      tail,
    )
  }
  const report = sheetWarnings(aliases)
  const normalProfile = profile(normalFont)
  const normalHeight = normalProfile.box?.pitch
  const normalBelow = normalProfile.box?.below ?? 0
  const mdw =
    normalProfile.digit ??
    digitWidth(
      normalProfile.name,
      normalProfile.size,
      aliases,
      on(normalFont, 'b'),
      on(normalFont, 'i'),
    )
  function fontStyle(font: NodeRef, run = false) {
    const style: Partial<CSSStyleDeclaration> = {}
    const named = !run || !!(get(font, 'rFont') || get(font, 'scheme'))
    const sized = !run || !!get(font, 'sz')
    if (get(font, 'b') || (run && named)) style.fontWeight = on(font, 'b') ? 'bold' : 'normal'
    if (get(font, 'i') || (run && named)) style.fontStyle = on(font, 'i') ? 'italic' : 'normal'
    if (on(font, 'u') || on(font, 'strike'))
      style.textDecoration =
        (on(font, 'u') ? 'underline ' : '') + (on(font, 'strike') ? 'line-through' : '')
    const { name, display, size, box, family, weight } = profile(
      font,
      normalProfile.name,
      normalProfile.size,
    )
    const pitch = named && sized ? box?.pitch : undefined
    // With no verified baseline, compare whole pitches only.
    const below = pitch && normalBelow ? Math.min(pitch, box?.below ?? normalBelow) : 0
    if (named && family) {
      style.fontFamily = family
      if (report && attr(get(font, 'name') ?? get(font, 'rFont'), 'val'))
        report.faces.set(style, box?.warning ?? display)
    }
    if (named && weight) style.fontWeight = weight
    if (sized) style.fontSize = size + 'pt'
    if (run && (named || sized)) style.lineHeight = pitch ? pitch + 'px' : '1.2'
    if (run) {
      const position = attr(get(font, 'vertAlign'), 'val')
      if (position === 'subscript' || position === 'superscript')
        style.verticalAlign = position === 'subscript' ? 'sub' : 'super'
    }
    const colorNode = get(font, 'color')
    const ink = color(colorNode)
    if (ink) style.color = ink
    // A color or decoration alone keeps the cell's original metrics.
    const inherits = !named && !sized && !style.fontStyle && !style.fontWeight
    return { style, name, display, pitch, below, inherits, estimated: box?.estimated }
  }
  const format = indexedLookup(children(get(root, 'cellXfs'), 'xf'), (xf) => {
    const base = bases[num(xf, 'xfId')]
    const index = (name: string) => num(xf, name, num(base, name))
    const font = fonts[index('fontId')]
    const fill = get(fills[index('fillId')], 'patternFill')
    const border = borders[index('borderId')]
    const align = get(xf, 'alignment') ?? get(base, 'alignment')
    const { style, name, display, pitch, below, estimated } = fontStyle(font)
    setRowPitch(style, pitch)
    const customInk = !!style.color && !sameInk(get(font, 'color'))
    const bg = color(get(fill, 'fgColor')) ?? color(get(fill, 'bgColor'))
    if (bg && attr(fill, 'patternType') !== 'none') style.backgroundColor = bg
    const ha = attr(align, 'horizontal'),
      va = attr(align, 'vertical')
    readingOrder(style, num(align, 'readingOrder'))
    if (ha && ['center', 'left', 'right', 'justify'].includes(ha)) style.textAlign = ha
    if (ha === 'centerContinuous') style.textAlign = 'center'
    if (va && ['top', 'center', 'bottom'].includes(va))
      style.verticalAlign = va === 'center' ? 'middle' : va
    for (const side of ['Left', 'Right', 'Top', 'Bottom'] as const) {
      const edge = get(border, side.toLowerCase())
      const kind = attr(edge, 'style')
      if (!kind || kind === 'none') continue
      const width = /thick|double/.test(kind) ? 3 : /medium/i.test(kind) ? 2 : 1
      const rule =
        kind === 'double'
          ? 'double'
          : /dash/i.test(kind)
            ? 'dashed'
            : kind === 'dotted'
              ? 'dotted'
              : 'solid'
      style[`border${side}`] = width + 'px ' + rule + ' ' + (color(get(edge, 'color')) ?? 'black')
    }
    const rotation = num(align, 'textRotation')
    const id = index('numFmtId')
    // Numeric dates follow the theme's Latin face even when the
    // stored face supplies Japanese text in the same format.
    const latin =
      name !== display && japaneseFamily(display) && !substitute(aliases, display)
        ? cellFamily(name, aliases, tail)
        : undefined
    let wrapTheme
    if (yes(attr(align, 'wrapText'))) {
      // The theme's Latin face supplies Western glyphs even in a
      // mixed label. Keep the Japanese face for the remaining glyphs.
      const eastAsian = !rotation && latin && !japaneseFamily(name) && style.fontFamily
      if (eastAsian)
        wrapTheme = {
          fontFamily: cellFamily(name, aliases, eastAsian),
          fontSize: style.fontSize,
          fontKerning: undefined,
        }
      wrapCell(style, display, mdw, aliases, rotation)
    }
    let dateStyle
    if (latin || style.borderLeft || style.borderRight) {
      dateStyle = { ...style }
      if (latin) dateStyle.fontFamily = latin
      for (const side of ['Left', 'Right'] as const) {
        const border = style[`border${side}`]
        if (border) dateStyle[`padding${side}`] = Math.max(0, 2 - parseFloat(border)) + 'px'
      }
      const warning = latin ? name : report?.faces.get(style)
      if (warning) report?.faces.set(dateStyle, warning)
    }
    const shrink = !rotation && yes(attr(align, 'shrinkToFit'))
    return {
      baseline: va !== 'center' && va !== 'top' && va !== 'justify' && va !== 'distributed',
      centerAcross: ha === 'centerContinuous',
      indent: Math.min(100, num(align, 'indent')),
      measurable: !rotation && !shrink,
      rotation,
      shrink,
      style,
      dateStyle,
      wrapTheme,
      pitch,
      below,
      estimated,
      id,
      customInk,
      format: codes.get(id),
    }
  })
  return {
    format,
    fontStyle,
    report,
    mdw,
    indent: sheetIndent(() => fontStyle(normalFont).style, mdw, aliases),
    normalHeight,
    normalEstimated: normalProfile.box?.estimated,
    normalBelow,
    color,
    codes,
    dxfs: children(get(root, 'dxfs'), 'dxf'),
  }
}
