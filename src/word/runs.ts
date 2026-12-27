import { explicitSymbol, symbolSlot } from '../fonts/symbols.js'
import type { Note, PageField } from './model.js'
import { supportedMath } from '../drawing/math.js'
import { children, get, rel, type NodeRef } from '../container/package.js'
import { edge } from './borders.js'
import { enabled, property, runSize, value, setting, type WordStyles, type Font } from './styles.js'

// A row or a cell can have the same transparent wrappers as a
// paragraph. Stop at the requested level so nested tables stay local.
export function* blocks(parent: NodeRef, member?: 'tr' | 'tc', depth = 0): Generator<Element> {
  if (depth > 40) throw Error('Excessive document nesting')
  for (const n of children(parent)) {
    if (member ? n.localName === member : ['p', 'tbl', 'sectPr'].includes(n.localName)) yield n
    else if (['sdt', 'sdtContent', 'customXml', 'ins', 'moveTo'].includes(n.localName))
      yield* blocks(n, member, depth + 1)
  }
}

export type Inline =
  | { kind: 'math'; node: Element }
  | { kind: 'text'; text: string; font: Font; field?: PageField; note?: Note; split?: boolean }
  | {
      kind: 'content'
      text: string
      latin: Font
      asian: Font
      fit?: NodeRef
      latinOnly?: boolean
      noBreakHyphen?: boolean
      slot?: (segment: string) => Font
    }
  | { kind: 'tab'; font: Font; pageRef?: boolean; position?: Element }
  | { kind: 'break'; page: boolean; column: boolean; font: Font }
  | { kind: 'hint' }
  | { kind: 'drawing'; node: Element; font: Font; latin: Font }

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

// A TOC result can span paragraphs, which pagination can measure out of
// order. Index its local links and page separators once per story.
const tocCache = new WeakMap<Element, WeakSet<Element>>()
const storySelector = '*|body,*|tc,*|hdr,*|ftr,*|footnote,*|endnote,*|txbxContent'
function tocTargets(p: Element) {
  const story = p.closest(storySelector) ?? p
  const cached = tocCache.get(story)
  if (cached) return cached
  const targets = new WeakSet<Element>()
  tocCache.set(story, targets)
  if (!descendant(story, 'instrText') && !descendant(story, 'fldSimple')) return targets

  const fields: string[] = []
  const pending: Element[] = []
  let depth = 0
  function mark(n: Element) {
    if (depth) pending.push(n)
    else targets.add(n)
  }
  for (const block of blocks(story)) {
    if (block.localName !== 'p') continue
    // Outside an open field only a field start can introduce a TOC.
    if (!fields.length && !descendant(block, 'fldChar') && !descendant(block, 'fldSimple')) continue
    let simple: Element | undefined, tab: Element | undefined, pageRef: Element | undefined
    for (const n of block.querySelectorAll(
      '*|fldChar,*|instrText,*|fldSimple,*|hyperlink,*|r > *|tab,*|r > *|t,*|br,*|cr,*|drawing',
    )) {
      if (n.closest('*|del,*|moveFrom') || n.closest('*|p') !== block) continue
      if (simple && !simple.contains(n)) simple = undefined
      const tag = n.localName
      if (tag === 'instrText') {
        const i = fields.length - 1
        if (i >= 0 && fields[i].length < 64) fields[i] += (n.textContent ?? '').slice(0, 64)
      } else if (tag === 'fldChar' || tag === 'fldSimple') {
        const kind = value(n, 'fldCharType')
        if (kind === 'begin') fields.push('')
        else if (kind === 'end') {
          if (depth && fields.length === depth) {
            for (const target of pending) targets.add(target)
            pending.length = depth = 0
          }
          fields.pop()
          tab = pageRef = undefined
        } else if (kind === 'separate' || tag === 'fldSimple') {
          const code = (tag === 'fldSimple' ? value(n, 'instr') : fields.at(-1)) ?? ''
          if (!depth && /^\s*TOC\b/i.test(code)) {
            if (tag === 'fldSimple') simple = n
            else depth = fields.length
          }
          if (tab && /^\s*PAGEREF\b/i.test(code)) pageRef = tag === 'fldSimple' ? n : block
          else tab = pageRef = undefined
        }
      } else if (depth || simple) {
        if (tag === 'hyperlink') {
          if (value(n, 'anchor') && !rel(n)) mark(n)
        } else if (tag !== 't' || n.textContent?.trim()) {
          if (tag === 't' && tab && pageRef?.contains(n)) mark(tab)
          tab = tag === 'tab' ? n : undefined
          pageRef = undefined
        }
      }
    }
  }
  return targets
}

