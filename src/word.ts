import type { PageSize } from './api.js'
import { drawBorders } from './wordBorders'
import { diagram } from './diagram'
import { drawFormula } from './math'
import { chartPart, drawChart } from './chart'
import { readNotes } from './wordNotes'
import { children, get, rel, type NodeRef, type Parts } from './package'
import { pages, record, type PaintContext } from './pages'
import { Images } from './images'
import { WordStyles, enabled, number, twips, value } from './wordStyles'
import { Layout, blocks, fontContext, type Item, type Line, type Paragraph, type Note } from './wordLayout'
import { tableRows, splitRow, type TableRow } from './wordTable'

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
    pitch: value(grid, 'type') === 'default' ? 0 : twips(value(grid, 'linePitch')),
  }
}

interface PaperPage {
  size: PageSize
  items: Item[]
  header: Item[]
  footer: Item[]
  notes: Line[]
  noteHeight: number
  noteLeft: number
  number: number
  section: Section
  start: number
  end: number
}

function place(page: PaperPage, items: Item[], x: number, y: number) {
  for (const item of items) {
    const box = { ...item, x: item.x + x, y: item.y + y }
    page.items.push(box)
    if (
      item.kind === 'text' &&
      !item.text.trim() &&
      !item.font.background &&
      !item.font.underline &&
      !item.font.strike
    )
      continue
    // Leave room for font overhang, descenders and borders when folding.
    const pad = item.kind === 'text' ? item.font.size * 0.3 + 2 : 2
    page.size.top = Math.max(0, Math.min(page.size.top, box.y - pad))
    page.size.bottom = Math.max(0, Math.min(page.size.bottom, page.size.height - box.y - box.height - pad))
  }
}

function decorate(root: NodeRef, width: number, layout: Layout, capacity = Infinity) {
  const lines: Line[] = []
  for (const block of blocks(root)) {
    if (block.localName === 'tbl') {
      for (const row of tableRows(block, width, layout)) {
        for (const fragment of splitRow(row, capacity)) lines.push(fragment)
      }
    } else if (block.localName === 'p') {
      const p = layout.paragraph(block, width)
      if (p.before) lines.push({ items: [], height: p.before })
      p.lines[0].items.push(...p.floats)
      lines.push(...p.lines)
      if (p.after) lines.push({ items: [], height: p.after })
    }
  }
  return lines
}

