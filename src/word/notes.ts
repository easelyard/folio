import { children, get, type NodeRef, type Parts } from '../container/package.js'
import { number, setting, value, type WordStyles } from './styles.js'
import { finishLine } from './lines.js'
import { paragraphStyle } from './paragraphStyle.js'
import { sequence } from './sequence.js'
import type { Note, Line, Paragraph } from './model.js'

// IDs link references to parts; displayed numbering follows reference order.
// Separator and continuation definitions are not ordinary document notes.
export function readNotes(pkg: Parts, main: string, body: Element, settings: NodeRef) {
  const markers = new WeakMap<Element, Note>()
  // ECMA-376 §17.11.9. Special notes are referenced by ID, not position.
  const ids = new Set(children(get(settings, 'footnotePr'), 'footnote').map((n) => value(n, 'id')))
  const separators: { separator?: Element; continuationSeparator?: Element } = {}
  let continuationNotice: Element | undefined
  for (const kind of ['footnote', 'endnote']) {
    const part = pkg.xml(pkg.link(main, kind + 's'))
    const definitions = new Map<string, Element>()
    for (const def of children(part, kind)) {
      const type = value(def, 'type') ?? 'normal'
      const id = value(def, 'id') ?? ''
      if (type === 'normal') definitions.set(id, def)
      else if (kind === 'footnote' && ids.has(id)) {
        // The outgoing notice is a story, not an inline separator mark.
        // Even an empty paragraph has an authored line height.
        if (type === 'continuationNotice') continuationNotice = def
        else if (type === 'separator' || type === 'continuationSeparator')
          separators[type] = def.getElementsByTagNameNS('*', type)[0]
      }
    }
    const options = [get(body, 'sectPr', kind + 'Pr'), get(settings, kind + 'Pr')]
    const format = setting(options, 'numFmt') ?? (kind === 'footnote' ? 'decimal' : 'lowerRoman')
    let next = number(setting(options, 'numStart'), 1)
    const seen = new Map<string, Note>()
    for (const ref of body.getElementsByTagNameNS('*', kind + 'Reference')) {
      const id = value(ref, 'id')
      if (!id) continue
      let note = seen.get(id)
      if (!note) {
        const def = definitions.get(id)
        note = { label: sequence(next++, format), body: def, end: kind === 'endnote' }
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
  return { markers, separators, continuationNotice }
}

// The separator is a rule in a styled paragraph with its own before/after
// space. It contributes no searchable text.
export function footnoteRule(
  mark: NodeRef,
  styles: WordStyles,
  width: number,
  pitch: number,
): (Line & { clearance: number }) | undefined {
  const p = mark?.closest('*|p')
  if (!p || !mark) return
  const { metrics, pagination, left, first, runs, gridFit } = paragraphStyle(
    styles,
    p,
    width,
    pitch,
    [],
  )
  const rp = get(mark.parentElement, 'rPr')
  if (rp) metrics.base = styles.font(styles.run(rp, runs), false)
  // The rule shares the footnote story's natural pitch. The body grid
  // still controls whether its unused leading can enter the clearance.
  const line = finishLine([], 0, true, false, { ...metrics, grid: 0 })
  const height = pagination.before + line.height + pagination.after
  const room = Math.max(0, metrics.end - left - first)
  const length = mark.localName === 'continuationSeparator' ? room : Math.min(160, room / 3)
  const x =
    left +
    first +
    (metrics.align === 'center'
      ? (room - length) / 2
      : metrics.align === 'right' || metrics.align === 'end'
        ? room - length
        : 0)
  const y = pagination.before + (line.height - 1) / 2
  return {
    height,
    clearance: gridFit && length > 0 && y > 0 && y + 1 <= height ? y : 0,
    items: [{ kind: 'rect', x, y, width: length, height: 1, fill: metrics.base.ink }],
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
