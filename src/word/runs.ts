import { explicitSymbol } from '../fonts/symbols.js'
import type { Note } from './model.js'
import { supportedMath } from '../drawing/math.js'
import { children, get, type NodeRef } from '../container/package.js'
import { edge } from './borders.js'
import { enabled, property, value, setting, type WordStyles, type Font } from './styles.js'

export function* blocks(parent: NodeRef, depth = 0): Generator<Element> {
  if (depth > 40) throw Error('Excessive document nesting')
  for (const n of children(parent)) {
    if (['p', 'tbl', 'sectPr'].includes(n.localName)) yield n
    else if (['sdt', 'sdtContent', 'customXml', 'ins', 'moveTo'].includes(n.localName))
      yield* blocks(n, depth + 1)
  }
}

export type Inline =
  | { kind: 'math'; node: Element }
  | { kind: 'text'; text: string; font: Font; field?: string; note?: Note; split?: boolean }
  | { kind: 'content'; text: string; latin: Font; asian: Font; fit?: NodeRef }
  | { kind: 'tab'; font: Font }
  | { kind: 'break'; page: boolean; column: boolean }
  | { kind: 'hint' }
  | { kind: 'drawing'; node: Element; font: Font }

const fieldName = (code: string) =>
  /^\s*(PAGE|NUMPAGES|SECTIONPAGES)\b/i.exec(code)?.[1].toUpperCase()

function* inline(parent: NodeRef, depth = 0): Generator<Element> {
  if (depth > 40) throw Error('Excessive inline nesting')
  for (const n of children(parent)) {
    if (['r', 'oMath', 'oMathPara'].includes(n.localName)) yield n
    else if (n.localName === 'fldSimple' && fieldName(value(n, 'instr') ?? '')) yield n
    else if (n.localName === 'AlternateContent') {
      const choice = get(n, 'Choice'),
        fallback = get(n, 'Fallback')
      const useFallback =
        choice?.getElementsByTagNameNS('*', 'oMath').length && !supportedMath(choice)
      yield* inline(useFallback && fallback ? fallback : (choice ?? fallback), depth + 1)
    } else if (
      [
        'hyperlink',
        'sdt',
        'sdtContent',
        'smartTag',
        'ins',
        'moveTo',
        'customXml',
        'fldSimple',
        'dir',
        'bdo',
      ].includes(n.localName)
    )
      yield* inline(n, depth + 1)
  }
}

export function descendant(n: Element, tag: string) {
  return n.getElementsByTagNameNS('*', tag)[0]
}

export function wordShape(drawing: Element) {
  const anchor = get(drawing, 'anchor')
  const shape = get(anchor ?? get(drawing, 'inline'), 'graphic', 'graphicData', 'wsp')
  const props = get(shape, 'spPr')
  if (!get(props, 'prstGeom') && !get(props, 'custGeom')) return
  // A Word text box is a separate story. Keep the text fallback for inline
  // boxes and for nested text boxes, which w:txbxContent does not permit.
  if (
    get(shape, 'txbx') &&
    (!anchor || !get(shape, 'txbx', 'txbxContent') || drawing.closest('*|txbxContent'))
  )
    return
  return shape
}

