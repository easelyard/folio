import type { Cell } from '../../api.js'
import { type diagonalLine, rotationAxes } from './layout.js'

export type Diagonal = { label: HTMLElement; cos: number; sin: number }

// A centerline leaves no clearance for the corners of a rotated block.
// Try one narrower width only when text actually crosses a cell edge.
export function fitDiagonals(diagonals: Diagonal[]) {
  if (!diagonals.length) return
  const range = document.createRange()
  function clipped(label: HTMLElement, initial = false) {
    const parent = label.parentElement!
    const box = parent.getBoundingClientRect()
    // Ignore less than a grid step of rounding on the original label.
    const tolerance = initial ? box.width / (2 * parseFloat(parent.style.width)) : 0
    range.selectNodeContents(label)
    const text = range.getBoundingClientRect()
    return (
      text.left < box.left - tolerance ||
      text.right > box.right + tolerance ||
      text.top < box.top - tolerance ||
      text.bottom > box.bottom + tolerance
    )
  }
  const retry: { label: HTMLElement; previous: string; limit: number }[] = []
  for (const { label, cos, sin } of diagonals) {
    if (!clipped(label, true)) continue
    // The two 100% grid tracks resolve to the inner size, after borders
    // and indents. A new break needs room for at least two lines.
    const cell = getComputedStyle(label.parentElement!)
    const w = parseFloat(cell.gridTemplateColumns)
    const h = parseFloat(cell.gridTemplateRows)
    const text = getComputedStyle(label)
    const depth = Math.max(parseFloat(text.height), 2 * parseFloat(text.lineHeight))
    const limit = Math.min((w - depth * sin) / cos, (h - depth * cos) / sin)
    const previous = label.style.maxWidth
    if (limit > 0 && limit < parseFloat(previous)) retry.push({ label, previous, limit })
  }
  // Batch reads and writes. If the new lines are too tall, undo the change.
  for (const { label, limit } of retry) {
    label.style.maxWidth = limit + 'px'
    label.style.whiteSpace = 'break-spaces'
  }
  const failed = retry.filter(({ label }) => clipped(label))
  for (const { label, previous } of failed) {
    label.style.maxWidth = previous
    label.style.whiteSpace = ''
  }
}

// Orient only the label. The cell keeps its borders, hit area and pane clips.
export function orientLabel(
  box: HTMLElement,
  rotation: number,
  width: number,
  height: number,
  cell: Cell,
  diagonals: Diagonal[],
  line?: ReturnType<typeof diagonalLine>,
) {
  const label = document.createElement('span')
  const horizontal = box.style.textAlign
  const vertical = box.style.verticalAlign
  const wrap = box.style.whiteSpace === 'pre-wrap'
  box.style.gridTemplate = '100% / 100%'
  label.style.justifySelf = horizontal === 'center' || horizontal === 'right' ? horizontal : 'left'
  label.style.alignSelf = vertical === 'top' ? 'start' : vertical === 'middle' ? 'center' : 'end'
  label.style.width = 'max-content'
  if (line) line.paint(label)
  else if (rotation === 255) {
    // Stack upright graphemes in a single selectable text flow. A fixed
    // height wraps into columns. Hard line breaks also start new columns.
    // Explicit lines of a wrapped stack read from left to right.
    label.style.writingMode = wrap && /[\r\n]/.test(cell.text) ? 'vertical-lr' : 'vertical-rl'
    label.style.textOrientation = 'upright'
    label.style.lineBreak = 'anywhere'
    label.style.textAlign = label.style.alignSelf
    label.style.height = wrap ? '100%' : 'max-content'
    label.style.minHeight = '0'
  } else {
    // Values 1..90 turn counterclockwise, 91..180 turn clockwise.
    const { angle, cos, sin } = rotationAxes(rotation)
    // Use the length of a line through the center as an approximate wrap limit.
    if (wrap) {
      label.style.maxWidth = Math.min(width / cos, height / sin) + 'px'
      if (cos && !cell.rowSpan && cell.text) diagonals.push({ label, cos, sin })
    }
    // A rotated w by h label occupies (w cos + h sin) by (h cos + w sin).
    // Offset its center by half the change along each aligned edge. A
    // quarter turn swaps the percentage axes without forcing DOM layout.
    const x = horizontal === 'center' ? 0 : horizontal === 'right' ? -50 : 50
    const y = vertical === 'middle' ? 0 : vertical === 'top' ? 50 : -50
    label.style.transform =
      `translate(${x * (cos - 1)}%, ${y * (cos - 1)}%) ` +
      `rotate(90deg) translate(${y * sin}%, ${-x * sin}%) rotate(${angle - 90}deg)`
  }
  box.append(label)
  return label
}