function paginate(pkg: Parts, path: string, body: Element) {
  const settings = pkg.xml(pkg.link(path, 'settings'))
  const markers = readNotes(pkg, path, body, settings)
  const layout = new Layout(new WordStyles(pkg, path), markers)
  const noteLayout = new Layout(new WordStyles(pkg, path), markers)
  const printed = new Set<Note>()
  const endnotes: Element[] = []
  const decorations = new Map<string, Line[]>()
  const evenOdd = enabled(get(settings, 'evenAndOddHeaders'))
  const output: PaperPage[] = []
  let numberNext = 1
  let y = 0,
    after = 0,
    remaining = 2_000_000
  const parts = sections(pkg, path, body)
  for (const section of parts) {
    const sheet = paper(section)
    const { width, height, content, left, pitch } = sheet
    const type = value(get(section.props, 'type'))
    numberNext = number(value(get(section.props, 'pgNumType'), 'start'), numberNext)

    function newPage() {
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
        number: numberNext++,
        start: sheet.top,
        end: height - sheet.bottom,
      }
      section.count++
      for (const header of [true, false]) {
        const part = (header ? section.headers : section.footers).get(variant)
        if (!part) continue
        const key = part + ':' + content
        if (!decorations.has(key)) decorations.set(key, decorate(pkg.xml(part), content, layout))
        const lines = decorations.get(key)!
        const total = lines.reduce((a, b) => a + b.height, 0)
        let offset = header ? sheet.header : height - sheet.footer - total
        if (header) page.start = Math.min(height * 0.45, Math.max(page.start, offset + total))
        else page.end = Math.max(height * 0.55, Math.min(page.end, offset))
        for (const line of lines) {
          remaining -= line.items.length
          if (remaining < 0) throw Error('Document layout too large')
          const target = header ? page.header : page.footer
          for (const item of line.items) target.push({ ...item, x: item.x + left, y: item.y + offset })
          offset += line.height
        }
      }
      output.push(page)
      y = page.start
      after = 0
      return page
    }

    const last = output.at(-1)
    const continuous =
      last && type === 'continuous' && last.size.width === width && last.size.height === height
    let page = continuous ? last : newPage()
    const available = () => page.end - page.noteHeight - y
    const full = () => page.end - page.start

    const separator: Line = {
      height: 12,
      items: [{ kind: 'rect', x: 0, y: 5, width: Math.min(160, content / 3), height: 1, fill: '#333' }],
    }

    function notesFor(line: Line) {
      const lines: Line[] = []
      for (const item of line.items) {
        if (item.kind !== 'text' || !item.note?.body || printed.has(item.note)) continue
        printed.add(item.note)
        if (item.note.end) {
          endnotes.push(item.note.body)
          continue
        }
        const note = decorate(item.note.body, content, noteLayout, Math.max(1, full() - separator.height))
        for (const fragment of note) lines.push(fragment)
      }
      return lines
    }

    // Reserve space from the bottom up. Place the notes only after the final
    // reference on the page is known, so later notes never obscure earlier ones.
    function reserve(lines: Line[]) {
      for (const line of lines) {
        if (line.height <= 0) continue
        const room = available() - (page.notes.length ? 0 : separator.height)
        if (line.height > room && (page.notes.length || y > page.start)) page = newPage()
        if (!page.notes.length) {
          page.notes.push(separator)
          page.noteHeight = separator.height
        }
        const limit = Math.max(1, full() - separator.height)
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
    }

    function print(line: Line) {
      if (line.pageBreak) {
        page = newPage()
        return
      }
      // A saved break may already have been reached by natural pagination,
      // a section change or an explicit break. Ignore stale hints near the top.
      if (line.breakHint && y - page.start > full() * 0.55) page = newPage()
      const notes = notesFor(line)
      let need = line.height
      if (notes.length) {
        const total = notes.reduce((sum, fragment) => sum + fragment.height, 0)
        let first = 0
        for (const fragment of notes) {
          first += fragment.height
          if (fragment.items.length) break
        }
        need +=
          (page.notes.length ? 0 : separator.height) +
          (total + line.height + separator.height <= full() ? total : first)
      }
      if (need > available() + 0.01 && (y > page.start || page.notes.length)) page = newPage()
      if (line.height > full()) {
        for (const item of line.items) {
          if (item.kind === 'image' && item.height > full()) {
            item.width *= full() / item.height
            item.height = full()
            item.y = 0
          }
        }
      }
      place(page, line.items, left, y)
      y += Math.min(line.height, full())
      reserve(notes)
    }

    function required(p: Paragraph) {
      // A three-line paragraph cannot split without leaving a single line.
      const limit = p.together || p.keepNext ? p.lines.length : p.widow ? (p.lines.length === 3 ? 3 : 2) : 1
      let height = 0
      for (let i = 0; i < Math.min(limit, p.lines.length); i++) {
        if (p.lines[i].pageBreak) break
        height += p.lines[i].height
      }
      return height
    }

    function paragraph(p: Paragraph, following: number) {
      const lines = p.lines
      const gap = Math.max(p.before, after)
      const need = required(p) + (p.keepNext ? following : 0)
      if (y > page.start && (p.breakBefore || (need <= full() && need + gap > available()))) page = newPage()
      if (y > page.start) y += gap
      for (const image of p.floats) {
        if (image.kind !== 'image') continue
        const anchor = image.fill.closest('*|anchor')
        const horizontal = get(anchor, 'positionH'),
          vertical = get(anchor, 'positionV')
        const basis = vertical?.getAttribute('relativeFrom')
        const ox = horizontal?.getAttribute('relativeFrom') === 'page' ? 0 : left
        const oy = basis === 'page' ? 0 : basis === 'margin' ? sheet.top : y
        place(page, [image], ox, oy)
      }
      for (let i = 0; i < lines.length; i++) {
        if (p.widow && i === lines.length - 2 && i >= 2 && y > page.start) {
          const pair = lines[i].height + lines[i + 1].height
          if (pair > available() && pair <= full()) page = newPage()
        }
        print(lines[i])
      }
      after = p.after
    }

    function table(rows: TableRow[]) {
      if (y > page.start) y += after
      after = 0
      const headers: Line[] = []
      let headerHeight = 0
      function next() {
        page = newPage()
        if (headerHeight < full() * 0.5)
          for (const header of headers) {
            remaining -= header.items.length
            if (remaining < 0) throw Error('Document layout too large')
            print(header)
          }
      }
      let leading = true
      for (const row of rows) {
        leading &&= row.header
        if (
          y > page.start &&
          row.height > available() &&
          (row.together || row.height <= full() || available() < 40)
        )
          next()
        const fragments = splitRow(row, available())
        let fragment = fragments.next()
        while (!fragment.done) {
          const line = fragment.value
          print(line)
          if (leading) {
            headers.push(line)
            headerHeight += line.height
          }
          fragment = fragments.next(headerHeight < full() * 0.5 ? full() - headerHeight : full())
          if (!fragment.done) next()
        }
      }
    }

    let pending: Paragraph | undefined
    for (const block of section.content) {
      if (block.localName === 'p') {
        const p = layout.paragraph(block, content, pitch)
        if (pending) paragraph(pending, p.breakBefore ? 0 : Math.max(pending.after, p.before) + required(p))
        pending = p
      } else {
        const rows = tableRows(block, content, layout)
        if (pending) paragraph(pending, pending.after + (rows[0]?.height ?? 0))
        pending = undefined
        table(rows)
      }
    }
    if (pending) paragraph(pending, 0)
    if (section === parts.at(-1) && endnotes.length) {
      let first = true
      for (const note of endnotes) {
        const lines = decorate(note, content, noteLayout, full())
        if (first) {
          if (available() < separator.height + (lines[0]?.height ?? 0)) page = newPage()
          print(separator)
          first = false
        }
        for (const line of lines) print(line)
      }
    }
  }
  for (const page of output) {
    let offset = page.end - page.noteHeight
    for (const line of page.notes) {
      place(page, line.items, page.noteLeft, offset)
      offset += line.height
    }
    // Keep a small visible strip even on intentionally blank pages.
    const size = page.size
    const missing = size.top + size.bottom + 24 - size.height
    if (missing > 0) {
      size.top = Math.max(0, Math.min(size.height - 24, size.top - missing / 2))
      size.bottom = size.height - 24 - size.top
    }
  }
  return output
}

