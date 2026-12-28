import type { PictureBullet } from './images.js'
import { readyFont } from '../fonts/ready.js'
import { applyFont, fontAvailable, measureAdvance, type TextAdvance } from '../render/advances.js'
import { documentCells, officeSubstitute } from '../fonts/fallback.js'
import {
  fontIdentity,
  windowsCell,
  type DesignCell,
  type MeasuredFont,
  type FontIdentity,
} from '../fonts/metrics.js'
import { hyperlinkColor, slideColor } from './colors.js'
import { bulletGlyph } from '../fonts/symbols.js'
import {
  aptosPrefix,
  bundledFamilies,
  drawingFace,
  eastLanguage,
  latinFallback,
  localCjkFallback,
  scriptFor,
  themeFace,
  substitute,
} from '../fonts/family.js'
import { type Formula } from './math.js'
import { attr, children, get, num, px, yes, type NodeRef } from '../container/package.js'
import { color, fillNode, paint, stroke, type Context, type Theme } from './style.js'
export type GlyphWidths = Map<string, { raw: number; advance: number }>
export type Run = {
  box?: Formula
  text: string
  caps?: string
  displayText?: string
  rtlLanguage?: 'arabic' | 'other'
  numericKern?: boolean
  rtlInk?: boolean
  // Search and selection retain the logical fragment after visual sorting.
  logical?: string
  font: MeasuredFont
  // Inline symbol slots retain the surrounding run's baseline.
  cellFont?: MeasuredFont
  // Layout can add justification or pair spacing without stretching ink.
  measured?: TextAdvance & { fragments?: { text: string; x: number }[] }
  carlitoBold?: boolean
  // Native Latin advances and hard-hyphen boundaries for plain labels.
  latinLayout?: 'shape' | 'diagram'
  // Line em, independent of any rounding of a reduced glyph size.
  size: number
  width: number
  ink: string
  outline?: (c: Context) => boolean
  highlight?: string
  shadow?: { ink: string; dx: number; dy: number; blur: number; rotate: boolean }
  innerShadow?: Run['shadow']
  reflection?: Element
  rowGradient?: Element
  markerInk?: string
  brush?: CanvasGradient | CanvasPattern | string
  upright?: boolean
  verticalOrigin?: { across: number; baseline: number }
  characterGaps?: boolean
  eastScript?: string
  lineScript?: 'Jpan' | 'Hans' | 'Hant'
  kernFace?: string
  kanaLanguage?: string
  stopFace?: string
  meiryoUI?: boolean
  meiryoLatin?: boolean
  meiryoDigits?: boolean
  // Worksheet shapes resolve nominal glyph advances in 1/200 pt.
  worksheetWidths?: boolean
  slideWidths?: GlyphWidths
  fullEm?: number
  // Eighth-point positions in the run, before tracking and pair adjustments.
  nominal?: Float64Array
  meiryoWidths?: GlyphWidths
  kernAscii?: boolean
  meiryoMarks?: boolean
  meiryoPairs?: ReadonlyMap<string, number>
  digits?: Map<string, TextAdvance>
  substituteWidths?: {
    nominal: (ch: string) => number
    latin?: boolean
    steps: Map<string, TextAdvance>
    pairs?: Pick<ReadonlyMap<string, number>, 'get'>
  }
  reduced?: {
    regular: MeasuredFont
    small?: MeasuredFont
    steps: Map<string, { text: string; font: MeasuredFont; measured: TextAdvance; raw: number }>
    pairs?: Map<string, number>
  }
  shift: number
  underline?: { kind: string; brush?: Run['brush']; width?: number; dash?: string }
  strike: boolean
}
export type Row = {
  paragraph?: number
  runs: Run[]
  top: number
  height: number
  width: number
  left: number
  bullet?: Run & { offset: number; rtl: boolean; symbolHeight?: number; picture?: PictureBullet }
  inkCenter?: number
  columnCenter?: number
  trailing?: string
  highlightRuns?: Run[]
  highlightExtra?: number
  manualBreak?: boolean
  fullSizeMark?: boolean
  endCell?: DesignCell
  worksheetMark?: FontIdentity
}
const first = (nodes: NodeRef[], key: string) => nodes.find((n) => attr(n, key) != null)
export const prop = (nodes: NodeRef[], key: string) => attr(first(nodes, key), key)
export const number = (nodes: NodeRef[], key: string, fallback = 0) =>
  num(first(nodes, key), key, fallback)
