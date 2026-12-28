import { readyFont } from '../../fonts/ready.js'
import { sourceMetrics } from '../../fonts/metrics.js'
import { attr, children, get, yes } from '../../container/package.js'
import { measureBounds, paintText } from '../../render/advances.js'
import { record } from '../../render/pages.js'
import { combine, empty, on, prop, row, type Formula } from './boxes.js'
import { scriptInk, signWidth, variableWidth, type VariableLevel } from './metrics.js'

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
const additive = /^[+−±∓-]$/
const tokensPattern = new RegExp('([' + operators + ']|[a-zA-Zα-ωΑ-Ωϵϑϰϕϱϖ]+)', 'u')
const displayTokens = new RegExp(tokensPattern.source + '|(:)', 'u')
// Vertical and diagonal repeats share one selection box. Horizontal
// ellipses need separate bearings, even within a single math run.
const wordTokens = new RegExp(displayTokens.source + '|([.,;⋯…]|⋮+|⋰+|⋱+| +)', 'u')

// Word consumes one space after a comma or period. Exactly two spaces
// after a comma span two control ems, including across run boundaries.
function punctuationSpace(token: string, before: string, after: string, em: number) {
  if (!/^ {1,2}$/.test(token)) return
  if (token === ' ' && /[.,]$/.test(before) && !after.startsWith(' ')) return em / 6
  if (/,  (?! )/.test(before + token + after)) return em * token.length
}

// Independently measured advances of common display symbols. The
// substitute can overhang the cell slightly on either side.
const symbolAdvances = new Map([
  ['→', 0.838],
  ['∞', 0.851],
  ['∗', 0.483],
  [',', 0.205],
  ['.', 0.205],
])

// Display advances in thousandths of an em from synthetic Word equations.
// In particular, a substitute may assign a common width to most relations.
const displaySigns = new Map<string, number>()
// prettier-ignore
for (const [symbols, advance] of [
  ['≡≃≅≢≲≳⊂⊃⊆⊇⊊⊋⊄⊅⊈⊉÷∓',747], ['≉',736], ['≺≻≼≽',733],
  ['∈∋∌',623], ['∉',640], ['←',838], ['↔',921], ['⇒⇐',866], ['⇔',1035], ['↦',872],
  ['∼',712], ['≔',935], ['∝',703], ['≪≫',891], ['⊥',663], ['∥',464], ['∣',293],
  ['∤',375], ['⊢',674], ['×',714], ['⋅·',282], ['⊞⊟⊠⊡',977], ['∘',443], ['∙',247],
  ['∧∨',590], ['∩∪',681], ['∖',554], ['⊓⊔',715],
] as const) for(const ch of symbols)displaySigns.set(ch,advance/1000)

// Display ascents and descents from independent 256 px canvas measurements.
// A taller substitute can increase the pitch on every row of an array.
const operatorInk = new Map<string, [number, number]>()
// prettier-ignore
for (const [chars, top, bottom] of [
 ['∋∧⊔',148,0],['∉∌',170,22],['→←↔↦',125,0],['⇒⇐⇔',139,0],['≡',134,0],
 ['∼',95,0],['≃∗',121,0],['≅',142,0],['≉',140,0],['≢',160,12],['≔',123,0],
 ['∝',136,0],['≪≫',154,7],['≲≳',168,8],['⊂⊃',133,0],['⊆⊇',155,0],['⊊⊋',155,29],
 ['⊄⊅',161,14],['⊈⊉',182,22],['⊥',160,0],['∥∣∤',171,25],['⊢',147,0],['⊨',144,0],
 ['≺≻',143,0],['≼≽',163,20],['∓',188,8],['⋅',89,0],['·',90,0],['⊞',175,29],
 ['⊟⊠⊡',176,29],['∘',114,0],['∙',101,0],['∨⊓',148,1],['∩',150,0],['∪',148,2],['∖',179,54],
] as const) for (const ch of chars) operatorInk.set(ch,[top,bottom])

