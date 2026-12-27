import type { Formula } from './math.js'
import { record } from '../render/pages.js'

// Office display variants in control ems, measured in synthetic equations.
// Slide path bearings inset the stroke from the measured advance.
// Each advance list includes the assembled form as its last entry.
const bracketHeights = [1.208, 1.643, 2, 2.526, 2.961, 3.666, 4.275]
const fences = {
  angle: {
    bearing: 0.07,
    sizes: [0.91, 1.193, 1.932, 2.904, 4.209],
    widths: [0.36, 0.36, 0.36, 0.382, 0.415, 0.415],
  },
  paren: {
    bearing: 0.09,
    sizes: [0.925, 1.21, 1.65, 1.967, 2.548, 2.957, 3.717, 4.337],
    widths: [0.415, 0.453, 0.491, 0.493, 0.577, 0.611, 0.677, 0.732, 0.756],
  },
  brace: {
    bearing: 0.05,
    sizes: [0.925, 1.205, 1.643, 2, 2.533, 2.957, 3.684, 4.297],
    widths: [0.393, 0.393, 0.425, 0.382, 0.502, 0.393, 0.589, 0.644, 0.688],
  },
  bar: {
    bearing: 0,
    sizes: [0.91, ...bracketHeights],
    widths: [0.316, 0.316, 0.317, 0.327, 0.327, 0.327, 0.338, 0.349, 0.349],
  },
  square: {
    bearing: 0.105,
    sizes: [0.925, ...bracketHeights],
    widths: [0.355, 0.36, 0.37, 0.382, 0.382, 0.393, 0.404, 0.425, 0.35],
  },
}

export function fenceMetrics(symbol: string) {
  if (symbol.length !== 1) return
  if ('⟨⟩〈〉'.includes(symbol)) return fences.angle
  if ('()'.includes(symbol)) return fences.paren
  if ('{}'.includes(symbol)) return fences.brace
  if (symbol === '|') return fences.bar
  if ('[]'.includes(symbol)) return fences.square
}

interface DelimiterOptions {
  single?: boolean
  axis?: number
  match?: boolean
  presentation?: boolean
  officePreset?: boolean
  advance?: number
}

// Assemble extensible symbols from em-sized ends and variable stems.
// Keep strokes inside the reported box, including the brace's midpoint.
export function delimiter(
  symbol: string,
  body: Formula,
  em: number,
  ink: string,
  { axis, match, presentation, officePreset, advance, single }: DelimiterOptions = {},
): Formula {
  let { above, below } = body
  const angle = '⟨⟩〈〉'.includes(symbol)
  const paren = '()'.includes(symbol)
  const metrics = fenceMetrics(symbol)
  const extent = above + below
  // Center scalable fences on the math axis. A matching fence instead
  // follows the argument's asymmetric ascent and descent (§22.1.2.97).
  if (axis !== undefined && symbol !== '√') {
    const brace = '{}'.includes(symbol)
    const sizes = metrics?.sizes ?? fences.bar.sizes
    // On slides, a strongly asymmetric operand (for example a fraction
    // nested in its numerator) also uses the matching axis.
    if (presentation && Math.abs(above - below + 2 * axis) > em / 2) match = true
    const span = match ? extent : 2 * Math.max(above + axis, below - axis)
    // Paired fences tolerate a small shortfall. A lone slide fence
    // extends beyond the argument by up to a thin space instead.
    // Beyond the largest variant, the first stem must still fit between
    // the two ends (and, on braces, around the center).
    const requested = span / em
    const target =
      presentation && single
        ? requested + Math.min(requested / 10, 1 / 6)
        : requested - Math.min(requested * 0.18, presentation ? 1 / 6 : 5 / 12)
    const stem = target > 4.54 ? (paren ? 5.55 : brace ? 5.26 : 0) : 0
    // The first slide parenthesis is shorter than a brace or bracket.
    // Allow one probe pixel when the operand sits on a size boundary.
    const heightAt = (i: number) => (presentation && paren && i === 0 ? 0.91 : sizes[i])
    const index = sizes.findIndex((_, i) => heightAt(i) + 1 / 256 >= target)
    const size = (heightAt(index) ?? Math.max(target, stem)) * em
    // If no fixed variant fits, index -1 selects the assembly.
    if (officePreset && metrics) advance = em * metrics.widths.at(index)!
    const upper = match ? (above + axis) / extent : 0.5
    above = size * upper - axis
    below = size * (1 - upper) + axis
  }
  const height = above + below
  const weight = Math.min(em * (symbol === '√' ? 0.068 : 0.055), height / 12)
  const width =
    advance ??
    (axis === undefined
      ? em * (symbol === '√' ? 0.8 : '{}'.includes(symbol) ? 0.68 : 0.46)
      : '{}'.includes(symbol)
        ? Math.min(em * 0.64, em * 0.32 + extent * 0.04)
        : paren
          ? Math.min(em * 0.62, extent / 5)
          : em * 0.32)
  return {
    width,
    above,
    below,
    draw(page, x, baseline) {
      const c = page.canvas
      const top = baseline - above
      const reverse = '}])⟩〉'.includes(symbol)
      const bearing = presentation && metrics ? em * metrics.bearing : 0
      const h = height - weight,
        w = width - weight - 2 * bearing
      const hook = Math.min(em * 0.55, h / 4)
      const mid = h / 2
      c.save()
      c.translate(x + (reverse ? width : 0), top)
      if (reverse) c.scale(-1, 1)
      c.translate(weight / 2 + bearing, weight / 2)
      c.lineWidth = weight
      c.strokeStyle = ink
      c.lineCap = 'round'
      c.lineJoin = 'round'
      c.setLineDash([])
      c.beginPath()
      if (symbol === '√') {
        c.moveTo(0, h - em * 0.4)
        c.lineTo(w * 0.18, h - em * 0.48)
        c.lineTo(w * 0.42, h)
        // The slide surd joins the overbar closer to its argument.
        c.lineTo(w * (presentation ? 0.92 : 0.85), 0)
        c.lineTo(w, 0)
      } else if (symbol === '|' || symbol === '‖') {
        for (const offset of symbol === '|' ? [0.5] : [0.3, 0.7]) {
          c.moveTo(w * offset, 0)
          c.lineTo(w * offset, h)
        }
      } else {
        c.moveTo(w, 0)
        if ('{}'.includes(symbol)) {
          const stem = w / 2
          c.quadraticCurveTo(stem, 0, stem, hook)
          c.lineTo(stem, mid - hook)
          c.quadraticCurveTo(stem, mid, 0, mid)
          c.quadraticCurveTo(stem, mid, stem, mid + hook)
          c.lineTo(stem, h - hook)
          c.quadraticCurveTo(stem, h, w, h)
        } else if (angle) {
          c.lineTo(0, mid)
          c.lineTo(w, h)
        } else if ('[]'.includes(symbol)) {
          c.lineTo(0, 0)
          c.lineTo(0, h)
          c.lineTo(w, h)
        } else {
          const bend = Math.min(h / 2, em * 1.3)
          c.quadraticCurveTo(0, bend * 0.35, 0, bend)
          c.lineTo(0, h - bend)
          c.quadraticCurveTo(0, h - bend * 0.35, w, h)
        }
      }
      c.stroke()
      c.restore()
      record(page, symbol, x, top, width, height)
    },
  }
}

