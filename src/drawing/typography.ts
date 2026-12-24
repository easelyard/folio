import { setTextFont } from '../render/advances.js'
import { hyperlinkColor, slideColor } from './colors.js'
import { bulletGlyph } from '../fonts/symbols.js'
import { calibriStack, scriptFor, themeFace, substitute } from '../fonts/family.js'
import { type Formula } from './math.js'
import { attr, children, get, num, yes, type NodeRef } from '../container/package.js'
import { color, fillNode, paint, type Context, type Theme } from './style.js'
export type Run = {
  box?: Formula
  symbol?: boolean
  text: string
  caps?: string
  displayText?: string
  font: string
  size: number
  width: number
  ink: string
  markerInk?: string
  brush?: CanvasGradient | CanvasPattern | string
  upright?: boolean
  eastScript?: string
  meiryoUI?: boolean
  glyphLimit?: number
  shift: number
  underline: boolean
  strike: boolean
  tracking: number
}
export type Row = {
  paragraph?: number
  runs: Run[]
  top: number
  height: number
  width: number
  left: number
  bullet?: Run
  inkCenter?: number
  indent: number
  trailing?: string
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
      : /メイリオ/.test(normalized)
        ? 'Meiryo'
        : /游ゴシック/.test(normalized)
          ? 'Yu Gothic'
          : undefined
  const serif = /明朝|Mincho|Serif/i.test(normalized)
  const proportional = /MSP|UDP/i.test(normalized)
  const substitutes = serif
    ? '"Yu Mincho", "Hiragino Mincho ProN", "Noto Serif CJK JP", "Noto Serif JP", serif'
    : (proportional ? '"BIZ UDPGothic", ' : '') +
      '"Yu Gothic", Meiryo, "Hiragino Kaku Gothic ProN", "Noto Sans CJK JP", "Noto Sans JP", sans-serif'
  return (
    (name ? quote(name) + ', ' : '') +
    (alias && name !== alias ? quote(alias) + ', ' : '') +
    substitutes
  )
}

function family(
  styles: NodeRef[],
  theme: Theme,
  ea: boolean,
  major: boolean,
  languageStyles = styles,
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
        (substitute(theme.fonts, latin) && !get(style, 'ea')))
    ) {
      face = latin
      break
    }
  }
  const lang = prop(languageStyles, 'lang')
  const alt = prop(languageStyles, 'altLang')
  const language = ea && !/^(ja|zh|ko)(-|$)/i.test(lang ?? '') ? alt : lang
  let script = scriptFor(language)
  const useMajor = !!face?.startsWith('+mj') || (!face && major)
  const name = face && !face.startsWith('+') ? face : themeFace(theme.root, useMajor, ea, script)
  // Inherited theme faces can be the only script hint on an untagged run.
  if (ea && name && !/^(ja|zh|ko)(-|$)/i.test(language ?? '')) {
    const group = get(theme.root, 'fontScheme', useMajor ? 'majorFont' : 'minorFont')
    const match = children(group, 'font').find(
      (n) =>
        attr(n, 'typeface') === name &&
        ['Jpan', 'Hans', 'Hant', 'Hang'].includes(attr(n, 'script') ?? ''),
    )
    script = attr(match, 'script') ?? script
  }
  const alias = substitute(theme.fonts, name)
  const prefix = alias ? quote(alias) + ', ' : ''
  const meiryoUI = ea && !alias && /^(Meiryo|メイリオ)\s*UI$/i.test(name ?? '')
  return { face: prefix + fallbackFamily(name, ea, script, theme.fonts), script, meiryoUI }
}

function fallbackFamily(
  name: string | undefined,
  ea: boolean,
  script: string,
  fonts?: ReadonlyMap<string, string>,
) {
  const japanese = script === 'Jpan'
  if (ea && script === 'Hang')
    return (name ? quote(name) + ', ' : '') + '"Malgun Gothic", "Noto Sans CJK KR", sans-serif'
  if (ea && script === 'Hant')
    return (name ? quote(name) + ', ' : '') + '"Microsoft JhengHei", "Noto Sans CJK TC", sans-serif'
  if (
    name &&
    /^(Consolas|Courier( New)?|Cascadia (Code|Mono)|Lucida Console|Menlo|Monaco)$/i.test(name)
  )
    return quote(name) + ', "Liberation Mono", "DejaVu Sans Mono", "Noto Sans Mono", monospace'
  if (japanese || /Meiryo|メイリオ|ゴシック|明朝|Yu Gothic|MS P?Gothic/i.test(name ?? ''))
    return japaneseFamily(name)
  if (name && yahei.test(name))
    return (
      quote(name) +
      ', "Microsoft YaHei", "微软雅黑", "PingFang SC", "Noto Sans CJK SC", "Noto Sans SC", sans-serif'
    )
  const serif = /Times|宋|Song|SimSun|Serif|明朝/i.test(name ?? '')
  const fallback = serif
    ? '"Noto Serif CJK SC", SimSun, serif'
    : '"Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif'
  return (
    (name ? quote(name) + ', ' : '') +
    (ea ? '' : serif ? '"Times New Roman", ' : calibriStack(fonts, name) + 'Arial, ') +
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
    c.font = r.font
    c.letterSpacing = r.tracking + 'px'
    return 1
  }
  return setTextFont(c, r.font, r.tracking)
}