async function draw(
  page: PaperPage,
  total: number,
  paint: PaintContext,
  images: Images,
  pkg: Parts,
  theme: import('./style').Theme,
) {
  const items = paint.compact ? page.items : page.header.concat(page.items, page.footer)
  const c = paint.canvas
  c.fillStyle = '#fff'
  c.fillRect(0, 0, page.size.width, page.size.height)
  c.textBaseline = 'alphabetic'
  c.textAlign = 'left'
  c.direction = 'ltr'
  for (const item of items) {
    if (item.kind === 'image' && item.behind) await image(item)
  }
  async function image(item: Item) {
    if (item.kind !== 'image') return
    c.save()
    c.translate(item.x, item.y)
    if (item.fill.localName === 'chart') {
      const chart = chartPart(pkg, item.fill)
      if (chart) drawChart(paint, pkg, chart, theme, item.width, item.height)
    } else if (item.fill.localName === 'relIds')
      await diagram(paint, pkg, images, item.fill, theme, item.width, item.height)
    else await images.draw(c, item.fill, item.width, item.height)
    c.restore()
  }
  for (const item of items) {
    const { x, y, width, height } = item
    if (item.kind === 'image') {
      if (!item.behind) await image(item)
    } else if (item.kind === 'formula') {
      drawFormula(paint, item.box, x, y + item.box.above * item.scale, width)
    } else if (item.kind === 'rect') {
      if (item.fill) {
        c.fillStyle = item.fill
        c.fillRect(x, y, width, height)
      }
      drawBorders(c, item)
    } else {
      const font = item.font
      fontContext(c, font)
      const text = item.field
        ? String(
            item.field === 'PAGE' ? page.number : item.field === 'SECTIONPAGES' ? page.section.count : total,
          )
        : item.text
      const w = item.field ? c.measureText(text).width : width
      if (font.background) {
        c.fillStyle = font.background
        c.fillRect(x, y, w, height)
      }
      c.fillStyle = font.ink
      if (text === '\t') {
        const mark =
          item.leader === 'dot'
            ? '.'
            : item.leader === 'hyphen'
              ? '-'
              : item.leader === 'underscore'
                ? '_'
                : ''
        if (mark) {
          const count = Math.min(1024, Math.floor(w / Math.max(1, c.measureText(mark).width)))
          if (count > 0) c.fillText(mark.repeat(count), x, y + font.size * 0.86, w)
        }
      } else c.fillText(text, x, y + font.size * 0.86)
      if (font.underline) c.fillRect(x, y + 0.96 * height, w, Math.max(0.8, height * 0.05))
      if (font.strike) c.fillRect(x, y + 0.55 * height, w, Math.max(0.8, height * 0.05))
      record(paint, text, x, y, w, height)
    }
  }
}

export function wordDocument(pkg: Parts, path: string) {
  const body = get(pkg.xml(path), 'body')
  if (!body) throw Error('Missing Word document body')
  const output = paginate(pkg, path, body)
  const images = new Images(pkg)
  const theme = { root: get(pkg.xml(pkg.link(path, 'theme')), 'themeElements'), map: undefined }
  return pages(
    output.length,
    (i) => output[i].size,
    (i, page) => draw(output[i], output.length, page, images, pkg, theme),
  )
}
