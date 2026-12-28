import type { Cell } from '../api.js'
import { builtins, unsafePad, type Spacing } from '../render/numbers.js'

// Keep the source cell intact. A conditional format can replace the
// style before row fitting, and a BIFF formula's STRING arrives later.
export const textFormats = new WeakMap<Cell, string>()
export function setTextFormat(cell: Cell, id: number, custom?: string) {
  const format = custom ?? builtins[id]
  if (format && format !== '@' && format.length <= 512 && /[;@]/.test(format))
    textFormats.set(cell, format)
  else textFormats.delete(cell)
}

// A fourth section applies even when empty. Shorter masks must end
// with a section that contains an actual text placeholder.
export function textSection(format: string, raw: string) {
  const tokens: string[] = format.match(/"[^"]*"|[\\_*].|\[[^\]]*\]|General|./gisu) ?? []
  const start = tokens.lastIndexOf(';') + 1
  const section = tokens.filter((t) => t === ';').length
  if (section > 3 || (section < 3 && !tokens.includes('@', start))) return
  const parts: (string | null)[] = []
  let literal = '',
    length = 0
  const spacing: Spacing = { left: '', right: '', fill: '' }
  for (let i = start; i < tokens.length; i++) {
    const token = tokens[i]
    // Bare numeric fields and incomplete escapes are not text masks.
    if (token.length === 1 && '"\\[_*0#?%'.includes(token)) return
    if (token === '@' || /^general$/i.test(token)) {
      if (literal) parts.push(literal)
      parts.push(null)
      literal = ''
      length += raw.length
    } else if (token.startsWith('*')) {
      if (!spacing.fill && !unsafePad.test(token)) {
        if (literal) parts.push(literal)
        literal = ''
        spacing.fill = token.slice(1)
        spacing.at = length
      }
    } else {
      let text = token
      switch (token[0]) {
        case '[':
          text = token.match(/^\[\$([^\]-]+)/)?.[1] ?? ''
          break
        case '"':
          text = token.slice(1, -1)
          break
        case '\\':
          text = token.slice(1)
          break
        case '_':
          text = ' '
          if (!unsafePad.test(token)) {
            if (!length) spacing.left = token.slice(1)
            else if (i === tokens.length - 1) spacing.right = token.slice(1)
          }
      }
      literal += text
      length += text.length
    }
    if (length > 32767) return
  }
  if (literal) parts.push(literal)
  return { parts, spacing }
}
