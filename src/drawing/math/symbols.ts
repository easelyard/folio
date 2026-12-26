import { attr, children, get, yes } from '../../container/package.js'
import { measureBounds, paintText } from '../../render/advances.js'
import { record } from '../../render/pages.js'
import { combine, empty, on, prop, row, type Formula } from './boxes.js'

// Math runs may have adjacent m:rPr and host-specific a:rPr or w:rPr.
// DrawingML uses hundredths of a point, Word uses half-points.
export function runSize(properties: Element) {
  const drawing = Number(attr(properties, 'sz')) / 75
  const word = (Number(prop(properties, 'sz')) * 2) / 3
  const size = drawing || word
  return size > 0 && size <= 600 ? size : undefined
}

// Unicode Mathematical Alphanumeric Symbols. The older Letterlike Symbols
// occupy holes in the contiguous alphabets (MS-OI29500 §2.1.1705).
const letterlike: Record<number, string> = {
  0x1d455: 'ℎ',
  0x1d49d: 'ℬ',
  0x1d4a0: 'ℰ',
  0x1d4a1: 'ℱ',
  0x1d4a3: 'ℋ',
  0x1d4a4: 'ℐ',
  0x1d4a7: 'ℒ',
  0x1d4a8: 'ℳ',
  0x1d4ad: 'ℛ',
  0x1d4ba: 'ℯ',
  0x1d4bc: 'ℊ',
  0x1d4c4: 'ℴ',
  0x1d506: 'ℭ',
  0x1d50b: 'ℌ',
  0x1d50c: 'ℑ',
  0x1d515: 'ℜ',
  0x1d51d: 'ℨ',
  0x1d53a: 'ℂ',
  0x1d53f: 'ℍ',
  0x1d545: 'ℕ',
  0x1d547: 'ℙ',
  0x1d548: 'ℚ',
  0x1d549: 'ℝ',
  0x1d551: 'ℤ',
}
const greek = 'ΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡϴΣΤΥΦΧΨΩ∇αβγδεζηθικλμνξοπρςστυφχψω∂ϵϑϰϕϱϖ'
function variant(ch: string, script: string, bold: boolean, italic: boolean, word: boolean) {
  const code = ch.charCodeAt(0)
  const sans = script === 'sans-serif'
  const style = Number(bold) + 2 * Number(italic)
  let point = 0
  if (/[A-Za-z]/.test(ch)) {
    let base = [0, 0x1d400, 0x1d434, 0x1d468][style]
    if (sans) base = 0x1d5a0 + 52 * style
    if (script === 'script') base = bold ? 0x1d4d0 : 0x1d49c
    if (script === 'fraktur') base = bold ? 0x1d56c : 0x1d504
    if (script === 'double-struck') base = 0x1d538
    if (script === 'monospace') base = 0x1d670
    if (base) point = base + (code >= 97 ? code - 97 + 26 : code - 65)
  } else if (/[0-9]/.test(ch)) {
    const base =
      script === 'double-struck'
        ? 0x1d7d8
        : script === 'monospace'
          ? 0x1d7f6
          : sans
            ? bold
              ? 0x1d7ec
              : 0x1d7e2
            : bold
              ? 0x1d7ce
              : 0
    if (base) point = base + code - 48
  } else {
    if (word && script !== 'roman' && !(sans && bold)) return ch
    const i = greek.indexOf(ch)
    const base = sans && bold ? (italic ? 0x1d790 : 0x1d756) : [0, 0x1d6a8, 0x1d6e2, 0x1d71c][style]
    if (i >= 0 && base) point = base + i
  }
  return point ? (letterlike[point] ?? String.fromCodePoint(point)) : ch
}

const functions =
  /^(?:sin|cos|tan|sec|csc|cot|sinh|cosh|tanh|arcsin|arccos|arctan|lim|log|ln|exp|max|min|det|mod|gcd|inf|sup|arg|dim|ker|deg)$/
const relations = '=≤≥≠≈<>∈∉∋∌→←↔⇒⇐⇔↦≡∼≃≅≉≢≔∝≪≫≲≳⊂⊃⊆⊇⊊⊋⊄⊅⊈⊉⊥∥∣∤⊢⊨≺≻≼≽'
const binary = '+−±×÷∓*∗⋅·⊕⊖⊗⊘⊙⊚⊛⊞⊟⊠⊡∘∙∧∨∩∪∖⊓⊔-'
const operators = relations + binary
const tokensPattern = new RegExp('([' + operators + ']|[a-zA-Zα-ωΑ-Ωϵϑϰϕϱϖ]+)', 'u')
const displayTokens = new RegExp(tokensPattern.source + '|(:)', 'u')

function neighbor(node: Element | null) {
  if (!node || node.localName.endsWith('Pr')) return ''
  return node.localName === 'r' ? (get(node, 't')?.textContent ?? '') : '\ufffc'
}