export function wordShape(drawing: Element) {
  const anchor = get(drawing, 'anchor')
  const data = get(anchor ?? get(drawing, 'inline'), 'graphic', 'graphicData')
  const group = anchor && get(data, 'wgp')
  if (group && !drawing.closest('*|txbxContent')) return group
  const shape = get(data, 'wsp')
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

// A text box has its own paragraphs. Use the same inline traversal as
// the layout pass to skip deleted text and inactive compatibility branches.
export function indentSize(p: Element, styles: WordStyles, runs: NodeRef[]) {
  for (const r of inline(p)) {
    if (r.localName !== 'r') continue
    if (!get(r, 't')?.textContent && (styles.legacy || value(get(r, 'br'), 'type') !== 'page'))
      continue
    const props = styles.run(get(r, 'rPr'), runs)
    if (enabled(property(props, 'vanish'))) continue
    const em = runSize(props).em
    if (styles.legacy) return em
    const percent = Number(setting(props, 'w')?.replace(/%$/, ''))
    return percent >= 1 && percent <= 600 ? (em * percent) / 100 : em
  }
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
  const toc =
    !styles.legacy && (descendant(p, 'hyperlink') || descendant(p, 'tab'))
      ? tocTargets(p)
      : undefined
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
      const name = fieldName(value(r, 'instr') ?? '')
      if (!name) continue
      const cached = descendant(r, 't')
      const rp = styles.run(get(cached?.parentElement ?? get(r, 'r'), 'rPr'), runs)
      if (!enabled(property(rp, 'vanish')))
        yield {
          kind: 'text',
          text: cached?.textContent || '1',
          font: styles.font(rp, false, r.parentElement?.localName === 'hyperlink'),
          field: { name, source: r },
        }
      continue
    }
    const direct = get(r, 'rPr')
    const rp = styles.run(direct, runs)
    if (enabled(property(rp, 'vanish'))) continue
    const tocLink = toc?.has(r.closest('*|hyperlink') ?? r)
    const link = !tocLink && r.parentElement?.localName === 'hyperlink'
    // Word ignores vertCompress, and fitText or combine takes precedence
    // over run rotation (MS-OI29500 §2.1.75).
    const on = (key: string) =>
      ['true', '1', 'on'].includes(setting(rp, 'eastAsianLayout', key) ?? '')
    const fit = property(rp, 'fitText')
    const rotate = on('vert') && !on('combine') && !fit && rtl === enabled(property(rp, 'rtl'))
    const { latin, asian, latinOnly, slot } = styles.runFonts(rp, link, rotate)
    if (tocLink) {
      // Print the paragraph's ink and direct overrides, retaining the
      // character style's other attributes and the cached result text.
      const { ink, underline, underlineColor } = styles.font([direct, ...runs], false)
      for (const font of [latin, asian]) Object.assign(font, { ink, underline, underlineColor })
    }
    const border = edge(styles, rp, 'bdr')
    if (border?.width) latin.border = asian.border = border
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
            // An unstyled OOXML reference remains on the text baseline.
            const superscript =
              (reference && styles.legacy) || setting(rp, 'vertAlign') === 'superscript'
            const font = styles.font(rp, false, false, superscript)
            yield {
              kind: 'text',
              text: note.label,
              // An automatic label precedes the note's authored leading spaces.
              // In the body the same number is an inline reference.
              font: reference ? font : { ...font, noteMark: true },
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
            const name = field ?? (reading ? fieldName(instruction) : undefined)
            if (name) yield { kind: 'text', text: '1', font: latin, field: { name, source: n } }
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
            yield {
              kind: 'text',
              text: n.textContent || '1',
              font: latin,
              field: { name: field, source: n },
            }
            field = undefined
            break
          }

          yield {
            kind: 'content',
            text: n.textContent ?? '',
            latin: rotate ? { ...latin, vertical: true } : latin,
            asian: rotate ? { ...asian, vertical: true } : asian,
            fit,
            latinOnly,
            slot,
          }
          break
        }
        case 'tab':
          yield { kind: 'tab', font: latin, pageRef: toc?.has(n) }
          break
        case 'ptab':
          yield { kind: 'tab', font: latin, position: n }
          break
        case 'noBreakHyphen':
          yield { kind: 'content', text: '‑', latin, asian, noBreakHyphen: true }
          break
        case 'sym': {
          const symbol = parseInt(value(n, 'char') ?? '', 16)
          const name = value(n, 'font')
          if (symbol >= 0 && symbol <= 0x10ffff)
            yield {
              kind: 'text',
              text: explicitSymbol(symbol, name),
              // A symbol code selects a glyph directly, even when its
              // Unicode substitute happens to be a lowercase letter.
              font: styles.symbolFont(
                latin.caps ? { ...latin, caps: undefined } : latin,
                symbolSlot(symbol, name),
              ),
            }
          break
        }
        case 'br':
        case 'cr':
          yield {
            kind: 'break',
            font: latin,
            page: value(n, 'type') === 'page',
            column: value(n, 'type') === 'column' || value(n, 'legacyColumn') === '1',
          }
          break
        case 'object':
        case 'pict':
        case 'drawing':
          yield { kind: 'drawing', node: n, font: asian, latin }
          break
      }
    }
  }
}
