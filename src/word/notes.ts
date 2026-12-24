import { children, get, type NodeRef, type Parts } from '../container/package.js'
import { number, sequence, value } from './styles.js'
import type { Note } from './model.js'

// IDs link references to parts; displayed numbering follows reference order.
// Separator and continuation definitions are not ordinary document notes.
export function readNotes(pkg: Parts, main: string, body: Element, settings: NodeRef) {
  const markers = new WeakMap<Element, Note>()
  for (const kind of ['footnote', 'endnote']) {
    const part = pkg.xml(pkg.link(main, kind + 's'))
    const definitions = new Map<string, Element>()
    for (const def of children(part, kind)) {
      if ((value(def, 'type') ?? 'normal') === 'normal')
        definitions.set(value(def, 'id') ?? '', def)
    }
    const options = get(body, 'sectPr', kind + 'Pr') ?? get(settings, kind + 'Pr')
    const format = value(get(options, 'numFmt')) ?? (kind === 'footnote' ? 'decimal' : 'lowerRoman')
    let next = number(value(get(options, 'numStart')), 1)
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
  return markers
}
