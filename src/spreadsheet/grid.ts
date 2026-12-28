import type { Cell } from '../api.js'
import { bidiScript } from '../render/bidi.js'
import { readyFont } from '../fonts/ready.js'
import {
  aptosInk,
  calibriStack,
  japaneseFamily,
  localCjkFallback,
  substitute,
  uiSemilight,
} from '../fonts/family.js'
import { digitEm, fontIdentity } from '../fonts/metrics.js'
import { applyFont, measureAdvance } from '../render/advances.js'
import { gridEm, rowMetrics, sheetFont, wrapScale } from './typography.js'

// MS-XLS §2.4.326 identifies the built-in Office theme. The earlier
// Office 2007 identifier selects the same preset in BIFF and SpreadsheetML.
export const officeTheme = (version: number) => version === 124226 || version === 123820

export function cellFamily(
  name: string,
  aliases?: ReadonlyMap<string, string>,
  tail = 'sans-serif',
) {
  const pair = japaneseFamily(name)
  const alias = substitute(aliases, name)
  const face = alias ?? name
  const light = uiSemilight(face)
  if (light) return light.stack + tail
  if (/^calibri$/i.test(name))
    return (alias ? '"' + alias + '", ' : '') + calibriStack(aliases) + tail
  const valid = (face: string) => /^[\p{L}\p{N} ._-]{1,100}$/u.test(face)
  if (!pair) {
    if (!valid(face)) return
    // A table or conditional style can change the weight or slant later.
    // Use a private family only when all four of its cuts were verified.
    const ink = !alias && aliases && /^Aptos$/i.test(name) ? aptosInk.get(aliases) : undefined
    const prefix = ink?.cuts.size === 4 ? ink.prefix : ''
    return prefix + '"' + face + '", ' + (tail ? localCjkFallback(name, face) : '') + tail
  }
  const faces = new Set([alias, name, ...pair])
  // Only the requested face and its equivalent names participate in MDW.
  if (tail) {
    const serif = pair[0].includes('Mincho')
    faces.add(serif ? 'MS Mincho' : 'MS Gothic')
    tail = serif
      ? '"Noto Serif CJK JP", "Noto Serif JP", serif'
      : '"Noto Sans CJK JP", "Noto Sans JP", sans-serif'
  }
  return (
    [...faces]
      .filter((n) => n && valid(n))
      .map((n) => '"' + n + '", ')
      .join('') + tail
  )
}

// These families expose Shift-JIS to the Windows font mapper. An ANSI
// request selects Arial with regional fallback for Japanese glyphs.
function shiftJisOnly(name: string) {
  return japaneseFamily(name)?.[0].startsWith('UD Digi Kyokasho ')
}

export function cellProfile(
  font: { name: string; size: number; bold: boolean; italic: boolean; charset: number },
  aliases?: ReadonlyMap<string, string>,
  display = font.name,
  tail = 'sans-serif',
) {
  const { size, bold, italic, charset } = font
  let name = font.name
  let fallback: string | undefined
  if (name === display && !substitute(aliases, name)) {
    if (charset === 0 && shiftJisOnly(name)) {
      name = display = 'Arial'
      tail = '"Microsoft YaHei", "Noto Sans CJK JP", sans-serif'
    } else if (!localCjkFallback(name)) {
      if (charset === 0) fallback = 'Arial'
      if (charset === 128) fallback = 'MS PGothic'
    }
  }
  let family = cellFamily(display, aliases, tail)
  const box = rowMetrics(name, size, aliases, bold, italic, family, fallback)
  if (box?.fallback) {
    name = display = box.fallback
    family = cellFamily(display, undefined, tail)
  }
  const weight = bold ? undefined : uiSemilight(substitute(aliases, display) ?? display)?.weight
  return { name, display, size, family: family && readyFont(family), weight, box }
}

// The workbook grid has two units per CSS pixel, independent of the
// viewer zoom and device. Round the em before measuring the widest
// digit of Normal (ECMA-376 §18.3.1.13). Do not round again to whole px.
export function digitWidth(
  name: string,
  points: number,
  aliases?: ReadonlyMap<string, string>,
  bold = false,
  italic = false,
) {
  const size = gridEm(points > 0 && points <= 400 ? points : 11)
  const family = cellFamily(name, aliases, '')
  const identity = fontIdentity(name.length <= 100 ? name : '', aliases, bold, italic)
  const c =
    family && typeof document !== 'undefined' && document.createElement('canvas').getContext('2d')
  if (c) {
    const digits = (tail: string) => {
      const font = sheetFont(identity, family + tail, size)
      const scale = applyFont(c, font)
      let widest = 0
      for (const d of '0123456789')
        widest = Math.max(widest, measureAdvance(c, d, font, undefined, scale).advance)
      return widest
    }
    const width = digits('monospace')
    if (Number.isFinite(width) && width > 0 && width === digits('sans-serif'))
      return Math.max(1, Math.round(width) / 2)
  }
  return Math.max(1, Math.round(size * (digitEm(identity) ?? 0.5)) / 2)
}

// Stored XML and BIFF widths already include margins and gridline.
export function columnPixels(width: number, mdw: number) {
  const units = mdw * 2
  const rounded = Math.trunc(((256 * width + Math.trunc(128 / units)) * units) / 256)
  return Math.max(0, Math.min(3000, rounded / 2))
}