// Word ellipses measured on a 256px synthetic Cambria Math canvas.
// Advance, ascent, descent and horizontal center of the ink.
const ellipses = new Map<string, [number, number, number, number]>([
  ['⋮', [79.5, 164, 2, 39.5]],
  ['⋯', [219.25, 90, -57, 109.5]],
  ['⋰', [158.25, 148, -13, 79.5]],
  ['⋱', [158.25, 148, -13, 79.5]],
  ['…', [192.5, 30, 0, 105]],
])

function dotMetrics(text: string, n: number, advance: number, left: number, right: number) {
  const metric = ellipses.get(text[0])
  if (!metric || !/^(.)\1*$/.test(text)) return
  const [width, top, bottom, center] = metric
  const unit = n / 256
  const step = width * unit
  // Substitutes can have much wider side bearings. Keep round dots
  // intact whenever the visible ink fits in the intended cell.
  const glyph = advance / text.length
  const ink = left + right - (advance - glyph)
  if (ink <= 0) return
  const span = Math.min(step, ink)
  const scale = span / ink
  const start = Math.max(0, Math.min(step - span, center * unit - span / 2))
  return {
    width: step * text.length,
    above: top * unit,
    below: bottom * unit,
    offset: start + left * scale,
    step,
    limit: scale < 1 ? glyph * scale : undefined,
  }
}

// Lining figure ascents in em from independent 256px Canvas measurements
// of Cambria Math. A denominator can set the pitch of an entire array.
const figureAscents = [0.676, 0.676, 0.676, 0.676, 0.672, 0.699, 0.676, 0.668, 0.676, 0.68]

// Nominal display ink for Cambria Math, in 2048ths of an em. Measured
// from alternating rows of synthetic Word equations. Canvas rounds ink
// bounds outwards, accumulating excess height in a tall array.
const displayInk = new Map<string, [number, number]>()
// prettier-ignore
for (const [chars, top, bottom] of [
  ['BDEFHIKLMNPRTXYZΓΣ', 1365, 0], ['AΑΔΩ12', 1381, 0],
  ['CGOS03689', 1381, 16], ['UVW', 1365, 16], ['Q', 1381, 382], ['J', 1365, 388],
  ['acemnosuvxαεκνουω', 973, 16], ['bdhklδλ', 1430, 16], ['i', 1347, 16],
  ['t', 1200, 16], ['wιπστ', 956, 16], ['r', 973, 0], ['z', 956, 0],
  ['f', 1437, 447], ['g', 973, 447], ['j', 1347, 447], ['pqηρφ', 973, 430],
  ['y', 973, 435], ['β', 1430, 430], ['γχ', 973, 398], ['μ', 956, 398],
  ['ζ', 1382, 422], ['ξ', 1430, 422], ['θ', 1402, 16], ['ψ', 1400, 430],
  ['\u00a0\u2003', 1365, 0], ['.', 240, 0], [',', 232, 280], [':', 912, 0], [';', 912, 280],
  ['/|', 1432, 440], ['()[]{}', 1448, 447], ['ς', 973, 422], ['!', 1368, 0],
  ['∑', 1432, 432], ['±', 1352, 208], ['×', 1144, 0], ['÷', 1056, 0], ['−', 656, 0],
  ['∞', 1000, 0], ['∈', 1184, 0], ['≠', 1184, 48], ['≤≥', 1288, 112], ['<>', 1216, 40],
  ['4', 1372, 0], ['5', 1431, 16], ['7', 1367, 5], ['+', 1229, 56], ['=', 861, 0],
] as const) {
  for (const ch of chars) displayInk.set(variant(ch, 'roman', false, true, true), [top, bottom])
}

// Upright letters in function names retain their roman metrics.
displayInk.set('l', [1432, 0]).set('i', [1354, 0]).set('m', [978, 0]).set('n', [978, 0])
displayInk.set('o', [973, 16]).set('g', [973, 445])

