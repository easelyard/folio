import { readyFont } from '../fonts/ready.js'
import { bundledMath, mathStack } from '../fonts/family.js'
import { documentCells, warningCells } from '../fonts/fallback.js'
import { fontIdentity } from '../fonts/metrics.js'
import { delimiter, fenceMetrics, groupMark, fractionSlash } from './delimiter.js'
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
import { scriptInk, scriptKern } from './math/metrics.js'
import { nativeTracking, symbols, runSize } from './math/symbols.js'
export type { Formula } from './math/boxes.js'

// Center on the math axis. A measured slide sign can be shorter
// than its substitute, including in inline equations.
function largeOperator(
  symbol: Formula,
  axis: number,
  minHeight: number,
  width = symbol.width,
  fixedHeight?: number,
): Formula {
  const h = symbol.above + symbol.below
  if (!h) return symbol
  const height = fixedHeight ?? Math.max(h, minHeight)
  return {
    width,
    above: height / 2 - axis,
    below: height / 2 + axis,
    draw(page, x, y) {
      const c = page.canvas
      c.save()
      try {
        c.translate(x, y + axis)
        c.scale(symbol.width ? width / symbol.width : 1, height / h)
        symbol.draw(page, 0, (symbol.above - symbol.below) / 2)
      } finally {
        c.restore()
      }
    },
  }
}

// Inline Office operator advances and ink heights in control ems.
const inlineOperators = new Map([
  ['∑', { width: 0.709, height: 0.91 }],
  ['∏', { width: 0.813, height: 0.91 }],
  ['∫', { width: 0.59, height: 1.086 }],
  ['∬', { width: 0.927, height: 1.086 }],
  ['∭', { width: 1.264, height: 1.086 }],
  ['⋃', { width: 0.772, height: 0.762 }],
])

// Word and PowerPoint share display variants and italic corrections,
// but slides cap the operator shortfall at one thin space.
function operatorVariant(ch: string, span: number, slide: boolean) {
  const target = span - Math.min(span / 10, slide ? 1 / 6 : 5 / 12)
  if (ch === '∑' || ch === '∏') {
    const product = ch === '∏'
    if (target <= 1.909) return { height: 1.909, width: product ? 1.516 : 1.331, slant: 0 }
    const middle = target <= 2.885
    const width = product ? (middle ? 2.16 : 2.93) : middle ? 2.08 : 2.91
    return { height: middle ? 2.885 : 4.198, width, slant: 0 }
  }
  if (ch === '⋃') return { height: 1.93, width: 1.396, slant: 0 }
  if (/^[∫∬∭]$/u.test(ch)) {
    const extraStems = '∫∬∭'.indexOf(ch)
    if (target <= 2.15) return { height: 2.15, width: 0.807 + 0.4 * extraStems, slant: 3 / 8 }
    if (ch !== '∫' || target <= 3.217)
      return { height: 3.217, width: 1.036 + 0.502 * extraStems, slant: 0.545 }
    if (target <= 4.62) return { height: 4.62, width: 1.309, slant: 2 / 3 }
    // Only single integrals extend beyond the last display variant.
    const height = target > 5 ? Math.max(target, 5.25) : target
    return { height, width: 1.233, slant: 0.62 }
  }
}

// STIX Two Math, normalized by unitsPerEm. Canvas cannot expose MATH
// tables, so use the fallback face's vertical advances for the drawn surd.
const radicalAdvances = [1.188, 1.855, 2.371, 2.892]
// Office display math has two short surds, followed by large variants
// spaced one extender apart. Approximate their heights in control ems.
const displaySurds = [0.9625, 1.242, 2.23, 3.334, 4.46]
// Word uses one further precomposed size before assembling a surd.
const wordSurds = [...displaySurds, 5.58]

function ruleWeight(em: number, controlled: boolean) {
  return em * (controlled ? ruleThickness : 0.068)
}