export interface TextFrame {
  c: Context
  theme: Theme
  bodies: NodeRef[]
  slideNumber?: number
  styles: NodeRef[]
  ref: NodeRef
  w: number
  h: number
  title: boolean
  cell?: Element
  vertical?: string
  upright: boolean
  fit: NodeRef
  wrap: boolean
  width: number
}
export function runFormat(frame: TextFrame, defs: NodeRef[], scale: number) {
  const { cell, ref, title, theme, c, w, h, upright, vertical } = frame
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
  const inheritedInk = (level >= 0 && refInk ? local : cell ? [...defs, ref] : defs).find((n) =>
    fillNode(n),
  )
  const role = attr(ref, 'idx')
  return (rp: NodeRef, ea: boolean): Run => {
    const rs = cell ? [rp, ...defs, ref] : [rp, ...defs]
    const raw = number(rs, 'sz', title ? 3200 : 1800)
    // Font sizes are hundredths of a point. Only autofit rounds to half points.
    const scaled = scale === 1 ? raw : Math.round((raw * scale) / 50) * 50
    const size = Math.min(2048, Math.max(1, pt(scaled)))
    const shift = (number(rs, 'baseline') / 100000) * size
    const fontSize = shift ? size * 0.65 : size
    const faces = level >= 0 && (role === 'major' || role === 'minor') ? [rp, ...local] : rs
    const { face, script, meiryoUI } = family(
      faces,
      theme,
      ea,
      role === 'major' || (role !== 'minor' && title),
      rs,
    )
    const capStyle = rs.find((n) => attr(n, 'cap') !== undefined || get(n, 'cap'))
    const caps = attr(capStyle, 'cap') ?? attr(get(capStyle, 'cap'), 'val')
    const font =
      (yes(prop(rs, 'i')) ? 'italic ' : '') +
      (caps === 'small' ? 'small-caps ' : '') +
      (yes(prop(rs, 'b')) ? 'bold ' : '') +
      fontSize +
      'px ' +
      face
    const ink = fillNode(rp) ? rp : inheritedInk
    const link = get(rp, 'hlinkClick')
    const fill = fillNode(ink)
    const foreground = get(ink, 'noFill')
      ? '#00000000'
      : color(get(ink, 'solidFill'), theme, defaultInk)
    const scheme = attr(get(rp, 'solidFill', 'schemeClr'), 'val')
    const linkSetting = link?.getElementsByTagNameNS('*', 'hlinkClr')[0]
    const useLink =
      link &&
      !get(ink, 'noFill') &&
      scheme !== 'hlink' &&
      scheme !== 'folHlink' &&
      yes(attr(linkSetting, 'val') ?? '1')
    return {
      text: '',
      caps,
      font,
      size,
      width: 0,
      ink: useLink ? hyperlinkColor(theme) : foreground,
      // The marker precedes the linked run and uses paragraph ink.
      markerInk: link ? color(get(inheritedInk, 'solidFill'), theme, defaultInk) : undefined,
      brush:
        !useLink && fill && ['pattFill', 'gradFill'].includes(fill.localName)
          ? paint(c, theme, fill, w, h)
          : undefined,
      eastScript: ea ? script : undefined,
      meiryoUI,
      upright: upright && (ea || vertical === 'wordArtVert'),
      shift,
      tracking: pt(number(rs, 'spc')),
      underline: (link && !attr(rp, 'u')) || !['none', undefined].includes(prop(rs, 'u')),
      strike: !['noStrike', undefined].includes(prop(rs, 'strike')),
    }
  }
}
export function setBullet(
  frame: TextFrame,
  lines: Row[],
  bullet: NodeRef,
  ps: NodeRef[],
  level: number,
  counters: Map<number, number>,
  base: Run,
) {
  const marker = bullet && bullet.localName !== 'buNone'
  const { c, theme } = frame
  if (marker && lines.some((line) => line.runs.some((run) => /\S/.test(run.text)))) {
    const auto = bullet.localName === 'buAutoNum'
    const order = (counters.get(level) ?? num(bullet, 'startAt', 1) - 1) + 1
    if (auto) counters.set(level, order)
    const format = attr(bullet, 'type') ?? 'arabicPeriod'
    const digit = format.startsWith('alpha')
      ? String.fromCharCode((format.startsWith('alphaUc') ? 65 : 97) + ((order - 1) % 26))
      : String(order)
    const label = auto
      ? (format.endsWith('ParenBoth') ? '(' : '') +
        digit +
        (format.includes('Paren') ? ')' : format.endsWith('Plain') ? '' : '.')
      : (attr(bullet, 'char') ?? '•')
    const bulletFont = ps
      .flatMap((n) => children(n))
      .find((n) => ['buFont', 'buFontTx'].includes(n.localName))
    const typeface = attr(bulletFont, 'typeface')
    const glyph = auto ? label : bulletGlyph(label, typeface)
    const size = pt(
      num(child(ps, 'buSzPts'), 'val', 75 * base.size * percentage(child(ps, 'buSzPct'), 'val', 1)),
    )
    const b = {
      ...base,
      symbol: glyph !== label && /^[■●□○]$/.test(glyph),
      brush: undefined,
      size,
      text: glyph,
      displayText: undefined,
      font:
        glyph !== label || !typeface
          ? base.font.replace(/^(italic )?small-caps /, '$1').replace(/[\d.]+px/, size + 'px')
          : size + 'px ' + quote(substitute(theme.fonts, typeface) ?? typeface) + ', sans-serif',
      ink: color(child(ps, 'buClr'), theme, base.markerInk ?? base.ink),
      underline: base.markerInk === undefined && base.underline,
    }
    const scale = apply(c, b)
    // Wingdings' geometric bullets occupy about 9/16 em. Unicode
    // fallback glyphs can occupy a whole CJK cell, so draw their ink box.
    b.width = b.symbol ? (size * 9) / 16 : c.measureText(glyph).width / scale
    lines[0].bullet = b
  } else if (!marker) counters.delete(level)
}
