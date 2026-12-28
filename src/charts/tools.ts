import { layoutAdvance, measureAdvance, paintAdvance } from '../render/advances.js'
import { japaneseAdvance, japaneseWidths } from '../fonts/japaneseWidths.js'
import { missingAsian } from '../fonts/wordAsianWidths.js'
import { missingLatinWidths } from '../fonts/latinWidths.js'
import { browserTextCell, documentCells, fallbackCell, fontWarnings } from '../fonts/fallback.js'
import {
  asianMetrics,
  digitEm,
  fontIdentity,
  metricFace,
  sourceMetrics,
  textCell,
  type DesignCell,
  type MeasuredFont,
} from '../fonts/metrics.js'
import {
  aptosPrefix,
  calibriStack,
  drawingFace,
  eastLanguage,
  localCjkFallback,
  japaneseFamily,
  scriptFor,
} from '../fonts/family.js'
import { attr, get, num, type NodeRef } from '../container/package.js'
import { layoutCanvas, prepareText, record, type PaintContext } from '../render/pages.js'
import { slideColor, tint } from '../drawing/colors.js'
import { accent, color, fillNode, paint, stroke, type Theme } from '../drawing/style.js'
import {
  chartColor,
  flag,
  readChart,
  val,
  type RangeLookup,
  type Group,
  type Series,
  type Point,
} from './model.js'
export const tau = Math.PI * 2
export const pt = 4 / 3
export const classicLine = sourceMetrics.Calibri.leading
export const circular = (g: Group) => ['pie', 'ofPie', 'doughnut'].includes(g.type)
export const clamp = (x: number) => Math.max(0, Math.min(1, x))
// Reserve a radius of 15% at the default bubble scale.
export const bubblePadding = (g: Group) =>
  g.type === 'bubble' ? 0.15 * 3 * clamp(num(get(g.node, 'bubbleScale'), 'val', 100) / 300) : 0
export const lineType = (g: Group) => ['line', 'scatter', 'radar'].includes(g.type)

export function explosion(series: Element, point?: Element) {
  return Math.min(
    4,
    Math.max(0, num(get(point, 'explosion') ?? get(series, 'explosion'), 'val') / 100),
  )
}

type TitleFont = {
  eastAsian?: boolean
  eastFamily?: string
  family?: string
  italic?: boolean
  lang?: string
  altLang?: string
}

