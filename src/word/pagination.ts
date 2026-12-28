import { besideTables, floatingFrame, type Exclusion } from './floatingTables.js'
import { paragraphFrames, placeFrame, type TextFrame } from './frames.js'
import { drawingArea, drawingBands, drawingDepth, precedingText } from './drawingWrap.js'
import { sectionColumns, columnWidths, balanceColumns } from './columns.js'
import { FeatureHost } from './features.js'
import { pageBorder } from './borders.js'
import { sequence } from './sequence.js'
import type { FieldValues, Item, Line, Paragraph, Note } from './model.js'
import type { PageSize } from '../api.js'
import { pageDecorations, storyLines, type Decoration } from './stories.js'
import { readNotes, noteRule } from './notes.js'
import { children, get, num, px, rel, yes, type NodeRef, type Parts } from '../container/package.js'
import { WordStyles, enabled, number, twips, value } from './styles.js'
import { halfWordUnit, snapWordLength } from './typography.js'
import { Layout } from './paragraph.js'
import { vmlFrame } from './vml.js'
import { blocks } from './runs.js'
import {
  rowBoundaries,
  rowStart,
  tableRows,
  splitRow,
  type TableRow,
  type RowFragment,
} from './table.js'

interface Section {
  props: NodeRef
  content: Element[]
  headers: Map<string, string>
  footers: Map<string, string>
  count: number
}

function sections(pkg: Parts, path: string, body: Element) {
  const result: Section[] = []
  const headers = new Map<string, string>(),
    footers = new Map<string, string>()
  let content: Element[] = []
  function end(props: NodeRef) {
    for (const n of children(props)) {
      const type = value(n, 'type') ?? 'default'
      if (n.localName === 'headerReference') headers.set(type, pkg.link(path, undefined, rel(n)))
      if (n.localName === 'footerReference') footers.set(type, pkg.link(path, undefined, rel(n)))
    }
    result.push({ props, content, headers: new Map(headers), footers: new Map(footers), count: 0 })
    content = []
  }
  for (const n of blocks(body)) {
    if (n.localName === 'sectPr') end(n)
    else {
      content.push(n)
      const section = get(n, 'pPr', 'sectPr')
      if (section) end(section)
    }
  }
  if (content.length || !result.length) end(undefined)
  return result
}

function paper(section: Section) {
  const size = get(section.props, 'pgSz'),
    margins = get(section.props, 'pgMar')
  const dimension = (key: string, fallback: number) =>
    Math.max(96, Math.min(6000, twips(value(size, key), fallback)))
  const width = dimension('w', 816),
    height = dimension('h', 1056)
  const margin = (key: string, limit: number, fallback = 96) =>
    Math.min(limit * 0.45, Math.abs(twips(value(margins, key), fallback)))
  const left = margin('left', width),
    right = margin('right', width)
  const top = margin('top', height),
    bottom = margin('bottom', height)
  const grid = get(section.props, 'docGrid')
  // ECMA-376 §17.6.5: an omitted type disables even a stored line pitch.
  const gridType = value(grid, 'type') ?? 'default'
  return {
    width,
    height,
    left,
    right,
    top,
    bottom,
    content: width - left - right,
    header: margin('header', height, 48),
    footer: margin('footer', height, 48),
    pitch: ['lines', 'linesAndChars', 'snapToChars'].includes(gridType)
      ? twips(value(grid, 'linePitch'))
      : 0,
  }
}

export type Sheet = ReturnType<typeof paper>

export interface PaperPage {
  // The body uses logical coordinates. Decorations stay in paper space.
  vertical?: { left: number; width: number; physical: Item[] }
  frames?: TextFrame[]
  size: PageSize
  items: Item[]
  header: Item[]
  footer: Item[]
  notes: Line[]
  noteHeight: number
  noteTop?: number
  noteLeft: number
  number: number
  even: boolean
  section: Section
  start: number
  end: number
  exclusions?: Exclusion[]
  drawings?: Exclusion[]
  floatBottom?: number
}

// Leave room for font overhang, descenders and borders when folding.
function includeInk(page: PaperPage, box: Item, column: boolean) {
  const pad = box.kind === 'text' ? box.font.size * 0.3 + 2 : 2
  const top = column ? box.x : box.y
  const depth = column ? box.width : box.height
  page.size.top = Math.max(0, Math.min(page.size.top, top - pad))
  page.size.bottom = Math.max(0, Math.min(page.size.bottom, page.size.height - top - depth - pad))
}

function place(page: PaperPage, items: Item[], x: number, y: number, physical = false) {
  const target = physical && page.vertical ? page.vertical.physical : page.items
  const column = !physical && page.vertical
  for (const item of items) {
    const box = { ...item, x: item.x + x, y: item.y + y }
    target.push(box)
    if (
      item.kind === 'text' &&
      !item.text.trim() &&
      !item.font.background &&
      !item.font.underline &&
      !item.font.strike
    )
      continue
    includeInk(page, box, !!column)
  }
}

// Section numbering applies to PAGE. Counts stay decimal unless the
// field's own general format switch requests another representation.
function pageFields(page: PaperPage, total: number, section: number): FieldValues {
  const format = value(get(page.section.props, 'pgNumType'), 'fmt') ?? 'decimal'
  return (field) => {
    const n = field.name === 'PAGE' ? page.number : field.name === 'NUMPAGES' ? total : section
    const type = field.format ?? (field.name === 'PAGE' ? format : 'decimal')
    if (
      type === 'decimal' ||
      type === 'decimalZero' ||
      ((type === 'upperLetter' || type === 'lowerLetter') && n > 0) ||
      ((type === 'upperRoman' || type === 'lowerRoman') && n > 0 && n < 4000)
    )
      return sequence(n, type)
    return field.cached
  }
}

interface Counts {
  total: number
  sections: number[]
  notes: WeakMap<Element, number>
  fields?: WeakMap<Element, string>
}

export function paginate(pkg: Parts, path: string, body: Element) {
  let counts: Counts | undefined
  // A wrapped field can consume body space. Allow a corrected pass and
  // one further pass if the new page count changes the field width again.
  for (let pass = 0; ; pass++) {
    const host = new FeatureHost(),
      notes = new FeatureHost()
    try {
      const result = paginateBody(pkg, path, body, host, notes, counts)
      if (!result.retry || pass === 2) return result.output
      counts = result.retry
    } finally {
      host.close()
      notes.close()
    }
  }
}