export const child = (nodes: NodeRef[], key: string) => nodes.map((n) => get(n, key)).find(Boolean)
const pt = (v: number) => v / 75
export const east = /[\u2e80-\u9fff\uac00-\ud7ff\uf900-\ufaff\uff00-\uffef]/u
const quote = (name: string) => '"' + name.replace(/["\\\r\n]/g, '') + '"'

const yahei = /微软雅黑|Microsoft\s*YaHei/i
const cjkFace =
  /[\u2e80-\u9fff]|SimSun|SimHei|MingLiU|FangSong|KaiTi|DengXian|PingFang|Noto.*CJK|Source Han|Yu Gothic|Meiryo|MS P?(?:Gothic|Mincho)|Malgun/i

function japaneseFamily(name?: string) {
  const normalized = name?.normalize('NFKC').replace(/\s/g, '') ?? ''
  const alias = /MSPゴシック|MSPGothic/i.test(normalized)
    ? 'MS PGothic'
    : /MSゴシック|MSGothic/i.test(normalized)
      ? 'MS Gothic'
      : /游ゴシック/.test(normalized)
        ? 'Yu Gothic'
        : undefined
  const serif = /明朝|Mincho|Serif/i.test(normalized)
  const proportional = /MSP|UDP/i.test(normalized)
  const substitutes = serif
    ? '"Yu Mincho", "Hiragino Mincho ProN", "Noto Serif CJK JP", "Noto Serif JP", serif'
    : (proportional ? '"BIZ UDPGothic", ' : '') +
      '"Yu Gothic", Meiryo, "Hiragino Kaku Gothic ProN", "Noto Sans CJK JP", "Noto Sans JP", sans-serif'
  return (alias && name !== alias ? quote(alias) + ', ' : '') + substitutes
}

function family(
  styles: NodeRef[],
  theme: Theme,
  ea: boolean,
  major: boolean,
  runStyles: NodeRef[],
  slide: 'shape' | 'cell' | undefined,
  worksheet: boolean,
) {
  const key = ea ? 'ea' : 'latin'
  // Some producers store a CJK family in latin alone. Resolve both slots
  // at each inheritance level before falling back to the theme.
  let face: string | undefined
  for (const style of styles) {
    face = attr(get(style, key), 'typeface')
    if (face) break
    const latin = attr(get(style, 'latin'), 'typeface')
    if (
      ea &&
      latin &&
      (yahei.test(latin) ||
        cjkFace.test(latin) ||
        localCjkFallback(latin) ||
        (substitute(theme.fonts, latin) && !get(style, 'ea')))
    ) {
      face = latin
      break
    }
  }
  const lang = prop(runStyles, 'lang')
  const eastLang = eastLanguage(lang, prop(runStyles, 'altLang'))
  const language = ea ? eastLang : lang
  let script = scriptFor(language)
  const useMajor = !!face?.startsWith('+mj') || (!face && major)
  let name = face?.startsWith('+')
    ? drawingFace(theme.root, face, ea, ea || eastLang ? scriptFor(eastLang) : 'Latn')
    : face || themeFace(theme.root, useMajor, ea, script)
  // With no East Asian language or generic EA face, worksheets
  // use the Latin theme slot before choosing the glyph fallback.
  if (
    worksheet &&
    ea &&
    lang &&
    !eastLang &&
    (!face || /^\+m[jn]-ea$/.test(face)) &&
    !attr(get(theme.root, 'fontScheme', useMajor ? 'majorFont' : 'minorFont', 'ea'), 'typeface')
  )
    name = themeFace(theme.root, useMajor, false, 'Latn') || name
  // Inherited theme faces can be the only script hint on an untagged run.
  if (ea && name && !eastLang) {
    const group = get(theme.root, 'fontScheme', useMajor ? 'majorFont' : 'minorFont')
    const match = children(group, 'font').find(
      (n) =>
        attr(n, 'typeface') === name &&
        ['Jpan', 'Hans', 'Hant', 'Hang'].includes(attr(n, 'script') ?? ''),
    )
    script = attr(match, 'script') ?? script
  }
  const requested = fontIdentity(
    name ?? '',
    theme.fonts,
    yes(prop(runStyles, 'b')),
    yes(prop(runStyles, 'i')),
  )
  const identity =
    !ea && (slide || (worksheet && !cjkFace.test(requested.name)))
      ? officeSubstitute(requested, theme.fonts, worksheet)
      : requested
  const { alias } = identity
  const prefix = alias ? quote(alias) + ', ' : ''
  // PowerPoint keeps Yu Gothic kana at full advance. The named Light
  // and Medium faces also do so at their own weight. Adding bold to
  // those faces can still enable pairs, as can a supplied replacement.
  const yuGothic =
    /^(?:Yu Gothic|游ゴシック)$/i.test(alias ?? name ?? '') ||
    (!alias &&
      !identity.bold &&
      (identity.family === 'Yu Gothic Light' || identity.family === 'Yu Gothic Medium'))
  const meiryoUI = !alias && identity.family === 'Meiryo UI'
  const meiryoLatin = !ea && !alias && (meiryoUI || identity.family === 'Meiryo')
  const langTag = slide && !ea ? (language ?? '') : ''
  return {
    rtlLanguage: /^(?:ar|fa|ur|ps|sd|ug)(?:-|$)/i.test(langTag)
      ? ('arabic' as const)
      : /^(?:he|iw|yi|syr|dv)(?:-|$)/i.test(langTag)
        ? ('other' as const)
        : undefined,
    identity,
    face:
      prefix +
      (ea ? '' : aptosPrefix(theme.fonts, identity)) +
      fallbackFamily(
        identity.name || name,
        ea,
        script,
        theme.fonts,
        slide === 'shape' ? identity : undefined,
      ),
    // Only the requested face, its local equivalents, or a document alias
    // may supply pair metrics. The rest of the CSS stack is for display.
    kernFace:
      ea && name && !yuGothic ? prefix || quote(name) + ', ' + localCjkFallback(name) : undefined,
    // Use the requested or theme face, never the name of a substitute.
    notoJapanese: ea && !alias && /^Noto (?:Sans|Serif) JP$/i.test(name ?? ''),
    // The fallback stack defaults to Hans even on untagged runs. Do not
    // infer Chinese line-breaking rules from that fallback alone.
    script: !eastLang && script === 'Hans' ? undefined : script,
    meiryoUI,
    meiryoLatin,
  }
}

function fallbackFamily(
  name: string | undefined,
  ea: boolean,
  script: string,
  fonts?: ReadonlyMap<string, string>,
  identity?: FontIdentity,
) {
  // Keep the authored face and any caller or embedded alias ahead of
  // local substitutes. A named heavy face preserves the run's own weight.
  if (!ea && name && /^Lucida Sans Unicode$/i.test(name))
    return quote(name) + ', "Lucida Grande", "Lucida Sans", "Adwaita Sans", "Noto Sans", sans-serif'
  if (!ea && name && /^Arial Black$/i.test(name))
    return quote(name) + ', "Noto Sans Black", "Noto Sans ExtraBold", Arial, sans-serif'
  const preferred = (name ? quote(name) + ', ' : '') + localCjkFallback(name)
  const japanese = script === 'Jpan'
  if (ea && script === 'Hang') return preferred + '"Malgun Gothic", "Noto Sans CJK KR", sans-serif'
  if (ea && script === 'Hant')
    return preferred + '"Microsoft JhengHei", "Noto Sans CJK TC", sans-serif'
  if (
    name &&
    /^(Consolas|Courier( New)?|Cascadia (Code|Mono)|Lucida Console|Menlo|Monaco)$/i.test(name)
  )
    return quote(name) + ', "Liberation Mono", "DejaVu Sans Mono", "Noto Sans Mono", monospace'
  if (japanese || /Meiryo|メイリオ|ゴシック|明朝|Yu Gothic|MS P?Gothic/i.test(name ?? ''))
    return preferred + (ea ? '' : latinFallback(fonts, name)) + japaneseFamily(name)
  if (name && yahei.test(name))
    return (
      quote(name) +
      ', "Microsoft YaHei", "微软雅黑", "PingFang SC", "Noto Sans CJK SC", "Noto Sans SC", sans-serif'
    )
  const serif = /Times|宋|Song|SimSun|Serif|明朝/i.test(name ?? '')
  const fallback = serif
    ? '"Noto Serif CJK SC", SimSun, serif'
    : '"Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif'
  // A missing presentation family falls through to Calibri. Its
  // document-local substitute follows the actual Calibri and Carlito
  // faces. Keep the authored identity for diagnostics and metrics.
  const unknown =
    !ea &&
    !serif &&
    identity &&
    !identity.family &&
    !identity.alias &&
    !identity.embedded &&
    fonts &&
    bundledFamilies.has(fonts) &&
    documentCells(fonts).missingLatin(identity)
  return (
    preferred +
    (ea ? '' : latinFallback(fonts, unknown ? 'Calibri' : name, serif ? 'serif' : 'sans')) +
    fallback
  )
}

export function percentage(node: NodeRef, key: string, fallback: number) {
  const s = attr(node, key)
  if (s?.endsWith('%') && Number.isFinite(Number(s.slice(0, -1))))
    return Number(s.slice(0, -1)) / 100
  return num(node, key, fallback * 100000) / 100000
}

export function spacing(n: NodeRef, base: number, def = 0) {
  const pct = get(n, 'spcPct')
  return pct ? base * percentage(pct, 'val', 1) : pt(num(get(n, 'spcPts'), 'val', def * 75))
}

export function apply(c: Context, r: Run) {
  // Gradient and pattern coordinates are defined in the current text
  // frame. Keep that transform intact for non-solid brushes.
  if (r.brush && typeof r.brush !== 'string') {
    c.font = readyFont(r.font.face, c.canvas)
    c.letterSpacing = r.font.spacing + 'px'
    return 1
  }
  return applyFont(c, r.font)
}

export interface TextFrame {
  // Layout uses c exclusively. Brush creation needs the output transform.
  c: Context
  output?: Context
  pairAdjustments?: Map<string, number>
  meiryoWidths?: Map<string, GlyphWidths | null>
  theme: Theme
  bodies: NodeRef[]
  slide?: {
    number: number
    textStyle?: 'titleStyle' | 'bodyStyle' | 'otherStyle' | 'defaultTextStyle'
    standalone: boolean
  }
  styles: NodeRef[]
  ref: NodeRef
  w: number
  h: number
  title: boolean
  cell?: Element
  cellStyle?: NodeRef
  vertical?: string
  upright: boolean
  fit: NodeRef
  wrap: boolean
  width: number
  bidiBudget?: number
}

// Rotation and grouping transform the completed local text layout.
export function isWorksheetText(frame: TextFrame) {
  return (
    (!frame.vertical || frame.vertical === 'horz') &&
    !!frame.bodies[0]?.namespaceURI?.endsWith('/spreadsheetDrawing')
  )
}

export function isDiagramText(frame: TextFrame) {
  return (
    frame.bodies[0]?.namespaceURI === 'http://schemas.microsoft.com/office/drawing/2008/diagram'
  )
}

// ST_TextUnderlineType (§20.1.10.82) uses different names from prstDash.
const underlineDashes = new Map([
  ['dash', 'dash'],
  ['dashLong', 'lgDash'],
  ['dotted', 'dot'],
  ['dotDash', 'dashDot'],
  ['dotDotDash', 'lgDashDotDot'],
])

function outlineStyle({ theme, w, h }: TextFrame, rs: NodeRef[]): Run['outline'] {
  const line = child(rs, 'ln')
  if (fillNode(line) && !get(line, 'noFill') && num(line, 'w') <= 20116800)
    return (c) => !!stroke(c, theme, w, h, line, undefined, { text: true })
}

// ECMA-376 §21.1.2.3.12–15. Stroke and fill inherit independently.
// Each follow-text element cancels the corresponding inherited override.
function underlineStyle(frame: TextFrame, rs: NodeRef[], linked: boolean): Run['underline'] {
  const kind = linked && !attr(rs[0], 'u') ? 'sng' : prop(rs, 'u')
  if (!kind || kind === 'none') return
  const stroke = rs.find((n) => get(n, 'uLn') || get(n, 'uLnTx'))
  const line = get(stroke, 'uLnTx') ? child(rs, 'ln') : get(stroke, 'uLn')
  const layer = rs.find((n) => get(n, 'uFill') || get(n, 'uFillTx'))
  const fill = layer ? fillNode(get(layer, 'uFill')) : fillNode(line)
  if (fill?.localName === 'noFill') return
  const width = num(line, 'w')
  const dash = attr(get(line, 'prstDash'), 'val') ?? underlineDashes.get(kind.replace(/Heavy$/, ''))
  const brush = fill && frame.output && paint(frame.output, frame.theme, fill, frame.w, frame.h)
  // ST_LineWidth is bounded to 1584 points in EMUs.
  return { kind, brush, dash, width: width > 0 && width <= 20116800 ? px(width) : undefined }
}

// Effect lists inherit as a unit. An empty list clears the parent shadow.
function textShadow(shadow: NodeRef, theme: Theme): Run['shadow'] {
  if (!shadow) return
  const distance = px(num(shadow, 'dist'))
  const direction = (num(shadow, 'dir') * Math.PI) / 10800000
  return {
    ink: color(shadow, theme),
    dx: distance * Math.cos(direction),
    dy: distance * Math.sin(direction),
    blur: px(num(shadow, 'blurRad')),
    rotate: yes(attr(shadow, 'rotWithShape') ?? '1'),
  }
}

// Vertical Japanese glyphs use the ideographic origin, capped at the
// ascent for traditional one-em cells. Canvas paints the horizontal
// forms, so transfer the difference between the two cell centers.
export function verticalOrigin(
  identity: FontIdentity,
  size: number,
  column?: { pitch: number; align?: string },
) {
  const { family } = identity
  if (identity.alias || !family) return
  const japanese =
    /^(Meiryo|Yu Gothic|Yu Mincho|UD Digi Kyokasho|BIZ UD|MS (UI )?P?(Gothic|Mincho))/.test(family)
  const regional = column && /^(Noto Sans (JP|SC)|Noto Serif JP)$/.test(family)
  if (!japanese && !regional) return
  const cell = windowsCell(identity)
  if (!cell) return
  const baseline = (Math.min(cell.ascent, 0.88) - 0.5) * size
  // Yu Gothic UI uses its own vertical origin, independent of the
  // shared UI line metrics. Measured with regular and semilight faces.
  let horizontal = (family.startsWith('Yu Gothic UI') ? 0.5 : cell.ascent - cell.leading / 2) * size
  if (column) {
    // Vertical table text defaults to centered cells. Resolve an explicit
    // alignment in the original line before turning the column clockwise.
    const { pitch, align } = column
    const base = (pitch * cell.ascent) / cell.leading
    if (align === 't') horizontal = cell.ascent * size - pitch / 2
    else if (align === 'base') horizontal = base - pitch / 2
    else if (align === 'b') horizontal = (base - (cell.leading - cell.ascent) * size) / 2
  }
  return { across: baseline - horizontal, baseline }
}

export function runFormat(
  frame: TextFrame,
  defs: NodeRef[],
  scale: number,
  presentation: boolean,
  slideMetrics = presentation,
  cellKern = 0,
) {
  const { cell, ref, title, theme, output, w, h, upright, vertical } = frame
  // defs starts with paragraph defaults, then the level and default
  // properties of each text body (slide, layout and master respectively).
  // Keep size, weight and emphasis inherited even when fontRef sets ink.
  const level =
    ref && !cell
      ? frame.bodies.findIndex((body) => get(body?.parentElement, 'style', 'fontRef') === ref)
      : -1
  const local = level < 0 ? defs : defs.slice(0, 1 + 2 * (level + 1))
  const refInk = color(ref, theme, '')
  const defaultInk = refInk || slideColor(theme, 'tx1')
  const inherited = cell ? [...defs, ref] : defs
  const inheritedInk = (level >= 0 && refInk ? local : inherited).find((n) => fillNode(n))
  const role = attr(ref, 'idx')
  const worksheet = isWorksheetText(frame)
  // Use Office’s thousandths of a percent to avoid floating-point drift at ties.
  const pptScale = presentation && frame.fit && scale < 1 ? Math.round(scale * 100000) : undefined
  const inheritedSize = number(inherited, 'sz', title ? 3200 : 1800)
  // As for slide Latin kerning, only the paragraph and matching levels
  // contribute a threshold. defPPr still supplies other run attributes.
  const inheritedKana =
    cell && slideMetrics
      ? number(
          inherited.filter((n) => n?.parentElement?.localName !== 'defPPr'),
          'kern',
          cellKern,
        )
      : 0
  return (rp: NodeRef, ea: boolean): Run => {
    const rs = [rp, ...inherited]
    const raw = num(rp, 'sz', inheritedSize)
    // PowerPoint shrinks whole-point sizes to the nearest point. Retain
    // the existing half-point precision for fractional sources and other hosts.
    const scaled =
      scale === 1
        ? raw
        : pptScale !== undefined && raw % 100 === 0
          ? Math.round(((raw / 100) * pptScale) / 100000) * 100
          : Math.round((raw * scale) / 50) * 50
    const size = Math.min(2048, Math.max(1, pt(scaled)))
    const shift = percentage(first(rs, 'baseline'), 'baseline', 0) * size
    const faces = level >= 0 && (role === 'major' || role === 'minor') ? [rp, ...local] : rs
    const { identity, face, kernFace, notoJapanese, script, meiryoUI, meiryoLatin, rtlLanguage } =
      family(
        faces,
        theme,
        ea,
        role === 'major' || (role !== 'minor' && title),
        rs,
        slideMetrics && (!vertical || vertical === 'horz') ? (cell ? 'cell' : 'shape') : undefined,
        worksheet,
      )
    const capStyle = rs.find((n) => attr(n, 'cap') !== undefined || get(n, 'cap'))
    const caps = attr(capStyle, 'cap') ?? attr(get(capStyle, 'cap'), 'val')
    // Presentation baseline shifts use two thirds of the authored size.
    // Round the scaled em and tracking to 1/200 pt (150 units per px).
    const reduced =
      presentation &&
      (!vertical || vertical === 'horz') &&
      !identity.alias &&
      !identity.embedded &&
      (!!shift || caps === 'small')
    // Excel reduces only the painted em. A raised or lowered run
    // still contributes its full cell to the worksheet line.
    const scaleScript = reduced || (worksheet && !identity.alias && !identity.embedded)
    const fontSize = shift ? (scaleScript ? Math.round(size * 100) / 150 : size * 0.65) : size
    const tracking = number(rs, 'spc')
    const spacing = scaleScript && shift ? Math.round((tracking * 4) / 3) / 150 : pt(tracking)
    const font =
      (identity.italic ? 'italic ' : '') +
      (caps === 'small' ? 'small-caps ' : '') +
      (identity.bold ? 'bold ' : '') +
      fontSize +
      'px ' +
      face
    const metrics = { identity, face: font, size: fontSize, spacing, widthScale: 1 }
    const threshold = (reduced || worksheet) && !ea ? number(rs, 'kern') : 0
    const latinName =
      identity.family === 'Arial' || identity.family === 'Courier New'
        ? identity.family
        : identity.name.trim()
    const worksheetKern = worksheet && !ea && threshold > 0 && scaled >= threshold
    const worksheetPairs =
      worksheet &&
      !ea &&
      /^(Aptos|Segoe UI|Palatino Linotype|Calibri|Arial|Times New Roman)$/i.test(latinName)
    // A missing kana threshold defaults to 12 pt in slide shapes.
    // Regional Noto faces in slide tables require an explicit threshold
    // on the run, local defaults or master. Zero disables both.
    const explicitKana =
      cell &&
      slideMetrics &&
      !identity.alias &&
      (notoJapanese || identity.family === 'Noto Sans SC')
    const kanaThreshold =
      !kernFace || !(presentation || cell)
        ? 0
        : explicitKana
          ? num(rp, 'kern', inheritedKana)
          : number(rs, 'kern', 1200)
    const kanaFace = kanaThreshold > 0 && scaled >= kanaThreshold ? kernFace : undefined
    const ink = fillNode(rp) ? rp : inheritedInk
    const link = get(rp, 'hlinkClick')
    const fill = fillNode(ink)
    const foreground = get(ink, 'noFill')
      ? '#00000000'
      : color(get(ink, 'solidFill'), theme, defaultInk)
    const scheme = attr(get(rp, 'solidFill', 'schemeClr'), 'val')
    const effects = child(rs, 'effectLst')
    const linkSetting = link?.getElementsByTagNameNS('*', 'hlinkClr')[0]
    const useLink =
      link &&
      !get(ink, 'noFill') &&
      scheme !== 'hlink' &&
      scheme !== 'folHlink' &&
      yes(attr(linkSetting, 'val') ?? '1')
    const brush =
      !useLink && fill && ['pattFill', 'gradFill'].includes(fill.localName) ? fill : undefined
    const linear = brush?.localName === 'gradFill' ? get(brush, 'lin') : undefined
    const rowGradient =
      output &&
      presentation &&
      (!vertical || vertical === 'horz') &&
      linear &&
      [0, 5400000].includes(num(linear, 'ang', NaN))
        ? brush
        : undefined
    return {
      text: '',
      rtlLanguage,
      caps,
      worksheetWidths:
        worksheetPairs ||
        (worksheet && !ea && /^(Courier New|Microsoft Sans Serif)$/i.test(latinName)),
      kernAscii: worksheetPairs && worksheetKern,
      font: metrics,
      reduced: reduced
        ? {
            regular:
              caps === 'small' ? { ...metrics, face: font.replace('small-caps ', '') } : metrics,
            steps: new Map(),
            pairs: threshold > 0 && scaled >= threshold ? new Map() : undefined,
          }
        : undefined,
      size: reduced && shift ? (size * 2) / 3 : size,
      width: 0,
      highlight:
        cell || frame.bodies[0]?.namespaceURI?.includes('/presentationml/')
          ? color(child(rs, 'highlight'), theme, '') || undefined
          : undefined,
      shadow: textShadow(get(effects, 'outerShdw'), theme),
      innerShadow: textShadow(get(effects, 'innerShdw'), theme),
      reflection: get(effects, 'reflection'),
      ink: useLink ? hyperlinkColor(theme) : foreground,
      outline: outlineStyle(frame, rs),
      // The marker precedes the linked run and uses paragraph ink.
      markerInk: link ? color(get(inheritedInk, 'solidFill'), theme, defaultInk) : undefined,
      rowGradient,
      brush:
        output && brush && !rowGradient
          ? paint(output, theme, brush, w, h, undefined, true)
          : undefined,
      // The primary language controls spacing even when altLang selects another face.
      characterGaps: cell && !!eastLanguage(prop(rs, 'lang')),
      eastScript: ea ? script : undefined,
      stopFace: notoJapanese ? kernFace : undefined,
      kernFace: kanaFace,
      // A change to either inherited language ends a kana pair, even
      // when both runs resolve to the same Japanese font and script.
      kanaLanguage:
        kanaFace && slideMetrics
          ? ((prop(rs, 'lang') ?? '') + '|' + (prop(rs, 'altLang') ?? '')).toLowerCase()
          : undefined,
      meiryoUI,
      meiryoLatin: meiryoLatin && !shift,
      meiryoDigits: meiryoLatin && !shift && !link,
      upright: upright && (ea || vertical === 'wordArtVert' || shift !== 0),
      verticalOrigin:
        presentation && vertical === 'eaVert' && !shift
          ? verticalOrigin(identity, size)
          : undefined,
      shift,
      underline: underlineStyle(frame, rs, !!link),
      strike: !['noStrike', undefined].includes(prop(rs, 'strike')),
    }
  }
}
// ST_TextAutonumberScheme circleNumDbPlain uses enclosed numerals.
// Continue in decimal beyond the contiguous U+2460–U+2473 range.
function listNumber(format: string, order: number) {
  if (format === 'circleNumDbPlain' && Number.isInteger(order) && order >= 1 && order <= 20)
    return String.fromCodePoint(0x2460 + order - 1)
  if (format.startsWith('alpha'))
    return String.fromCharCode((format.startsWith('alphaUc') ? 65 : 97) + ((order - 1) % 26))
  return String(order)
}

export function paragraphProperties(para: Element, lists: NodeRef[], presentation: boolean) {
  const pp = get(para, 'pPr'),
    level = num(pp, 'lvl')
  const key = 'lvl' + (level + 1) + 'pPr'
  const ps = [pp, ...lists.flatMap((l) => [get(l, key), get(l, 'defPPr')])]
  // MS-OI29500 §2.1.1383. PowerPoint uses the matching list level
  // for paragraph properties. Preserve defRPr in the run cascade.
  const markerProps = presentation ? ps.filter((n) => n?.localName !== 'defPPr') : ps
  const bullet = markerProps
    .flatMap((n) => children(n))
    .find((n) => ['buNone', 'buChar', 'buAutoNum', 'buBlip'].includes(n.localName))
  return { pp, level, key, ps, markerProps, bullet }
}

// Resolve the marker together with the first line's available width.
// A zero authored position is distinct from an absent list position.
export function listLayout(
  frame: TextFrame,
  { markerProps: ps, level, bullet }: ReturnType<typeof paragraphProperties>,
  counters: Map<number, number>,
  presentation: boolean,
  worksheet: boolean,
) {
  for (const k of counters.keys()) if (k > level) counters.delete(k)
  const marker = !!bullet && bullet.localName !== 'buNone'
  if (!marker) counters.delete(level)
  const rtl = yes(prop(ps, 'rtl'))
  const reverse = rtl && presentation && (!frame.vertical || frame.vertical === 'horz')
  const indent = px(number(ps, 'indent'))
  const character = presentation && bullet?.localName === 'buChar'
  // In Excel only an explicit left margin replaces the default level
  // offset. A first-line indent can be authored independently.
  const implicit = worksheet
    ? !rtl && prop(ps, 'marL') === undefined
    : frame.slide?.standalone &&
      ['marL', 'marR', 'indent'].every((key) => prop(ps, key) === undefined)
  // An unpositioned level advances even when buNone hides its marker.
  const step = implicit ? px(457200) * Math.max(0, Math.min(8, level)) : 0
  // In slide paragraphs marL and indent are relative to the start
  // edge. Wrap in logical coordinates, then place each line physically.
  const margin = px(number(ps, 'marL')) + (rtl && !reverse ? 0 : step)
  const right = px(number(ps, 'marR')) + (rtl && !reverse ? step : 0)
  function attach(row: Row, latin: Run, asian: Run, first: string, adjust?: (marker: Run) => Run) {
    if (!marker) return
    // A follow-text bullet selects the run's font slot by its own glyph.
    const glyph = character ? (attr(bullet, 'char') ?? '•') : first
    const base = east.test(glyph) ? asian : latin
    const measured = measureBullet(frame, bullet, ps, level, counters, base, asian.eastScript)
    const b: ReturnType<typeof measureBullet> =
      adjust && !measured.symbolHeight && !measured.displayText && bullet.localName === 'buAutoNum'
        ? adjust(measured)
        : measured
    if (character && !b.symbolHeight) b.width = Math.round(b.width * 6) / 6
    let offset = indent < 0 ? indent : -b.width - b.size * 0.25
    if (rtl && !reverse) {
      const span = Math.max(b.width, -indent)
      const overhang = Math.min(Math.max(0, -indent), Math.max(0, right))
      row.width += span - overhang
      offset = overhang - b.width
    } else if (worksheet || character || b.picture || reverse) {
      // A hanging indent makes room for the marker. A wider glyph
      // pushes only the first line forward, never the continuation.
      const hanging = Math.max(0, -indent)
      const span = Math.max(hanging, b.width)
      row.left = Math.max(0, margin - hanging) + span
      offset = reverse ? span - b.width : -span
    }
    row.bullet = { ...b, offset, rtl }
  }
  return { rtl, marker, margin, right, firstLeft: margin + (marker ? 0 : indent), attach, reverse }
}

function bulletFamily(theme: Theme, face: string, script: string) {
  const slot = /^\+m[jn]-(ea|lt|cs)$/.exec(face)
  if (!slot) {
    const identity = fontIdentity(face, theme.fonts)
    const primary = identity.alias ?? face
    return {
      identity,
      face: quote(primary) + ', ' + localCjkFallback(face, primary) + 'sans-serif',
    }
  }
  const east = slot[1] === 'ea'
  const name = drawingFace(theme.root, face, east, script)
  const identity = fontIdentity(name ?? '', theme.fonts)
  return {
    identity,
    face:
      (identity.alias ? quote(identity.alias) + ', ' : '') +
      fallbackFamily(name, east, script, theme.fonts),
  }
}

function measureBullet(
  frame: TextFrame,
  bullet: Element,
  ps: NodeRef[],
  level: number,
  counters: Map<number, number>,
  base: Run,
  script = 'Hans',
) {
  const { c, theme } = frame
  const auto = bullet.localName === 'buAutoNum'
  const order = (counters.get(level) ?? num(bullet, 'startAt', 1) - 1) + 1
  if (auto) counters.set(level, order)
  const format = attr(bullet, 'type') ?? 'arabicPeriod'
  let label = auto
    ? (format.endsWith('ParenBoth') ? '(' : '') +
      listNumber(format, order) +
      (format.includes('Paren') ? ')' : format.endsWith('Plain') ? '' : '.')
    : (attr(bullet, 'char') ?? '•')
  // A cached diagram may repeat the same buChar for a single marker.
  // Resolve it before symbol-font mapping, leaving paragraph text intact.
  if (bullet.localName === 'buChar' && isDiagramText(frame))
    label = label.replace(/^(.)\1+$/u, '$1')
  // Each bullet property is a choice at its own level. Following
  // the run explicitly cancels an inherited font, size or color.
  const properties = ps.flatMap((n) => children(n))
  const bulletFont = properties.find((n) => n.localName === 'buFont' || n.localName === 'buFontTx')
  const bulletSize = properties.find((n) => ['buSzPts', 'buSzPct', 'buSzTx'].includes(n.localName))
  const bulletColor = properties.find((n) => n.localName === 'buClr' || n.localName === 'buClrTx')
  const typeface = attr(bulletFont, 'typeface')
  const glyph = auto ? label : bulletGlyph(label, typeface)
  const size =
    bulletSize?.localName === 'buSzPts'
      ? pt(num(bulletSize, 'val', 75 * base.size))
      : base.size * percentage(bulletSize, 'val', 1)
  const picture = bullet.localName === 'buBlip' ? frame.theme.bullets?.get(bullet) : undefined
  if (picture) {
    // A picture bullet stands on the baseline at 70% of the marker em.
    const symbolHeight = size * 0.7
    return { ...base, picture, text: '•', size, symbolHeight, width: symbolHeight * picture.ratio }
  }
  // Keep the searchable Unicode equivalent. A real symbol face can
  // paint and measure the original code, including private-use glyphs.
  const family = typeface ? bulletFamily(theme, typeface, script) : undefined
  const primary = family?.identity.alias ?? family?.identity.name
  const symbol =
    num(bulletFont, 'charset') === 2 ||
    /^(?:symbol|wingdings(?:\s*[23])?|webdings)$/i.test(family?.identity.name ?? '')
  const original =
    symbol &&
    primary &&
    glyph !== label &&
    fontAvailable(c, '256px ' + quote(primary) + ', ', label)
  const marker = glyph === label || original ? family : undefined
  const triangle = !original && glyph === '▶' && /^[\uf000-\uf0ff]$/.test(label)
  const square = !original && glyph !== label && /^[■●□○]$/.test(glyph)
  // Bullet font and color may follow the first run. Its direct text
  // decorations belong to that run, not to the paragraph marker.
  const defaults = ps.map((n) => get(n, 'defRPr'))
  const effects = child(defaults, 'effectLst')
  const follow = bulletColor?.localName !== 'buClr' && !base.markerInk
  const b: Run & { symbolHeight?: number; picture?: PictureBullet } = {
    ...base,
    // A marker has its own font, size and whole-label measurement.
    // It cannot use glyph positions cached for the following text.
    substituteWidths: undefined,
    reduced: undefined,
    symbolHeight: triangle ? size * 0.71 : square ? (size * 9) / 16 : undefined,
    brush: undefined,
    rowGradient: follow ? base.rowGradient : undefined,
    // A fixed marker color replaces the brush but keeps the reflection.
    reflection:
      frame.slide && bullet.localName === 'buChar' && (!frame.vertical || frame.vertical === 'horz')
        ? base.reflection
        : undefined,
    size,
    text: glyph,
    displayText: original ? label : undefined,
    font: {
      ...base.font,
      identity: marker?.identity ?? base.font.identity,
      size,
      face: marker
        ? size + 'px ' + aptosPrefix(theme.fonts, marker.identity) + marker.face
        : base.font.face.replace(/^(italic )?small-caps /, '$1').replace(/[\d.]+px/, size + 'px'),
    },
    ink: color(bulletColor, theme, base.markerInk ?? base.ink),
    outline: outlineStyle(frame, defaults),
    highlight: undefined,
    shadow: textShadow(get(effects, 'outerShdw'), theme),
    innerShadow: textShadow(get(effects, 'innerShdw'), theme),
    underline: underlineStyle(frame, defaults, false),
    strike: !['noStrike', undefined].includes(prop(defaults, 'strike')),
  }
  // Reserve the Wingdings marker's ink box, independent of a fallback
  // font's often full-em Unicode advance.
  if (b.symbolHeight) b.width = triangle ? size * 0.36 : b.symbolHeight
  else {
    b.measured = measureAdvance(c, b.displayText ?? glyph, b.font)
    b.width = b.measured.advance
  }
  return b
}