function radical(
  body: Formula,
  degree: Formula,
  bar: (width: number, n: number) => Formula,
  em: number,
  ink: string,
  {
    display,
    controlled,
    presentation,
    outer,
    officePreset,
  }: {
    display: boolean
    controlled: boolean
    presentation: boolean
    outer: boolean
    officePreset: boolean
  },
) {
  // Use the MATH vertical gap for the argument style. Even a small
  // variable reserves a minimum ascent beneath the overbar in Word.
  const gap = em * (controlled ? (display ? 0.1685 : 0.081) : display ? 0.17 : 0.085)
  const ascent = Math.max(body.above, em * (presentation ? 0.48 : controlled ? 0.61 : 0.5))
  const thickness = ruleWeight(em, controlled)
  let above = ascent + gap + thickness
  const target = above + body.below
  // The variant includes the rule. Center its stem around the operand
  // while preserving the minimum gap. Extra ascender belongs outside.
  const variants = presentation ? displaySurds : controlled ? wordSurds : radicalAdvances
  // Allow for rounding of the substitute face near a variant boundary.
  const tolerance = presentation ? em * 0.015 : 0
  const advance = variants.find((h) => h * em + tolerance >= target)
  const height = advance ? advance * em : target
  if (controlled) above = Math.max(above, (height + ascent - body.below) / 2 + thickness)
  const below = height - above
  // The small display variant occupies about two thirds of a control em.
  const small = controlled && advance === displaySurds[0]
  // Display overbars end flush with the operand.
  const flush = small || presentation || officePreset
  const rule = bar(body.width + (flush ? thickness / 2 : em * 0.1), em)
  const top = above - rule.above
  const slideScale = small ? (outer ? 0.86 : 0.82) : 0.98
  const rootEm = presentation ? em * slideScale : small ? (em * 5) / 6 : em
  // The assembled surd is narrower than the large fixed variants.
  const root = delimiter('√', { ...body, above, below }, rootEm, ink, {
    presentation,
    advance: officePreset && !small ? em * (advance ? 0.755 : 0.647) : undefined,
  })
  const before = degree.width ? em * 0.065 : 0
  const start = Math.max(0, before + degree.width - em * 0.335)
  const x = start + root.width
  const box = combine(x + rule.width - rule.above, [
    [degree, before, below - height * (controlled ? 0.65 : 0.55) - degree.below],
    [root, start, 0],
    [body, x, 0],
    [rule, x - rule.above, -top],
  ])
  const compact = presentation && outer && advance !== undefined && advance <= displaySurds[1]
  const extra = compact ? thickness / 2 : controlled ? thickness : em * 0.078
  return { ...box, above: Math.max(box.above, above + extra) }
}

