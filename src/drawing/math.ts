import { bundledMath, mathStack } from '../fonts/family.js'
import { documentCells, warningCells } from '../fonts/fallback.js'
import { fontIdentity } from '../fonts/metrics.js'
import { delimiter, groupArrow } from './delimiter.js'
import { children, get, yes, type NodeRef } from '../container/package.js'
import { measureBounds } from '../render/advances.js'
import type { PaintContext } from '../render/pages.js'
import {
  arrayCells,
  combine,
  displayFractionGap,
  empty,
  on,
  prop,
  row,
  ruleThickness,
  stackRows,
  type Formula,
  type Piece,
} from './math/boxes.js'
import { nativeTracking, symbols, runSize } from './math/symbols.js'
export type { Formula } from './math/boxes.js'

// Center on the math axis and extend the display operator vertically,
// preserving its horizontal metrics and stem width.
function largeOperator(symbol: Formula, axis: number, minHeight: number): Formula {
  const h = symbol.above + symbol.below
  if (!h) return symbol
  const height = Math.max(h, minHeight)
  return {
    width: symbol.width,
    above: height / 2 - axis,
    below: height / 2 + axis,
    draw(page, x, y) {
      const c = page.canvas
      c.save()
      try {
        c.translate(x, y + axis)
        c.scale(1, height / h)
        symbol.draw(page, 0, (symbol.above - symbol.below) / 2)
      } finally {
        c.restore()
      }
    },
  }
}

// STIX Two Math, normalized by unitsPerEm. Canvas cannot expose MATH
// tables, so use the fallback face's vertical advances for the drawn surd.
const radicalAdvances = [1.188, 1.855, 2.371, 2.892]
// Word display math has two short surds, followed by large variants
// spaced one extender apart. Approximate their heights in control ems.
const displaySurds = [0.9625, 1.242, 2.23, 3.334, 4.46]

function ruleWeight(em: number, wordDisplay: boolean) {
  return em * (wordDisplay ? ruleThickness : 0.068)
}

function radical(
  body: Formula,
  degree: Formula,
  bar: (width: number, n: number) => Formula,
  em: number,
  display: boolean,
  ink: string,
  wordDisplay: boolean,
) {
  // Use the MATH vertical gap for the argument style. Even a small
  // variable reserves a minimum ascent beneath the overbar in Word.
  const gap = em * (wordDisplay ? (display ? 0.1685 : 0.081) : display ? 0.17 : 0.085)
  const ascent = Math.max(body.above, em * (wordDisplay ? 0.61 : 0.5))
  const thickness = ruleWeight(em, wordDisplay)
  let above = ascent + gap + thickness
  const target = above + body.below
  // The variant includes the rule. Center its stem around the operand
  // while preserving the minimum gap. Extra ascender belongs outside.
  const variants = wordDisplay ? displaySurds : radicalAdvances
  const advance = variants.find((h) => h * em >= target)
  const height = advance ? advance * em : target
  if (wordDisplay) above = Math.max(above, (height + ascent - body.below) / 2 + thickness)
  const below = height - above
  // The small display variant occupies about two thirds of a control
  // em. Larger variants need the full width of the extensible radical.
  const small = wordDisplay && advance === displaySurds[0]
  // Only the compact overbar ends flush with the operand.
  const rule = bar(body.width + (small ? thickness / 2 : em * 0.1), em)
  const top = above - rule.above
  const root = delimiter('√', { ...body, above, below }, small ? (em * 5) / 6 : em, ink)
  const before = degree.width ? em * 0.065 : 0
  const start = Math.max(0, before + degree.width - em * 0.335)
  const x = start + root.width
  const box = combine(x + rule.width - rule.above, [
    [degree, before, below - height * (wordDisplay ? 0.65 : 0.55) - degree.below],
    [root, start, 0],
    [body, x, 0],
    [rule, x - rule.above, -top],
  ])
  return { ...box, above: Math.max(box.above, above + (wordDisplay ? thickness : em * 0.078)) }
}

