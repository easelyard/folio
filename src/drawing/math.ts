import { mathStack } from '../fonts/family.js'
import { delimiter, groupArrow } from './delimiter.js'
import { children, get, yes, type NodeRef } from '../container/package.js'
import { measureBounds } from '../render/advances.js'
import type { PaintContext } from '../render/pages.js'
import {
  arrayCells,
  combine,
  empty,
  on,
  prop,
  row,
  stackRows,
  type Formula,
  type Piece,
} from './math/boxes.js'
import { symbols, runSize } from './math/symbols.js'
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
const displaySurds = [0.945, 1.245, 2.225, 3.33, 4.44]

function radical(
  body: Formula,
  degree: Formula,
  rule: Formula,
  em: number,
  display: boolean,
  ink: string,
  wordDisplay: boolean,
) {
  // In a fraction the MATH radical gap shrinks by about 0.09 em.
  // Account for this before selecting the surd's height variant.
  const gap = em * (wordDisplay ? (display ? 0.12 : 0.03) : display ? 0.17 : 0.085)
  let above = Math.max(body.above, em * (wordDisplay ? 0.56 : 0.5)) + gap + 2 * rule.above
  const target = above + body.below
  // Keep the base on its original baseline. Word shares the spare
  // variant height above and below the radicand. Beyond the last
  // variant use a continuous assembly (MathML Core §3.3.3).
  // Allow half a rule for the join on the short signs. Larger signs
  // include that join in their advance and sit lower around the base.
  const advance = wordDisplay
    ? displaySurds.find((h) => h * em >= target + (h < 2 ? rule.above : 0))
    : radicalAdvances.find((h) => h * em >= target)
  const height = advance ? advance * em : target
  if (wordDisplay)
    above += (height - target) / 2 - (height > 2 * em ? Math.min(rule.above, gap) : 0)
  const top = above - rule.above
  const below = height - above
  const root = delimiter('√', { ...body, above, below }, em, ink)
  const before = degree.width ? em * 0.065 : 0
  const start = Math.max(0, before + degree.width - em * 0.335)
  const x = start + root.width
  const box = combine(x + rule.width - rule.above, [
    [degree, before, below - height * (wordDisplay ? 0.65 : 0.55) - degree.below],
    [root, start, 0],
    [body, x, 0],
    [rule, x - rule.above, -top],
  ])
  return { ...box, above: Math.max(box.above, above + em * (wordDisplay ? 0.08 : 0.078)) }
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
  const family = mathStack(fonts, prop(mathProperties, 'mathFont'))
  let budget = 12000
  c.save()
  c.letterSpacing = '0px'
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
  const { glyph, mathRun } = symbols(
    c,
    family,
    ink,
    size,
    fontScale,
    slideDisplay,
    wordDisplay ? control : undefined,
  )
  // Center rules and symmetric signs on the resolved face's math axis.
  let axisHeight = 0.258
  let displayScale = 1.35
  if (wordDisplay) {
    c.font = '1024px ' + family
    // The display sum is about 4/3 control ems wide. Normalize the
    // face's much smaller inline glyph, retaining relative sign widths.
    const sum = measureBounds(c, '∑', 1 / 1024).advance
    if (sum > 0) displayScale = Math.min(2, 4 / 3 / sum)
    const equal = measureBounds(c, '=', 1 / 1024)
    const middle = ((equal.inkAscent ?? 0) - (equal.inkDescent ?? 0)) / 2
    if (middle > 0 && middle < 0.5) axisHeight = middle
  }
  // Relative OpenType MATH defaults for the fallback face. Keep rules
  // and script offsets in em units through the canvas transformation.
  function bar(width: number, n: number): Formula {
    const weight = n * 0.068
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
    function limits(body: Formula, upper: Formula, lower: Formula, operator = false) {
      const width = Math.max(body.width, upper.width, lower.width)
      const parts: Piece[] = [[body, (width - body.width) / 2, 0]]
      const rise = operator
        ? Math.max(em * 1.49, body.above + upper.below + em * 0.12)
        : body.above + upper.below + em * 0.08
      const drop = operator
        ? Math.max(em * 1.29, body.below + lower.above + em * 0.06)
        : body.below + lower.above + em * 0.08
      if (upper.width) parts.push([upper, (width - upper.width) / 2, -rise])
      if (lower.width) parts.push([lower, (width - lower.width) / 2, drop])
      return combine(width, parts)
    }
    function scripts(base: Formula, above: Formula, below: Formula, before = false) {
      const extra = Math.max(above.width, below.width)
      const x = (script: Formula) => (before ? extra - script.width : base.width)
      const parts: Piece[] = [[base, before ? extra : 0, 0]]
      const cramped = wordDisplay && !!e?.closest('*|rad,*|den,*|sub')
      // Single glyphs at the control size use the normal script shifts.
      // Other bases also enforce the MATH baseline drops from their ink.
      const arg = wordDisplay && tag !== 'nary' && get(e, 'e')
      const run = arg && arg.childElementCount === 1 && get(arg, 'r')
      const simple =
        run &&
        /^.$/u.test(get(run, 't')?.textContent ?? '') &&
        (authoredSize(run) ?? size) === inherited
      const rise = Math.max(
        wordDisplay ? (cramped ? 0.3125 : 0.37) * em : 0.36 * n,
        simple ? 0 : base.above - (wordDisplay ? em * 0.225 : n * 0.38),
        above.below + 0.2 * em,
      )
      const drop = Math.max(
        wordDisplay ? 0.205 * em : 0.21 * n,
        simple ? 0 : base.below + (wordDisplay ? em * 0.15625 : n * 0.04),
        wordDisplay ? below.above - em * 0.37 : 0,
      )
      const clearance =
        above.width && below.width
          ? Math.max(0, above.below + below.above + 0.16 * n - rise - drop) / 2
          : 0
      if (above.width) parts.push([above, x(above), -rise - clearance])
      if (below.width) parts.push([below, x(below), drop + clearance])
      return combine(base.width + extra + (wordDisplay && extra ? em * 0.06 : 0), parts)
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
        return mathRun(e, n, fragment)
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
        // STIX Two Math has equal numerator and denominator minimum
        // gaps, measured from the edge of the rule rather than its axis.
        const gap = rule.above + em * (large ? 0.15 : 0.068)
        const shift = em * (large ? 0.64 : 0.585)
        const up = wordDisplay ? em * (large ? 0.76 : 0.53) : shift
        const down = wordDisplay ? em * (large ? 0.68 : 0.56) : shift
        if (type === 'noBar' && wordDisplay) {
          // A stack without a rule shares the minimum gap equally.
          const clearance = Math.max(0, a.below + b.above + em / 3 - up - down) / 2
          return combine(width, [
            [a, (width - a.width) / 2, -up - clearance],
            [b, (width - b.width) / 2, down + clearance],
          ])
        }
        const parts: Piece[] = [
          [a, (width - a.width) / 2, Math.min(-up, axis - gap - a.below)],
          [b, (width - b.width) / 2, Math.max(down, axis + gap + b.above)],
        ]
        if (type === 'noBar') return combine(width, parts)
        // Take half a thin space from each facing end of the rule.
        // The numerator, denominator and overall advance stay fixed.
        const withRule = (line: Formula, x: number) => combine(width, [...parts, [line, x, axis]])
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
        const rule = bar(body.width + em * 0.1, em)
        const large = display && !(wordDisplay && e.closest('*|num,*|den'))
        return radical(body, deg, rule, em, large, ink, wordDisplay)
      }
      case 'nary': {
        const ch = prop(props, 'chr') ?? '∫'
        const large = display && yes(prop(props, 'grow') ?? '1')
        const integral = /[∫-∳]/u.test(ch)
        const wide = large && wordDisplay && !integral
        const operator = glyph(ch, em * (wide ? displayScale : large ? 1.35 : 1))
        const height = wordDisplay ? (integral ? 2.15 : 1.9) : 1.8
        const sign = largeOperator(operator, axis, em * (large ? height : 1))
        const hideTop = on(props, 'supHide'),
          hideBottom = on(props, 'subHide')
        const top = hideTop ? empty : child('sup', small)
        const bottom = hideBottom ? empty : child('sub', small)
        const fallback =
          prop(mathProperties, integral ? 'intLim' : 'naryLim') ??
          (!display || integral ? 'subSup' : 'undOvr')
        const location = get(props, 'limLoc') ? (prop(props, 'limLoc') ?? 'undOvr') : fallback
        let symbol: Formula
        if (location === 'undOvr') symbol = limits(sign, top, bottom, large && wordDisplay)
        else if (integral && large && wordDisplay) {
          // The slanted integral has separate attachment points at the
          // top and bottom. Keep both scripts clear of the next operand.
          const upperX = sign.width,
            lowerX = sign.width * 0.55
          const rise = Math.max(em * 1.13, top.below - axis)
          const drop = Math.max(em * 0.95, bottom.above + axis + em * 0.1)
          const parts: Piece[] = [[sign, 0, 0]]
          if (top.width) parts.push([top, upperX, -rise])
          if (bottom.width) parts.push([bottom, lowerX, drop])
          symbol = combine(Math.max(upperX + top.width, lowerX + bottom.width), parts)
        } else symbol = scripts(sign, top, bottom)
        // MS-OI29500 §§2.1.1707, 2.1.1709. Nonempty hidden limits
        // rejoin the base argument in Word, at the normal run size.
        const base =
          wordDisplay && (hideTop || hideBottom)
            ? row([hideBottom ? child('sub') : empty, hideTop ? child('sup') : empty, child('e')])
            : child('e')
        return row([symbol, base], wordDisplay ? em / 6 : n * 0.14)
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
    c.letterSpacing = '0px'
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
