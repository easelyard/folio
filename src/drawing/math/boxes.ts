import { attr, children, get, yes, type NodeRef } from '../../container/package.js'
import type { PaintContext } from '../../render/pages.js'

// Word display defaults in control ems. Row spacing sets a minimum
// baseline distance. Even exact spacing preserves the fraction-rule
// clearance between adjacent rows of a matrix or equation array.
export const ruleThickness = 0.065
export const displayFractionGap = 0.127

// Office Math (ECMA-376 §22.1). All offsets are relative to the math baseline.
// Rows align baselines, while stacks explicitly position their child baselines.
export interface Formula {
  width: number
  above: number
  below: number
  /** Minimum text cell for Word display or PowerPoint math, in logical pixels. */
  displaySize?: number
  trimRule?(left: boolean, right: boolean): Formula
  fence?: number
  fraction?: number
  space?: boolean
  draw(page: PaintContext, x: number, baseline: number): void
}

export const empty: Formula = { width: 0, above: 0, below: 0, draw() {} }
export const prop = (node: NodeRef, key: string) => {
  const n = get(node, key)
  return (
    attr(n, 'm:val') ??
    attr(n, 'val') ??
    Array.from(n?.attributes ?? []).find((a) => a.localName === 'val')?.value
  )
}

export type Piece = [box: Formula, x: number, baseline: number]
export function combine(width: number, parts: Piece[]): Formula {
  let above = 0,
    below = 0
  for (const [box, , dy] of parts) {
    above = Math.max(above, box.above - dy)
    below = Math.max(below, box.below + dy)
  }
  return {
    width,
    above,
    below,
    draw(page, x, y) {
      for (const [box, dx, dy] of parts) box.draw(page, x + dx, y + dy)
    },
  }
}

export function row(boxes: Formula[], gap = 0) {
  let x = 0
  const parts: Piece[] = []
  let prev: Formula | undefined
  for (const [i, box] of boxes.entries()) {
    if (!box.width) continue
    // Both neighboring fences and neighboring Word fraction rules
    // need a thin space. Other fractions can use their side bearings.
    if (prev) {
      const space =
        prev.fence && box.fence
          ? Math.min(prev.fence, box.fence)
          : prev.fraction && box.fraction
            ? Math.min(prev.fraction, box.fraction)
            : 0
      x += gap || space / 6
    }
    let placed = box
    if (!gap && box.trimRule) {
      let next = i + 1
      while (next < boxes.length && !boxes[next].width) next++
      const left = !!prev?.trimRule
      const right = !!boxes[next]?.trimRule
      if (left || right) placed = box.trimRule(left, right)
    }
    parts.push([placed, x, 0])
    x += box.width
    if (!box.space || !prev?.fraction) prev = box
  }
  return combine(x, parts)
}

export function on(node: NodeRef, key: string) {
  return !!get(node, key) && yes(prop(node, key) ?? '1')
}

// ECMA-376 §22.1.2.34: odd ampersands mark alignment points,
// even ones mark spacers. Nested objects own their own alignment.
export function arrayCells(e: Element, parse: (node: Element, text?: string) => Formula) {
  const cells: Formula[] = []
  let parts: Formula[] = []
  for (const item of children(e)) {
    if (item.localName.endsWith('Pr')) continue
    if (item.localName !== 'r' || children(item, 'rPr').some((p) => on(p, 'nor'))) {
      parts.push(parse(item))
      continue
    }
    const text = children(item, 't')
      .map((t) => t.textContent)
      .join('')
    let chunk = ''
    for (let i = 0; i < text.length; i++) {
      if (text[i] === '\\' && text[i + 1] === '&') {
        chunk += '&'
        i++
        continue
      }
      if (text[i] !== '&') {
        chunk += text[i]
        continue
      }
      parts.push(parse(item, chunk))
      cells.push(row(parts))
      parts = []
      chunk = ''
    }
    parts.push(parse(item, chunk))
  }
  cells.push(row(parts))
  return cells
}

export function stackRows(
  matrix: Formula[][],
  isMatrix: boolean,
  props: NodeRef,
  n: number,
  axis: number,
  wordDisplay = false,
  script = false,
) {
  const aligned = !isMatrix && matrix.some((cells) => cells.length > 1)
  const gap = isMatrix ? n * (wordDisplay ? 1 : 0.7) : 0
  const rule = Number(prop(props, 'rSpRule') ?? 0)
  const spacing = Number(prop(props, 'rSp') ?? 0)
  const authored = Number.isFinite(spacing) && spacing > 0 ? spacing : 0
  // Word uses twips for exact spacing and half-lines for multiples
  // (MS-OI29500 §2.1.1697), not whole points.
  // Default script arrays use ink clearance alone.
  const step =
    rule === 3 && authored
      ? authored / 15
      : (script && rule === 0 ? 0 : wordDisplay ? 1.1724 : 1.2) *
        n *
        (rule === 1 ? 1.5 : rule === 2 ? 2 : rule === 4 && authored ? authored / 2 : 1)
  const widths: number[] = []
  let height = 0
  let previous = 0,
    previousTall = false
  const lines = matrix.map((cells, index) => {
    let above = 0,
      below = 0
    for (const [i, cell] of cells.entries()) {
      widths[i] = Math.max(widths[i] ?? 0, cell.width)
      above = Math.max(above, cell.above)
      below = Math.max(below, cell.below)
    }
    const tall = above + below > n
    const clearance = wordDisplay
      ? n * (2 * displayFractionGap + ruleThickness)
      : !isMatrix && rule === 0 && (tall || previousTall)
        ? n / 3
        : n * 0.1
    const baseline = index === 0 ? above : Math.max(previous + step, height + above + clearance)
    previousTall = tall
    previous = baseline
    height = baseline + below
    return { cells, baseline }
  })
  const columns: string[] = []
  if (isMatrix)
    for (const col of children(get(props, 'mcs'), 'mc')) {
      const pr = get(col, 'mcPr')
      const count = Math.min(widths.length - columns.length, Number(prop(pr, 'count') ?? 1))
      for (let i = 0; i < count; i++) columns.push(prop(pr, 'mcJc') ?? 'center')
    }
  const parts: Piece[] = []
  const justify = prop(props, 'baseJc')
  const origin =
    justify === 'top'
      ? (lines[0]?.baseline ?? 0)
      : justify === 'bottom'
        ? previous
        : height / 2 - axis
  for (const { cells, baseline } of lines) {
    let x = 0
    for (const [i, cell] of cells.entries()) {
      const align = aligned ? (i % 2 ? 'left' : 'right') : columns[i]
      parts.push([
        cell,
        x + (widths[i] - cell.width) * (align === 'left' ? 0 : align === 'right' ? 1 : 0.5),
        baseline - origin,
      ])
      x += widths[i] + gap
    }
  }
  return combine(widths.reduce((s, v) => s + v, 0) + Math.max(0, widths.length - 1) * gap, parts)
}
