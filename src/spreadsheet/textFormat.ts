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

function formatTokens(format: string): string[] {
  return format.match(/"[^"]*"|[\\_*].|\[[^\]]*\]|General|./gisu) ?? []
}

// SpreadsheetML shares a two-section format with a three-section
// declaration that repeats its positive section for zero. Whichever
// appears first determines whether showZeros can hide a stored zero.
export function numberFormats() {
  const seen = new Map<string, string>()
  return (format?: string) => {
    if (!format || format.length > 512 || !format.includes(';')) return format
    const sections = ['']
    for (const token of formatTokens(format)) {
      if (token === ';') {
        if (sections.length === 3) return format
        sections.push('')
      } else {
        if (token === '@' || token === '[' || token === '"' || /^\[\s*[<=>]/.test(token))
          return format
        sections[sections.length - 1] += token
      }
    }
    const [positive, negative, zero] = sections
    if (!positive || !negative || (zero !== undefined && zero !== positive)) return format
    const key = positive + ';' + negative
    const prior = seen.get(key)
    if (prior) return prior
    seen.set(key, format)
    return format
  }
}

// A fourth section applies even when empty. Shorter masks must end
// with a section that contains an actual text placeholder.
export function textSection(format: string, raw: string) {
  const tokens = formatTokens(format)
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