function wordInk(display: string, n: number) {
  let above = 0,
    below = 0
  for (const ch of display) {
    const bounds = displayInk.get(ch)
    if (!bounds) return
    above = Math.max(above, bounds[0])
    below = Math.max(below, bounds[1])
  }
  return { above: (n * above) / 2048, below: (n * below) / 2048 }
}

function emulatesOperator(node: Element | null) {
  return node?.localName === 'box' && on(get(node, 'boxPr'), 'opEmu')
}

function neighbor(node: Element | null) {
  if (!node || node.localName.endsWith('Pr')) return ''
  return node.localName === 'r' ? (get(node, 't')?.textContent ?? '') : '\ufffc'
}

// At most two characters on either side distinguish a number from a
// list separator or a two-space gap. Bound lookahead across empty runs.
function context(e: Element, tokens: string[], index: number, step: 1 | -1) {
  let node: Element | null = e
  let text = ''
  for (let i = 0; i < 3 && text.length < 2; i++) {
    let part = tokens[index + step * (i + 1)]
    if (part === undefined) {
      node = step > 0 ? node.nextElementSibling : node.previousElementSibling
      if (!node) break
      part = neighbor(node)
    }
    text = step > 0 ? text + part.slice(0, 2) : part.slice(-2) + text
  }
  return step > 0 ? text.slice(0, 2) : text.slice(-2)
}

// Other renderers may have assigned a plain property even when the
// browser lacks native canvas letter spacing.
export function nativeTracking(c: CanvasRenderingContext2D) {
  const prototype = Object.getPrototypeOf(c)
  return !!prototype && 'letterSpacing' in prototype
}

interface GlyphOptions {
  display?: string
  color?: string
  style?: string
  inset?: number
  joined?: boolean
  math?: { optical: boolean; nested: boolean; bold: boolean; blank?: number; grouped?: boolean }
}