interface MathOptions {
  fontScale?: number
  controlSize?: number
  wordStyleSize?: (props: Element) => number | undefined
  mode?: 'inline' | 'display'
  presentation?: boolean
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
    wordStyleSize,
    mode = node.localName === 'oMathPara' ? 'display' : 'inline',
    mathProperties,
    presentation = false,
    fonts,
  }: MathOptions = {},
): Formula {
  const display = mode === 'display'
  // The first authored size sets the reference em for the expression.
  // In Word, runs without a size still inherit the paragraph style.
  const paragraphSize = size
  const resolveSize = (rp: Element) => runSize(rp) ?? wordStyleSize?.(rp)
  for (const props of node.getElementsByTagNameNS('*', 'rPr')) {
    if (props.parentElement?.localName === 'ctrlPr') continue
    const authored = resolveSize(props)
    if (authored) {
      size = authored * fontScale
      break
    }
  }
  const defaultSize = wordStyleSize ? paragraphSize : size
  const requested = prop(mathProperties, 'mathFont')?.trim() || 'Cambria Math'
  const family = readyFont(mathStack(fonts, requested), c.canvas)
  const identity = fontIdentity(requested, fonts)
  const preset = identity.family === 'Cambria Math' && !identity.alias
  let budget = 12000
  c.save()
  if (nativeTracking(c)) c.letterSpacing = '0px'
  c.textBaseline = 'alphabetic'
  c.textAlign = 'left'
  const word = !!wordStyleSize || (display && (controlSize !== undefined || !!mathProperties))
  const wordDisplay = word && display
  const wordInline = word && !display
  const wordPreset = word && preset
  const slidePreset = presentation && preset
  const officePreset = wordPreset || slidePreset
  const displayMetrics = wordDisplay || slidePreset
  // Slide equations, including inline ones, use the same control em
  // and MATH metrics as a Word display. Slide scripts retain precision.
  const controlled = word || presentation
  const control = controlled ? (controlSize ?? size) : size
  let objectSize = 0,
    textSize = 0
  function authoredSize(parent: NodeRef) {
    const value = children(parent, 'rPr').map(resolveSize).find(Boolean)
    return value && value * fontScale
  }
  // Word truncates script and script-script sizes independently in half-points.
  const scriptSize = (ratio: number, value = size) =>
    presentation ? value * ratio : Math.max(1, Math.floor(value * 1.5 * ratio)) / 1.5
  const fallback = !!(controlled && preset && fonts && documentCells(fonts).missingLatin(identity))
  const { glyph, mathRun } = symbols(
    c,
    family,
    ink,
    size,
    presentation,
    controlled ? control : undefined,
    fallback,
    officePreset,
  )
  // Use the nominal display axis for a missing default face. Small
  // changes to the fraction gaps can accumulate across many rows.
  let axisHeight = 0.258
  let displayScale = 1.35,
    integralScale = 1.35
  if (controlled) {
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
    const weight = ruleWeight(n, controlled)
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
    // In Word the first item sets spacing for the entire equation.
    // Individual runs retain their authored character sizes.
    if (wordPreset && tag === 'oMath' && e.firstElementChild) {
      const first = e.firstElementChild
      const source = first.localName === 'r' ? first : get(first, first.localName + 'Pr', 'ctrlPr')
      inherited = authoredSize(source) ?? inherited
      objectSize = Math.max(objectSize, inherited)
    }
    const outer = controlled && !wordPreset && e.parentElement?.localName === 'oMath'
    const explicit = props && (!controlled || outer) && authoredSize(get(props, 'ctrlPr'))
    if (outer) {
      if (explicit) inherited = explicit
      if (tag === 'r') textSize = Math.max(textSize, authoredSize(e) ?? defaultSize)
      else objectSize = Math.max(objectSize, inherited)
    }
    // Truncate the control em independently. Scaling the rounded run
    // proportionally loses precision at each level in mixed-size math.
    const ratio = n === scriptSize(0.73) ? 0.73 : 0.6
    const childRatio = n === size ? 0.73 : 0.6
    const em =
      wordPreset && n < size ? scriptSize(ratio, inherited) : ((explicit || inherited) * n) / size
    const small = controlled
      ? Math.min(n, scriptSize(childRatio))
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
      // An ordinary upper limit uses the full gap above its base.
      const displayOperator = operator && officePreset
      const rise = operator
        ? body.above + Math.max(em * 0.244, upper.below + em * 0.065)
        : body.above + upper.below + em * (wordPreset && tag === 'limUpp' ? 0.244 : 0.08)
      const drop =
        operator || (wordPreset && tag === 'limLow')
          ? body.below +
            Math.max(
              em * (displayOperator ? 0.61 : 0.6055),
              lower.above + em * (displayOperator ? 0.07 : 0.065),
            )
          : body.below + lower.above + em * 0.08
      // A stacked slide operator retains both attachment baselines
      // even when one or both limits are hidden.
      const reserve = operator && slidePreset
      if (upper.width || reserve) parts.push([upper, center + half - upper.width / 2, -rise])
      if (lower.width || reserve) parts.push([lower, center - half - lower.width / 2, drop])
      return combine(width, parts)
    }
    function atControlSize(key: string, italic = false) {
      const slot = get(e, key)
      // An annotation attached to a subscript leaves its base next
      // to the main variable for the italic corner correction.
      const inner =
        italic &&
        key === 'sub' &&
        slot?.childElementCount === 1 &&
        (get(slot, 'sSup', 'e') || (wordPreset && get(slot, 'sSub', 'e')))
      const arg = inner || slot
      const run = arg?.childElementCount === 1 && get(arg, 'r')
      if (!run || (authoredSize(run) ?? defaultSize) !== inherited) return ''
      if (
        italic &&
        children(run, 'rPr').some(
          (p) =>
            on(p, 'nor') ||
            (prop(p, 'sty') ?? 'i') !== 'i' ||
            (prop(p, 'scr') ?? 'roman') !== 'roman',
        )
      )
        return ''
      return get(run, 't')?.textContent ?? ''
    }
    // Canvas cannot request OpenType ssty. Approximate the optical
    // script bounds while retaining the original ink for selection.
    function optical(part: Formula, key: string) {
      if (!part.width) return part
      const text = atControlSize(key)
      if (officePreset && /^[A-Za-z0-9]+$/.test(text)) {
        const opticalSize = wordStyleSize ? scriptSize(childRatio, inherited) : small
        return {
          ...part,
          ...scriptInk(text, opticalSize, part.above, part.below, n !== size, slidePreset),
        }
      }
      if (n !== size || !/^[\p{L}\p{N}]$/u.test(text)) return part
      return {
        ...part,
        above: part.above > small * 0.6 ? part.above * 0.938 : part.above,
        below: part.below * 0.9,
      }
    }
    function scripts(base: Formula, above: Formula, below: Formula, before = false) {
      // In Word a superscript inside a subscript keeps the normal rise.
      const cramped = controlled && !!e?.closest(wordPreset ? '*|rad,*|den' : '*|rad,*|den,*|sub')
      // Simple runs at the control size use the normal script shifts.
      // Other bases also enforce the MATH baseline drops from their ink.
      const baseText = controlled && tag !== 'nary' ? atControlSize('e') : ''
      const simple =
        (wordInline && tag === 'nary') ||
        (slidePreset && tag === 'nary' && base.above + base.below < 1.5 * em) ||
        /^.$/u.test(baseText) ||
        (wordPreset && /^[A-Za-z0-9]+$/.test(baseText))
      // A differently sized base can still have control-size script arguments.
      const mixed = wordStyleSize && (inherited !== size || n < size)
      if (officePreset ? simple || mixed : simple && n === size) {
        above = optical(above, 'sup')
        below = optical(below, 'sub')
      }
      // Attach the optical scripts to the sloping edge of the base.
      const attach = simple && !before && n === size && /[A-Za-zα-ωΑ-Ω]$/.test(baseText)
      const italic = attach && officePreset ? atControlSize('e', true) : ''
      const shift = attach ? em / (italic ? 20 : 24) : 0
      let upper = above.width ? shift : 0
      let lower = below.width && base.below > em / 8 ? -shift : 0
      // The italic f and optical j have especially deep corner kerns.
      if (italic && below.width) {
        const sub = atControlSize('sub', true)
        if (sub && italic.endsWith('f')) lower = -em * 0.19
        else if (sub.startsWith('j'))
          lower = -em * (slidePreset && base.below > em / 8 ? 0.05 : 0.1)
      }
      if (wordPreset && simple && !before) {
        const initial = italic || (n < size ? atControlSize('e', true) : '')
        if (initial && above.width) {
          const kern = scriptKern(initial, atControlSize('sup', true), true, n < size)
          if (kern !== undefined) upper = em * kern
        }
        if (initial && below.width) {
          const kern = scriptKern(initial, atControlSize('sub', true), false, n < size)
          if (kern !== undefined) lower = em * kern
        }
      }
      const extra = Math.max(above.width + upper, below.width + lower)
      // Prescripts consume the script space at the leading edge.
      const lead = officePreset && before && extra ? em * 0.04 : 0
      const x = (script: Formula) => (before ? lead + extra - script.width : base.width)
      const parts: Piece[] = [[base, before ? lead + extra : 0, 0]]
      const rise = Math.max(
        controlled ? (cramped ? 0.3 : presentation && !slidePreset ? 0.34 : 0.366) * em : 0.36 * n,
        simple ? 0 : base.above - (controlled ? em * 0.225 : n * 0.38),
        above.below + (wordPreset ? 0.113 : 0.2) * em,
      )
      const drop = Math.max(
        controlled ? 0.204 * em : 0.21 * n,
        simple ? 0 : base.below + (controlled ? em * 0.15625 : n * 0.04),
        controlled ? below.above - em * 0.37 : 0,
      )
      // Simultaneous scripts share the minimum gap. A raised upper
      // script must also clear the baseline by three eighths of an em.
      const gap = officePreset ? 0.1435 * em : 0.16 * n
      // Slide operators retain their attachment baseline and split
      // the minimum clearance even with a hidden upper limit.
      const sideLimit = slidePreset && tag === 'nary'
      const clearance =
        (above.width || sideLimit) && below.width
          ? Math.max(0, above.below + below.above + gap - rise - drop) / 2
          : 0
      const upperShift =
        wordPreset && clearance
          ? Math.max(rise + clearance, above.below + em * 0.375)
          : rise + clearance
      if (above.width) parts.push([above, x(above) + upper, -upperShift])
      if (below.width || sideLimit) parts.push([below, x(below) + lower, drop + clearance])
      // Side limits share the operator's following space.
      let trailing = 0
      if (controlled && tag !== 'nary' && extra) {
        if (presentation && !slidePreset) {
          if ((above.width && !cramped) || (below.width && n < size)) trailing = em * 0.05
        } else {
          // A terminal italic script takes a small additional bearing.
          const bearing = slidePreset
            ? !before && /^[A-Za-z]+$/.test(atControlSize(above.width ? 'sup' : 'sub', true))
            : simple && n === size && !/^\d+$/.test(atControlSize(above.width ? 'sup' : 'sub'))
          trailing = em * (bearing ? 0.06 : 0.04)
        }
      }
      return combine(base.width + extra + trailing, parts)
    }
    // Separate a function or tall expression from ordinary letters and
    // numbers on either side. Operators and adjacent rules own their gaps.
    function spaced(box: Formula, bounds = box) {
      if (
        !wordPreset ||
        n < size ||
        !box.width ||
        (tag !== 'func' && tag !== 'box' && bounds.above + bounds.below < em * 1.5)
      )
        return box
      const next = e?.nextElementSibling
      const prev = e?.previousElementSibling
      const right =
        next?.localName === 'r' && /^[\p{L}\p{N}]/u.test(get(next, 't')?.textContent ?? '')
      const left =
        (prev?.localName === 'r' && /[\p{L}\p{N}]$/u.test(get(prev, 't')?.textContent ?? '')) ||
        (prev?.localName === tag && (tag === 'func' || tag === 'nary'))
      // A box with m:opEmu takes the space of a binary operator.
      const gap = tag === 'box' ? (em * 4) / 18 : em / 6
      if (right) box = { ...box, width: box.width + gap }
      return left ? { ...box, ...combine(box.width + gap, [[box, gap, 0]]) } : box
    }
    function stretch(text: string, body: Formula, single = false) {
      if (!text) return empty
      const metrics = fenceMetrics(text)
      const threshold = slidePreset && metrics ? 0 : 1.05 * em
      if (body.above + body.below > threshold && (metrics || text === '√' || text === '‖'))
        return delimiter(text, body, em, ink, {
          axis: displayMetrics ? axis : undefined,
          match: prop(props, 'shp') === 'match',
          officePreset,
          presentation: slidePreset,
          single,
        })
      const box = glyph(text, em)
      // The initial fence is centered on the same axis as its larger
      // variants. Canvas reports bounds for the inline form.
      if (officePreset && metrics) {
        const width = fallback ? Math.max(box.width, metrics.widths[0] * em) : box.width
        const half = (metrics.sizes[0] * em) / 2
        return {
          ...combine(width, [
            [box, (width - box.width) / 2, slidePreset ? (box.above - box.below) / 2 + axis : 0],
          ]),
          above: half - axis,
          below: half + axis,
        }
      }
      return box
    }
    switch (tag) {
      case 't':
        return glyph(e.textContent ?? '', n)
      case 'r': {
        const explicit = authoredSize(e)
        const authored = explicit ?? defaultSize
        let run = explicit ? authored * (n / size) : n
        if (wordStyleSize) run = n < size ? scriptSize(ratio, authored) : authored
        return mathRun(e, n, authored, run, inherited, n < size && ratio === 0.6, fragment)
      }
      case 'f': {
        const type = prop(props, 'type')
        const diagonal = type === 'lin' || type === 'skw'
        const argument = e.parentElement?.closest('*|num,*|den')
        const nested =
          !!argument && !(wordPreset && prop(get(argument.parentElement, 'fPr'), 'type') === 'lin')
        // Inside a group character the argument can be a script em
        // while retaining display fraction shifts.
        const grouped = wordPreset && e.parentElement?.parentElement?.localName === 'groupChr'
        const large = display && (n === size || grouped) && !nested
        // Inline stacks use smaller arguments. Linear and skewed Word
        // fractions preserve their argument sizes. See MS-OI29500 §2.1.1700.
        const reduce = presentation
          ? !display
          : !(wordPreset && diagonal) && (wordInline || (nested && on(mathProperties, 'smallFrac')))
        const fractionSize = controlled ? (reduce ? small : n) : large ? n : n * 0.85
        let a = child('num', fractionSize)
        let b = child('den', fractionSize)
        if (wordInline && wordPreset && !diagonal) {
          a = optical(a, 'num')
          b = optical(b, 'den')
        }
        // At script sizes optical forms have a taller x-height and
        // shorter ascenders. Stacks retain their own vertical metrics.
        if (presentation && !slidePreset && fractionSize < n && a.above < fractionSize * 0.75) {
          const scale = a.above < fractionSize * 0.55 ? 1.06 : 0.938
          a = { ...a, above: a.above * scale }
        }
        if (diagonal) {
          if (!wordPreset) return row([a, glyph('⁄', n), b], 0.08 * n)
          if (type === 'lin') {
            const span = Math.max(a.above, b.above) + Math.max(a.below, b.below)
            return { ...row([a, fractionSlash(span, em, axis, ink), b]), fraction: em }
          }
          // Keep half a rule of clearance either side of the math axis.
          const half = (em * ruleThickness) / 2
          const up = a.below - axis + half
          const down = b.above + axis + half
          const above = a.above + up,
            below = b.below + down
          // A skewed slash can overlap the two arguments horizontally.
          const mark = fractionSlash(above + below, em, axis, ink, above)
          const gap = em * 0.39
          return {
            ...combine(a.width + b.width + gap, [
              [a, 0, -up],
              [mark, a.width + (gap - mark.width) / 2, 0],
              [b, a.width + gap, down],
            ]),
            fraction: em,
          }
        }
        // The outer rule projects on both sides of a nested fraction.
        // Slides include only the right projection in the advance.
        const nestedRule = get(e, 'num', 'f') || get(e, 'den', 'f')
        const overhang = presentation && nestedRule ? em / 10 : 0
        const span =
          Math.max(a.width, b.width) + (wordPreset && nestedRule && type !== 'noBar' ? em / 5 : 0)
        // Allow a small side bearing for narrow slide fractions.
        const bearing =
          presentation && !slidePreset && !overhang && span > 0 && span < em ? em / 40 : 0
        const width = span + (controlled ? overhang + bearing : 0.32 * em)
        if (!width) return empty
        const rule = bar(width + overhang, em)
        // OpenType MATH measures the numerator and denominator gaps
        // from the edge of the rule. The baseline shifts are minima.
        const shift = em * (large ? 0.64 : 0.585)
        const up = controlled ? em * (large ? 0.757 : type === 'noBar' ? 0.459 : 0.586) : shift
        const down = controlled ? em * (large ? 0.669 : type === 'noBar' ? 0.376 : 0.503) : shift
        if (type === 'noBar' && controlled) {
          // A stack without a rule shares the minimum gap equally.
          const clearance =
            Math.max(0, a.below + b.above + em * (large ? 0.322 : 0.195) - up - down) / 2
          return combine(width, [
            [a, (width - a.width) / 2, -up - clearance],
            [b, (width - b.width) / 2, down + clearance],
          ])
        }
        const gap = large
          ? rule.above + em * (controlled ? displayFractionGap : 0.15)
          : 3 * rule.above
        const parts: Piece[] = [
          [a, (width - a.width) / 2, Math.min(-up, axis - gap - a.below)],
          [b, (width - b.width) / 2, Math.max(down, axis + gap + b.above)],
        ]
        if (type === 'noBar') return combine(width, parts)
        const withRule = (line: Formula, x: number) => combine(width, [...parts, [line, x, axis]])
        // Separate adjacent display fractions in the row. Elsewhere inset
        // facing ends of the rules without changing the overall advance.
        if (controlled) return spaced({ ...withRule(rule, -overhang), fraction: em })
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
          : child('deg', controlled ? scriptSize(0.6) : small * 0.8)
        const large = display && !(controlled && e.closest('*|num,*|den'))
        const box = radical(body, deg, bar, em, ink, {
          display: large,
          controlled,
          presentation,
          outer,
          officePreset,
        })
        // A fraction at the right edge keeps its following space.
        return get(e, 'e')?.lastElementChild?.localName === 'f' ? spaced(box, body) : box
      }
      case 'nary': {
        const ch = prop(props, 'chr') ?? '∫'
        const integral = /[∫-∳]/u.test(ch)
        const hideTop = on(props, 'supHide'),
          hideBottom = on(props, 'subHide')
        function limit(key: string, hidden: boolean) {
          if (hidden) return empty
          const part = child(key, small)
          // Visible empty limits retain a placeholder on slides and
          // beside display integrals in Word.
          if (
            (slidePreset || (wordPreset && integral && large && location === 'subSup')) &&
            !part.width &&
            get(e, key)
          )
            return { ...empty, width: (em * 2) / 3, above: em * 0.575 }
          // Control-size limits use optical forms, with a taller
          // x-height and slightly shorter ascenders and descenders.
          if (!wordPreset || n !== size || !/^[A-Za-z0-9=]+$/.test(atControlSize(key))) return part
          // Center a stacked italic limit including its terminal bearing.
          const bearing =
            location === 'undOvr' && /^[A-Za-z]+$/.test(atControlSize(key, true)) ? small / 40 : 0
          return {
            ...part,
            width: part.width + bearing,
            above: part.above * (part.above > small * 0.6 ? 0.958 : 1.05),
            below: part.below * 0.89,
          }
        }
        const defaultLocation =
          prop(mathProperties, integral ? 'intLim' : 'naryLim') ??
          (!display || integral ? 'subSup' : 'undOvr')
        // In running text the limits stay beside the sign.
        const location =
          wordInline || (slidePreset && !display)
            ? 'subSup'
            : get(props, 'limLoc')
              ? (prop(props, 'limLoc') ?? 'undOvr')
              : defaultLocation

        // MS-OI29500 §§2.1.1707, 2.1.1709. Nonempty hidden limits
        // rejoin the base argument in Word, at the normal run size.
        const base =
          wordDisplay && (hideTop || hideBottom)
            ? row([hideBottom ? child('sub') : empty, hideTop ? child('sup') : empty, child('e')])
            : child('e')
        // Display math starts at the first large variant, even with
        // grow disabled. An explicit grow can also promote an inline
        // slide sign when the operand exceeds the inline height.
        const span =
          officePreset && on(props, 'grow')
            ? (2 * Math.max(base.above + axis, base.below - axis)) / em
            : 0
        const large = display
          ? officePreset || yes(prop(props, 'grow') ?? '1')
          : slidePreset && span > 1.15
        const wide = large && displayMetrics && !integral
        const top = limit('sup', hideTop),
          bottom = limit('sub', hideBottom)
        const variant = large && officePreset ? operatorVariant(ch, span, slidePreset) : undefined
        const initial = integral ? 2.15 : 1.909
        const height = variant?.height ?? initial
        const scale = wide ? displayScale : large ? integralScale : 1
        // Word also reserves the nominal inline advance for integrals
        // and the wider substitute sum.
        const inline =
          officePreset &&
          !large &&
          (presentation || integral || (wordInline && fallback && ch === '∑'))
        const metrics = inline ? inlineOperators.get(ch) : variant
        const fit = slidePreset && metrics && fonts && !documentCells(fonts).declaredCss(requested)
        // Measured display bearings in control ems. Uniform scaling
        // of an inline glyph overstates them on tall signs.
        const side = ch === '∑' ? (height === initial ? 0.015 : 0.08) : ch === '⋃' ? 0.09 : 0.05
        const inset = fit && variant ? side / variant.width : 0
        const sign = largeOperator(
          glyph(ch, em * scale, { inset }),
          axis,
          em * (large ? (displayMetrics ? height : 1.8) : 1),
          metrics && em * metrics.width,
          fit ? em * metrics.height : undefined,
        )
        let gap = word || slidePreset ? em / 6 : n * 0.14
        // A short leading fence already separates the operand from
        // the symbol. Retain the space beside enlarged delimiters.
        if (
          officePreset &&
          get(e, 'e')?.firstElementChild?.localName === 'd' &&
          base.above + base.below < 1.5 * em
        )
          gap = 0
        // Integral variants share the slant of one stem, including
        // double and triple signs. Approximate the offset in control ems.
        const slanted = integral && ((large && wordDisplay) || officePreset)
        const correction = slanted
          ? Math.min(sign.width, em * (large ? (variant?.slant ?? 3 / 8) : 0.2))
          : 0
        // Reserve a small vertical clearance for optical limits before
        // letting the operand tuck into the space above the lower one.
        const clearance = officePreset && atControlSize('sub') ? em * 0.04 : 0
        let symbol: Formula
        if (location === 'undOvr')
          symbol = limits(sign, top, bottom, large && displayMetrics, correction)
        else if (slanted) {
          // The slanted integral has separate attachment points at the
          // top and bottom. Keep both scripts clear of the next operand.
          const upperX = sign.width,
            lowerX = sign.width - correction
          const extension = (height - initial) / 2
          const rise = Math.max(em * (large ? 1.13 + extension : 0.6), top.below - axis)
          const drop = Math.max(
            em * (large ? 0.95 + extension : 0.412),
            bottom.above + axis + em * 0.1,
          )
          const parts: Piece[] = [[sign, 0, 0]]
          if (top.width) parts.push([top, upperX, -rise])
          if (bottom.width || slidePreset) parts.push([bottom, lowerX, drop])
          // The operand can occupy the space above a long lower limit.
          // Keep the usual thin space if their ink overlaps vertically.
          const bearing =
            wordPreset && /^[A-Za-z]+$/.test(atControlSize('sup', true)) ? small / 40 : 0
          const right = upperX + top.width + bearing
          symbol = combine(Math.max(right, lowerX + bottom.width), parts)
          if (
            bottom.above + base.below + clearance <= drop &&
            (!officePreset ||
              (wordPreset && !top.width) ||
              base.above + top.below + clearance <= rise)
          )
            gap =
              slidePreset || (wordPreset && bottom.width && top.width)
                ? 0
                : Math.max(0, gap - (symbol.width - right))
        } else {
          symbol = scripts(sign, top, bottom)
          if (
            large &&
            displayMetrics &&
            sign.below + em * 0.15625 >= base.below + bottom.above + clearance
          ) {
            if (slidePreset && sign.above - em * 0.225 >= base.above + top.below + clearance)
              gap = 0
            else if (bottom.width > top.width) gap = Math.max(0, gap - (bottom.width - top.width))
          }
        }
        return spaced(row([symbol, base], gap))
      }
      case 'limLow':
      case 'limUpp': {
        const base = child('e')
        const part = child('lim', small)
        const limit = wordPreset ? optical(part, 'lim') : part
        return tag === 'limLow' ? limits(base, empty, limit) : limits(base, limit, empty)
      }
      case 'func':
        return spaced(row([child('fName'), child('e')], wordPreset ? em / 6 : n * 0.12))
      case 'd': {
        const boxes = items('e')
        const bounds = yes(prop(props, 'grow') ?? '1') ? row(boxes) : empty
        const sep = stretch(prop(props, 'sepChr') ?? '|', bounds)
        const body = row(
          boxes.flatMap((b, i) => (i ? [sep, b] : [b])),
          em * 0.06,
        )
        const left = prop(props, 'begChr') ?? '(',
          right = prop(props, 'endChr') ?? ')'
        const open = stretch(left, bounds, !right)
        const close = stretch(right, bounds, !left)
        const measured =
          officePreset &&
          !!(left || right) &&
          (!left || fenceMetrics(left)) &&
          (!right || fenceMetrics(right))
        const line = row([open, body, close], measured ? 0 : em * 0.06)
        const group = measured ? spaced(line, bounds) : line
        return open.width && (wordPreset ? bounds.above + bounds.below > em * 1.5 : close.width)
          ? { ...group, fence: wordPreset ? em : n }
          : group
      }
      case 'bar':
      case 'acc':
      case 'groupChr': {
        const ch = prop(props, 'chr') ?? (tag === 'groupChr' ? '⏟' : '̂')
        const bottom = tag !== 'acc' && prop(props, 'pos') !== 'top'
        const alignBottom = !!get(props, 'vertJc') && (prop(props, 'vertJc') ?? 'bot') === 'bot'
        const arrow = tag === 'groupChr' && /^[←→↔]$/.test(ch)
        const group = wordPreset && tag === 'groupChr' && (arrow || /^[⏟⏞]$/.test(ch))
        const aligned = bottom === alignBottom
        const body = child('e', group && aligned ? small : n)
        if (wordPreset && tag === 'bar') {
          // Reserve one additional rule of leading beyond the bar.
          const rule = bar(body.width, em)
          const gap = em / 6 + rule.above
          const dy = bottom ? body.below + gap : -body.above - gap
          const result = combine(body.width, [
            [body, 0, 0],
            [rule, 0, dy],
          ])
          return bottom
            ? { ...result, below: result.below + em * ruleThickness }
            : { ...result, above: result.above + em * ruleThickness }
        }
        if (group) {
          // With matching position and alignment the mark owns the
          // baseline and its base becomes a reduced annotation.
          const mark = groupMark(ch, body.width, em, ink, true)
          const width = Math.max(mark.width, body.width)
          const shift = aligned ? (bottom ? -em * 0.783 : em * 0.577) : 0
          let offset: number
          if (arrow) {
            // A baseline arrow sits on the math axis. Above or below a
            // full-sized expression, leave one rule of clearance.
            const gap = em * ruleThickness
            if (aligned) offset = axis
            else offset = bottom ? body.below + mark.above + gap : -body.above - mark.below - gap
          } else
            offset = bottom
              ? Math.max(em * 0.488, (aligned ? 0 : body.below) + em * 0.375) - mark.below
              : -(aligned ? em * 0.835 : body.above + em * 0.375) + mark.above
          const first: Piece = [body, (width - body.width) / 2, shift]
          const second: Piece = [mark, (width - mark.width) / 2, offset]
          return combine(width, aligned ? [second, first] : [first, second])
        }
        const mark = arrow
          ? groupMark(ch, body.width, n, ink)
          : tag === 'bar' || ch === '̅' || ch === '¯' || ch === '‾'
            ? bar(body.width, n)
            : glyph(
                ({ '̂': 'ˆ', '̃': '˜', '̇': '˙', '̈': '¨', '⃗': '→' } as Record<string, string>)[ch] ??
                  ch,
                n * 0.7,
              )
        if (tag === 'groupChr' && aligned) {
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
        const script = wordPreset && tag === 'eqArr' && n < size
        return stackRows(matrix, tag === 'm', props, em, axis, displayMetrics, script)
      }
      default: {
        const box = row(
          children(e)
            .filter((a) => !a.localName.endsWith('Pr'))
            .map((v) => parse(v, n, depth + 1, inherited)),
        )
        return tag === 'box' && on(props, 'opEmu') ? spaced(box) : box
      }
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
    if (!controlled) return box
    // Add MathLeading once, outside the expression.
    const above = box.above + (objectSize || control) * 0.1465
    return { ...box, above, displaySize: Math.max(objectSize, textSize) || control }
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