// Base counts omit both margins and the gridline. Each margin is a
// quarter digit rounded up to the next grid unit. Round the implicit
// column width up to an eight-unit boundary.
export function basePixels(count: number, mdw: number) {
  if (count <= 0) return 0
  const pixels = Math.min(255, count) * mdw + Math.ceil(mdw / 2) + 0.5
  return Math.min(3000, Math.ceil(pixels / 4) * 4)
}

export function wrapCell(
  style: Partial<CSSStyleDeclaration>,
  name: string,
  mdw: number,
  aliases?: ReadonlyMap<string, string>,
  rotation = 0,
) {
  style.whiteSpace = 'pre-wrap'
  style.overflowWrap = 'anywhere'
  style.paddingTop = style.paddingBottom = '0px'
  // The observed Japanese wrap em is slightly wider, in proportion
  // to the Normal grid unit. CSS shapes and breaks the adjusted face.
  if (
    style.fontSize &&
    japaneseFamily(name) &&
    !shiftJisOnly(name) &&
    !uiSemilight(name) &&
    !substitute(aliases, name)
  ) {
    // The allowance is horizontal. An upright stack advances by one em.
    if (rotation !== 255) style.fontSize = parseFloat(style.fontSize) * wrapScale(mdw) + 'pt'
    style.fontKerning = 'none'
  }
  // ECMA-376 §18.3.1.13: wide borders overlap the cell margins.
  // CSS paints the entire rule inside the box. Credit the outer half
  // against the two-pixel margin without changing the rule or an indent.
  if (style.paddingLeft) return
  for (const side of ['Left', 'Right'] as const) {
    const border = style[`border${side}`]
    if (!border) continue
    const width = parseFloat(border)
    if (width > 1) style[`padding${side}`] = Math.max(0, 2 - width / 2) + 'px'
  }
}

export const validIndex = (i: number, limit: number) => Number.isInteger(i) && i >= 0 && i < limit

// Only adjacent blank cells with Center Across Selection extend a label.
// Resolve after merges, ignoring hidden columns even if they contain data.
// Remember hidden runs so a wide hidden region is walked only once.
export function resolveCenters(
  cells: Map<number, Cell>,
  stride: number,
  width: (col: number) => number,
) {
  const skip = new Map<number, number>()
  for (const [index, cell] of cells) {
    if (!cell.centerAcross) continue
    const first = index % stride
    if (cell.colSpan || !width(first)) {
      delete cell.centerAcross
      continue
    }
    if (cell.blank) continue
    let next = first + 1
    while (next < stride) {
      if (!width(next)) {
        const start = next
        next = skip.get(start) ?? start + 1
        while (next < stride && !width(next)) next++
        skip.set(start, next)
        continue
      }
      const candidate = cells.get(index + next - first)
      if (!candidate?.blank || !candidate.centerAcross || candidate.colSpan) break
      next++
      cell.centerAcross = next - first
    }
  }
}

// SpreadsheetML readingOrder and the BIFF8 XF use the same values.
export function readingOrder(style: Partial<CSSStyleDeclaration>, order: number) {
  if (order === 1) style.direction = 'ltr'
  if (order === 2) style.direction = 'rtl'
}

// Style records are shared; conditional formatting replaces the affected
// cell's style rather than mutating the shared alignment variants.
export function alignmentStyles() {
  type Style = Partial<CSSStyleDeclaration>
  const variants = new Map<Style | undefined, Map<string, Style>>()
  return (style: Style | undefined, align: string | undefined, text: string) => {
    // General takes its physical edge from the first letter or ASCII
    // punctuation before '0'. A preceding number or neutral starts a
    // left-to-right reading context without changing that alignment.
    let rtl = false
    if (!align && text) {
      const first = text.match(/[!-/\p{L}\u200e\u200f\u061c]/u)
      if (first && first[0] !== '\u200e' && bidiScript.test(first[0])) {
        align = 'right'
        rtl = !style?.direction && !/\S/u.test(text.slice(0, first.index))
      } else if (style?.direction === 'rtl') align = 'left'
    }
    if (!align || (!rtl && style?.textAlign)) return style
    const variant = rtl ? 'rtl' : align
    let map = variants.get(style)
    if (!map) {
      map = new Map()
      variants.set(style, map)
    }
    let result = map.get(variant)
    if (!result) {
      result = { ...style, textAlign: style?.textAlign ?? align }
      if (rtl) result.direction = 'rtl'
      map.set(variant, result)
    }
    return result
  }
}

export const maxRows = 1048576,
  maxCols = 16384
export const key = (row: number, col: number) => row * maxCols + col
export function position(address: string) {
  const match = /^\$?([A-Z]{1,3})\$?(\d{1,7})$/i.exec(address)
  if (!match) return
  let column = 0
  for (const c of match[1].toUpperCase()) column = column * 26 + c.charCodeAt(0) - 64
  const row = Number(match[2])
  if (row && row <= maxRows && column <= maxCols) return { row: row - 1, col: column - 1 }
}

export const indexed = (
  '000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF ' +
  '000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF ' +
  '800000 008000 000080 808000 800080 008080 C0C0C0 808080 ' +
  '9999FF 993366 FFFFCC CCFFFF 660066 FF8080 0066CC CCCCFF ' +
  '000080 FF00FF FFFF00 00FFFF 800080 800000 008080 0000FF ' +
  '00CCFF CCFFFF CCFFCC FFFF99 99CCFF FF99CC CC99FF FFCC99 ' +
  '3366FF 33CCCC 99CC00 FFCC00 FF9900 FF6600 666699 969696 ' +
  '003366 339966 003300 333300 993300 993366 333399 333333'
).split(' ')