export function symbols(
  c: CanvasRenderingContext2D,
  family: string,
  ink: string,
  size: number,
  presentation: boolean,
  control?: number,
  fallback = false,
  officePreset = false,
) {
  const wordPreset = officePreset && !presentation
  const slidePreset = officePreset && presentation
  function glyph(
    text: string,
    n: number,
    { display = text, color = ink, style = '', math, inset = 0, joined }: GlyphOptions = {},
  ): Formula {
    if (!text) return empty
    const face = style + n + 'px ' + family
    // Measure at a large em to avoid whole-pixel rounding of script bounds.
    // Reserve line height at the row, never at each fragment in a stack.
    c.font = style + '256px ' + family
    const {
      advance,
      inkAscent,
      inkDescent,
      inkLeft = 0,
      inkRight = 0,
    } = measureBounds(c, display, n / 256)
    const substitute = math && fallback
    const figures = /^\d+$/.test(text)
    const dots =
      wordPreset && substitute && !math.bold && dotMetrics(display, n, advance, inkLeft, inkRight)
    let width = advance
    let cells: VariableLevel | undefined
    // Measured advances in Word display equations. Keep wider substitutes
    // and spread consecutive figures without stretching their outlines.
    if (substitute) {
      if (dots) width = dots.width
      else if (figures) width = Math.max(width, text.length * n * (math.bold ? 0.598 : 0.554))
      else if (/^[+=−<>≤≥±≠≈]$/.test(display)) width = Math.max(width, n * 0.747)
      else if (display === '/') width = Math.max(width, n * 0.49)
      else if (wordPreset && !math.bold && !math.optical && displaySigns.has(display))
        width = n * displaySigns.get(display)!
      else if (wordPreset && symbolAdvances.has(display))
        width = Math.max(advance - n / 8, n * symbolAdvances.get(display)!)
      else if (wordPreset && /^ +$/.test(display)) width = display.length * n * 0.22
      else if (/^[()\d]+$/.test(display)) {
        // Parentheses can share a token with their adjacent number.
        let em = 0
        for (const ch of display) em += ch === '(' || ch === ')' ? 0.415 : 0.554
        width = Math.max(width, n * em)
      } else {
        const nominal = variableWidth(display)
        // Permit a small italic overhang. Preserve wider substitute ink.
        if (nominal) {
          width = Math.max(advance - n * 0.08, nominal * n)
          if (joined && width === nominal * n) cells = 'display'
        }
      }
    }
    // Circled operators share one ring. Use its advance and bounds
    // measured at 256 px in Cambria Math. Fit the substitute uniformly
    // so that a wider font cannot turn the ring into an ellipse.
    if (
      wordPreset &&
      substitute &&
      !math.bold &&
      /^[⊕-⊛]$/.test(display) &&
      inkAscent !== undefined &&
      inkDescent !== undefined &&
      inkLeft + inkRight > 0 &&
      inkAscent + inkDescent > 0
    ) {
      const unit = n / 256
      const above = 181 * unit,
        below = 35 * unit
      width = 254.75 * unit
      const scale = (above + below) / Math.max(inkLeft + inkRight, inkAscent + inkDescent)
      return {
        width,
        above,
        below,
        draw(page, x, y) {
          const ctx = page.canvas
          ctx.save()
          try {
            ctx.font = readyFont(face, ctx.canvas)
            ctx.fillStyle = color
            ctx.translate(x + width / 2, y + (below - above) / 2)
            ctx.scale(scale, scale)
            paintText(ctx, display, (inkLeft - inkRight) / 2, (inkAscent - inkDescent) / 2, 1)
          } finally {
            ctx.restore()
          }
          record(page, text, x, y - above, width, above + below)
        },
      }
    }
    // Slide advances are rounded to eighths of a point, before
    // optical script bearings and the spaces around operators.
    if (presentation) {
      if (fallback && /^ +$/.test(display)) width = display.length * n * 0.22
      width = Math.round(width * 6) / 6
    }
    if (math?.blank) width = math.blank
    // The script forms of the inequality signs use narrower advances.
    // Canvas does not expose the optical ssty substitution.
    const comparison = wordPreset && math?.optical && /^[≥≤]$/.test(display)
    const deep = math?.nested ?? false
    if (comparison) width = (deep ? 0.675 : 0.625) * n
    // Keep the authored origin when a substitute is wider than
    // the equation slot. Fit its ink after adding the script bearings.
    const fit = comparison || (officePreset && substitute)
    const overhang = math?.blank || fit ? 0 : Math.max(0, advance - width)
    if (math?.optical) {
      // The printed script forms share one optical design per level.
      const level = deep ? 'nested' : 'script'
      const letters = wordPreset && variableWidth(display, level)
      cells = joined && letters ? level : undefined
      const optical =
        letters || (wordPreset && !math.bold && signWidth(figures ? text : display, deep))
      if (optical) width = n * optical
      else if (wordPreset && /^[+=−≠]$/.test(display)) width = n * (deep ? 0.744 : 0.73)
      else if (slidePreset && display === '𝑗') width = Math.max(width, n * 0.5)
      else if (figures || (wordPreset && math.grouped && /^[A-Z]+$/.test(text)))
        width += (text.length * n) / 36
      else if (
        (presentation || math.grouped || text.length === 1) &&
        /^[A-Za-zα-ωΑ-Ω]+$/.test(text)
      )
        width += (text.length * n) / 18
    }
    const count = width > advance ? Array.from(display).length : 0
    const spread = count > 1 ? (width - advance) / count : 0
    // Keep Word's nominal cap height, lining figures and x-height variables
    // across fallback faces. Small differences can change radical variants.
    const top = inkAscent ?? n * 0.82
    const bottom = inkDescent ?? n * 0.23
    let above = top,
      below = bottom
    const sign = wordPreset && substitute && !math.bold && !math.optical && operatorInk.get(display)
    const nominal =
      dots ||
      (sign && { above: (sign[0] * n) / 256, below: (sign[1] * n) / 256 }) ||
      (officePreset && math && !math.bold && wordInk(display, n))
    if (comparison) {
      above = n * 0.56
      below = 0
    } else if (nominal) {
      above = nominal.above
      below = nominal.below
      if (math?.grouped && math.optical && /^[0-9A-Za-z]+$/.test(text)) {
        // An array uses the optical bounds of its own script level. Small
        // differences in ascenders and descenders add up over successive rows.
        const nested = wordPreset ? math.nested : n < size * 0.7
        const ink = scriptInk(text, n, above, below, nested, slidePreset)
        const caps = /^[A-Z]+$/.test(text)
        above = caps ? n * (wordPreset && nested ? 0.677 : 0.635) : ink.above
        if (wordPreset) {
          if (figures && text.includes('5')) above = n * (nested ? 0.622 : 0.652)
          else if (nested && /[ij]/.test(text)) above = Math.max(above, n * 0.709)
          else if (nominal.above > n * 0.55) above = Math.max(above, n * (nested ? 0.63 : 0.61))
        }
        // J and Q retain their shallower tails in the smaller cut.
        below = wordPreset && caps && nominal.below > n * 0.1 ? n * 0.191 : ink.below
      } else if (wordPreset && math?.grouped && math.optical && /^[α-ω]+$/.test(text)) {
        if (above > n * 0.65) above = n * (math.nested ? 0.725 : 0.714)
        if (below > n * 0.15) below = n * (math.nested ? 0.224 : 0.217)
      }
    } else if (control && /^[A-Z]+$/.test(text)) above = Math.max(top, n * 0.67)
    else if (control && figures) {
      above = Math.max(top, n * 0.67)
      if (substitute && display === text)
        for (const ch of text) above = Math.max(above, n * figureAscents[Number(ch)])
      below = Math.min(bottom, n * 0.008)
    } else if (substitute && display === '+') {
      below = Math.min(bottom, n * 0.027)
    } else if (control && (substitute ? /^[a-z]+$/ : /^[a-z]$/).test(text) && top < n / 2) {
      above = Math.min(top, n * 0.475)
      // A curved baseline overshoot is much shallower than a descender.
      const descent = substitute ? (bottom < n * 0.04 ? 0.008 : 0.211) : 0.213
      below = Math.min(bottom, n * descent)
    }
    return {
      width,
      above,
      below,
      draw(page, x, y) {
        const ctx = page.canvas
        ctx.font = readyFont(face, ctx.canvas)
        ctx.fillStyle = color
        x -= overhang / 2
        if (dots && inkAscent !== undefined && inkDescent !== undefined)
          y += (dots.below - dots.above - (bottom - top)) / 2
        if (inset && inkLeft + inkRight > 0) {
          // Stretch only the sign's ink. Keep its full advance for selection.
          ctx.save()
          try {
            ctx.translate(x + inset * width, y)
            ctx.scale((width * (1 - 2 * inset)) / (inkLeft + inkRight), 1)
            paintText(ctx, display, inkLeft, 0, 1)
          } finally {
            ctx.restore()
          }
        } else if (cells) {
          let pen = x
          for (const ch of display) {
            const cell = variableWidth(ch, cells) * n
            paintText(ctx, ch, pen, y, 1, fit ? cell : undefined)
            pen += cell
          }
        } else if (dots) {
          let pen = x + dots.offset
          for (const ch of display) {
            paintText(ctx, ch, pen, y, 1, dots.limit)
            pen += dots.step
          }
        } else if (!spread) paintText(ctx, display, x, y, 1, fit ? width : undefined)
        else if (nativeTracking(ctx)) {
          // A saved canvas can report zero spacing as an empty string.
          // Assigning that value back would leave the spread in effect.
          ctx.save()
          try {
            ctx.letterSpacing = spread + 'px'
            paintText(ctx, display, x, y, 1)
          } finally {
            ctx.restore()
          }
        } else {
          let pen = x
          for (const ch of display) {
            paintText(ctx, ch, pen, y, 1)
            pen += ctx.measureText(ch).width + spread
          }
        }
        // A selection em can cross a fraction rule or the next script in
        // tightly stacked display math. Use the actual vertical ink there.
        if (control && top + bottom > 0)
          record(page, text, x, y - top, width + overhang, top + bottom)
        else {
          const ascent = Math.max(above, n * 0.82)
          record(page, text, x, y - ascent, width, ascent + Math.max(below, n * 0.23))
        }
      },
    }
  }

  function mathRun(
    e: Element,
    n: number,
    authored: number,
    run: number,
    inherited: number,
    nested: boolean,
    fragment?: string,
  ): Formula {
    const text =
      fragment ??
      children(e, 't')
        .map((t) => t.textContent)
        .join('')
    const properties = children(e, 'rPr')
    const setting = (key: string) => properties.map((p) => prop(p, key)).find(Boolean)
    const style = setting('sty')
    const script = setting('scr') ?? 'roman'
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
    // DrawingML keeps its run switches when using display metrics.
    const word = !!control && !presentation
    const normal = properties.some((p) => on(p, 'nor') || (!word && on(p, 'lit')))
    const math = !!control && !normal
    const bold = style ? style === 'b' || style === 'bi' : (!word || normal) && enabled('b', false)
    const italic = style ? style === 'i' || style === 'bi' : (word && !normal) || enabled('i', true)
    if (!text || text.length > 4096 || normal) {
      const literal = (enabled('i', !!style && italic) ? 'italic ' : '') + (bold ? 'bold ' : '')
      return glyph(text, run, { color, style: literal })
    }
    const grouped =
      slidePreset ||
      (wordPreset &&
        n < size &&
        (['eqArr', 'd'].includes(e.parentElement?.parentElement?.localName ?? '') ||
          !!e.closest('*|groupChr')))
    // A nested script base uses optical ink. Its attachment supplies
    // the bearing that a standalone variable would take.
    const base =
      wordPreset &&
      n < size &&
      e.parentElement?.localName === 'e' &&
      /^s(?:Sub|Sup|Pre)/.test(e.parentElement.parentElement?.localName ?? '')
    const punctuate = wordPreset && n === size
    const target = punctuate ? wordTokens : control ? displayTokens : tokensPattern
    // Authored spaces are additive between fraction rules.
    const blank = !!control && /^ +$/.test(text)
    if (blank && !punctuate) return { ...glyph(text, run, { color }), space: true }
    // A Word function name follows its own math style. Authored
    // upright names use m:sty="p", including the built-in functions.
    const name = !wordPreset && e.parentElement?.localName === 'fName'
    // Word's second optical cut already includes the terminal bearing.
    const correctItalic =
      (punctuate || grouped) &&
      !(wordPreset && nested) &&
      !name &&
      italic &&
      !bold &&
      authored === inherited &&
      script === 'roman'
    // A uniform spread works for repeated letters. Different variables
    // can need different bearings. Leave mixed and combining runs intact.
    const joined =
      wordPreset && italic && !bold && /^[A-Za-zα-ωΑ-Ω]{2,}$/.test(text) && !/^(.)\1+$/.test(text)
    const tokens = text.split(target).filter(Boolean)
    const result = row(
      tokens.map((token, i) => {
        const before = punctuate
          ? context(e, tokens, i, -1)
          : (tokens[i - 1] ?? neighbor(e.previousElementSibling))
        const after = punctuate
          ? context(e, tokens, i, 1)
          : (tokens[i + 1] ?? neighbor(e.nextElementSibling))
        const variable = !name && (!!control || !functions.test(token))
        let display =
          token === '-'
            ? '−'
            : token === '*'
              ? '∗'
              : Array.from(token, (ch) => variant(ch, script, bold, variable && italic, word)).join(
                  '',
                )
        // Relations and additive signs center a following ellipsis.
        // Selection retains the authored character.
        const preceding = before.slice(-1)
        if (
          punctuate &&
          token === '…' &&
          preceding &&
          (relations.includes(preceding) || additive.test(preceding))
        )
          display = '⋯'
        // Optical script bearings apply when the control and run sizes agree.
        const box = glyph(token, run, {
          display,
          color,
          joined,
          math: math
            ? {
                optical: n < size && authored === inherited,
                grouped: grouped || base,
                nested,
                bold,
                blank: punctuate ? punctuationSpace(token, before, after, inherited) : undefined,
              }
            : undefined,
        })
        if (punctuate || grouped) {
          if (punctuate && ellipses.has(token[0])) {
            const horizontal = token === '…' || token === '⋯'
            const gap = horizontal ? inherited / 6 : (5 * inherited) / 18
            const left = /[a-zA-Z0-9α-ωΑ-Ω]$/.test(before) ? gap : 0
            const spaceAfter = horizontal
              ? after && !relations.includes(after[0])
              : /^[a-zA-Z0-9α-ωΑ-Ω]/.test(after) || additive.test(after[0])
            const right = spaceAfter ? gap : 0
            return combine(left + box.width + right, [[box, left, 0]])
          }
          if (punctuate && after && /^[.,:;]$/.test(token)) {
            // Keep decimal points and thousands separators inside a number.
            const decimal =
              /[.,]/.test(token) &&
              /^\d/.test(after) &&
              (/\d$/.test(before) || operators.includes(before.at(-1) ?? ' '))
            if (!decimal && (token === ';' || !after.startsWith(' ')))
              return combine(box.width + inherited / 6, [[box, 0, 0]])
          }
          // Approximate the terminal italic bearing at the control size.
          // Script attachment applies its own correction.
          if (correctItalic && /^[A-Za-zα-ωΑ-Ω]+$/u.test(token)) {
            const terminal = after
              ? operators.includes(after[0]) ||
                (punctuate && ellipses.has(after[0])) ||
                (wordPreset && after[0] === '&') ||
                '.,:;/()[]{}\ufffc'.includes(after[0])
              : !/^s(?:Sub|Sup|Pre)/.test(e.parentElement?.parentElement?.localName ?? '')
            if (terminal) return { ...box, width: box.width + run / 40 }
          }
        } else if (control && n === size && token === ':' && after) {
          const em = e.parentElement?.localName === 'oMath' ? run : inherited
          return combine(box.width + em / 6, [[box, 0, 0]])
        }
        if (token.length !== 1 || !operators.includes(token)) return box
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
        // Preserve the line-cell estimate for alternate slide math faces.
        const unit =
          presentation && !slidePreset ? sourceMetrics['Cambria Math'].leading / 20 : 1 / 18
        const gap = (relation ? 5 : 4) * unit
        const controlGap = wordPreset || (control && e.parentElement?.localName !== 'oMath')
        const space = (neighbor: string) =>
          gap * (controlGap || (control && neighbor === '\ufffc') ? inherited : run)
        // In standalone math, ordinary spaces are authored content
        // in addition to operator spacing. Respect explicit math spaces.
        let left =
          before && (!/\s$/.test(before) || (control && before.endsWith(' '))) ? space(before) : 0
        let right =
          after && (!/^\s/.test(after) || wordPreset || (control && after.startsWith(' ')))
            ? space(after)
            : 0
        if (punctuate) {
          // An operator before an emulated operator loses its following
          // space. After the box, a binary sign acts as a prefix.
          if (i === tokens.length - 1 && emulatesOperator(e.nextElementSibling)) right = 0
          if (!i && emulatesOperator(e.previousElementSibling)) {
            if (relation) left = 0
            else right = 0
          }

          // Vertical and diagonal ellipses act as relations.
          // Adjacent additive signs become unary.
          const sign = additive.test(token)
          if (/^[⋮⋰⋱]/.test(after)) {
            right = 0
            if (sign) left = 0
          }
          if (/[⋮⋰⋱]$/.test(before)) {
            left = 0
            if (sign) right = 0
          }
          if (!relation && /[⋯…]$/.test(before)) left = 0
          if (/[.,:;]$/.test(before)) left = 0
          if (/^[.,:;]/.test(after) && !/^[.,]\d/.test(after)) right = 0
        }
        return combine(left + box.width + right, [[box, left, 0]])
      }),
    )
    return blank ? { ...result, space: true } : result
  }
  return { glyph, mathRun }
}