// Resolve the Word run cascade and field markers before measuring the line.
// Stream complete text runs so tokenization need not allocate a DOM-sized list.
export function* paragraphRuns(
  p: Element,
  runs: NodeRef[],
  styles: WordStyles,
  notes: WeakMap<Element, Note>,
  rtl = false,
): Generator<Inline> {
  let instruction = '',
    reading = false,
    field: string | undefined
  for (const r of inline(p)) {
    if (r.localName === 'oMath' || r.localName === 'oMathPara') {
      yield { kind: 'math', node: r }
      continue
    }
    // A simple page field represents one value, whether its cache has
    // no runs, one run, or several. Retain the result's run formatting.
    if (r.localName === 'fldSimple') {
      if (reading) continue
      const cached = descendant(r, 't')
      const rp = styles.run(get(cached?.parentElement ?? get(r, 'r'), 'rPr'), runs)
      if (!enabled(property(rp, 'vanish')))
        yield {
          kind: 'text',
          text: cached?.textContent || '1',
          font: styles.font(rp, false, r.parentElement?.localName === 'hyperlink'),
          field: fieldName(value(r, 'instr') ?? ''),
        }
      continue
    }
    const rp = styles.run(get(r, 'rPr'), runs)
    if (enabled(property(rp, 'vanish'))) continue
    const link = r.parentElement?.localName === 'hyperlink'
    const latin = styles.font(rp, false, link)
    const asian = styles.font(rp, true, link)
    const border = edge(styles, rp, 'bdr')
    if (border?.width) latin.border = asian.border = border
    // Word ignores vertCompress, and fitText or combine takes precedence
    // over run rotation (MS-OI29500 §2.1.75).
    const on = (key: string) =>
      ['true', '1', 'on'].includes(setting(rp, 'eastAsianLayout', key) ?? '')
    const fit = property(rp, 'fitText')
    const rotate = on('vert') && !on('combine') && !fit && rtl === enabled(property(rp, 'rtl'))
    for (let n of children(r)) {
      if (n.localName === 'AlternateContent') {
        const choice = get(n, 'Choice') ?? get(n, 'Fallback')
        const drawing = get(choice, 'drawing')
        const fallback = get(n, 'Fallback')?.firstElementChild
        if (
          drawing &&
          (wordShape(drawing) ||
            ['blipFill', 'chart', 'relIds', 'txbxContent'].some((name) =>
              descendant(drawing, name),
            ))
        )
          n = drawing
        else if (fallback) n = fallback
      }
      switch (n.localName) {
        case 'footnoteReference':
        case 'endnoteReference':
        case 'footnoteRef':
        case 'endnoteRef': {
          const note = notes.get(n)
          if (note) {
            const reference = n.localName.endsWith('Reference')
            const superscript = reference || setting(rp, 'vertAlign') === 'superscript'
            const font = styles.font(rp, false, false, superscript)
            yield {
              kind: 'text',
              text: note.label,
              font,
              split: false,
              note: reference ? note : undefined,
            }
          }
          break
        }

        case 'lastRenderedPageBreak':
          yield { kind: 'hint' }
          break
        case 'fldChar': {
          const kind = value(n, 'fldCharType')
          if (kind === 'begin') {
            instruction = ''
            reading = true
          } else if (kind === 'separate') {
            reading = false
            field = fieldName(instruction)
          } else if (kind === 'end') {
            if (field || (reading && fieldName(instruction)))
              yield { kind: 'text', text: '1', font: latin, field: field ?? fieldName(instruction) }
            reading = false
            field = undefined
          }
          break
        }
        case 'instrText':
          instruction += n.textContent ?? ''
          break
        case 't': {
          if (reading) break
          if (field) {
            yield { kind: 'text', text: n.textContent || '1', font: latin, field }
            field = undefined
            break
          }

          yield {
            kind: 'content',
            text: n.textContent ?? '',
            latin: rotate ? { ...latin, vertical: true } : latin,
            asian: rotate ? { ...asian, vertical: true } : asian,
            fit,
          }
          break
        }
        case 'tab':
          yield { kind: 'tab', font: latin }
          break
        case 'noBreakHyphen':
          yield { kind: 'text', text: '‑', font: latin }
          break
        case 'sym': {
          const symbol = parseInt(value(n, 'char') ?? '', 16)
          if (symbol >= 0 && symbol <= 0x10ffff)
            yield {
              kind: 'text',
              text: explicitSymbol(symbol, value(n, 'font')),
              font: latin,
            }
          break
        }
        case 'br':
        case 'cr':
          yield {
            kind: 'break',
            page: value(n, 'type') === 'page',
            column: value(n, 'legacyColumn') === '1',
          }
          break
        case 'object':
        case 'pict':
        case 'drawing':
          yield { kind: 'drawing', node: n, font: asian }
          break
      }
    }
  }
}
