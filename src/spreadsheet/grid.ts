import { calibriStack, substitute } from '../fonts/family.js'

export function cellFamily(name: string, aliases?: ReadonlyMap<string, string>) {
  const alias = substitute(aliases, name)
  if (/^calibri$/i.test(name)) return (alias ? '"' + alias + '", ' : '') + calibriStack(aliases)
  const face = alias ?? name
  if (/^[\p{L}\p{N} ._-]{1,100}$/u.test(face)) return '"' + face + '", '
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
