import { mathStack } from '../fonts/family.js'
import { delimiter, groupArrow } from './delimiter.js'
import { children, get, yes, type NodeRef } from '../container/package.js'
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

function radical(
  body: Formula,
  degree: Formula,
  rule: Formula,
  em: number,
  display: boolean,
  ink: string,
) {
  const gap = em * (display ? 0.17 : 0.085)
  const top = Math.max(body.above, em * 0.5) + gap + rule.above
  const above = top + rule.above
  const target = above + body.below
  // Keep the base on its original baseline and the rule at the ink gap.
  // Excess variant height extends below it. Beyond the last variant the
  // continuous assembly can cover the full target (MathML Core §3.3.3).
  const advance = radicalAdvances.find((h) => h * em >= target)
  const height = advance ? advance * em : target
  const below = height - above
  const root = delimiter('√', { ...body, above, below }, em, ink)
  const before = degree.width ? em * 0.065 : 0
  const start = Math.max(0, before + degree.width - em * 0.335)
  const x = start + root.width
  const box = combine(x + rule.width - rule.above, [
    [degree, before, below - height * 0.55 - degree.below],
    [root, start, 0],
    [body, x, 0],
    [rule, x - rule.above, -top],
  ])
  return { ...box, above: Math.max(box.above, above + em * 0.078) }
}

interface MathOptions {
  fontScale?: number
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
    mode = node.localName === 'oMathPara' ? 'display' : 'inline',
    mathProperties,
    fonts,
  }: MathOptions = {},
): Formula {
  const display = mode !== 'inline'
  const slideDisplay = mode === 'slideDisplay'
  for (const props of node.getElementsByTagNameNS('*', 'rPr')) {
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
  const { glyph, mathRun } = symbols(c, family, ink, size, fontScale, slideDisplay)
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
  function parse(e: NodeRef, n: number, depth: number, fragment?: string): Formula {
    if (!e) return empty
    if (--budget < 0 || depth > 48) throw Error('Office Math too complex')
    const tag = e.localName
    const props = get(e, tag + 'Pr')
    const small = Math.min(n, Math.max(size * 0.55, n * 0.7))
    const child = (key: string, scale = n) => parse(get(e, key), scale, depth + 1)
    const items = (key: string) => children(e, key).map((item) => parse(item, n, depth + 1))
    const axis = -n * 0.258
    function limits(body: Formula, upper: Formula, lower: Formula) {
      const width = Math.max(body.width, upper.width, lower.width)
      const parts: Piece[] = [[body, (width - body.width) / 2, 0]]
      if (upper.width)
        parts.push([upper, (width - upper.width) / 2, -body.above - upper.below - n * 0.08])
      if (lower.width)
        parts.push([lower, (width - lower.width) / 2, body.below + lower.above + n * 0.08])
      return combine(width, parts)
    }
    function scripts(base: Formula, above: Formula, below: Formula, before = false) {
      const extra = Math.max(above.width, below.width)
      const x = (script: Formula) => (before ? extra - script.width : base.width)
      const parts: Piece[] = [[base, before ? extra : 0, 0]]
      const rise = Math.max(0.36 * n, base.above - n * 0.38, above.below + 0.2 * n)
      const drop = Math.max(0.21 * n, base.below + 0.04 * n)
      const clearance =
        above.width && below.width
          ? Math.max(0, above.below + below.above + 0.16 * n - rise - drop) / 2
          : 0
      if (above.width) parts.push([above, x(above), -rise - clearance])
      if (below.width) parts.push([below, x(below), drop + clearance])
      return combine(base.width + extra, parts)
    }
    function stretch(text: string, body: Formula) {
      if (!text) return empty
      if (
        body.above + body.below > 1.05 * n &&
        '{}[]()√⟨⟩〈〉|‖'.includes(text) &&
        text.length === 1
      )
        return delimiter(text, body, n, ink)
      return glyph(text, n)
    }
    switch (tag) {
      case 't':
        return glyph(e.textContent ?? '', n)
      case 'r':
        return mathRun(e, n, fragment)
      case 'f': {
        const type = prop(props, 'type')
        const large =
          display &&
          n === size &&
          !e.parentElement?.closest('*|num,*|den') &&
          !on(mathProperties, 'smallFrac')
        const fractionSize = large ? n : n * 0.85
        const a = child('num', fractionSize),
          b = child('den', fractionSize)
        if (type === 'lin' || type === 'skw') return row([a, glyph('⁄', n), b], 0.08 * n)
        const width = Math.max(a.width, b.width) + 0.32 * n
        const rule = bar(width, n)
        // STIX Two Math has equal numerator and denominator minimum
        // gaps, measured from the edge of the rule rather than its axis.
        const gap = rule.above + n * (large ? 0.15 : 0.068)
        const shift = n * (large ? 0.64 : 0.585)
        const parts: Piece[] = [
          [a, (width - a.width) / 2, Math.min(-shift, axis - gap - a.below)],
          [b, (width - b.width) / 2, Math.max(shift, axis + gap + b.above)],
        ]
        if (type === 'noBar') return combine(width, parts)
        // Take half a thin space from each facing end of the rule.
        // The numerator, denominator and overall advance stay fixed.
        const withRule = (line: Formula, x: number) => combine(width, [...parts, [line, x, axis]])
        return {
          ...withRule(rule, 0),
          trimRule(left, right) {
            const inset = left ? n / 12 : 0
            return withRule(bar(width - inset - (right ? n / 12 : 0), n), inset)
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
        const deg = on(props, 'degHide') ? empty : child('deg', small * 0.8)
        const rule = bar(body.width + n * 0.1, n)
        return radical(body, deg, rule, n, display, ink)
      }
      case 'nary': {
        const ch = prop(props, 'chr') ?? '∫'
        const large = display && yes(prop(props, 'grow') ?? '1')
        const operator = glyph(ch, n * (large ? 1.35 : 1))
        const sign = largeOperator(operator, axis, n * (large ? 1.8 : 1))
        const top = on(props, 'supHide') ? empty : child('sup', small)
        const bottom = on(props, 'subHide') ? empty : child('sub', small)
        const integral = /[∫-∳]/u.test(ch)
        const fallback =
          prop(mathProperties, integral ? 'intLim' : 'naryLim') ??
          (!display || integral ? 'subSup' : 'undOvr')
        const location = get(props, 'limLoc') ? (prop(props, 'limLoc') ?? 'undOvr') : fallback
        const symbol =
          location === 'subSup' ? scripts(sign, top, bottom) : limits(sign, top, bottom)
        return row([symbol, child('e')], n * 0.14)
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
          n * 0.06,
        )
        const open = stretch(prop(props, 'begChr') ?? '(', bounds)
        const close = stretch(prop(props, 'endChr') ?? ')', bounds)
        const group = row([open, body, close], 0.06 * n)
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
            ? children(e, 'mr').map((r) => children(r, 'e').map((v) => parse(v, n, depth + 1)))
            : children(e, 'e').map((arg) => arrayCells(arg, (v, t) => parse(v, n, depth + 2, t)))
        return stackRows(matrix, tag === 'm', props, n, axis)
      }
      default:
        return row(
          children(e)
            .filter((a) => !a.localName.endsWith('Pr'))
            .map((v) => parse(v, n, depth + 1)),
        )
    }
  }
  try {
    const box = parse(node, size, 0)
    if (!slideDisplay) return box
    // Apply the fallback face's MathLeading once, on the ascender
    // of a standalone slide equation, not to each nested fragment.
    return { ...box, above: box.above + size * 0.15 }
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
