import type { Edge } from './model.js'

// The MS-DOC §2.9.22 BrcType codes also supply Word's table border
// numbers (MS-OI29500 §2.1.169). Code 5 is the legacy hairline.
export const borderTypes: Record<number, string> = {
  0: 'none',
  1: 'single',
  3: 'double',
  6: 'dotted',
  7: 'dashed',
  8: 'dotDash',
  9: 'dotDotDash',
  10: 'triple',
  11: 'thinThickSmallGap',
  12: 'thickThinSmallGap',
  13: 'thinThickThinSmallGap',
  14: 'thinThickMediumGap',
  15: 'thickThinMediumGap',
  16: 'thinThickThinMediumGap',
  17: 'thinThickLargeGap',
  18: 'thickThinLargeGap',
  19: 'thinThickThinLargeGap',
  20: 'wave',
  21: 'doubleWave',
  22: 'dashSmallGap',
  23: 'dashDotStroked',
  24: 'threeDEmboss',
  25: 'threeDEngrave',
  26: 'outset',
  27: 'inset',
  255: 'nil',
}

const numbers = new Map(Object.entries(borderTypes).map(([code, name]) => [name, Number(code)]))
numbers.set('thick', 2)

// MS-OI29500 §2.1.169: compare authored weights, then the listed
// style precedence and finally the three successive brightness tests.
function weight(edge: Edge) {
  if (edge.kind === 'dashed' || edge.kind === 'dotted') return 1
  return Math.round(edge.width * 6) * (numbers.get(edge.kind) ?? 1)
}

function brightness(a: string, b: string) {
  const x = parseInt(a.slice(1), 16),
    y = parseInt(b.slice(1), 16)
  const red = (x >> 16) - (y >> 16),
    green = ((x >> 8) & 255) - ((y >> 8) & 255),
    blue = (x & 255) - (y & 255)
  return red + blue + 2 * green || blue + 2 * green || green
}

export function sharedEdge(a?: Edge, b?: Edge): Edge | undefined {
  let winner = a ?? b
  if (a && b) {
    if (a.priority !== b.priority) winner = a.priority > b.priority ? a : b
    // For two direct cell edges Word displays the opposing stroke
    // (ECMA-376 §17.4.66). A direct nil still blocks inherited rules.
    else if ((a.kind === 'nil' || b.kind === 'nil') && (a.priority !== 4 || !(a.width || b.width)))
      return
    else if (!a.width || !b.width) winner = a.width ? a : b
    else {
      const difference =
        weight(b) - weight(a) ||
        (numbers.get(a.kind) ?? 1) - (numbers.get(b.kind) ?? 1) ||
        brightness(a.color, b.color)
      if (difference > 0) winner = b
    }
  }
  return winner && { ...winner, shared: winner === a ? 'before' : 'after' }
}

// Alternating ink and clear bands, from outside to inside. Word's
// thinThick names start with the INNER stroke (MS-OI29500 §2.1.528).
export function bands({ kind, width: w }: Edge) {
  if (kind === 'double') return [w, w, w]
  if (kind === 'triple') return [w, w, w, w, w]
  const compound = /^(thinThickThin|thinThick|thickThin)(Small|Medium|Large)Gap$/.exec(kind)
  if (!compound) return
  // Approximate the secondary strokes and gaps relative to the main
  // stroke. Keep fractional widths until the page transform is applied.
  const thin = compound[2] === 'Small' ? w / 4 : w / 2
  const gap = compound[2] === 'Large' ? w : thin
  if (compound[1] === 'thinThickThin') return [thin, gap, w, gap, thin]
  return compound[1] === 'thinThick' ? [w, gap, thin] : [thin, gap, w]
}

export function extent(rule: Edge) {
  return bands(rule)?.reduce((sum, d) => sum + d, 0) ?? rule.width
}
