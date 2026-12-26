import { calibriStack, localCjkFallback, substitute } from '../fonts/family.js'
import { fontIdentity, sourceMetrics } from '../fonts/metrics.js'
import { applyFont, measureAdvance } from '../render/advances.js'
import { sheetFont } from './typography.js'

const japaneseFaces = [
  ['Yu Gothic', '游ゴシック'],
  ['Yu Gothic UI', '游ゴシック UI'],
  ['Yu Mincho', '游明朝'],
  ['MS Gothic', 'ＭＳ ゴシック'],
  ['MS PGothic', 'ＭＳ Ｐゴシック'],
  ['MS Mincho', 'ＭＳ 明朝'],
  ['MS PMincho', 'ＭＳ Ｐ明朝'],
  ['Meiryo', 'メイリオ'],
  ['Meiryo UI', 'メイリオ UI'],
]
const faceKey = (name: string) => name.normalize('NFKC').replace(/\s/g, '').toLowerCase()
const japaneseNames = new Map(
  japaneseFaces.flatMap((pair) => pair.map((name) => [faceKey(name), pair] as const)),
)

// The same face can be stored under its Japanese or English name. An
// alias for either spelling also applies to the Normal style's digits.
function aliasKey(name: string, aliases?: ReadonlyMap<string, string>) {
  if (!aliases?.size || name.length > 100 || substitute(aliases, name)) return name
  return japaneseNames.get(faceKey(name))?.find((n) => substitute(aliases, n)) ?? name
}

export function cellFamily(
  name: string,
  aliases?: ReadonlyMap<string, string>,
  tail = 'sans-serif',
) {
  const pair = name.length <= 100 ? japaneseNames.get(faceKey(name)) : undefined
  const alias = substitute(aliases, aliasKey(name, aliases))
  if (/^calibri$/i.test(name))
    return (alias ? '"' + alias + '", ' : '') + calibriStack(aliases) + tail
  const valid = (face: string) => /^[\p{L}\p{N} ._-]{1,100}$/u.test(face)
  if (!pair) {
    const face = alias ?? name
    if (valid(face)) return '"' + face + '", ' + (tail ? localCjkFallback(name, face) : '') + tail
    return
  }
  const faces = new Set([alias, name, ...pair])
  // Only the requested face and its equivalent names participate in MDW.
  if (tail) {
    const serif = pair[0].endsWith('Mincho')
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

// Nominal advances in em for missing faces only. Keep the half-em
// default for Calibri, Yu Gothic and unrecognized families.
const digitEm = new Map([
  ['arial', 0.556],
  ['verdana', 0.636],
  ['aptos narrow', 0.506],
])

// ECMA-376 §18.3.1.13 uses the widest digit of the Normal style at
// 96 dpi. Different generic tails distinguish a loaded face from fallback.
export function digitWidth(
  name: string,
  points: number,
  aliases?: ReadonlyMap<string, string>,
  bold = false,
  italic = false,
) {
  const size = ((points > 0 && points <= 400 ? points : 11) * 4) / 3
  const family = cellFamily(name, aliases, '')
  const identity = fontIdentity(
    aliasKey(name.length <= 100 ? name : '', aliases),
    aliases,
    bold,
    italic,
  )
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
      return Math.max(1, Math.round(width))
  }
  const face = identity.alias ?? name
  const metric = identity.alias ? fontIdentity(identity.alias).family : identity.family
  const em =
    metric === 'Meiryo' || metric === 'Meiryo UI'
      ? sourceMetrics.Meiryo.digit
      : (digitEm.get(face.trim().toLowerCase()) ?? 0.5)
  return Math.max(1, Math.round(size * em))
}

export function columnPixels(width: number, mdw: number) {
  return Math.max(
    0,
    Math.min(3000, Math.trunc(((256 * width + Math.trunc(128 / mdw)) * mdw) / 256)),
  )
}

// Base character counts exclude two margins and the gridline. Excel's
// implicit eight-character default rounds up to an eight-pixel boundary.
export function basePixels(count: number, mdw: number) {
  if (count <= 0) return 0
  const pixels = Math.min(255, count) * mdw + 5
  return Math.min(3000, count === 8 ? Math.ceil(pixels / 8) * 8 : pixels)
}

// ECMA-376 §18.3.1.13: wide borders overlap the cell margins.
// CSS paints the entire rule inside the box. Credit the outer half
// against the two-pixel margin without changing the rule or an indent.
export function wrapMargins(style: Partial<CSSStyleDeclaration>) {
  if (style.whiteSpace !== 'pre-wrap' || style.paddingLeft) return
  for (const side of ['Left', 'Right'] as const) {
    const border = style[`border${side}`]
    if (!border) continue
    const width = parseFloat(border)
    if (width > 1) style[`padding${side}`] = Math.max(0, 2 - width / 2) + 'px'
  }
}

export const validIndex = (i: number, limit: number) => Number.isInteger(i) && i >= 0 && i < limit

// Style records are shared; conditional formatting replaces the affected
// cell's style rather than mutating the shared alignment variants.
export function alignmentStyles() {
  type Style = Partial<CSSStyleDeclaration>
  const variants = new Map<Style | undefined, Map<string, Style>>()
  return (style: Style | undefined, align?: string) => {
    if (!align || style?.textAlign) return style
    let map = variants.get(style)
    if (!map) {
      map = new Map()
      variants.set(style, map)
    }
    let result = map.get(align)
    if (!result) {
      result = { ...style, textAlign: align }
      map.set(align, result)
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