function paginateBody(
  pkg: Parts,
  path: string,
  body: Element,
  host: FeatureHost,
  notes: FeatureHost,
  counts?: Counts,
) {
  const settings = pkg.xml(pkg.link(path, 'settings'))
  const parts = sections(pkg, path, body)
  const noteNumbers = counts?.notes ?? new WeakMap<Element, number>()
  const { markers, separators, endSeparators, continuationNotice, pageRefs } = readNotes(
    pkg,
    path,
    body,
    settings,
    parts,
    noteNumbers,
  )
  const splitMark = enabled(get(settings, 'compat', 'splitPgBreakAndParaMark'))
  const layout = new Layout(new WordStyles(pkg, path), markers, splitMark, host)
  const hasFrames = !layout.styles.legacy && body.querySelector('*|framePr')
  const wrapped =
    !layout.styles.legacy &&
    body.querySelector('*|wrapSquare,*|wrapTopAndBottom,*|wrapTight,*|wrapThrough')
  // With HTML auto spacing disabled, Word uses the authored values
  // and adds adjacent margins instead of collapsing them.
  const paragraphGap = (after: number, before: number) =>
    layout.styles.additiveSpacing ? after + before : Math.max(after, before)
  // ECMA-376 §17.6.5: table cells opt in to the section's line grid.
  const gridInTables = enabled(get(settings, 'compat', 'adjustLineHeightInTable'))
  const noteLayout = new Layout(new WordStyles(pkg, path), markers, false, notes)
  layout.fields = noteLayout.fields = counts?.fields
  // Without an authored separator Word uses a Normal paragraph.
  const normalParagraph =
    !noteLayout.styles.legacy && (pkg.link(path, 'footnotes') || pkg.link(path, 'endnotes'))
      ? body.ownerDocument.createElement('p')
      : undefined
  const scheduled = new Set<Note>()
  const endnotes: Element[] = []
  const sectionNotes = value(get(settings, 'endnotePr', 'pos')) === 'sectEnd'
  const measureDecoration = pageDecorations(pkg, layout)
  const placements = new Map<Item[], Decoration>()
  let resized = false
  const notices = new Map<string, Line[]>()
  const evenOdd = enabled(get(settings, 'evenAndOddHeaders'))
  const facing = evenOdd || enabled(get(settings, 'mirrorMargins'))
  const output: PaperPage[] = []
  let numberNext = 1
  let y = 0,
    after = 0,
    remaining = 2_000_000
  let breakAtBoundary = false
  let markAfter: number | undefined
  let previousColumn: { index: number; top: number; bottom: number } | undefined
  for (const [sectionIndex, section] of parts.entries()) {
    const sheet = paper(section)
    layout.sheet = sheet
    const { width, height, content, left, pitch } = sheet
    // A grid centered on the text column can use the nearer margin on both sides.
    const centeredWidth = content + 2 * Math.min(left, sheet.right)
    const tablePitch = gridInTables && pitch > 0 ? pitch : 0
    const type = value(get(section.props, 'type'))
    const columns = sectionColumns(section.props, content, width)
    // Only the main text and its notes follow w:sectPr/textDirection.
    // A table or floating drawing retains its own physical axes.
    const vertical =
      !layout.styles.legacy && !columns && value(get(section.props, 'textDirection')) === 'tbRl'
    const textFrames = hasFrames && !columns ? paragraphFrames(section.content) : undefined
    let wrapBody = !columns && (!!wrapped || vertical || !!hasFrames)
    const preservePictureSize = !columns && !vertical && !layout.styles.legacy
    const flow = { wrapBody, vertical, preservePictureSize }
    let frames = columns?.frames
    const incoming = type === 'nextColumn' ? previousColumn : undefined
    const nextColumn = incoming && frames && frames[incoming.index + 1] ? incoming : undefined
    previousColumn = undefined
    let column = nextColumn ? nextColumn.index + 1 : 0
    const columnWidth = () => frames?.[column].width ?? page.vertical?.width ?? content
    const columnLeft = () => (page.vertical?.left ?? left) + (frames?.[column].left ?? 0)
    const start = value(get(section.props, 'pgNumType'), 'start')
    numberNext = number(start, numberNext)

    function newPage(blank = false) {
      if (output.length >= 10000) throw Error('Too many document pages')
      const variant =
        !section.count && enabled(get(section.props, 'titlePg'))
          ? 'first'
          : evenOdd && numberNext % 2 === 0
            ? 'even'
            : 'default'
      const page: PaperPage = {
        size: { width, height, top: height, bottom: height },
        items: [],
        header: [],
        footer: [],
        notes: [],
        noteHeight: 0,
        noteLeft: left,
        section,
        // The initial PAGE number sets the first side. Physical pages
        // alternate thereafter, including blank sides between sections.
        even: output.length ? !output[output.length - 1].even : numberNext % 2 === 0,
        number: blank ? numberNext - 1 : numberNext++,
        start: sheet.top,
        end: height - sheet.bottom,
      }
      // An empty side contributes only to the total page count.
      if (blank) {
        output.push(page)
        return page
      }
      section.count++
      const known = counts && pageFields(page, counts.total, counts.sections[sectionIndex])
      for (const side of ['header', 'footer'] as const) {
        const part = (side === 'header' ? section.headers : section.footers).get(variant)
        if (!part) continue
        const slot = measureDecoration(part, sheet, side, known)
        const { areas, reserved } = slot
        if (areas && !vertical) page.exclusions = (page.exclusions ?? []).concat(areas)
        if (side === 'header') page.start = reserved
        else page.end = height - reserved
        placements.set(page[side], slot)
      }
      // Word rounds the two body boundaries independently. Subtract
      // the bottom margin or footer before rounding the lower edge.
      if (!layout.styles.legacy && !vertical) {
        page.start = snapWordLength(page.start)
        page.end = snapWordLength(page.end)
      }
      const borderProps = get(section.props, 'pgBorders')
      const border = pageBorder(layout.styles, borderProps, sheet, section.count === 1)
      if (border) {
        if (value(borderProps, 'zOrder') === 'back') page.header.unshift(border)
        else page.footer.push(border)
      }
      if (vertical) {
        // Inline progression starts below the physical header. Each
        // succeeding line consumes space from the right margin to the left.
        page.vertical = { left: page.start, width: page.end - page.start, physical: [] }
        page.noteLeft = page.start
        page.start = sheet.right
        page.end = width - left
      }
      output.push(page)
      y = page.start
      after = 0
      return page
    }

    const last = output.at(-1)
    const continuous =
      last &&
      !breakAtBoundary &&
      (type === 'continuous' || !!nextColumn) &&
      !!last.vertical === vertical &&
      last.size.width === width &&
      last.size.height === height
    const previousMarkAfter = continuous && !nextColumn ? markAfter : undefined
    markAfter = undefined
    breakAtBoundary = false
    if (continuous && !layout.styles.legacy) {
      // Count the shared page for titlePg and SECTIONPAGES. When a
      // continuous restart selects the opposite side of a facing spread,
      // its PAGE number first appears on the following physical page.
      section.count++
      const opposite = facing && type === 'continuous' && (numberNext % 2 === 0) !== last.even
      if (start !== undefined && !opposite) numberNext++
    } else if (
      last &&
      !layout.styles.legacy &&
      Number.isSafeInteger(numberNext) &&
      numberNext >= 0 &&
      (type === undefined || type === 'nextPage' || type === 'oddPage' || type === 'evenPage')
    ) {
      // Explicit side breaks round PAGE up to the requested parity.
      // With facing pages, a numbering restart also selects a side.
      const even = numberNext % 2 === 0
      const skip = (type === 'oddPage' && even) || (type === 'evenPage' && !even)
      if (skip) numberNext++
      if (facing ? (numberNext % 2 === 0) === last.even : skip && start === undefined) newPage(true)
    }
    let page = continuous ? last : newPage()
    if (!continuous) column = 0
    let columnTop = continuous && nextColumn ? nextColumn.top : columns ? y : page.start
    let bottom = continuous && nextColumn ? nextColumn.bottom : columnTop
    if (continuous && nextColumn) {
      y = columnTop
      after = 0
    }
    let overflowed = false
    let balanced: ReturnType<typeof balanceColumns> | undefined
    // A next-page break follows the previous paragraph mark. Word
    // suppresses leading paragraph space there in newspaper columns.
    const initialSpace =
      !columns ||
      !sectionIndex ||
      value(get(parts[sectionIndex - 1].props, 'type')) === 'continuous'
    const firstCount = section.count
    const columnEnd = () =>
      balanced && balanced.page === section.count - firstCount
        ? columnTop + balanced.height
        : page.end - page.noteHeight
    const available = () => columnEnd() - y
    function closeColumns(end: number) {
      if (!frames || !columns?.separate || end <= columnTop) return
      for (let i = 1; i <= column; i++) {
        const a = frames[i - 1],
          b = frames[i]
        // Half-point vertical rule centered in the gap.
        const center = (a.left + b.left + (a.left < b.left ? a.width : b.width)) / 2
        place(
          page,
          [
            {
              kind: 'rect',
              x: center - 1 / 3,
              y: 0,
              width: 2 / 3,
              height: end - columnTop,
              fill: '#000',
            },
          ],
          left,
          columnTop,
        )
      }
    }
    // Reserve notes as usual. On a beneathText page their separator
    // follows the deepest body line, including any section endnotes.
    function finishNotes() {
      if (
        page.notes.length &&
        value(get(page.section.props, 'footnotePr', 'pos')) === 'beneathText'
      ) {
        page.noteTop = Math.max(y + after, bottom, page.floatBottom ?? 0)
      }
    }
    function advance(physical = false, manual = false) {
      if (!physical && frames && column + 1 < frames.length) {
        bottom = Math.max(bottom, y + after)
        overflowed ||= !manual
        column++
        y = columnTop
        after = 0
        return
      }
      finishNotes()
      closeColumns(overflowed ? page.end - page.noteHeight : Math.max(bottom, y + after))
      overflowed = false
      page = newPage()
      column = 0
      bottom = columnTop = page.start
    }
    const full = () => page.end - page.start
    // Newspaper columns must use the same tolerance as the height
    // search and variable-width reflow in columns.ts.
    const tolerance = layout.styles.legacy || columns || vertical ? 0.01 : halfWordUnit

    const noteWidth = page.vertical?.width ?? content
    const defaultRule: Line = {
      height: 12,
      items: [
        { kind: 'rect', x: 0, y: 5, width: Math.min(160, noteWidth / 3), height: 1, fill: '#333' },
      ],
    }

    function rule(mark: NodeRef, fallback: Line) {
      const line = noteRule(mark, noteLayout.styles, noteWidth, pitch, normalParagraph, vertical)
      return line && line.height > 0 && line.height < full() ? line : { ...fallback, clearance: 0 }
    }
    const separator = rule(separators.separator, defaultRule)
    const continuation = rule(separators.continuationSeparator, {
      ...defaultRule,
      items: [{ ...defaultRule.items[0], width: noteWidth }],
    })
    let notice: Line[] | undefined
    let outgoing = 0
    // A fragment needs either the rest of its own note or a notice.
    // Never charge for a break between two separate notes.
    const pendingNotice = new WeakMap<Line, number>()
    // Only unused leading below visible grid text can enter the blank
    // area above an authored rule. Keep the full advance when placing it.
    function tailSpace(line?: Line, pendingNotes = false) {
      if (!line?.gridTail) return 0
      if (!page.noteHeight && !pendingNotes) return line.gridTail
      if (!line.items.length || !(line.gridTail > 0 && line.gridTail < line.height)) return 0
      const first = page.notes[0] ?? separator
      if (first === separator) return Math.min(line.gridTail, separator.clearance)
      if (first === continuation) return Math.min(line.gridTail, continuation.clearance)
      return 0
    }
    interface Notes {
      lines: Line[]
      height: number
      minimum: number
    }
    const prepared = new Map<Line, Notes>()
    const continuations = new Map<Line, Line[]>()
    function notesFor(line: Line) {
      const prior = prepared.get(line)
      if (prior) return prior
      const lines: Line[] = []
      let height = 0,
        minimum = 0
      for (const item of line.items) {
        if (item.kind !== 'text' || !item.note?.body || scheduled.has(item.note)) continue
        scheduled.add(item.note)
        if (item.note.end) {
          endnotes.push(item.note.body)
          continue
        }
        const capacity = Math.max(1, full() - Math.max(separator.height, continuation.height))
        const note = storyLines(item.note.body, noteWidth, noteLayout, capacity, vertical)
        if (continuationNotice && !notice && note.length > 1) {
          const key = noteWidth + ':' + vertical
          notice =
            notices.get(key) ??
            storyLines(continuationNotice, noteWidth, noteLayout, Infinity, vertical)
          notices.set(key, notice)
          const height = notice.reduce((sum, line) => sum + line.height, 0)
          if (height > 0 && height < capacity) outgoing = height
        }
        if (outgoing) {
          let rest = 0
          for (let i = note.length - 1; i >= 0; i--) {
            if (rest > 0) pendingNotice.set(note[i], Math.min(rest, outgoing))
            rest += note[i].height
          }
        }
        // Earlier notes must precede the last reference's first legal
        // fragment. Only the remainder of that final note may flow.
        if (note.length) minimum = height + note[0].height + (pendingNotice.get(note[0]) ?? 0)
        for (const fragment of note) {
          lines.push(fragment)
          height += fragment.height
        }
      }
      const notes = { lines, height, minimum }
      if (lines.length) prepared.set(line, notes)
      return notes
    }

    // A saved page boundary is useful when the following run of content
    // fits on a fresh page but cannot fit here. Look ahead only as far as
    // the next boundary or one page, reusing measured paragraphs and notes.
    const measured = new Map<number, { paragraph: Paragraph; width: number }>()
    function at(index: number) {
      const cached = measured.get(index)
      if (cached) return cached.paragraph
      const width = columnWidth()
      const p = layout.paragraph(section.content[index], width, pitch, [], undefined, flow)
      measured.set(index, { paragraph: p, width })
      return p
    }
    let lastBoundary = page
    let explicitPage: PaperPage | undefined
    function hint(index: number, first: number, gap: number, initial = false) {
      // Saved boundaries can be stale inside newspaper columns and
      // where a continuous section shares the remaining space.
      if (columns || (!layout.styles.legacy && continuous && !index && !first)) return
      // A manual break starts a new run of paragraphs. Only automatic
      // overflow can already have satisfied a later paragraph boundary.
      // Preserve the existing guard for hints inside a paragraph.
      const advanced = lastBoundary !== page && (first > 0 || page !== explicitPage)
      lastBoundary = page
      const canBreak =
        !initial &&
        y > page.start &&
        page.items.length > 0 &&
        (!advanced ||
          (first === 0 && page.items.some((item) => item.kind !== 'text' || item.text.trim())))
      if (!initial && !canBreak && y > page.start) return
      let bodyHeight = 0,
        noteHeight = 0,
        after = 0
      let last: Line | undefined, tail: Notes | undefined
      let minimum = 0,
        endsAtHint = false
      scan: for (
        let i = index;
        i < section.content.length && section.content[i].localName === 'p' && !textFrames?.has(i);
        i++
      ) {
        const p = at(i)
        if (i !== index && (p.breakBefore || sectionMark(i, p))) break
        for (let j = i === index ? first : 0; j < p.lines.length; j++) {
          const line = p.lines[j]
          if (line.pageBreak) break scan
          if (line.breakHint && (i !== index || j !== first)) {
            endsAtHint = true
            break scan
          }
          last = line
          if (i !== index && !j) bodyHeight += paragraphGap(after, p.before)
          bodyHeight += line.height
          const notes = notesFor(line)
          if (notes.lines.length) {
            minimum = noteHeight + notes.minimum
            noteHeight += notes.height
            tail = notes
          }
          const need = bodyHeight - tailSpace(line, noteHeight > 0)
          if (need + (noteHeight ? minimum + separator.height : 0) > full() + 0.01) return
        }
        after = p.after
      }
      // After automatic overflow a lone saved break may already have
      // been consumed. Require a complete span to the next saved break.
      if (advanced && canBreak) {
        if (!endsAtHint || !last) return
        // A break just past automatic overflow can be stale. If only the
        // final line spills, avoid moving more text than the page retains.
        if (
          !noteHeight &&
          bodyHeight > y - page.start &&
          bodyHeight - last.height + gap <= available() + 0.01
        )
          return
      }
      bodyHeight -= tailSpace(last, noteHeight > 0)
      // A stale hint followed by an oversized final segment must not
      // introduce a new page solely to accommodate a long note.
      if (!endsAtHint && bodyHeight + noteHeight + separator.height > full() + 0.01 && noteHeight)
        return
      const rule = noteHeight && !page.notes.length ? separator.height : 0
      if (canBreak && bodyHeight > 0 && bodyHeight + noteHeight + rule + gap > available() + 0.01) {
        advance(true)
        lastBoundary = page
      }
      if (!endsAtHint || !last || !tail) return
      const room = available() - bodyHeight - (page.notes.length ? 0 : separator.height)
      if (minimum > room + 0.01 || noteHeight <= room + 0.01) return
      // Keep enough space for all body lines up to the saved boundary.
      // Append the remaining note fragments after those lines have printed.
      let cut = tail.lines.length
      while (cut > 1 && noteHeight + outgoing > room + 0.01) noteHeight -= tail.lines[--cut].height
      if (cut < tail.lines.length) continuations.set(last, tail.lines.splice(cut))
    }

    function closeNote() {
      const last = page.notes.at(-1)
      if (!notice || !last || !pendingNotice.has(last) || outgoing > available() + 0.01) return
      for (const line of notice) {
        remaining -= 1 + line.items.length
        if (remaining < 0) throw Error('Document layout too large')
        page.notes.push(line)
      }
      page.noteHeight += outgoing
    }

    // Reserve space from the bottom up. Place the notes only after the final
    // reference on the page is known, so later notes never obscure earlier ones.
    function reserve(lines: Line[]) {
      for (const line of lines) {
        if (line.height <= 0) continue
        const first = y === page.start ? continuation : separator
        const room = available() - (page.notes.length ? 0 : first.height)
        const need = line.height + (pendingNotice.get(line) ?? 0)
        const closed = notice?.length && page.notes.at(-1) === notice.at(-1)
        if (closed || (need > room + 0.01 && (page.notes.length || y > page.start))) {
          closeNote()
          advance(true)
        }
        if (!page.notes.length) {
          page.notes.push(y === page.start ? continuation : separator)
          page.noteHeight = page.notes[0].height
        }
        const limit = Math.max(1, full() - page.notes[0].height)
        if (line.height > limit) {
          for (const item of line.items) {
            if (item.kind === 'image' && item.height > limit) {
              item.width *= limit / item.height
              item.height = limit
              item.y = 0
            }
          }
          line.height = limit
        }
        page.notes.push(line)
        page.noteHeight += line.height
      }
      // A saved body boundary can defer the remainder until a later line.
      if (lines.length) closeNote()
    }

    function avoidTables(line: Line) {
      if (page.exclusions) {
        const dx = columnLeft() - left
        const areas = dx
          ? page.exclusions.map((box) => ({ ...box, left: box.left - dx, right: box.right - dx }))
          : page.exclusions
        return besideTables(line, y, columnWidth(), areas)
      }
    }

    // A physical frame can reach back over the preceding column.
    // Move just the last complete column beside or beyond it.
    let lastColumn: { page: PaperPage; line: Line; top: number; index: number } | undefined
    function across(area: Exclusion) {
      const boxes = (page.drawings ??= [])
      if (boxes.length >= 96) return
      const box = {
        left: area.top - columnLeft(),
        right: area.bottom - columnLeft(),
        top: width - area.right,
        bottom: width - area.left,
      }
      boxes.push(box)
      if (lastColumn?.page !== page) return
      const { line, top, index } = lastColumn
      const move = besideTables(line, top, columnWidth(), boxes)
      if (move.y + line.height > columnEnd() + 0.01 || (!move.x && move.y === top)) return
      for (let i = 0; i < line.items.length; i++) {
        const item = page.items[index + i]
        item.x = columnLeft() + line.items[i].x + move.x
        item.y = move.y + line.items[i].y
        includeInk(page, item, true)
      }
      if (move.y > top) {
        lastColumn.top = move.y
        y = Math.max(y, move.y + line.height)
      }
    }

    function print(line: Line, offset = 0, paragraph = false, shift = 0) {
      if (line.pageBreak) {
        // A continued note can already have opened the following page.
        if (y > page.start || !page.notes.length) advance(line.pageBreak !== 'column', true)
        if (line.pageBreak !== 'column' || !column) explicitPage = page
        return
      }
      const notes = notesFor(line)
      prepared.delete(line)
      let need = line.height - tailSpace(line)
      if (notes.lines.length) {
        const minimum =
          notes.minimum + line.height + separator.height <= full()
            ? notes.minimum
            : notes.lines[0].height
        need += (page.notes.length ? 0 : separator.height) + minimum
      }
      // A page-wide footnote separator cannot sit beside a body float.
      const bottom = notes.lines.length ? page.floatBottom : undefined
      let move =
        bottom && bottom > y ? { x: 0, y: bottom } : paragraph ? avoidTables(line) : undefined
      if (
        need + (move ? move.y - y : 0) > available() + tolerance &&
        (y > page.start || page.notes.length || page.floatBottom)
      ) {
        advance()
        move = paragraph ? avoidTables(line) : undefined
      }
      if (move) y = move.y
      if (line.height > full()) {
        for (const item of line.items) {
          if (item.kind === 'image' && item.height > full()) {
            item.width *= full() / item.height
            item.height = full()
            item.y = 0
          }
        }
      }
      if (vertical && paragraph) lastColumn = { page, line, top: y, index: page.items.length }
      const placed = paragraph ? undefined : { items: page.items, start: page.items.length }
      place(page, line.items, columnLeft() + shift + (move?.x ?? 0), y + offset)
      y += line.gridTail ? line.height : Math.min(line.height, full())
      reserve(notes.lines)
      const rest = continuations.get(line)
      if (rest) {
        continuations.delete(line)
        reserve(rest)
      }
      return placed
    }

    const bodyKeeps = !layout.styles.legacy && !columns && !vertical
    // Keep the opening and closing pairs for widow control. With three
    // lines the pairs overlap and the whole paragraph stays together.
    function opening(p: Paragraph) {
      if (p.together || (!bodyKeeps && p.keepNext) || (p.widow && p.lines.length < 4))
        return p.lines.length
      return p.widow ? 2 : 1
    }
    function required(p: Paragraph, terminal = true) {
      const limit = opening(p)
      let height = 0
      let last: Line | undefined
      for (let i = 0; i < Math.min(limit, p.lines.length); i++) {
        if (p.lines[i].pageBreak) break
        last = p.lines[i]
        height += last.height
      }
      return terminal ? height - tailSpace(last) : height
    }

    // KeepNext binds the last line to the next opening. Look through
    // whole paragraphs only while there is no legal break between them.
    // Reuse suffixes rather than repeatedly walking the same chain.
    const kept = new WeakMap<Paragraph, number>()
    function followingHeight(index: number, p: Paragraph) {
      if (!bodyKeeps || !p.keepNext) return required(p)
      const chain: { paragraph: Paragraph; height: number }[] = []
      while (
        !kept.has(p) &&
        p.keepNext &&
        opening(p) === p.lines.length &&
        !p.lines.some((line) => line.pageBreak)
      ) {
        index++
        if (section.content[index]?.localName !== 'p' || textFrames?.has(index)) break
        const next = at(index)
        if (next.breakBefore || sectionMark(index, next) || next.lines[0]?.pageBreak) break
        chain.push({
          paragraph: p,
          height: required(p, false) + paragraphGap(p.after, next.before),
        })
        p = next
      }
      let height = kept.get(p) ?? required(p)
      for (let i = chain.length - 1; i >= 0; i--) {
        height += chain[i].height
        kept.set(chain[i].paragraph, height)
      }
      return height
    }

    // A bare section mark absorbs part of the next paragraph's space
    // above. Keep the full space below the preceding paragraph.
    function spaceBefore(index: number, before: number) {
      if (!index && previousMarkAfter !== undefined)
        return after + paragraphGap(previousMarkAfter, before) - previousMarkAfter
      return paragraphGap(after, before)
    }

    const earlier =
      wrapped && wrapBody && !vertical
        ? precedingText(layout, sheet, section.content, place)
        : undefined
    function paragraph(p: Paragraph, following: number, index: number) {
      let lines = p.lines
      const gap = spaceBefore(index, p.before)
      if (lines[0]?.breakHint) hint(index, 0, gap)
      const next = p.keepNext ? following : 0
      const reserve = opening(p) < lines.length ? 0 : next
      const minimum = required(p, !reserve) + reserve
      let need = minimum
      // A foreground box wrapping beside the paragraph needs room on its
      // anchor page. The body still advances only by its own lines.
      for (const item of p.floats) {
        if (vertical || item.kind !== 'image' || (!item.wrap && (!item.textBox || item.behind)))
          continue
        // A paragraph-relative frame can slide upward by its
        // positive offset before the paragraph must move.
        const bottom = item.wrap
          ? drawingDepth(item, full(), lines[0]?.height ?? 0)
          : item.y + item.height
        if (bottom <= need || bottom > full()) continue
        const anchor = item.fill.closest('*|anchor')
        if (
          (item.wrap || get(anchor, 'wrapSquare')) &&
          !yes(anchor?.getAttribute('simplePos') ?? '') &&
          (item.wrap || get(anchor, 'positionH')?.getAttribute('relativeFrom') === 'column') &&
          get(anchor, 'positionV')?.getAttribute('relativeFrom') === 'paragraph'
        )
          need = bottom
      }
      const startsWithBreak = continuous && !index && !layout.styles.legacy && lines[0]?.pageBreak
      if (
        !startsWithBreak &&
        (y > page.start || (p.breakBefore && (page.notes.length > 0 || column > 0))) &&
        (p.breakBefore || (need <= full() && need + gap > available() + tolerance))
      ) {
        // All columns start at the same depth on a shared page.
        // A fresh column cannot rescue a line taller than its frame.
        advance(p.breakBefore || (y === columnTop && need > available() + tolerance))
        if (p.breakBefore) explicitPage = page
      }
      // Paragraph anchors include the preceding space below but
      // precede any extra space above the opening line.
      const anchorTop = y + after
      if (y > columnTop || (!column && y > page.start)) y += gap
      else if (
        initialSpace &&
        section.count === 1 &&
        page.items.length === 0 &&
        p.before + need <= available()
      )
        y += p.before
      // The opening segment has no preceding marker. Account for its
      // first-paragraph spacing before planning any outgoing continuation.
      if (
        index === 0 &&
        !lines[0]?.breakHint &&
        !continuous &&
        section.content.some(
          (block) => block.getElementsByTagNameNS('*', 'lastRenderedPageBreak').length,
        )
      )
        hint(index, 0, 0, true)
      if (columns?.variable) {
        p = measureColumn(index, column, available(), columnEnd() - columnTop)
        lines = p.lines
        if (breakAtBoundary && lines.at(-1)?.pageBreak === true) lines.pop()
      }
      let overflow: number | undefined
      for (const floating of p.floats) {
        const image = vmlFrame(floating, page.even)
        if (image.kind !== 'image') continue
        const anchor = image.fill.closest('*|anchor')
        const horizontal = get(anchor, 'positionH'),
          vertical = get(anchor, 'positionV')
        const basis = vertical?.getAttribute('relativeFrom')
        if (page.vertical) {
          const origin = width - y
          const rel = horizontal?.getAttribute('relativeFrom')
          let ox =
            rel === 'page'
              ? 0
              : rel === 'margin'
                ? left
                : rel === 'character'
                  ? origin - image.width
                  : origin
          let oy = basis === 'page' ? 0 : basis === 'margin' ? sheet.top : columnLeft()
          const pos = yes(anchor?.getAttribute('simplePos') ?? '') && get(anchor, 'simplePos')
          if (pos) {
            image.x = px(num(pos, 'x'))
            image.y = px(num(pos, 'y'))
            ox = oy = 0
          } else {
            const align = get(horizontal, 'align')?.textContent
            const room = (rel === 'page' ? width : content) - image.width
            if (align === 'center' || align === 'right') {
              ox = rel === 'page' ? 0 : left
              image.x = align === 'center' ? room / 2 : room
            }
            const side = get(vertical, 'align')?.textContent
            const space = (basis === 'page' ? height : columnWidth()) - image.height
            if (side === 'center' || side === 'bottom')
              image.y = side === 'center' ? space / 2 : space
          }
          image.x = Math.max(0, Math.min(width - image.width, ox + image.x))
          image.y = Math.max(0, Math.min(height - image.height, oy + image.y))
          if (image.wrap) {
            const area = drawingArea(image, image.wrap, 0, 0, width)
            across(area)
          }
          place(page, [image], 0, 0, true)
          continue
        }
        const pageRelative = horizontal?.getAttribute('relativeFrom') === 'page'
        const alignment = get(horizontal, 'align')?.textContent
        let ox = pageRelative
          ? alignment === 'center'
            ? (width - content) / 2
            : alignment === 'right'
              ? width - content
              : 0
          : horizontal?.getAttribute('relativeFrom') === 'column'
            ? columnLeft()
            : left
        let oy = basis === 'page' ? 0 : basis === 'margin' ? sheet.top : y

        if (image.wrap) {
          const simple = yes(anchor?.getAttribute('simplePos') ?? '') && get(anchor, 'simplePos')
          if (simple) {
            ox = oy = 0
            image.x = px(num(simple, 'x'))
            image.y = px(num(simple, 'y'))
          } else if (basis === 'page' || basis === 'margin') {
            const align = get(vertical, 'align')?.textContent
            const extent = (basis === 'page' ? height : page.end - sheet.top) - image.height
            if (align === 'center') image.y = extent / 2
            if (align === 'bottom') image.y = extent
          } else if (basis === 'paragraph') {
            const first = lines[0]?.height ?? 0
            const offset = Math.min(first, Math.max(0, image.y))
            if (image.height + offset > full() + 0.01) {
              // An oversized drawing keeps one full-width line with its
              // anchor. A positive offset places the picture below that line.
              overflow = 0
              image.y = offset
              place(page, [image], ox, oy)
              continue
            }
            image.y = Math.max(
              page.start - y,
              Math.min(image.y + anchorTop - y, available() - image.height),
            )
          }
          // Bound the exclusion work on pages with many overlapping shapes.
          if ((page.drawings?.length ?? 0) < 96) {
            const wrap = image.wrap
            let box = drawingArea(image, wrap, ox - left, oy, content)
            if (earlier && !simple && p.floats.length === 1 && box.top < y) {
              const adjusted = earlier.reflow(page, index, y, box, minimum, lines)
              if (adjusted !== undefined) y = adjusted
              else if (basis === 'paragraph') {
                // Earlier text would overflow. Start the anchor on a new
                // page before committing either the image or its exclusion.
                advance()
                oy = y
                image.y = 0
                box = drawingArea(image, wrap, ox - left, oy, content)
              }
            }
            // A page-sized top-and-bottom drawing can leave its
            // anchor line just past the bottom margin on an empty page.
            const opening = lines[0]?.height ?? 0
            if (
              y === page.start &&
              basis === 'paragraph' &&
              wrap.localName === 'wrapTopAndBottom' &&
              box.top < y + opening &&
              box.bottom + opening > columnEnd() + 0.01
            ) {
              overflow = box.bottom - y
              place(page, [image], ox, oy)
              continue
            }
            ;(page.drawings ??= []).push(box)
            if (box.right > 0 && box.left < content && box.top < columnEnd())
              page.floatBottom = Math.max(page.floatBottom ?? 0, Math.min(box.bottom, columnEnd()))
          }
        }
        place(page, [image], ox, oy)
      }
      // Reuse the measured pitch for each band. Saved note fragments
      // belong to the original lines and cannot be measured twice.
      if (wrapBody && page.drawings && !lines.some((line) => prepared.has(line))) {
        const bands = drawingBands(page.drawings, y, columnEnd(), lines)
        if (bands) {
          p = layout.paragraph(section.content[index], columnWidth(), pitch, [], undefined, {
            ...flow,
            bands,
          })
          lines = p.lines
          if (breakAtBoundary && lines.at(-1)?.pageBreak === true) lines.pop()
        }
      }
      // The preceding paragraph gap is already consumed. A manual
      // break opening the paragraph leaves its own line above the notes.
      if (page.notes.length) after = lines[0]?.pageBreak === true ? (lines[1]?.height ?? 0) : 0
      const firstPage = page,
        top = y,
        first = page.items.length
      // A splittable heading reserves its follower at the final legal
      // break. Its opening lines may still use the space on this page.
      const closing = lines.length - (p.widow ? 2 : 1)
      const keep = bodyKeeps && closing >= opening(p) ? next : 0
      for (let i = 0; i < lines.length; i++) {
        if (i && lines[i].breakHint) hint(index, i, 0)
        if (
          i === closing &&
          y > page.start &&
          (p.widow ? i >= 2 && !lines[i + 1].breakHint : keep)
        ) {
          const last = lines.at(-1)!
          const height = (p.widow ? lines[i].height : 0) + last.height
          const pair = height - tailSpace(last)
          const need = keep && height + keep <= full() ? height + keep : pair
          if (need > available() + tolerance && need <= full()) advance()
        }
        print(lines[i], i ? 0 : (overflow ?? 0), true)
        if (overflow !== undefined && !i && page === firstPage) y = columnEnd()
      }
      // A new page starts its own measurement. The provisional
      // descender only affects flow after an uninterrupted paragraph.
      if (p.fallbackReserve && page === firstPage) y += p.fallbackReserve
      after = p.after
      return page === firstPage && earlier?.record({ page, index, first, top, end: y, lines }, p)
    }

    // In a vertical section a table is a horizontal story. Its right
    // edge follows the column cursor and the body can run underneath.
    function columnTable(block: Element, rows: TableRow[]) {
      let min = Infinity,
        max = -Infinity
      for (const row of rows)
        for (const cell of row.cells) {
          min = Math.min(min, cell.x)
          max = Math.max(max, cell.x + cell.width)
        }
      if (!(min < max)) return
      const span = max - min
      // The last cell's text edge is anchored to the right. Continue
      // the table at the same physical x even on a fresh page.
      const margin = get(block, 'tblPr', 'tblCellMar', 'right')
      const inset =
        layout.styles.compatibilityMode >= 15
          ? 0
          : twips(value(margin, 'w'), layout.styles.table().length ? 108 / 15 : 10 / 15)
      const right = width - y + inset
      let top = columnLeft()
      // Adjacent tables stack along the page's physical vertical axis.
      for (const box of page.drawings ?? []) {
        if (box.top <= y && box.bottom > y) top = Math.max(top, columnLeft() + box.right)
      }
      let depth = 0
      const boundary = rowBoundaries()
      function excludeTable() {
        // Include the outer pixel and a 1/8-inch gutter before the
        // first complete column to the left of the table.
        if (depth)
          across({ left: right - span - 1 - 96 / 8, right: right + 1, top, bottom: top + depth })
      }
      for (const row of rows)
        for (const line of splitRow(row, columnWidth())) {
          if (
            top + depth + line.height > columnLeft() + columnWidth() + 0.01 &&
            (depth || top > columnLeft())
          ) {
            excludeTable()
            advance()
            top = columnLeft()
            depth = 0
          }
          const notes = notesFor(line)
          prepared.delete(line)
          const items = page.vertical!.physical
          const start = items.length
          place(page, line.items, right - max, top + depth, true)
          boundary(items, start, line)
          depth += line.height
          if (notes.lines.length) {
            excludeTable()
            const here = page
            reserve(notes.lines)
            top = here === page ? top + depth : columnLeft()
            depth = 0
          }
        }
      excludeTable()
    }

    function floatTable(block: Element, rows: TableRow[], previous?: Paragraph) {
      const props = get(block, 'tblPr', 'tblpPr')
      if (
        !props ||
        columns ||
        layout.styles.legacy ||
        value(props, 'tblpYSpec') ||
        !rows.length ||
        // Include both decorations in the page's exclusion budget.
        (page.exclusions?.length ?? 0) >= 96
      )
        return false
      const top = y + (y > page.start ? after : 0)
      const frame = floatingFrame(props, rows, sheet)
      if (!frame) return false
      const height = rows.reduce((sum, row) => sum + row.height, 0)
      if (height + Math.max(top, frame.top(top)) > columnEnd() + tolerance) {
        table(rows, frame)
        if (block === section.content.at(-1) && !next) {
          // A final floating table still needs an anchor paragraph.
          const mark = layout.paragraph(block.ownerDocument.createElement('p'), content, pitch)
          for (const line of mark.lines) print(line, 0, true)
        }
        return true
      }
      const lines = rows.flatMap((row) => Array.from(splitRow(row, Infinity)))
      if (lines.some((line) => line.items.some((item) => item.kind === 'text' && item.note)))
        return false
      const size = lines.reduce((sum, line) => sum + line.height, 0)
      let cursor = Math.max(0, Math.min(frame.top(top), sheet.height - size))
      const box = frame.finish(cursor, cursor + size)
      if (
        box.right <= 0 ||
        box.left >= content ||
        box.top < page.start - 0.001 ||
        box.bottom > page.end - page.noteHeight ||
        page.exclusions?.some(
          (b) =>
            box.left < b.right && box.right > b.left && box.top < b.bottom && box.bottom > b.top,
        )
      )
        return false
      if (box.top < y - 0.001) {
        // A table anchored above the cursor can reach the preceding line.
        // Only move a complete text line sideways, preserving all
        // vertical positions and the current page break.
        if (!previous || previous.floats.length || previous.fallbackReserve) return false
        const last = previous.lines.at(-1)
        if (
          !last ||
          page.exclusions ||
          page.notes.length ||
          last.pageBreak ||
          !last.items.length ||
          last.items.length > page.items.length ||
          last.items.some((item) => item.kind !== 'text' || item.note) ||
          box.top < y - last.height - 0.001
        )
          return false
        const lineTop = y - last.height
        const move = besideTables(last, lineTop, content, [box])
        if (move.y !== lineTop) return false
        for (let i = page.items.length - last.items.length; i < page.items.length; i++)
          page.items[i].x += move.x
      }
      for (const line of lines) {
        place(page, line.items, left + frame.x, cursor)
        cursor += line.height
      }
      ;(page.exclusions ??= []).push(box)
      page.floatBottom = Math.max(page.floatBottom ?? 0, box.bottom)
      return true
    }

    function table(rows: TableRow[], frame?: ReturnType<typeof floatingFrame>, following = 0) {
      if (y > page.start) y += after
      if (page.floatBottom) y = Math.max(y, page.floatBottom)
      after = 0
      const headers: RowFragment[] = []
      const boundary = rowBoundaries()
      let headerHeight = 0
      const legacy = layout.styles.legacy && tablePitch === 0
      const repeatHeight = () => (headerHeight < full() * 0.5 ? headerHeight : 0)
      function next(need = 0) {
        advance()
        if (repeatHeight() && (legacy || need + headerHeight <= full() + tolerance))
          for (const header of headers) {
            remaining -= header.items.length
            if (remaining < 0) throw Error('Document layout too large')
            const { items, start } = print(header, 0, false, frame?.x)!
            boundary(items, start, header, true)
          }
      }
      // Reserve the opening of the first row without a keep. A chain
      // ending at the table edge keeps the next body opening.
      const needs = new Map<TableRow, number>()
      for (let i = rows.length - 1; i >= 0; i--) {
        const row = rows[i]
        if (!row.keepNext) continue
        const followingRow = rows[i + 1]
        const tail = followingRow ? (needs.get(followingRow) ?? rowStart(followingRow)) : following
        needs.set(row, row.height + tail)
      }
      // Keep the leading header block with the first legal body fragment.
      if (!legacy && (frame || (rows[0]?.header && y > page.start))) {
        let need = 0
        for (const row of rows) {
          need += row.header ? row.height : (needs.get(row) ?? rowStart(row))
          if (!row.header) break
        }
        if (frame) {
          // Only the first fragment is displaced. If it cannot start at
          // its anchor, retry the offset from the new page's text area.
          let top = frame.top(y)
          if (y > page.start && (top < y - 0.01 || top + need > columnEnd() + tolerance)) {
            advance()
            top = frame.top(y)
          }
          if (top + need <= columnEnd() + tolerance) y = Math.max(0, top)
        } else if (need > available() + tolerance) advance()
      }
      const firstPage = page,
        firstTop = y
      let leading = true
      for (const row of rows) {
        leading &&= row.header
        const room = available()
        const pageBreak = legacy
          ? y > page.start &&
            row.height > room &&
            (row.together || row.height <= full() || room < 40)
          : (y > page.start + repeatHeight() + 0.01 &&
              ((needs.get(row) ?? 0) > room + tolerance ||
                (row.height + (row.exposedBottom ?? 0) > room + tolerance &&
                  (leading || rowStart(row) > room + tolerance)))) ||
            // A linked row too tall even under a fresh heading
            // starts without it. A fitting row can drop its keep.
            (row.keepNext && y > page.start && row.height > room + tolerance)
        if (pageBreak) next(row.keepNext ? row.height : 0)
        // Without a repeated header the new page must carry
        // the entire top edge that used to straddle a row seam.
        const edge = legacy ? 0 : (row.exposedTop ?? 0)
        const fragments = splitRow(row, available() - (y === page.start ? edge : 0), legacy)
        let fragment = fragments.next()
        while (!fragment.done) {
          const line = fragment.value
          if (pageBreak || y === page.start) {
            // A merged line can start in the previous physical row. After a
            // page break, reserve its overhang below any repeated headers.
            const topEdge = y === page.start ? edge : 0
            const overhang = line.items.reduce((n, item) => {
              // Exact lines clip tall inline pictures. Only the visible
              // portion above this row can belong to a preceding row.
              const clip = !legacy && item.kind === 'image' ? item.picture?.clip?.y : undefined
              return Math.max(n, -item.y - Math.max(0, clip ?? 0))
            }, topEdge)
            if (overhang > 0) {
              for (const [index, item] of line.items.entries()) {
                if (
                  item.kind === 'rect' &&
                  item.y === 0 &&
                  (index < line.frameCount || item.height === line.height)
                )
                  item.height += overhang
                else item.y += overhang
              }
              line.height += overhang
            }
          }
          const { items, start } = print(line, 0, false, frame?.x)!
          boundary(items, start, line)
          if (leading) {
            headers.push(line)
            headerHeight += line.height
          }
          // A continuation beginning with a first-cell keep gets
          // the full page if the repeated header would displace it.
          fragment = fragments.next(full() - (line.startsKeep ? edge : repeatHeight() || edge))
          if (!fragment.done) next(fragment.value.height)
        }
      }
      if (frame) {
        // Text can wrap beside the final fragment. Reuse the paragraph
        // band fitter where there is a full quarter inch for text.
        const top = firstPage === page ? firstTop : page.start
        const box = frame.finish(top, y)
        ;(page.exclusions ??= []).push(box)
        if (Math.max(box.left, content - box.right) > 24 && (page.drawings?.length ?? 0) < 96) {
          ;(page.drawings ??= []).push(box)
          wrapBody = flow.wrapBody = true
          layout.columnStyles ??= new WeakMap()
        }
        page.floatBottom = Math.max(page.floatBottom ?? 0, box.bottom)
        y = top
      }
    }

    const next = parts[sectionIndex + 1]
    const hasSectionBreak = !layout.styles.legacy && !!next
    const nextSheet =
      hasSectionBreak && value(get(next.props, 'type')) === 'continuous' ? paper(next) : undefined
    const joinsNext =
      nextSheet?.width === width &&
      nextSheet.height === height &&
      vertical ===
        (value(get(next.props, 'textDirection')) === 'tbRl' &&
          !sectionColumns(next.props, nextSheet.content, width))
    let lastIndex = section.content.length - 1
    // A bare section break attaches to the preceding paragraph. After a
    // table or on its own it still needs a line. Hidden text also counts.
    function sectionMark(index: number, p: Paragraph) {
      const block = section.content[index]
      return (
        hasSectionBreak &&
        index > 0 &&
        index === section.content.length - 1 &&
        get(block, 'pPr', 'sectPr') &&
        !p.floats.length &&
        p.lines.length === 1 &&
        !p.lines[0].items.length &&
        !p.lines[0].pageBreak &&
        !block.querySelector('*|br, *|cr, *|t:not(:empty)')
      )
    }
    function measureColumn(i: number, index: number, room: number, height: number) {
      const set = columns!
      const width = set.frames[index].width
      const cached = measured.get(i)
      let rest = room
      if (
        cached?.width === width &&
        cached.paragraph.lines.every((line) => !line.pageBreak && (rest -= line.height) >= -0.01)
      )
        return cached.paragraph
      return layout.paragraph(section.content[i], width, pitch, [], undefined, {
        nextWidth: columnWidths(set, index, room, height, full()),
      })
    }
    // A manual page break directly before a bare section mark uses the
    // mark's line spacing on its last line, keeping its own alignment.
    if (!layout.styles.legacy && !splitMark)
      layout.sectionSpacing = (block) => {
        if (
          section.content.at(-2) !== block ||
          section.content.at(-1)?.localName !== 'p' ||
          textFrames?.has(section.content.length - 1)
        )
          return
        const i = section.content.length - 1,
          mark = at(i)
        if (sectionMark(i, mark)) return mark.markSpacing
      }
    if (columns?.variable || wrapBody) layout.columnStyles = new WeakMap()
    if (
      columns &&
      joinsNext &&
      !column &&
      !enabled(get(settings, 'compat', 'noColumnBalance')) &&
      section.content.every((b) => b.localName === 'p')
    ) {
      const paragraphs = section.content.map((_, i) => at(i))
      if (lastIndex >= 0 && sectionMark(lastIndex, paragraphs[lastIndex])) paragraphs.pop()
      if (
        paragraphs.length &&
        paragraphs.every(
          (p) =>
            !p.floats.length &&
            !p.lines.some((line) => line.items.some((item) => item.kind === 'text' && item.note)),
        )
      ) {
        // Keep the existing flow for tables, notes and anchored drawings.
        balanced = balanceColumns({
          columnCount: columns.frames.length,
          paragraphs,
          initial:
            y > page.start
              ? spaceBefore(0, paragraphs[0].before)
              : initialSpace
                ? paragraphs[0].before
                : 0,
          room: available(),
          full: full(),
          gap: paragraphGap,
          required,
          measure: columns.variable ? measureColumn : undefined,
        })
      }
    }
    let pending: Paragraph | undefined
    function flush(index: number, following: number) {
      if (!pending) return
      const retained = paragraph(pending, following, index)
      measured.delete(index)
      if (wrapBody && !retained) layout.columnStyles?.delete(section.content[index])
      pending = undefined
    }
    for (let index = 0; index < section.content.length; index++) {
      const block = section.content[index]
      const group = textFrames?.get(index)
      if (group) {
        flush(index - 1, 0)
        const { count, area } = placeFrame(group, layout, sheet, page, y + after)
        remaining -= count
        if (remaining < 0) throw Error('Document layout too large')
        if (area) {
          if (vertical) across(area)
          else if ((page.drawings?.length ?? 0) < 96) {
            ;(page.drawings ??= []).push({
              ...area,
              left: area.left - left,
              right: area.right - left,
            })
            if (area.right > left && area.left < width - sheet.right && area.top < columnEnd())
              page.floatBottom = Math.max(page.floatBottom ?? 0, Math.min(columnEnd(), area.bottom))
          }
        }
        index += group.paragraphs.length - 1
        continue
      }
      if (block.localName === 'p') {
        const p = at(index)
        const mark = sectionMark(index, p)
        if (mark && pending) {
          markAfter = p.after
          lastIndex--
          break
        }
        if (pending)
          flush(
            index - 1,
            p.breakBefore || !pending.keepNext
              ? 0
              : paragraphGap(pending.after, p.before) + followingHeight(index, p),
          )
        if (
          mark &&
          joinsNext &&
          y > page.start &&
          paragraphGap(after, p.before) + required(p) > available()
        )
          break
        pending = p
      } else {
        const rows = tableRows(
          block,
          vertical ? content : columnWidth(),
          layout,
          tablePitch,
          !vertical && !columns,
          columns ? columnWidth() : centeredWidth,
        )
        const previous = pending
        if (pending) {
          const first = rows[0]?.span?.rows[0] ?? rows[0]
          flush(index - 1, vertical ? 0 : pending.after + (first?.height ?? 0))
        }
        if (vertical) columnTable(block, rows)
        else if (!floatTable(block, rows, previous)) {
          let following = 0
          if (
            rows.at(-1)?.keepNext &&
            section.content[index + 1]?.localName === 'p' &&
            !textFrames?.has(index + 1)
          ) {
            const p = at(index + 1)
            if (!p.breakBefore && !p.lines[0]?.pageBreak)
              following = p.before + followingHeight(index + 1, p)
          }
          table(rows, undefined, following)
        }
      }
    }
    // Defer only the terminal manual break so the next section owns
    // the new page, including its margins, headers and footers.
    if (hasSectionBreak && pending?.lines.at(-1)?.pageBreak === true) {
      pending.lines.pop()
      breakAtBoundary = true
      if (!pending.lines.length && !pending.floats.length) pending = undefined
    }
    flush(lastIndex, 0)
    layout.columnStyles = undefined
    layout.sectionSpacing = undefined
    if (columns) {
      bottom = Math.max(bottom, y + after)
      if (value(get(next?.props, 'type')) === 'nextColumn' && column + 1 < columns.frames.length)
        previousColumn = { index: column, top: columnTop, bottom }
      else closeColumns(joinsNext || !overflowed ? bottom : page.end - page.noteHeight)
      y = bottom - after
      column = 0
      frames = balanced = undefined
    }
    if (endnotes.length && (!next || (sectionNotes && !enabled(get(section.props, 'noEndnote'))))) {
      if (page.floatBottom) y = Math.max(y, page.floatBottom)
      const start = rule(endSeparators.separator, defaultRule)
      const more = rule(endSeparators.continuationSeparator, defaultRule)
      let first = true
      let offset = 0
      for (const note of endnotes) {
        const lines = storyLines(note, noteWidth, noteLayout, full(), vertical)
        for (const line of lines) {
          const before = line.before ?? 0
          const gap = first ? after + start.height + before : paragraphGap(after, before)
          if (line.height + gap > available() + 0.01 && (y > page.start || page.notes.length)) {
            advance(true)
            if (!first) {
              // On continuation pages Word fits the note lines first,
              // then moves their ink down by the repeated separator.
              place(page, more.items, page.noteLeft, y)
              offset = more.height
            }
          } else {
            y += first ? after : gap
          }
          if (first) {
            print(start)
            y += before
            first = false
          }
          print(line, offset)
          after = line.after ?? 0
        }
      }
      endnotes.length = 0
    }
    finishNotes()
  }
  // Repeated table headers share a measured row. Reserve the widest
  // result across physical copies, but print each page's own value.
  const fields = new Map<Element, { text: string; width: number; changed: boolean }>()
  function finishStory(items: Item[], values: FieldValues, aligned = false) {
    for (const item of items) {
      if (item.kind === 'text') {
        const { field, width, text } = item
        layout.measurement.finishText(item, values, aligned)
        if (field && !aligned) {
          const previous = fields.get(field.source)
          if (!previous || previous.width < item.width)
            fields.set(field.source, {
              text: item.text,
              width: item.width,
              changed: text !== item.text && (field.paired || width !== item.width),
            })
        }
      }
      if (item.kind !== 'image' || !item.textBox) continue
      remaining -= item.textBox.length
      if (remaining < 0) throw Error('Document layout too large')
      item.textBox = item.textBox.map((child) => ({ ...child }))
      finishStory(item.textBox, values, aligned)
    }
  }

  function finishDecoration(page: PaperPage, values: FieldValues, side: 'header' | 'footer') {
    const target = page[side]
    const slot = placements.get(target)
    if (!slot) return
    const { items, left, top, resized: changed } = slot.resolve(values)
    resized ||= changed
    remaining -= items.length
    if (remaining < 0) throw Error('Document layout too large')
    // Keep the foreground page border above the footer.
    const border = side === 'footer' ? target.pop() : undefined
    for (const original of items) {
      const item = vmlFrame(original, page.even)
      target.push({ ...item, x: item.x + left, y: item.y + top })
    }
    if (border) target.push(border)
    finishStory(target, values, true)
  }
  for (const page of output) {
    // The first pass resolves physical pages. Reuse the bounded field
    // retry to measure any corrected reference and note labels.
    if (pageRefs.size) {
      let ordinal = 0
      for (const item of page.vertical ? page.items.concat(page.vertical.physical) : page.items) {
        if (item.kind !== 'text' || !item.note) continue
        const ref = pageRefs.get(item.note)
        if (!ref) continue
        pageRefs.delete(item.note)
        if (++ordinal !== (noteNumbers.get(ref) ?? 1)) {
          noteNumbers.set(ref, ordinal)
          resized = true
        }
      }
    }
    let offset = Math.min(page.noteTop ?? Infinity, page.end - page.noteHeight)
    for (const line of page.notes) {
      place(page, line.items, page.noteLeft, offset)
      offset += line.height
    }
    const values = pageFields(page, output.length, page.section.count)
    finishDecoration(page, values, 'header')
    finishStory(page.items, values)
    if (page.vertical) finishStory(page.vertical.physical, values)
    for (const frame of page.frames ?? []) finishStory(frame.items, values)
    finishDecoration(page, values, 'footer')
    // Keep a small visible strip even on intentionally blank pages.
    const size = page.size
    const missing = size.top + size.bottom + 24 - size.height
    if (missing > 0) {
      size.top = Math.max(0, Math.min(size.height - 24, size.top - missing / 2))
      size.bottom = size.height - 24 - size.top
    }
  }
  let resolved = counts?.fields
  for (const [source, { text, changed }] of fields) {
    if (!changed) continue
    ;(resolved ??= new WeakMap()).set(source, text)
    resized = true
  }
  const retry = resized
    ? {
        total: output.length,
        sections: parts.map((part) => part.count),
        notes: noteNumbers,
        fields: resolved,
      }
    : undefined
  return { output, retry }
}