interface MathOptions {
  fontScale?: number
  controlSize?: number
  mode?: 'inline' | 'display' | 'slideDisplay'
  mathProperties?: NodeRef
  fonts?: ReadonlyMap<string, string>
}

export function formula(
  c: CanvasRenderingContext2D,
  node: Element,
  size: number,
  ink: string,
  {
    fontScale = 1,
    controlSize,
    mode = node.localName === 'oMathPara' ? 'display' : 'inline',
    mathProperties,
    fonts,
  }: MathOptions = {},
): Formula {
  const display = mode !== 'inline'
  const slideDisplay = mode === 'slideDisplay'
  for (const props of node.getElementsByTagNameNS('*', 'rPr')) {
    if (props.parentElement?.localName === 'ctrlPr') continue
    const authored = runSize(props)
    if (authored) {
      size = authored * fontScale
      break
    }
  }
  const requested = prop(mathProperties, 'mathFont')?.trim() || 'Cambria Math'
  const family = mathStack(fonts, requested)
  const identity = fontIdentity(requested, fonts)
  const preset = identity.family === 'Cambria Math' && !identity.alias
  let budget = 12000
  c.save()
  if (nativeTracking(c)) c.letterSpacing = '0px'
  c.textBaseline = 'alphabetic'
  c.textAlign = 'left'
  const wordDisplay = mode === 'display' && (controlSize !== undefined || !!mathProperties)
  const control = wordDisplay ? (controlSize ?? size) : size
  let objectSize = 0,
    textSize = 0
  function authoredSize(parent: NodeRef) {
    const value = children(parent, 'rPr').map(runSize).find(Boolean)
    return value && value * fontScale
  }
  // Script and script-script sizes are truncated independently in half-points.
  const scriptSize = (ratio: number) => Math.max(1, Math.floor(size * 1.5 * ratio)) / 1.5
  const fallback = !!(wordDisplay && preset && fonts && documentCells(fonts).missingLatin(identity))
  const { glyph, mathRun } = symbols(
    c,
    family,
    ink,
    size,
    fontScale,
    slideDisplay,
    wordDisplay ? control : undefined,
    fallback,
  )
  // Use the nominal display axis for a missing default face. Small
  // changes to the fraction gaps can accumulate across many rows.
  let axisHeight = 0.258
  let displayScale = 1.35,
    integralScale = 1.35
  if (wordDisplay) {
    // Keep the same probe size as the glyphs. Chromium uses coarser
    // ink bounds for larger fonts, affecting the measured math axis.
    c.font = '256px ' + family
    // The display sum is about 4/3 control ems wide. Normalize the
    // face's much smaller inline glyph, retaining relative sign widths.
    const sum = measureBounds(c, '∑', 1 / 256).advance
    if (sum > 0) displayScale = Math.min(2, 4 / 3 / sum)
    if (fallback) {
      // Scale single and multi-stem integrals as a family. A single
      // display integral advances roughly four fifths of a control em.
      const integral = measureBounds(c, '∫', 1 / 256).advance
      if (integral > 0) integralScale = Math.min(2, 0.8 / integral)
      axisHeight = 0.287
    } else {
      const equal = measureBounds(c, '=', 1 / 256)
      const middle = ((equal.inkAscent ?? 0) - (equal.inkDescent ?? 0)) / 2
      if (middle > 0 && middle < 0.5) axisHeight = middle
    }
  }
  // Relative OpenType MATH defaults for the fallback face. Keep rules
  // and script offsets in em units through the canvas transformation.
  function bar(width: number, n: number): Formula {
    const weight = ruleWeight(n, wordDisplay)
    return {
      width,
      above: weight / 2,
      below: weight / 2,
      draw(page, x, y) {
        page.canvas.fillStyle = ink
        page.canvas.fillRect(x, y - weight / 2, width, weight)
      },
    }
  }
  function parse(
    e: NodeRef,
    n: number,
    depth: number,
    inherited = control,
    fragment?: string,
  ): Formula {
    if (!e) return empty
    if (--budget < 0 || depth > 48) throw Error('Office Math too complex')
    const tag = e.localName
    const props = get(e, tag + 'Pr')
    // Word uses the outer object's control em throughout its arguments.
    // The runs within them retain their own authored character sizes.
    const outer = wordDisplay && e.parentElement?.localName === 'oMath'
    const explicit = props && (!wordDisplay || outer) && authoredSize(get(props, 'ctrlPr'))
    if (outer) {
      if (explicit) inherited = explicit
      if (tag === 'r') textSize = Math.max(textSize, authoredSize(e) ?? size)
      else objectSize = Math.max(objectSize, inherited)
    }
    const em = ((explicit || inherited) * n) / size
    const small = wordDisplay
      ? Math.min(n, scriptSize(n === size ? 0.73 : 0.6))
      : Math.min(n, Math.max(size * 0.55, n * 0.7))
    const child = (key: string, scale = n) => parse(get(e, key), scale, depth + 1, inherited)
    const items = (key: string) =>
      children(e, key).map((item) => parse(item, n, depth + 1, inherited))
    const axis = -em * axisHeight
    function limits(
      body: Formula,
      upper: Formula,
      lower: Formula,
      operator = false,
      correction = 0,
    ) {
      // OpenType MATH applies half the italic correction to each
      // centered limit, in opposite directions. Include both overhangs.
      const half = correction / 2
      const center = Math.max(body.width / 2, upper.width / 2 - half, lower.width / 2 + half)
      const width =
        center + Math.max(body.width / 2, upper.width / 2 + half, lower.width / 2 - half)
      const parts: Piece[] = [[body, center - body.width / 2, 0]]
      // MATH limit rise and drop are measured from the operator's
      // respective edges. Both limits also need a minimum ink gap.
      const rise = operator
        ? body.above + Math.max(em * 0.244, upper.below + em * 0.065)
        : body.above + upper.below + em * 0.08
      const drop = operator
        ? body.below + Math.max(em * 0.6055, lower.above + em * 0.065)
        : body.below + lower.above + em * 0.08
      if (upper.width) parts.push([upper, center + half - upper.width / 2, -rise])
      if (lower.width) parts.push([lower, center - half - lower.width / 2, drop])
      return combine(width, parts)
    }
    function scripts(base: Formula, above: Formula, below: Formula, before = false) {
      const cramped = wordDisplay && !!e?.closest('*|rad,*|den,*|sub')
      // Single glyphs at the control size use the normal script shifts.
      // Other bases also enforce the MATH baseline drops from their ink.
      function atControlSize(key: string) {
        const arg = get(e, key)
        const run = arg?.childElementCount === 1 && get(arg, 'r')
        if (!run || (authoredSize(run) ?? size) !== inherited) return ''
        return get(run, 't')?.textContent ?? ''
      }
      const simple = wordDisplay && tag !== 'nary' && /^.$/u.test(atControlSize('e'))
      // Canvas cannot request OpenType ssty. A first-level script at
      // the control size uses shorter ascenders and descenders. Keep
      // the drawn glyph and its selection bounds at the authored size.
      if (simple && n === size) {
        const optical = (part: Formula, key: string) => {
          if (!part.width || !/^[\p{L}\p{N}]$/u.test(atControlSize(key))) return part
          return {
            ...part,
            above: part.above > small * 0.6 ? part.above * 0.938 : part.above,
            below: part.below * 0.9,
          }
        }
        above = optical(above, 'sup')
        below = optical(below, 'sub')
      }
      // Attach the optical scripts to the sloping edge of the base.
      const shift =
        simple && !before && n === size && /^[A-Za-zα-ωΑ-Ω]$/.test(atControlSize('e')) ? em / 24 : 0
      const upper = above.width ? shift : 0
      const lower = below.width && base.below > em / 8 ? -shift : 0
      const extra = Math.max(above.width + upper, below.width + lower)
      const x = (script: Formula) => (before ? extra - script.width : base.width)
      const parts: Piece[] = [[base, before ? extra : 0, 0]]
      const rise = Math.max(
        wordDisplay ? (cramped ? 0.3 : 0.366) * em : 0.36 * n,
        simple ? 0 : base.above - (wordDisplay ? em * 0.225 : n * 0.38),
        above.below + 0.2 * em,
      )
      const drop = Math.max(
        wordDisplay ? 0.204 * em : 0.21 * n,
        simple ? 0 : base.below + (wordDisplay ? em * 0.15625 : n * 0.04),
        wordDisplay ? below.above - em * 0.37 : 0,
      )
      const clearance =
        above.width && below.width
          ? Math.max(0, above.below + below.above + 0.16 * n - rise - drop) / 2
          : 0
      if (above.width) parts.push([above, x(above) + upper, -rise - clearance])
      if (below.width) parts.push([below, x(below) + lower, drop + clearance])
      // Side limits share the operator's following space.
      const trailing = wordDisplay && tag !== 'nary' && extra ? em * (simple ? 0.06 : 0.04) : 0
      return combine(base.width + extra + trailing, parts)
    }
    function stretch(text: string, body: Formula) {
      if (!text) return empty
      if (
        body.above + body.below > 1.05 * em &&
        '{}[]()√⟨⟩〈〉|‖'.includes(text) &&
        text.length === 1
      )
        return delimiter(
          text,
          body,
          em,
          ink,
          wordDisplay ? axis : undefined,
          prop(props, 'shp') === 'match',
        )
      return glyph(text, em)
    }
    switch (tag) {
      case 't':
        return glyph(e.textContent ?? '', n)
      case 'r':
        return mathRun(e, n, fragment, inherited)
      case 'f': {
        const type = prop(props, 'type')
        const nested = !!e.parentElement?.closest('*|num,*|den')
        const large = display && n === size && !nested
        // Word reduces nested fractions only with smallFrac enabled
        // (MS-OI29500 §2.1.1700). The rule and gaps use the control em.
        const fractionSize = wordDisplay
          ? nested && on(mathProperties, 'smallFrac')
            ? small
            : n
          : large
            ? n
            : n * 0.85
        const a = child('num', fractionSize),
          b = child('den', fractionSize)
        if (type === 'lin' || type === 'skw') return row([a, glyph('⁄', n), b], 0.08 * n)
        const width = Math.max(a.width, b.width) + (wordDisplay ? 0 : 0.32 * em)
        if (!width) return empty
        const rule = bar(width, em)
        // OpenType MATH measures the numerator and denominator gaps
        // from the edge of the rule. The baseline shifts are minima.
        const shift = em * (large ? 0.64 : 0.585)
        const up = wordDisplay ? em * (large ? 0.757 : type === 'noBar' ? 0.459 : 0.586) : shift
        const down = wordDisplay ? em * (large ? 0.669 : type === 'noBar' ? 0.376 : 0.503) : shift
        if (type === 'noBar' && wordDisplay) {
          // A stack without a rule shares the minimum gap equally.
          const clearance =
            Math.max(0, a.below + b.above + em * (large ? 0.322 : 0.195) - up - down) / 2
          return combine(width, [
            [a, (width - a.width) / 2, -up - clearance],
            [b, (width - b.width) / 2, down + clearance],
          ])
        }
        const gap = large
          ? rule.above + em * (wordDisplay ? displayFractionGap : 0.15)
          : 3 * rule.above
        const parts: Piece[] = [
          [a, (width - a.width) / 2, Math.min(-up, axis - gap - a.below)],
          [b, (width - b.width) / 2, Math.max(down, axis + gap + b.above)],
        ]
        if (type === 'noBar') return combine(width, parts)
        const withRule = (line: Formula, x: number) => combine(width, [...parts, [line, x, axis]])
        // Word separates adjacent fractions in the row. Elsewhere inset
        // facing ends of the rules without changing the overall advance.
        if (wordDisplay) return { ...withRule(rule, 0), fraction: em }
        return {
          ...withRule(rule, 0),
          trimRule(left, right) {
            const bearing = Math.min(width / 4, em / 12)
            const inset = left ? bearing : 0
            return withRule(bar(width - inset - (right ? bearing : 0), em), inset)
          },
        }
      }
      case 'sSup':
      case 'sSub':
      case 'sSubSup':
      case 'sPre':
        return scripts(child('e'), child('sup', small), child('sub', small), tag === 'sPre')
      case 'rad': {
        const body = child('e')
        const deg = on(props, 'degHide')
          ? empty
          : child('deg', wordDisplay ? scriptSize(0.6) : small * 0.8)
        const large = display && !(wordDisplay && e.closest('*|num,*|den'))
        return radical(body, deg, bar, em, large, ink, wordDisplay)
      }
      case 'nary': {
        const ch = prop(props, 'chr') ?? '∫'
        const large = display && yes(prop(props, 'grow') ?? '1')
        const integral = /[∫-∳]/u.test(ch)
        const wide = large && wordDisplay && !integral
        const operator = glyph(ch, em * (wide ? displayScale : large ? integralScale : 1))
        const height = wordDisplay ? (integral ? 2.15 : 1.909) : 1.8
        const sign = largeOperator(operator, axis, em * (large ? height : 1))
        const hideTop = on(props, 'supHide'),
          hideBottom = on(props, 'subHide')
        const top = hideTop ? empty : child('sup', small)
        const bottom = hideBottom ? empty : child('sub', small)
        const fallback =
          prop(mathProperties, integral ? 'intLim' : 'naryLim') ??
          (!display || integral ? 'subSup' : 'undOvr')
        const location = get(props, 'limLoc') ? (prop(props, 'limLoc') ?? 'undOvr') : fallback
        // MS-OI29500 §§2.1.1707, 2.1.1709. Nonempty hidden limits
        // rejoin the base argument in Word, at the normal run size.
        const base =
          wordDisplay && (hideTop || hideBottom)
            ? row([hideBottom ? child('sub') : empty, hideTop ? child('sup') : empty, child('e')])
            : child('e')
        let gap = wordDisplay ? em / 6 : n * 0.14
        // Integral variants share the slant of one stem, including
        // double and triple signs. Approximate the offset in control ems.
        const correction = integral && large && wordDisplay ? Math.min(sign.width, (em * 3) / 8) : 0
        let symbol: Formula
        if (location === 'undOvr')
          symbol = limits(sign, top, bottom, large && wordDisplay, correction)
        else if (integral && large && wordDisplay) {
          // The slanted integral has separate attachment points at the
          // top and bottom. Keep both scripts clear of the next operand.
          const upperX = sign.width,
            lowerX = sign.width - correction
          const rise = Math.max(em * 1.13, top.below - axis)
          const drop = Math.max(em * 0.95, bottom.above + axis + em * 0.1)
          const parts: Piece[] = [[sign, 0, 0]]
          if (top.width) parts.push([top, upperX, -rise])
          if (bottom.width) parts.push([bottom, lowerX, drop])
          // The operand can occupy the space above a long lower limit.
          // Keep the usual thin space if their ink overlaps vertically.
          const right = upperX + top.width
          symbol = combine(Math.max(right, lowerX + bottom.width), parts)
          if (bottom.above + base.below <= drop) gap = Math.max(0, gap - (symbol.width - right))
        } else {
          symbol = scripts(sign, top, bottom)
          if (
            wordDisplay &&
            large &&
            bottom.width > top.width &&
            sign.below + em * 0.15625 >= base.below + bottom.above
          )
            gap = Math.max(0, gap - (bottom.width - top.width))
        }
        return row([symbol, base], gap)
      }
      case 'limLow':
        return limits(child('e'), empty, child('lim', small))
      case 'limUpp':
        return limits(child('e'), child('lim', small), empty)
      case 'func':
        return row([child('fName'), child('e')], n * 0.12)
      case 'd': {
        const boxes = items('e')
        const bounds = yes(prop(props, 'grow') ?? '1') ? row(boxes) : empty
        const sep = stretch(prop(props, 'sepChr') ?? '|', bounds)
        const body = row(
          boxes.flatMap((b, i) => (i ? [sep, b] : [b])),
          em * 0.06,
        )
        const open = stretch(prop(props, 'begChr') ?? '(', bounds)
        const close = stretch(prop(props, 'endChr') ?? ')', bounds)
        const group = row([open, body, close], 0.06 * em)
        return open.width && close.width ? { ...group, fence: n } : group
      }
      case 'bar':
      case 'acc':
      case 'groupChr': {
        const body = child('e')
        const ch = prop(props, 'chr') ?? (tag === 'groupChr' ? '⏟' : '̂')
        const mark =
          tag === 'groupChr' && /^[←→↔]$/.test(ch)
            ? groupArrow(ch, body.width, n, ink)
            : tag === 'bar' || ch === '̅' || ch === '¯' || ch === '‾'
              ? bar(body.width, n)
              : glyph(
                  ({ '̂': 'ˆ', '̃': '˜', '̇': '˙', '̈': '¨', '⃗': '→' } as Record<string, string>)[
                    ch
                  ] ?? ch,
                  n * 0.7,
                )
        const bottom = tag !== 'acc' && prop(props, 'pos') !== 'top'
        const alignBottom = !!get(props, 'vertJc') && (prop(props, 'vertJc') ?? 'bot') === 'bot'
        if (tag === 'groupChr' && bottom === alignBottom) {
          return bottom ? limits(mark, body, empty) : limits(mark, empty, body)
        }
        return bottom ? limits(body, empty, mark) : limits(body, mark, empty)
      }
      case 'm':
      case 'eqArr': {
        if ((budget -= e.childElementCount) < 0) throw Error('Office Math too complex')
        const matrix =
          tag === 'm'
            ? children(e, 'mr').map((r) =>
                children(r, 'e').map((v) => parse(v, n, depth + 1, inherited)),
              )
            : children(e, 'e').map((arg) =>
                arrayCells(arg, (v, t) => parse(v, n, depth + 2, inherited, t)),
              )
        return stackRows(matrix, tag === 'm', props, em, axis, wordDisplay)
      }
      default:
        return row(
          children(e)
            .filter((a) => !a.localName.endsWith('Pr'))
            .map((v) => parse(v, n, depth + 1, inherited)),
        )
    }
  }
  try {
    const box = parse(node, size, 0)
    // A math-only paragraph can bypass all text-run diagnostics.
    const warnings = warningCells(fonts)
    if (box.width && warnings) {
      const bundled =
        fonts && !identity.alias && /^STIX Two Math$/i.test(requested) && bundledMath.has(fonts)
      if (preset) warnings.preset(identity)
      else if (!bundled && !identity.embedded) {
        warnings.painted(
          { identity, face: size + 'px ' + family, size, spacing: 0, widthScale: 1 },
          false,
        )
      }
    }
    if (!wordDisplay && !slideDisplay) return box
    // Add MathLeading once at the top of a display equation.
    const above = box.above + (wordDisplay ? (objectSize || control) * 0.1465 : control * 0.15)
    if (wordDisplay)
      return { ...box, above, displaySize: Math.max(objectSize, textSize) || control }
    return { ...box, above }
  } finally {
    c.restore()
  }
}

export function drawFormula(
  page: PaintContext,
  box: Formula,
  x: number,
  baseline: number,
  width: number,
) {
  const c = page.canvas
  c.save()
  try {
    if (nativeTracking(c)) c.letterSpacing = '0px'
    c.textAlign = 'left'
    c.textBaseline = 'alphabetic'
    c.translate(x, baseline)
    if (box.width > width) c.scale(width / box.width, width / box.width)
    box.draw(page, 0, 0)
  } finally {
    c.restore()
  }
}

// Prefer an authored fallback when the expression requires an unsupported
// structure. Unknown formatting alone should not replace searchable math.
export function supportedMath(choice: NodeRef) {
  if (!choice) return false
  const expressions = choice.getElementsByTagNameNS('*', 'oMath')
  if (!expressions.length) return false
  for (const expr of expressions) {
    for (const tag of ['phant', 'borderBox', 'box'])
      if (expr.getElementsByTagNameNS('*', tag).length) return false
  }
  return true
}