export function symbols(
  c: CanvasRenderingContext2D,
  family: string,
  ink: string,
  size: number,
  fontScale: number,
  slideDisplay: boolean,
  control?: number,
) {
  function glyph(text: string, n: number, display = text, color = ink, style = ''): Formula {
    if (!text) return empty
    const face = style + n + 'px ' + family
    // Measure at a large em to avoid whole-pixel rounding of script bounds.
    // Reserve line height at the row, never at each fragment in a stack.
    c.font = style + '256px ' + family
    const { advance: width, inkAscent, inkDescent } = measureBounds(c, display, n / 256)
    // Keep Word's nominal cap height, lining figures and x-height variables
    // across fallback faces. Small differences can change radical variants.
    const top = inkAscent ?? n * 0.82
    const bottom = inkDescent ?? n * 0.23
    let above = top,
      below = bottom
    if (control && /^[A-Z]+$/.test(text)) above = Math.max(top, n * 0.67)
    else if (control && /^\d+$/.test(text)) {
      above = Math.max(top, n * 0.67)
      below = Math.min(bottom, n * 0.008)
    } else if (control && /^[a-z]$/.test(text) && top < n / 2) {
      above = Math.min(top, n * 0.475)
      below = Math.min(bottom, n * 0.213)
    }
    return {
      width,
      above,
      below,
      draw(page, x, y) {
        const ctx = page.canvas
        ctx.font = face
        ctx.fillStyle = color
        paintText(ctx, display, x, y, 1)
        // A selection em can cross a fraction rule or the next script in
        // tightly stacked display math. Use the actual vertical ink there.
        if (control && top + bottom > 0) record(page, text, x, y - top, width, top + bottom)
        else {
          const ascent = Math.max(above, n * 0.82)
          record(page, text, x, y - ascent, width, ascent + Math.max(below, n * 0.23))
        }
      },
    }
  }

  function mathRun(e: Element, n: number, fragment?: string, inherited = size): Formula {
    const text =
      fragment ??
      children(e, 't')
        .map((t) => t.textContent)
        .join('')
    const properties = children(e, 'rPr')
    const setting = (key: string) => properties.map((p) => prop(p, key)).find(Boolean)
    const style = setting('sty')
    const script = setting('scr') ?? 'roman'
    const explicit = properties.map(runSize).find(Boolean)
    const authored = explicit ? explicit * fontScale : size
    const run = explicit ? authored * (n / size) : n
    const enabled = (key: string, fallback: boolean) => {
      for (const p of properties) {
        const v = attr(p, key)
        if (v !== undefined) return yes(v)
        if (get(p, key)) return on(p, key)
      }
      return fallback
    }
    const rgb =
      attr(properties.map((p) => get(p, 'solidFill', 'srgbClr')).find(Boolean), 'val') ??
      setting('color')
    const color = rgb && /^[a-f0-9]{6}$/i.test(rgb) ? '#' + rgb : ink
    // Word uses math styles for variables, even on literal runs. Only
    // normal text inherits the word processor's bold and italic switches.
    const normal = properties.some((p) => on(p, 'nor') || (!control && on(p, 'lit')))
    const math = !!control && !normal
    const bold = style ? style === 'b' || style === 'bi' : !math && enabled('b', false)
    const italic = style ? style === 'i' || style === 'bi' : math || enabled('i', true)
    if (!text || text.length > 4096 || normal) {
      const literal = (enabled('i', !!style && italic) ? 'italic ' : '') + (bold ? 'bold ' : '')
      return glyph(text, run, text, color, literal)
    }
    // Authored spaces are additive between fraction rules.
    if (control && /^ +$/.test(text)) return { ...glyph(text, run, text, color), space: true }
    const name = e.parentElement?.localName === 'fName'
    const tokens = text.split(control ? displayTokens : tokensPattern).filter(Boolean)
    return row(
      tokens.map((token, i) => {
        const variable = !name && (!!control || !functions.test(token))
        const display =
          token === '-'
            ? '−'
            : token === '*'
              ? '∗'
              : Array.from(token, (ch) =>
                  variant(ch, script, bold, variable && italic, !!control),
                ).join('')
        const box = glyph(token, run, display, color)
        // Approximate the wider side bearings of optical script glyphs
        // when the equation's control and character sizes agree.
        if (control && n < size && authored === inherited && /^[A-Za-z0-9α-ωΑ-Ω]$/.test(token)) {
          const bearing = run / (/^\d$/.test(token) ? 36 : 18)
          return { ...box, width: box.width + bearing }
        }
        // A ratio colon takes a thin space on its right only.
        if (
          control &&
          n === size &&
          token === ':' &&
          (tokens[i + 1] || neighbor(e.nextElementSibling))
        ) {
          const em = e.parentElement?.localName === 'oMath' ? run : inherited
          return combine(box.width + em / 6, [[box, 0, 0]])
        }
        if (token.length !== 1 || !operators.includes(token)) return box
        const before = tokens[i - 1] ?? neighbor(e.previousElementSibling)
        const after = tokens[i + 1] ?? neighbor(e.nextElementSibling)
        const relation = relations.includes(token)
        // A prefix sign belongs to its operand.
        const previous = before.trimEnd().at(-1)
        if (
          !relation &&
          (!before ||
            !after ||
            (previous && ('([{^/'.includes(previous) || operators.includes(previous))))
        )
          return box
        // A script is already tightly set. Within a display object Word
        // measures spaces in the outer control em, even for smaller runs.
        if (control && n < size) return box
        const gap = (relation ? 5 : 4) / 18
        const space = (neighbor: string) =>
          gap *
          (control && (neighbor === '\ufffc' || e.parentElement?.localName !== 'oMath')
            ? inherited
            : run)
        // In standalone math, ordinary spaces are authored content
        // in addition to operator spacing. Respect explicit math spaces.
        const left =
          before && (!/\s$/.test(before) || ((slideDisplay || control) && before.endsWith(' ')))
            ? space(before)
            : 0
        const right =
          after && (!/^\s/.test(after) || ((slideDisplay || control) && after.startsWith(' ')))
            ? space(after)
            : 0
        return combine(left + box.width + right, [[box, left, 0]])
      }),
    )
  }
  return { glyph, mathRun }
}
