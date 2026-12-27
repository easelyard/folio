import { children, get, type NodeRef, type Parts } from '../container/package.js'
import { number, value, type Font, type WordStyles } from './styles.js'
import { finishLine } from './lines.js'
import { selectionBaseline, type TextItem } from './characters.js'
import { paragraphStyle } from './paragraphStyle.js'
import { sequence } from './sequence.js'
import type { Note, Line, Paragraph } from './model.js'

// IDs link references to parts; displayed numbering follows reference order.
// Separator and continuation definitions are not ordinary document notes.
function* references(content: Element[], kind: string) {
  for (const block of content) yield* block.getElementsByTagNameNS('*', kind + 'Reference')
}

export function readNotes(
  pkg: Parts,
  main: string,
  body: Element,
  settings: NodeRef,
  sections: { props: NodeRef; content: Element[] }[],
  numbers: WeakMap<Element, number>,
) {
  const pageRefs = new Map<Note, Element>()
  const markers = new WeakMap<Element, Note>()
  // ECMA-376 §17.11.9. Special notes are referenced by ID, not position.
  const separators: { separator?: Element; continuationSeparator?: Element } = {}
  const endSeparators: typeof separators = {}
  let continuationNotice: Element | undefined
  for (const kind of ['footnote', 'endnote']) {
    const ids = new Set(children(get(settings, kind + 'Pr'), kind).map((n) => value(n, 'id')))
    const part = pkg.xml(pkg.link(main, kind + 's'))
    const definitions = new Map<string, Element>()
    for (const def of children(part, kind)) {
      const type = value(def, 'type') ?? 'normal'
      const id = value(def, 'id') ?? ''
      if (type === 'normal') definitions.set(id, def)
      else if (ids.has(id)) {
        // The outgoing notice is a story, not an inline separator mark.
        // Even an empty paragraph has an authored line height.
        if (type === 'continuationNotice' && kind === 'footnote') continuationNotice = def
        else if (type === 'separator' || type === 'continuationSeparator') {
          const mark = def.getElementsByTagNameNS('*', type)[0]
          if (kind === 'footnote') separators[type] = mark
          else endSeparators[type] = mark ?? get(def, 'p')
        }
      }
    }
    if (!body.getElementsByTagNameNS('*', kind + 'Reference').length) continue
    const seen = new Map<string, Note>()
    // Word reads numbering from the section containing each reference.
    // A continuous sequence counts earlier references even across restarts.
    for (const { props, content } of sections) {
      const options = get(props, kind + 'Pr')
      const format =
        value(get(options, 'numFmt')) ?? (kind === 'footnote' ? 'decimal' : 'lowerRoman')
      const restart = value(get(options, 'numRestart'))
      const perPage = kind === 'footnote' && restart === 'eachPage'
      let next =
        number(value(get(options, 'numStart')), 1) + (restart === 'eachSect' ? 0 : seen.size)
      for (const ref of references(content, kind)) {
        const id = value(ref, 'id')
        if (!id) continue
        let note = seen.get(id)
        if (!note) {
          const def = definitions.get(id)
          // Per-page sequences always begin at one, even with numStart.
          const n = perPage ? (numbers.get(ref) ?? 1) : next++
          note = { label: sequence(n, format), body: def, end: kind === 'endnote' }
          if (perPage) pageRefs.set(note, ref)
          seen.set(id, note)
          if (def) {
            const marks = def.getElementsByTagNameNS('*', kind + 'Ref')
            for (const mark of marks) markers.set(mark, note)
            // Some producers omit the automatic marker from the definition.
            const first = get(def, 'p')
            if (!marks.length && first && !value(ref, 'customMarkFollows')) markers.set(first, note)
          }
        }
        markers.set(ref, note)
      }
    }
  }
  return { markers, separators, endSeparators, continuationNotice, pageRefs }
}

// Top above the baseline and stroke thickness in ems, measured
// independently from Word separators at multiple sizes.
function ruleMetrics({ family, alias, bold }: Font['identity']) {
  if (!alias) {
    if (family === 'Calibri') return [0.25, bold ? 0.09 : 0.065]
    if (family === 'Cambria') return [0.248, 0.049]
    if (family === 'Aptos') return [0.356, 0.049]
    if (family === 'Georgia') return bold ? [0.305, 0.058] : [0.29, 0.049]
    if (family === 'Verdana') return [0.33, 0.059]
    if (family === 'SimSun') return [0.25, 0.049]
    if (family === 'MS Mincho') return [0.258, 0.051]
    if (family === 'Yu Mincho Demibold') return [0.404, 0.046]
    if (family === 'Yu Mincho' || family === 'Yu Gothic') return [0.419, 0.046]
  }
  return [0.26, 0.049]
}

// The separator is a rule in a styled paragraph with its own before/after
// space. It contributes no searchable text.
export function noteRule(
  mark: NodeRef,
  styles: WordStyles,
  width: number,
  pitch: number,
  normal?: NodeRef,
  vertical = false,
): (Line & { clearance: number }) | undefined {
  const p = mark ? mark.closest('*|p') : normal
  if (!p) return
  const { metrics, pagination, left, first, runs, gridFit } = paragraphStyle(
    styles,
    p,
    width,
    pitch,
    [],
    vertical,
  )
  const rp = get(mark?.parentElement, 'rPr')
  if (rp) metrics.base = styles.font(styles.run(rp, runs), false)
  // An implicit separator inherits Normal indents and alignment.
  // Its line is single spaced without paragraph gaps.
  if (!mark) {
    metrics.rule = 'auto'
    metrics.spacing = undefined
    pagination.before = 0
    pagination.after = 0
  }
  // An endnote separator starts a fresh story. Only its trailing
  // spacing separates the rule from the first note.
  if (p.parentElement?.localName === 'endnote') pagination.before = 0
  // Both separator marks occupy up to two inches. Reuse the line's
  // baseline and alignment without emitting searchable text.
  const font = metrics.base
  const x = left + first
  const length = Math.max(0, Math.min(2 * 96, metrics.end - x))
  const cell: TextItem = { kind: 'text', text: '', font, x, y: 0, width: length, height: font.size }
  const line = finishLine([cell], x + length, true, false, { ...metrics, grid: 0 })
  const height = pagination.before + line.height + pagination.after
  const baseline = pagination.before + cell.y + selectionBaseline(font.size)
  const [rise, stroke] = ruleMetrics(font.identity)
  const weight = font.size * stroke
  const y = baseline - font.size * rise
  return {
    height,
    clearance: gridFit && length > 0 && y > 0 && y + weight <= height ? y : 0,
    items:
      mark?.localName === 'p'
        ? []
        : [{ kind: 'rect', x: cell.x, y, width: length, height: weight, fill: font.ink }],
  }
}

// A note may continue at any legal paragraph line boundary. Bundle the
// first and last pairs for widow control, or the entire kept paragraph.
// Keep spacing with its line so a gap cannot start a continuation page.
export function noteFragments(p: Paragraph, capacity: number) {
  const fragments: Line[] = []
  let current: Line = { height: 0, items: [] }
  for (const [i, line] of p.lines.entries()) {
    const before = i === 0 ? p.before : 0
    const after = i === p.lines.length - 1 ? p.after : 0
    const height = before + line.height + after
    const keep = p.together || (p.widow && (i === 1 || i === p.lines.length - 1))
    if (i && (!keep || current.height + height > capacity)) {
      fragments.push(current)
      current = { height: 0, items: [] }
    }
    for (const item of line.items)
      current.items.push({ ...item, y: item.y + before + current.height })
    current.height += height
  }
  fragments.push(current)
  return fragments
}