// Linear fractions use a narrow slash. Skewed ones have additional
// display variants. Use a constant stroke, including for substitutes
// whose generic fraction slash can overhang both neighboring arguments.
export function fractionSlash(
  span: number,
  em: number,
  axis: number,
  ink: string,
  ascent?: number,
): Formula {
  const linear = ascent === undefined
  const normal = span / em
  const index =
    !linear && normal >= 2.88 ? 3 : !linear && normal >= 1.9 ? 2 : normal > 9 / 8 ? 1 : 0
  const height = em * [0.917, 1.12, 1.909, 2.885][index]
  const stroke = em * 0.073
  const extent = em * [0.465, 0.5, 0.75, 1.012][index]
  const width = linear ? em * 0.554 : extent
  // Make the slash cross the math axis in proportion to the
  // argument spans on either side, even for a shorter variant.
  const above = height * (linear || !span ? 0.5 : (ascent + axis) / span) - axis
  return {
    width,
    above,
    below: height - above,
    draw(page, x, y) {
      const c = page.canvas
      const left = x + (width - extent) / 2,
        top = y - above
      c.beginPath()
      c.moveTo(left, top + height)
      c.lineTo(left + stroke, top + height)
      c.lineTo(left + extent, top)
      c.lineTo(left + extent - stroke, top)
      c.closePath()
      c.fillStyle = ink
      c.fill()
      record(page, '⁄', left, top, extent, height)
    },
  }
}

// Group characters span the base. Stretch the shaft, keeping the
// arrowheads or the brace's hooks and midpoint at the control size.
export function groupMark(
  symbol: string,
  span: number,
  em: number,
  ink: string,
  word = false,
): Formula {
  const brace = symbol === '⏟' || symbol === '⏞'
  // Word arrows start at the inline advance and retain their side
  // bearings as the shaft grows.
  const arrow = word && !brace
  const minimum = arrow ? (symbol === '↔' ? 0.925 : 0.838) : 1
  let width = Math.max(span, em * minimum)
  // Short braces use the widest fixed form that fits.
  if (brace && span < 2 * em)
    width = em * ([1.735, 1.46, 1].find((size) => size * em <= span) ?? 0.62)
  const weight = em * 0.055
  const above = em * (brace ? 0.1575 : arrow ? 0.2 : 0.24)
  return {
    width,
    above,
    below: above,
    draw(page, x, y) {
      const c = page.canvas
      c.save()
      c.strokeStyle = ink
      c.lineWidth = weight
      c.lineCap = 'round'
      c.lineJoin = 'round'
      c.setLineDash([])
      const inset = weight * (arrow ? 1.5 : 0.5)
      const left = x + inset,
        right = x + width - inset
      c.beginPath()
      if (brace) {
        const center = (left + right) / 2
        const arc = Math.min((right - left) / 4, em * 0.34)
        const offset = (above - weight / 2) * (symbol === '⏟' ? 1 : -1)
        c.moveTo(left, y - offset)
        c.quadraticCurveTo(left, y, left + arc, y)
        c.lineTo(center - arc, y)
        c.quadraticCurveTo(center, y, center, y + offset)
        c.quadraticCurveTo(center, y, center + arc, y)
        c.lineTo(right - arc, y)
        c.quadraticCurveTo(right, y, right, y - offset)
      } else {
        const head = arrow ? above : em * 0.28
        const half = arrow ? above - weight / 2 : em * 0.18
        c.moveTo(left, y)
        c.lineTo(right, y)
        for (const dir of [-1, 1]) {
          if ((dir === 1 && symbol === '←') || (dir === -1 && symbol === '→')) continue
          const tip = dir === 1 ? right : left
          c.moveTo(tip - dir * head, y - half)
          c.lineTo(tip, y)
          c.lineTo(tip - dir * head, y + half)
        }
      }
      c.stroke()
      c.restore()
      record(page, symbol, x, y - above, width, 2 * above)
    },
  }
}