export type Bounds = { l: number; r: number; t: number; b: number; classic?: boolean }
export type ChartContext = ReturnType<typeof chartContext>
export function chartContext(
  page: PaintContext,
  space: Element,
  chart: Element,
  theme: Theme,
  w: number,
  h: number,
  host?: 'presentation' | 'worksheet',
  lookup?: RangeLookup,
) {
  const presentation = host === 'presentation'
  const epoch = flag(space, 'date1904')
  const { groups, categories, count, blanks, dateCategories } = readChart(
    chart,
    theme,
    epoch,
    lookup,
  )
  const c = page.canvas
  const layout = layoutCanvas(page)
  prepareText(c, 'middle')
  const textSize = (node: NodeRef, fallback: number) => {
    const rp = get(node, 'txPr', 'p', 'pPr', 'defRPr') ?? get(node, 'txPr', 'p', 'endParaRPr')
    return Math.max(5, Math.min(120, num(rp, 'sz', fallback * 75) / 75))
  }
  // Only standard two-dimensional worksheet charts share the
  // measured slide layout. Legacy and extended charts keep their defaults.
  const worksheet =
    host === 'worksheet' &&
    !!space.namespaceURI &&
    groups.length > 0 &&
    groups.every((g) =>
      ['barChart', 'lineChart', 'areaChart', 'pieChart', 'doughnutChart'].includes(
        g.node.localName,
      ),
    )
  const defaultSize = presentation ? 20 : worksheet ? 10 * pt : 13
  const size = textSize(
    space,
    worksheet ? defaultSize : Math.max(6, Math.min(defaultSize, w / 19, h / 12)),
  )
  const styleId =
    val(space, 'style') ??
    val(get(space, 'AlternateContent', 'Fallback'), 'style') ??
    val(get(space, 'AlternateContent', 'Choice'), 'style')
  const classic = presentation && (styleId === '2' || styleId === '102')
  const manual = get(chart, 'plotArea', 'layout', 'manualLayout')
  const slide = presentation && groups.length > 0
  const officeLayout = slide || worksheet
  const automatic =
    officeLayout && (!manual || (worksheet && val(manual, 'layoutTarget') === 'inner'))
  const xy = automatic && groups.every((g) => g.numeric)
  // Detached legacy chart parts lack an OOXML namespace. Preserve
  // authored title and legend positions.
  const textLayout =
    officeLayout &&
    !!space.namespaceURI &&
    (worksheet || !get(chart, 'title', 'layout', 'manualLayout')) &&
    !get(chart, 'legend', 'layout', 'manualLayout')
  const categoryChart =
    textLayout &&
    (groups.every((g) => ['barChart', 'lineChart', 'areaChart'].includes(g.node.localName)) ||
      (groups.length === 1 && groups[0].node.localName === 'bar3DChart'))
  const categoryPlot = automatic && categoryChart
  const radarPlot = automatic && textLayout && groups.every((g) => g.type === 'radar')
  const roundPlot =
    automatic &&
    textLayout &&
    groups.every((g) => g.node.localName === 'pieChart' || g.node.localName === 'doughnutChart')
  const disk = automatic && textLayout && groups.every((g) => g.node.localName === 'pie3DChart')
  const measuredLayout = categoryPlot || radarPlot || roundPlot || disk
  // Automatic XY axes and legends use the same glyph advances.
  // Retain their existing heading and numeric layout policies.
  const measuredLabels = measuredLayout || (xy && textLayout)
  // Only complete, valid inner rectangles can set the numeric width
  // before laying out labels. Partial ones inherit the measured bounds.
  function plotBox(bounds?: Bounds) {
    const x = num(get(manual, 'x'), 'val', bounds ? bounds.l / w : NaN),
      y = num(get(manual, 'y'), 'val', bounds ? bounds.t / h : NaN)
    const width = num(get(manual, 'w'), 'val', bounds ? (bounds.r - bounds.l) / w : NaN),
      height = num(get(manual, 'h'), 'val', bounds ? (bounds.b - bounds.t) / h : NaN)
    if (width > 0 && height > 0 && x >= 0 && y >= 0 && x + width <= 1.01 && y + height <= 1.01)
      return { x: x * w, y: y * h, width: width * w, height: height * h }
  }
  const innerPlot = val(manual, 'layoutTarget') === 'inner' ? plotBox : undefined
  const fixedCategory = categoryChart ? innerPlot?.() : undefined
  const standard = slide && groups.every((g) => g.type === 'bar' || g.type === 'line')
  const foreground = classic || standard ? slideColor(theme, 'tx1') : undefined
  const themeInk = standard ? foreground : undefined
  const flatPie = groups.length > 0 && groups.every((g) => g.node.localName === 'pieChart')
  const ink = color(
    get(space, 'txPr', 'p', 'pPr', 'defRPr', 'solidFill'),
    theme,
    foreground ?? '#454545',
  )
  const defaults = get(space, 'txPr', 'p', 'pPr', 'defRPr')
  const report = fontWarnings(theme.fonts)
  const presets = report && new WeakMap<Element, string>()
  const font = (
    n: number,
    bold = false,
    style?: NodeRef,
    title?: TitleFont,
    text?: string,
  ): MeasuredFont & { requested?: string } => {
    // An East Asian worksheet title uses the script font's padded
    // line cell. Preserve the Latin advances in mixed-script lines.
    const eastCell = !!title?.eastAsian && (!text || !/[\x21-\x7e]/u.test(text))
    const requested =
      (eastCell
        ? title?.eastFamily ||
          attr(get(style, 'ea'), 'typeface') ||
          attr(get(defaults, 'ea'), 'typeface')
        : undefined) ??
      attr(get(style, 'latin'), 'typeface') ??
      attr(get(defaults, 'latin'), 'typeface') ??
      title?.family ??
      (worksheet ? '+mn-lt' : undefined)
    let resolved = requested
    if (requested?.startsWith('+')) {
      const lang = eastLanguage(
        title?.lang ??
          attr(style, 'lang') ??
          attr(defaults, 'lang') ??
          (worksheet
            ? (attr(get(space, 'txPr', 'p', 'endParaRPr'), 'lang') ?? val(space, 'lang'))
            : undefined),
        title?.altLang ?? attr(style, 'altLang') ?? attr(defaults, 'altLang'),
      )
      resolved = drawingFace(
        theme.root,
        requested,
        eastCell,
        lang || eastCell ? scriptFor(lang) : 'Latn',
      )
    }
    // Calibri has no CJK repertoire. Its chart fallback is the
    // East Asian face at the end of the same CSS stack.
    if (
      eastCell &&
      (!resolved || /^Calibri$/i.test(resolved)) &&
      !fontIdentity(resolved ?? 'Calibri', theme.fonts, bold).alias
    )
      resolved = 'Microsoft YaHei'
    const italic = title?.italic ?? attr(style, 'i') === '1'
    const identity = fontIdentity(resolved ?? 'Calibri', theme.fonts, bold, italic)
    const face = identity.alias ?? resolved
    const family = face && /^[\p{L}\p{N} ._-]+$/u.test(face) ? '"' + face + '", ' : ''
    const css =
      (italic ? 'italic ' : '') +
      (bold ? 'bold ' : '') +
      n +
      'px ' +
      aptosPrefix(theme.fonts, identity) +
      family +
      localCjkFallback(resolved, face) +
      calibriStack(theme.fonts, resolved) +
      'Arial, "Microsoft YaHei", sans-serif'
    // Titles keep their normal pair kerning. Category, legend and axis
    // labels use individual glyph advances for both layout and painting.
    const measured = title ? measuredLayout : measuredLabels
    const kerning = measured ? (title ? 'auto' : 'none') : undefined
    return { requested: resolved, identity, face: css, size: n, spacing: 0, widthScale: 1, kerning }
  }
  // Share the requested face's measured cell with label(), which reports
  // only painted labels. Missing faces use the chart's Calibri default.
  function lineCell(n: number, bold: boolean, style?: NodeRef, title?: TitleFont): DesignCell {
    const { identity, face } = font(n, bold, style, title)
    const source = metricFace(identity)
    const known: DesignCell | undefined =
      textCell(source) ??
      (worksheet && source.family === 'Aptos Narrow' ? sourceMetrics.Aptos : undefined)
    // Titles add East Asian top and bottom margins. Axis and legend
    // labels use the original cell of that same face.
    if (title && known && (known.eastAsianUnits || asianMetrics(source))) {
      const pad = known.leading * 0.15
      return { ascent: known.ascent + pad, leading: known.leading + 2 * pad }
    }
    if (known) return known
    const cell = fallbackCell(theme.fonts, identity, undefined, null)
    if (!cell) {
      presets?.set(style ?? space, face)
      return sourceMetrics.Calibri
    }
    return browserTextCell(cell, 'chart')
  }
  // Resolve a missing cut once per chart. Keep a whole run on the
  // browser shaping path when its script or any glyph is unknown.
  const advances = new Map<string, ReturnType<typeof missingLatinWidths>>()
  function nominal(font: MeasuredFont) {
    if (!theme.fonts || font.kerning === undefined) return
    const { name, bold, italic } = font.identity
    const key = font.kerning + (Number(bold) * 2 + Number(italic)) + ':' + name
    if (!advances.has(key)) {
      const latin = missingLatinWidths(font.identity, theme.fonts, font.kerning !== 'none')
      // Unkerned ticks may use a Japanese face for their Latin letters.
      const names =
        worksheet &&
        !latin &&
        !font.identity.alias &&
        !font.identity.embedded &&
        font.kerning === 'none'
          ? japaneseFamily(name)
          : undefined
      const regular = names && japaneseWidths.get(names[0])
      const table = bold ? regular?.bold : regular
      advances.set(
        key,
        names && table && missingAsian(font.identity, theme.fonts, names[0], names[1])
          ? { em: 256, units: (ch: string) => japaneseAdvance(ch, table), pair: undefined }
          : latin,
      )
    }
    return advances.get(key)
  }
  // Missing East Asian cuts can fall back to proportional brackets.
  // Recognized Japanese UI faces may have narrow marks of their own.
  function fullBrackets(selected: MeasuredFont) {
    const id = selected.identity
    if (!theme.fonts || id.alias || id.embedded) return false
    if (id.family === 'SimSun') return missingAsian(id, theme.fonts, 'SimSun', '宋体')
    const names = japaneseFamily(id.name)
    if (!names) return !!nominal(selected)
    const table = japaneseWidths.get(names[0])
    return (
      table &&
      japaneseAdvance('【', table) === 256 &&
      missingAsian(id, theme.fonts, names[0], names[1])
    )
  }
  const brackets = /[〈〉《》「」『』【】]/u
  function designWidth(text: string, selected: MeasuredFont): number | undefined {
    if (
      worksheet &&
      selected.kerning === 'auto' &&
      text.length <= 4096 &&
      brackets.test(text) &&
      !/[\p{Mark}\u200d]/u.test(text) &&
      fullBrackets(selected)
    ) {
      const parts = text.split(brackets)
      let width = (parts.length - 1) * selected.size
      for (const part of parts)
        if (part)
          width += designWidth(part, selected) ?? measureAdvance(layout, part, selected).advance
      return width
    }
    const widths = nominal(selected)
    if (!widths) return
    if (/[^ -~]/.test(text)) {
      // Mixed worksheet labels retain the missing Latin cut's advances.
      // The browser still shapes each CJK run. Keep combining sequences,
      // selectors and other scripts intact on the ordinary shaping path.
      if (
        !worksheet ||
        text.length > 4096 ||
        !/[ -~]/.test(text) ||
        !/^[ -~※\u3000-\u301fぁ-ゖゝゞァ-ヾ\u3400-\u9fff\uf900-\ufaff\uff01-\uff60]*$/u.test(text)
      )
        return
      const runs = text.match(/[ -~]+|[^ -~]+/g)
      if (!runs || runs.length > 64) return
      let advance = 0
      for (const run of runs) {
        const width = /^[ -~]/.test(run)
          ? designWidth(run, selected)
          : measureAdvance(layout, run, selected).advance
        if (width === undefined) return
        advance += width
      }
      return advance
    }
    let em = 0
    for (let i = 0; i < text.length; i++) {
      const units = widths.units(text[i])
      if (!units) return
      em += units / widths.em
      if (i && widths.pair) em += widths.pair(text.charCodeAt(i - 1), text.charCodeAt(i))
    }
    return em * selected.size
  }
  function measure(text: string, n: number, bold = false, style?: NodeRef, title?: TitleFont) {
    const selected = font(n, bold, style, title, text)
    return designWidth(text, selected) ?? measureAdvance(layout, text, selected).advance
  }
  // A missing face can make measured fallback digits wider than the
  // numeric cells used to choose the major unit. Keep caller overrides.
  function tickDigit(n: number, bold: boolean, style?: NodeRef) {
    if ((!categoryPlot && !fixedCategory) || !theme.fonts) return
    const selected = font(n, bold, style)
    if (nominal(selected)) return
    const { identity } = selected
    const em = !identity.alias && digitEm(identity)
    if (em && documentCells(theme.fonts).missingLatin(identity)) return em * n
  }
  let textBudget = 8000
  function label(
    text: string,
    x: number,
    y: number,
    limit: number,
    align: 'center' | 'left' | 'right' = 'center',
    n = size,
    fill = ink,
    bold = false,
    style?: NodeRef,
    title?: TitleFont,
    baseline?: number,
  ) {
    if (!text || limit <= 0 || --textBudget < 0 || !Number.isFinite(x + y)) return
    const selected = font(n, bold, style, title, text)
    const target = designWidth(text, selected)
    const natural = measureAdvance(layout, text, selected, target ? undefined : { maxWidth: limit })
    const measured =
      target && natural.advance
        ? layoutAdvance(text, { ...selected, widthScale: target / natural.advance }, target, {
            maxWidth: limit,
          })
        : natural
    const width = measured.advance
    const origin = x - (align === 'center' ? width / 2 : align === 'right' ? width : 0)
    const left = x === 0 && y === 0 ? origin : Math.max(0, Math.min(w - width, origin))
    c.fillStyle = fill
    // A design baseline only shifts ink inside the centered selection.
    if (baseline === undefined) paintAdvance(c, text, selected, left, y, measured)
    else {
      c.save()
      c.textBaseline = 'alphabetic'
      paintAdvance(c, text, selected, left, y + baseline, measured)
      c.restore()
    }
    record(page, text, left, y - n / 2, width, n)
    // Layout also measures candidate labels that may never be painted.
    if (report && selected.requested && text.trim())
      report(selected, presets?.get(style ?? space) === selected.face)
  }
  function line(x: number, y: number, x2: number, y2: number, stroke: string, width = 1) {
    c.strokeStyle = stroke
    c.lineWidth = width
    c.beginPath()
    c.moveTo(x, y)
    c.lineTo(x2, y2)
    c.stroke()
  }
  // 3D bars retain the default inverted fill even when stacked.
  // Per-point and per-series flags take precedence over the chart type.
  const invertNegative = (g: Group, s: Series, p: Point) =>
    p.raw < 0 &&
    flag(
      p.node,
      'invertIfNegative',
      flag(
        s.node,
        'invertIfNegative',
        g.type === 'bar' && (!g.stacked || g.node.localName === 'bar3DChart'),
      ),
    )
  // Only a lone bar or line series can vary by category. A point
  // override can still require individual keys with variation disabled.
  const single = groups.length === 1 && groups[0].series.length === 1 ? groups[0] : undefined
  const vary =
    single &&
    (single.type === 'bar' || single.type === 'line') &&
    flag(single.node, 'varyColors', single.node.localName !== 'bar3DChart')
  function pointKeys(g: Group) {
    if (circular(g)) return true
    if (g !== single) return false
    return (
      vary || (g.type === 'bar' && g.series[0].points.some((p) => fillNode(get(p?.node, 'spPr'))))
    )
  }
  const variedLine = vary && single.type === 'line' ? single : undefined
  const lineColor = (s: Series, i: number) =>
    chartColor(s.points[i]?.node, theme, chartColor(s.node, theme, accent(theme, i), true), true)
  const pointColor = (g: Group, s: Series, i: number) => {
    const point = s.points[i]
    const byPoint = g.type === 'bar' ? vary : flag(g.node, 'varyColors', circular(g))
    let base = byPoint ? accent(theme, i) : s.color
    if (byPoint && roundPlot && flatPie && (classic || !styleId) && s.points.length >= 6) {
      // Each cycle of six theme accents uses a different tone.
      // A complete cycle reserves another level in the scale.
      const levels = 1 + Math.floor(s.points.length / 6)
      const level = Math.floor(i / 6)
      const tone = Math.floor((70 * (2 * level + 1 - levels)) / (levels + 1)) / 100
      if (tone) base = tint(base, 1 - Math.abs(tone), tone < 0 ? 0 : 1) + base.slice(7)
    }
    const inverted = point && invertNegative(g, s, point)
    const invert = inverted
      ? s.node.getElementsByTagNameNS('*', 'invertSolidFillFmt')[0]
      : undefined
    return chartColor(point?.node, theme, inverted ? chartColor(invert, theme, '#ffffff') : base)
  }
  function dataFill(g: Group, s: Series, i?: number, width = w, height = h) {
    const bar = g.type === 'bar' && i !== undefined
    if (bar || ['barChart', 'areaChart', 'pieChart', 'doughnutChart'].includes(g.node.localName)) {
      const p = i === undefined ? undefined : s.points[i]
      const fill =
        fillNode(get(p?.node, 'spPr')) ??
        (p && invertNegative(g, s, p) ? undefined : fillNode(get(s.node, 'spPr')))
      if (fill?.localName === 'noFill') return 'transparent'
      if (bar || fill?.localName === 'pattFill') {
        const brush = paint(c, theme, fill, width, height)
        if (brush) return brush
      }
    }
    return i === undefined ? s.color : pointColor(g, s, i)
  }
  function sliceOutline(s: Series, p: Point, flat: boolean) {
    const spec = get(p.node, 'spPr', 'ln') ?? get(s.node, 'spPr', 'ln')
    if (!spec && (!flat || (classic && flatPie))) return
    c.save()
    if (spec) {
      if (stroke(c, theme, w, h, spec)) c.stroke()
    } else {
      c.lineWidth = 1
      c.strokeStyle = '#fff'
      c.stroke()
    }
    c.restore()
  }
  const category = (index: number) => categories[index] ?? String(index + 1)
  function defaultMarker(g: Group, index: number) {
    const auto = ['diamond', 'square', 'triangle', 'circle', 'x', 'plus'][index % 6]
    if (g.type === 'scatter')
      return /marker/i.test(val(g.node, 'scatterStyle') ?? 'lineMarker') ? auto : 'none'
    if (g.type === 'radar') return val(g.node, 'radarStyle') === 'marker' ? auto : 'none'
    return flag(g.node, 'marker', g.type === 'line') ? auto : 'none'
  }
  function marker(
    s: Series,
    p: Point | undefined,
    x: number,
    y: number,
    defaultSymbol: string,
    limit = 50,
    autoSize = 6,
    ink = s.line === 'transparent' ? s.color : s.line,
  ) {
    const spec = get(p?.node, 'marker') ?? get(s.node, 'marker')
    const explicit = val(spec, 'symbol')
    const symbol =
      explicit === 'auto'
        ? defaultSymbol === 'none'
          ? 'circle'
          : defaultSymbol
        : (explicit ?? defaultSymbol)
    if (symbol === 'none') return
    const radius = Math.min(
      limit,
      (Math.min(50, Math.max(0, num(get(spec, 'size'), 'val', autoSize))) * 2) / 3,
    )
    c.fillStyle = chartColor(spec, theme, ink)
    c.strokeStyle = chartColor(spec, theme, c.fillStyle, true)
    c.lineWidth = 1.5
    c.beginPath()
    if (symbol === 'circle' || symbol === 'dot' || symbol === 'auto')
      c.arc(x, y, Math.max(0, radius), 0, tau)
    else if (symbol === 'square') c.rect(x - radius, y - radius, 2 * radius, 2 * radius)
    else if (symbol === 'plus' || symbol === 'x' || symbol === 'star') {
      c.save()
      c.translate(x, y)
      if (symbol === 'x') c.rotate(Math.PI / 4)
      c.moveTo(-radius, 0)
      c.lineTo(radius, 0)
      c.moveTo(0, -radius)
      c.lineTo(0, radius)
      c.restore()
    } else {
      const n = symbol === 'triangle' ? 3 : 4
      for (let i = 0; i < n; i++) {
        const a = (i * tau) / n
        c.lineTo(x + radius * Math.sin(a), y - radius * Math.cos(a))
      }
      c.closePath()
    }
    c.fill()
    c.stroke()
  }

  return {
    chart,
    space,
    theme,
    c,
    w,
    h,
    presentation,
    worksheet,
    classic,
    standard,
    categoryPlot,
    measuredLayout,
    measuredLabels,
    fixedCategory,
    innerPlot,
    xy,
    themeInk,
    // Keep flat auto pies square. The compact layout uses the unscaled
    // chart type size even when the legend has to shrink to fit.
    pieInset:
      roundPlot || (automatic && flatPie)
        ? Math.min(textSize(space, defaultSize) * 0.7, w / 4, h / 4)
        : 0,
    // A worksheet can keep measured title and legend margins even
    // when the plot itself has a manually specified inner rectangle.
    autoPlot:
      xy ||
      radarPlot ||
      (automatic &&
        groups.every((g) =>
          ['line', 'area', 'bar', 'scatter', 'pie', 'doughnut'].includes(g.type),
        )),
    lookup,
    epoch,
    groups,
    categories,
    dateCategories,
    count,
    blanks,
    textSize,
    defaults,
    size,
    ink,
    measure,
    tickDigit,
    lineCell,
    label,
    line,
    invertNegative,
    pointColor,
    pointKeys,
    variedLine,
    lineColor,
    dataFill,
    sliceOutline,
    category,
    defaultMarker,
    marker,
    gridInk: themeInk ?? (presentation ? '#888888' : '#b0b0b0'),
  }
}
