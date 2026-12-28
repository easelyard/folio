import { extent, sharedEdge } from './borderStyles.js'
import { cellTables, cellAnchor, innerWidth, type FloatingLine } from './cellTables.js'
import type { Borders, Edge, Item, Line } from './model.js'
import { fitGrid, fixedColumns, tableGrids } from './tableGrid.js'
import { tableStyles } from './tableStyles.js'
import { children, get, type NodeRef } from '../container/package.js'
import type { Layout } from './paragraph.js'
import { blocks } from './runs.js'
import { enabled, number, property, twips, value } from './styles.js'
import { halfWordUnit, snapWordLength } from './typography.js'

interface CellLine extends FloatingLine {
  frameCount?: number
  keep?: number
  opening?: number
  keepNext?: boolean
  nested?: { row: TableRow; first: number; left: number; leading?: boolean }
}
interface CellLayout {
  x: number
  width: number
  lines: CellLine[]
  fill?: string
  borders: Borders
  align?: string
  seams?: { x: number; width: number; borders: Borders }[]
  // A stack owns physical rows, with no surrounding cell of its own.
  rowStack?: boolean
  omitTop?: boolean
  omitBottom?: boolean
}

export interface TableRow {
  cells: CellLayout[]
  height: number
  header: boolean
  together: boolean
  keepNext?: boolean
  exact?: boolean
  minimum?: number
  exposedTop?: number
  exposedBottom?: number
  // Use physical rows for intact spans and independent columns at a page break.
  span?: { rows: TableRow[]; columns: CellLayout[] }
  // A raised child must fit before applying its upward offset.
  lift?: number
  // Body placement uses the grid edges resolved before shared borders.
  float?: { align?: string; start: number; end: number; left: number; right: number }
}

function measure(node: NodeRef, width: number) {
  const amount = value(node, 'w')
  return value(node, 'type') === 'pct' ? (width * number(amount)) / 5000 : twips(amount)
}

function span(cell: Element) {
  return Math.max(1, Math.min(512, Math.floor(number(value(get(cell, 'tcPr', 'gridSpan')), 1))))
}

function emptyMark(p: Element) {
  for (const node of children(p)) {
    if (['pPr', 'bookmarkStart', 'bookmarkEnd', 'proofErr'].includes(node.localName)) continue
    if (node.localName !== 'r') return false
    for (const part of children(node)) {
      if (part.localName === 'rPr' || part.localName === 'lastRenderedPageBreak') continue
      if (part.localName !== 't') return false
      const text = part.textContent
      if (!text) continue
      if (/[^ ]/.test(text)) return false
      for (let e: Element | null = part; e; e = e.parentElement) {
        const space = e.getAttribute('xml:space')
        if (space === 'preserve') return false
        if (space) break
      }
    }
  }
  return true
}

interface MergePart {
  index: number
  cell: CellLayout
  row: TableRow
}

const lineHeight = (lines: Line[]) => lines.reduce((sum, line) => sum + line.height, 0)
const spanHeight = (parts: MergePart[]) => parts.reduce((sum, part) => sum + part.row.height, 0)

// Resolve merged perimeters before the seam sweep. Internal edges of a
// vertical merge must not create a border or reserve extra row height.
function mergePerimeter(parts: MergePart[]) {
  const owner = parts[0].cell
  for (const [i, { cell }] of parts.entries()) {
    cell.fill ??= owner.fill
    // Continuations inherit the owning cell's declared perimeter unless
    // they carry a more specific border, including explicit nil.
    for (const side of ['left', 'right', 'top', 'bottom'] as const) {
      const inherited = owner.borders[side]
      if (
        inherited &&
        inherited.priority >= 2 &&
        inherited.priority > (cell.borders[side]?.priority ?? 0)
      )
        cell.borders[side] = inherited
    }
    cell.omitTop = i !== 0
    cell.omitBottom = i !== parts.length - 1
  }
}

// Measure the winning horizontal rules, including every segment where
// unequal spans meet. Only shared seams split their extent between rows.
function reserveBorders(row: TableRow) {
  let top = 0,
    bottom = 0,
    sharedTop = 0,
    sharedBottom = 0
  const depth = (rule: Edge) => extent(rule) / (rule.shared ? 2 : 1)
  function consider(borders: Borders, omitTop = false, omitBottom = false) {
    if (!omitTop && borders.top?.width) {
      const inset = depth(borders.top)
      top = Math.max(top, inset)
      if (borders.top.shared) sharedTop = Math.max(sharedTop, inset)
    }
    if (!omitBottom && borders.bottom?.width) {
      const inset = depth(borders.bottom)
      bottom = Math.max(bottom, inset)
      if (borders.bottom.shared) sharedBottom = Math.max(sharedBottom, inset)
    }
  }
  for (const cell of row.cells) {
    consider(cell.borders, cell.omitTop, cell.omitBottom)
    for (const segment of cell.seams ?? []) consider(segment.borders)
  }
  // Exact height runs from the start of the top rule to the start of the
  // bottom rule. The preceding row already owns half of a shared top rule.
  const included = row.exact ? Math.min(row.height, top + sharedTop) : 0
  const extra = top + bottom - included
  if (2 * sharedTop > top) row.exposedTop = 2 * sharedTop - top
  if (2 * sharedBottom > bottom) row.exposedBottom = 2 * sharedBottom - bottom
  row.height += extra
  if (row.minimum) row.minimum += extra
  for (const cell of row.cells) {
    if (!cell.omitTop) cell.lines[0].height += top
    if (!cell.omitBottom) cell.lines.at(-1)!.height += bottom
  }
}

// Resolve natural row minima using unmerged cells first, then enforce each
// spanning cell's height once across its rows. Later spans can only add space.
function measureMerge(parts: MergePart[], docx: boolean) {
  // Only the outside of the span contributes padding.
  const lines = parts.flatMap(({ cell }, i) => {
    const content =
      i === 0 || cell.lines.some((line) => line.items.length) ? cell.lines.slice(1, -1) : []
    if (!cell.omitTop) content.unshift(cell.lines[0])
    if (!cell.omitBottom) content.push(cell.lines.at(-1)!)
    return content
  })
  const content = lineHeight(lines)
  const deficit = Math.max(0, content - spanHeight(parts))
  if (docx) {
    const { row } = parts.at(-1)!
    if (!row.exact) row.height += deficit
  } else {
    const flexible = parts.filter((part) => !part.row.exact)
    for (const { row } of flexible) row.height += deficit / flexible.length
  }
  return { parts, lines, content, docx }
}

function mergeColumn({ parts, lines, content, docx }: ReturnType<typeof measureMerge>) {
  if (parts.length < 2) return
  const owner = parts[0].cell
  const extra = Math.max(0, spanHeight(parts) - content)
  let cursor = owner.align === 'center' ? extra / 2 : owner.align === 'bottom' ? extra : 0
  let index = 0,
    top = 0
  for (const { cell, row } of parts) {
    cell.align = 'top'
    cell.lines = []
    const bottom = top + row.height
    // Paint a crossing line with the row containing its bottom. Its ink can
    // extend back into the preceding row without a later cell fill hiding it.
    if (cursor > top && cursor < bottom) cell.lines.push({ items: [], height: cursor - top })
    // A final exact row can end before its content. Preserve the
    // overflowing lines just as in an unmerged cell of exact height.
    const overflow = docx && !cell.omitBottom && row.exact
    while (index < lines.length && (cursor < bottom || overflow)) {
      const line = lines[index]
      const end = cursor + line.height
      if (end > bottom + 0.001 && cell.omitBottom) break
      if (cursor < top) {
        const shift = cursor - top
        cell.lines.push({
          height: Math.max(0, end - top),
          items: line.items.map((item) => ({ ...item, y: item.y + shift })),
        })
      } else cell.lines.push(line)
      cursor = end
      index++
    }
    top = bottom
  }
}

// Sweep adjacent rows in visual order. A gridSpan can meet several cells,
// each with a different winning edge. Keep unshared portions at full width.
function joinRows(upper: CellLayout[], lower: CellLayout[]) {
  let i = 0,
    j = 0
  const finish = (
    cell: CellLayout,
    side: 'top' | 'bottom',
    start: number,
    end: number,
    rule?: Edge,
  ) => {
    // Different span sums can leave a sub-twip sliver of an exposed
    // rule. Such a fragment would reserve the full border height.
    if (rule?.width && end > start + 0.001)
      (cell.seams ??= []).push({ x: start, width: end - start, borders: { [side]: rule } })
  }
  let top = upper[0]?.x,
    bottom = lower[0]?.x
  while (i < upper.length || j < lower.length) {
    const a = upper[i],
      b = lower[j]
    const ax = a ? a.x + a.width : Infinity,
      bx = b ? b.x + b.width : Infinity
    const end = Math.min(ax, bx)
    const start = Math.max(top ?? Infinity, bottom ?? Infinity)
    if (a && !a.omitBottom) finish(a, 'bottom', top, Math.min(start, end), a.borders.bottom)
    if (b && !b.omitTop) finish(b, 'top', bottom, Math.min(start, end), b.borders.top)
    if (start < end && !a.omitBottom && !b.omitTop) {
      const edge = sharedEdge(a.borders.bottom, b.borders.top)
      finish(a, 'bottom', start, end, edge)
      finish(b, 'top', start, end, edge)
    }
    if (ax === end) {
      if (!a.omitBottom) delete a.borders.bottom
      top = upper[++i]?.x
    } else if (a) top = Math.max(top, end)
    if (bx === end) {
      if (!b.omitTop) delete b.borders.top
      bottom = lower[++j]?.x
    } else if (b) bottom = Math.max(bottom, end)
  }
}

export function tableRows(
  table: Element,
  width: number,
  layout: Layout,
  linePitch = 0,
  body = false,
  centeredWidth = width,
): TableRow[] {
  // An AutoFit prepass resolves paragraph styles in document order.
  // Reuse list numbers during layout and release a table-local cache.
  const before = layout.columnStyles
  try {
    const mode = layout.styles.compatibilityMode || 12
    const anchor = get(table, 'tblPr', 'tblpPr')
    const floating =
      body && mode >= 11 && !layout.styles.legacy && !!anchor && !value(anchor, 'tblpYSpec')
    const auto =
      !layout.styles.legacy &&
      mode >= 11 &&
      (!anchor || floating) &&
      value(get(table, 'tblPr', 'tblLayout'), 'type') !== 'fixed'
    const grids = auto ? tableGrids(table, layout, linePitch) : undefined
    return layoutRows(table, width, layout, linePitch, 0, centeredWidth, grids, false, floating)
  } finally {
    layout.columnStyles = before
  }
}

function layoutRows(
  table: Element,
  width: number,
  layout: Layout,
  linePitch: number,
  depth: number,
  centeredWidth: number,
  grids: ReturnType<typeof tableGrids>,
  parentFixed = false,
  floating = false,
  inFloat = floating,
): TableRow[] {
  if (depth > 8) throw Error('Excessive table nesting')
  const props = get(table, 'tblPr')
  const rows = Array.from(blocks(table, 'tr'))
  // With no compatibility setting Word uses its 2007 table alignment.
  const mode = layout.styles.compatibilityMode || 12
  const tblW = get(props, 'tblW')
  const kind = value(tblW, 'type') ?? 'auto'
  const docx = !layout.styles.legacy && mode >= 11
  const inline = docx && !get(props, 'tblpPr')
  const classic = docx && !depth && mode < 15
  const paddedPercentage = classic && kind === 'pct'
  const styled = classic && !!layout.styles.table().length
  const { base, cellStyle, defaultStyle } = tableStyles(
    props,
    rows,
    layout.styles,
    paddedPercentage,
    floating,
  )
  // A floating table can select fixed widths for its own grid.
  // Only inline tables propagate fixed layout to nested grids.
  const rootFixed = docx && !depth && value(property(base, 'tblLayout'), 'type') === 'fixed'
  const fixedFloat = rootFixed && !inline
  const inheritedFixed = inline && (parentFixed || rootFixed)
  const standard = dimensions(
    children(get(table, 'tblGrid'), 'gridCol').map((n) => twips(value(n, 'w'))),
    base,
    false,
  )
  function dimensions(grid: number[], base: NodeRef[], fixed: boolean) {
    // Table direction controls logical alignment independently of the
    // text direction inside individual cells. Left and right are physical.
    const rtl = enabled(property(base, 'bidiVisual'))
    const align = value(property(base, 'jc')) ?? 'start'
    const right = align === 'right' || (align === 'start' && rtl) || (align === 'end' && !rtl)
    const leading = align !== 'center' && right === rtl
    const indent = property(base, 'tblInd')
    const dx = !!indent && (value(indent, 'type') ?? 'dxa') === 'dxa'
    const indented = leading && dx
    const ind =
      dx && (floating ? classic : leading && (!fixedFloat || classic))
        ? twips(value(indent, 'w'))
        : 0
    let total = grid.reduce((a, b) => a + b, 0)
    const fixedGrid = parentFixed || value(property(base, 'tblLayout'), 'type') === 'fixed'
    // A floating grid can extend through the cell margins up to its rules.
    const positioned = depth > 0 && docx && !inline && kind === 'dxa'
    let available = positioned ? centeredWidth : width
    // Before Word 2013 the outside margins extend beyond the text column.
    // Nested tables fit their outside rules between the parent cell margins.
    if (
      rows.length &&
      (positioned ||
        (fixedFloat && kind === 'pct') ||
        paddedPercentage ||
        grids ||
        (inline &&
          (kind === 'pct' || (!fixedGrid && (kind !== 'dxa' || !number(value(tblW, 'w')))))))
    ) {
      const first = Array.from(blocks(rows[0], 'tc'))
      const count = grid.length || first.reduce((n, c) => n + span(c), 0)
      for (const end of [false, true]) {
        const node = first.at(end ? -1 : 0)
        if (!node) break
        const n = span(node),
          start = end ? count - n : 0
        const side = end === rtl ? 'left' : 'right'
        const { margins, borders } = cellStyle(get(node, 'tcPr'), 0, start, start + n, count, rtl)
        const edge = borders[side]
        if (classic) {
          if (floating || end || styled || indented || !leading || paddedPercentage)
            available += margins[side]
        } else if (edge) available -= extent(edge) / 2
      }
    }
    const requested = measure(tblW, available)
    // A percentage is relative to the column even when indented.
    // Classic AutoFit reserves the indent for non-leading alignment too.
    const inset =
      inline && classic && !leading && value(indent, 'type') === 'dxa'
        ? twips(value(indent, 'w'))
        : ind
    const limit = (inline || paddedPercentage) && kind === 'pct' ? available : available - inset
    // TDefTable's cell centers already specify physical widths.
    // A floating fixed grid can extend beyond the text column
    // just like an inline fixed grid. Keep the Word size bound.
    let size = Math.max(1, Math.min(limit, requested || total || width))
    if (fixed && total > 0) size = total
    else if (
      total > 0 &&
      (fixedFloat || (inline && kind !== 'pct' && (fixedGrid || (kind === 'dxa' && requested > 0))))
    )
      size = Math.max(1, Math.min(31680 / 15, requested || total))
    else if (
      requested > width &&
      Math.round(requested * 15) <= Math.round(centeredWidth * 15) &&
      !layout.styles.legacy &&
      !rtl &&
      align === 'center' &&
      !get(props, 'tblpPr') &&
      (value(property(base, 'tblLayout'), 'type') ?? 'autofit') === 'autofit' &&
      kind === 'dxa' &&
      Math.round(total * 15) === Math.round(requested * 15)
    )
      size = requested
    const plan = grids?.get(table)
    const fitted = plan
      ? fitGrid(plan, requested, limit, depth)
      : fixedFloat || (inheritedFixed && grid.length)
        ? fixedColumns(rows, grid, cellStyle, rtl, requested, parentFixed ? 31680 / 15 : width)
        : undefined
    if (fitted) {
      grid = fitted
      total = size = grid.reduce((a, b) => a + b, 0)
    }
    if (fixedFloat && total > 0) {
      // Round cumulative boundaries to twips. Rounding each column
      // independently can lose the last character of a narrow cell.
      let end = 0,
        prior = 0
      grid = grid.map((w) => {
        end += w
        const next = Math.round((end * size * 15) / total) / 15
        const span = next - prior
        prior = next
        return span
      })
      size = total = prior
    }
    const origin = align === 'center' ? (width - size) / 2 : right ? width - size - ind : ind
    return { grid, rtl, leading, indented, ind, align, total, size, origin }
  }
  let tableShift = 0
  const result: TableRow[] = []
  const merges: MergePart[][] = []
  let active = new Map<string, MergePart[]>()
  for (const [i, row] of rows.entries()) {
    const tr = get(row, 'trPr')
    const cells: CellLayout[] = []
    const nodes = Array.from(blocks(row, 'tc'))
    const legacy = layout.styles.legacy ? get(row, 'tblPrEx') : undefined
    const dims = legacy
      ? dimensions(
          nodes.map((cell) => twips(value(get(cell, 'tcPr', 'tcW'), 'w'))),
          [legacy, ...base],
          true,
        )
      : standard
    const { grid, rtl, leading, total, size } = dims
    const height = get(tr, 'trHeight')
    const rule = value(height, 'hRule') ?? 'atLeast'
    const specified = rule === 'auto' ? 0 : twips(value(height))
    const minimum = layout.styles.legacy
      ? specified
      : snapWordLength(Math.max(0, Math.min(31680 / 15, specified)))
    const cantSplit = get(tr, 'cantSplit')
    let topPadding = 0,
      bottomPadding = 0
    const current: TableRow = {
      exact: minimum > 0 && rule === 'exact',
      cells,
      height: minimum,
      header: enabled(get(tr, 'tblHeader')),
      together: enabled(cantSplit),
    }
    const next = new Map<string, MergePart[]>()
    const count = grid.length || nodes.reduce((n, tc) => n + span(tc), 0)
    const firstColumn = number(value(get(tr, 'gridBefore')))
    let column = firstColumn
    let leadingInset = 0,
      trailingInset = 0
    let x =
      dims.origin + (total ? (grid.slice(0, column).reduce((a, b) => a + b, 0) * size) / total : 0)
    for (const node of nodes) {
      const cp = get(node, 'tcPr')
      const columns = span(node)
      const style = cellStyle(cp, i, column, column + columns, count, rtl)
      if (!cantSplit && !cells.length && !layout.styles.legacy) {
        const defaults = style.context.map((n) => get(n, 'trPr'))
        current.together = enabled(property(defaults, 'cantSplit'))
      }
      const { left, right, top, bottom } = style.margins
      if (!i && floating && (!rtl || !column)) trailingInset = right
      if (!column) leadingInset = style.margins.inset
      const fraction = total
        ? grid.slice(column, column + columns).reduce((a, b) => a + b, 0) / total
        : columns / count
      const w = Math.max(1, size * fraction)
      const content = Math.max(1, w - left - right)
      topPadding = Math.max(topPadding, top)
      bottomPadding = Math.max(bottomPadding, bottom)
      const lines: CellLine[] = [{ items: [], height: top }]
      const merge = get(cp, 'vMerge')
      const hideMark = !layout.styles.legacy && enabled(get(cp, 'hideMark'))
      const cellBlocks = blocks(node)
      let currentBlock = cellBlocks.next()
      let floats: ReturnType<typeof cellTables> | undefined
      let previousWasTable = false
      let priorAfter = 0
      let links: { line: CellLine; next: number }[] | undefined
      while (!currentBlock.done) {
        const block = currentBlock.value
        currentBlock = cellBlocks.next()
        const afterTable = previousWasTable
        previousWasTable = block.localName === 'tbl'
        if (block.localName === 'p') {
          const para = layout.paragraph(block, content, linePitch, style.context)
          if (!para.lines.length) continue
          if (para.floats.length) para.lines[0].items.push(...para.floats)
          // The empty closing mark immediately after a nested table
          // consumes no line. Keep a separate content control or a run
          // with hidden text, an explicit break or preserved spaces.
          if (currentBlock.done && para.lines.length === 1 && !para.breakBefore) {
            const { items } = para.lines[0]
            if (
              afterTable &&
              !layout.styles.legacy &&
              block.parentElement === node &&
              items.every((item) => item.kind === 'text' && /^ *$/.test(item.text)) &&
              emptyMark(block)
            )
              continue
            // ECMA-376 §17.4.21. A manual break can create an empty line.
            if (
              hideMark &&
              !items.length &&
              !block.getElementsByTagNameNS('*', 'br').length &&
              !block.getElementsByTagNameNS('*', 'cr').length
            )
              continue
          }
          // §17.3.1.33: adjacent paragraphs share the larger spacing.
          // The preceding line already includes its own space after.
          const before = Math.max(0, para.before - priorAfter)
          if (before) {
            para.lines[0].height += before
            for (const item of para.lines[0].items) item.y += before
          }
          if (!layout.styles.legacy) priorAfter = para.after
          if (para.after) para.lines.at(-1)!.height += para.after
          if (!layout.styles.legacy && !merge) {
            const text: CellLine[] = para.lines
            // A row must have room for the first line of each text cell.
            if (lines.length === 1 && text[0].items.length) text[0].keep = text[0].height
            // Floating tables and their descendants ignore paragraph keeps.
            const together = !inFloat && para.together
            // Widow control still protects both pairs. With three
            // lines they overlap, keeping the paragraph intact.
            if (text.length > 1 && (para.widow || together)) {
              if (together || text.length < 4) text[0].keep = lineHeight(text)
              else {
                text[0].keep = text[0].height + text[1].height
                text.at(-2)!.keep = text.at(-2)!.height + text.at(-1)!.height
              }
            }
            if (!inFloat && para.keepNext) {
              // The first paragraph of the first cell also links
              // this row to the following row or body paragraph.
              if (!cells.length && lines.length === 1) current.keepNext = true
              if (currentBlock.value?.localName === 'p') {
                const last =
                  together || (para.widow && text.length < 4)
                    ? text[0]
                    : text.at(para.widow ? -2 : -1)!
                if (!cells.length) last.keepNext = true
                ;(links ??= []).push({ line: last, next: lines.length + text.length })
              }
            }
          }
          floats?.record(block, para.lines, before, para.after)
          lines.push(...para.lines)
        } else if (block.localName === 'tbl') {
          priorAfter = 0
          const props = docx && cellAnchor(block)
          const rows = layoutRows(
            block,
            content,
            layout,
            linePitch,
            depth + 1,
            props ? innerWidth(w, style.borders) : content,
            grids,
            inheritedFixed,
            false,
            inFloat || !!props,
          )
          let target = lines
          // As in header and footer stories, bound the exclusion sweep per line.
          if (props && rows[0]?.cells.length && (!floats || floats.tables.length < 32)) {
            floats ??= cellTables(layout, content, linePitch, style, mode)
            target = []
            floats.tables.push({ props, at: lines.length, rows: target, cells: rows[0].cells })
          }
          const begin = target.length
          for (const row of rows) {
            const line: CellLine = wholeRow(row)
            // In an ordinary nested table the outer row owns page
            // boundaries. Inner cantSplit cannot prevent a fragment.
            if (docx && !props) {
              const first = rowStart({ ...row, together: false })
              if (row.span && lines.length === 1) line.keep = first
              if (first < row.height - 0.01 || row.exposedTop || row.exposedBottom)
                line.nested = { row, first, left, leading: !cells.length }
            }
            if (row.keepNext && !props && !cells.length) {
              line.keepNext = true
              if (lines.length === 1) current.keepNext = true
            }
            target.push(line)
          }
          // Inner headers stay with the first legal body fragment
          // but only the outer table repeats its header on later pages.
          if (docx && !props && rows[0]?.header) {
            let opening = 0
            for (const [index, row] of rows.entries()) {
              const line = target[begin + index]
              opening += row.header ? row.height : (line.nested?.first ?? line.height)
              if (!row.header) break
            }
            target[begin].opening = opening
          }
        }
      }
      if (links && !floats) {
        // Resolve chains once, backwards from the last opening.
        for (const { line, next } of links.reverse()) {
          const following = lines[next]
          if (following)
            line.keep = (line.keep ?? line.height) + (following.keep ?? following.height)
        }
      }
      if (floats) {
        // A floating layout combines text and table ink into bands.
        // Keep those bands intact, including any inline neighbors.
        for (const line of lines) {
          delete line.nested
          delete line.keep
          delete line.opening
        }
        const lift = floats.place(lines, !merge && !current.exact && !current.together)
        if (lift) current.lift = Math.max(current.lift ?? 0, lift)
      }
      for (const line of lines) for (const item of line.items) item.x += left
      lines.push({ items: [], height: bottom })
      const cell: CellLayout = {
        x: rtl ? dims.origin + size - (x - dims.origin) - w : x,
        width: w,
        lines,
        fill: style.fill,
        align: style.align,
        borders: style.borders,
      }
      cells.push(cell)
      const key = column + ':' + columns
      if (merge) {
        const previous = value(merge) === 'restart' ? undefined : active.get(key)
        const group = previous ?? []
        if (!previous) merges.push(group)
        group.push({ cell, row: current, index: i })
        next.set(key, group)
      }
      if (!merge && !current.exact) current.height = Math.max(current.height, lineHeight(lines))
      x += w
      column += columns
    }
    // The grid passes through the border centers. Use the first row's
    // two outside edges to align the whole table, including later rows.
    if (!i && !firstColumn && docx && cells.length) {
      const start = cells[0].borders[rtl ? 'right' : 'left']
      const end = cells.at(-1)!.borders[rtl ? 'left' : 'right']
      const before = start ? extent(start) / 2 : 0
      const after = end ? extent(end) / 2 : 0
      let shift = 0
      if (mode >= 15 || depth) {
        shift = dims.align === 'center' ? (before - after) / 2 : leading ? before : -after
      } else if (
        dims.indented ||
        (leading && (defaultStyle || (inline ? styled : paddedPercentage || fixedFloat)))
      ) {
        // Classic fixed floats align the first text cell even
        // without a default table style or an explicit indent.
        shift = -Math.max(leadingInset, before)
      } else if (!leading && dims.align !== 'center') {
        // In older modes the trailing alignment uses the leading margin.
        shift = leadingInset
      }
      if (floating) {
        // Table justification wins over the anchor position. A leading
        // grid instead takes a named position or a numeric displacement.
        const center = dims.align === 'center'
        const trailing = dims.align === 'right' || dims.align === 'end'
        const align = center ? 'center' : trailing ? (rtl ? 'left' : 'right') : undefined
        const right = after || 1
        let low = classic ? dims.ind - Math.max(leadingInset, before) : before
        let high = classic ? trailingInset : align ? -after : -right
        if (rtl) {
          // Mirrored tables align the first logical column's inner
          // edge at the origin. Its outside rule is on the right.
          const inside = cells[0].borders.left
          const inset = inside ? extent(inside) / 2 : 0
          low = classic || align ? 0 : (after ? 0 : 1) - inset
          if (!classic) high = -after - inset
        }
        current.float = { align, start: low, end: high, left: before, right }
      }
      tableShift = rtl ? -shift : shift
    }
    // Translate every row after computing its grid. Different rounding on
    // the first row can turn part of a shared border into an exposed edge.
    if (tableShift) for (const cell of cells) cell.x += tableShift
    // The content minimum excludes padding. Word adds only the largest
    // bottom padding to an exact row (MS-OI29500 §2.1.180).
    if (minimum) {
      current.minimum = minimum + bottomPadding + (current.exact ? 0 : topPadding)
      current.height = Math.max(current.height, current.minimum)
    }
    if (rtl) cells.reverse()
    active = next
    result.push(current)
  }
  for (const parts of merges) mergePerimeter(parts)
  for (const [i, { cells }] of result.entries()) {
    for (let k = 1; k < cells.length; k++) {
      const a = cells[k - 1].borders,
        b = cells[k].borders
      a.right = b.left = sharedEdge(a.right, b.left)
    }
    if (i) joinRows(result[i - 1].cells, cells)
  }
  for (const row of result) reserveBorders(row)
  // A vertical merge grows the row in which it ends. Resolve shorter
  // spans first when a longer span includes their last row.
  if (docx) merges.sort((a, b) => a.at(-1)!.index - b.at(-1)!.index)
  const heights =
    docx && merges.some((parts) => parts.length > 1) ? result.map((row) => row.height) : undefined
  const measured = merges.map((parts) => measureMerge(parts, docx))
  const rowsWithSpans = heights ? groupSpans(result, measured, heights) : result
  for (const group of measured) mergeColumn(group)
  return rowsWithSpans
}

// A page can cut the neighboring rows and a merged column at different
// lines. Keep their two streams independent, sharing the row flow already
// used for nested cells. Leave staggered merges and constrained rows in
// their physical grid. A span that fits never needs the alternate layout.
function groupSpans(
  rows: TableRow[],
  merges: ReturnType<typeof measureMerge>[],
  heights: number[],
) {
  const starts = new Map<number, typeof merges>()
  const count = new Uint32Array(rows.length)
  for (const merge of merges) {
    const start = merge.parts[0].index
    const list = starts.get(start)
    if (list) list.push(merge)
    else starts.set(start, [merge])
    for (const { index } of merge.parts) count[index]++
  }
  const result: TableRow[] = []
  for (let i = 0; i < rows.length; i++) {
    const head = rows[i],
      group = starts.get(i)
    if (!group) {
      result.push(head)
      continue
    }
    const parts = group[0].parts
    if (
      parts.length < 2 ||
      group.some((merge) => merge.parts.length !== parts.length) ||
      parts.some(
        ({ row, index }) =>
          count[index] !== group.length ||
          row.cells.length === group.length ||
          row.header ||
          row.together ||
          row.exact ||
          row.keepNext ||
          row.lift ||
          row.minimum,
      )
    ) {
      result.push(head)
      continue
    }
    const tail = parts.at(-1)!.row
    const columns = group.map(({ parts, lines }) => {
      const first = parts[0].cell,
        last = parts.at(-1)!.cell
      return {
        ...first,
        lines,
        omitBottom: false,
        borders: { ...first.borders, bottom: last.borders.bottom },
        seams: [...(first.seams ?? []), ...(last.seams ?? [])],
      }
    })
    const band = parts.map(({ row, index }) => {
      // Only reserve the portion outside the enclosing span.
      const child = {
        ...row,
        height: heights[index],
        cells: row.cells.filter((cell) => !cell.omitTop && !cell.omitBottom),
        exposedTop: Math.max(0, (row.exposedTop ?? 0) - (head.exposedTop ?? 0)),
        exposedBottom: Math.max(0, (row.exposedBottom ?? 0) - (tail.exposedBottom ?? 0)),
      }
      return {
        items: [],
        height: child.height,
        nested: { row: child, first: rowStart(child), left: 0 },
      }
    })
    const span = { rows: parts.map(({ row }) => row), columns: [rowStack(band), ...columns] }
    result.push({ ...head, span, height: spanHeight(parts), exposedBottom: tail.exposedBottom })
    i += parts.length - 1
  }
  return result
}

function rowStack(lines: CellLine[]): CellLayout {
  return { x: 0, width: 0, rowStack: true, lines, borders: {} }
}

// Margins and horizontal rules frame every fragment. A physical row
// stack has already accounted for them in its own cells.
function cellFlow(cell: CellLayout) {
  const { lines } = cell
  const inset = !cell.rowStack && !cell.omitTop && !cell.omitBottom && lines.length >= 2
  return {
    cell,
    child: undefined as RowFlow | undefined,
    next: inset ? 1 : 0,
    end: inset ? lines.length - 1 : lines.length,
    top: inset ? lines[0].height : 0,
    bottom: inset ? lines.at(-1)!.height : 0,
  }
}

function firstLine(
  { cell, next, end, top, bottom, child }: ReturnType<typeof cellFlow>,
  content = false,
) {
  let height = top + bottom
  for (let i = next; i < end; i++) {
    const line = cell.lines[i]
    if (i === next) height += line.nested?.row.exposedTop ?? 0
    height += line.opening ?? child?.first() ?? line.nested?.first ?? line.height
    if (!content || line.items.length) return height
  }
  return Infinity
}

// A splittable row starts with the opening text of each cell. An inner
// table can wait for a later fragment while a sibling starts on this page.
export function rowStart(row: TableRow) {
  const edge = row.exposedBottom ?? 0
  if (row.together || row.keepNext || row.exact) return row.height + edge
  if (row.span) return rowStart(row.span.rows[0])
  let first = row.height
  let minimum = row.minimum ?? 0
  for (const cell of row.cells) {
    const part = cellFlow(cell)
    // A blank neighbor or a vertical merge's spacer cannot justify a break.
    first = Math.min(first, firstLine(part, true))
    const keep = cell.lines[part.next]?.keep
    if (keep) minimum = Math.max(minimum, part.top + part.bottom + keep)
  }
  return Math.max(minimum, first) + edge
}

// Only the first frameCount items belong to this row's perimeter.
// Paragraph and nested table borders can also occupy the full row height.
export interface RowFragment extends Line {
  frameCount: number
  startsKeep?: boolean
  exposedBottom?: number
}

interface PlacedRow {
  items: Item[]
  start: number
  count: number
  exposedBottom?: number
}

// Each placed copy owns its boxes. Leave the measured borders and the
// original header untouched for reuse on later pages.
function expose(row: PlacedRow, side: 'top' | 'bottom') {
  // A span owns several physical rows. Expose only its outside seam.
  const edge = (item: Item) => (side === 'top' ? -item.y : item.y + item.height)
  let outside = -Infinity
  for (let i = row.start; i < row.start + row.count; i++)
    outside = Math.max(outside, edge(row.items[i]))
  for (let i = row.start; i < row.start + row.count; i++) {
    const box = row.items[i]
    if (box.kind !== 'rect' || edge(box) < outside - 0.001) continue
    const rule = box.borders?.[side]
    if (rule?.shared) box.borders = { ...box.borders, [side]: { ...rule, shared: undefined } }
    if (side === 'top') box.omitTop = false
    else {
      box.omitBottom = false
      if (row.exposedBottom) box.height += row.exposedBottom
    }
  }
}

// A repeated heading already contributes half a rule. Supply the matching
// half under it only where a continuation suppressed its own top seam.
function joinHeader(header: PlacedRow, body: PlacedRow) {
  const seams: Item[] = []
  let j = header.start
  for (let i = body.start; i < body.start + body.count; i++) {
    const cell = body.items[i]
    if (cell.kind !== 'rect' || !cell.omitTop || !cell.borders?.top?.width) continue
    if (cell.y !== body.items[body.start].y) continue
    const end = cell.x + cell.width
    while (j < header.start + header.count) {
      const box = header.items[j]
      const rule = box.kind === 'rect' && box.borders?.bottom
      if (rule && rule.shared) {
        if (box.x >= end - 0.001) break
        // A merged cell can meet several independently resolved strokes.
        const x = Math.max(box.x, cell.x)
        const width = Math.min(box.x + box.width, end) - x
        if (width > 0.001)
          seams.push({
            kind: 'rect',
            x,
            width,
            y: cell.y,
            height: cell.height,
            borders: { top: rule },
          })
        if (box.x + box.width > end) break
      }
      j++
    }
  }
  if (seams.length) {
    // Keep the same paint order as renderRow, ahead of cell content.
    const content = body.items.splice(body.start + body.count)
    for (const seam of seams) body.items.push(seam)
    for (const item of content) body.items.push(item)
  }
}

// A change of physical page separates the halves of a collapsed seam.
// Resolve it at placement, including split rows and breaks caused by notes.
export function rowBoundaries() {
  let last: PlacedRow | undefined
  let header: PlacedRow | undefined
  return (items: Item[], start: number, line: RowFragment, repeated = false) => {
    const row = { items, start, count: line.frameCount, exposedBottom: line.exposedBottom }
    if (repeated) {
      header = row
      return
    }
    if (last && last.items !== items) {
      expose(last, 'bottom')
      if (header?.items === items) joinHeader(header, row)
      else expose(row, 'top')
    }
    last = row
  }
}

function wholeRow(row: TableRow): RowFragment {
  if (!row.span) return renderRow(row.cells, row.height)
  const lines = row.span.rows.map((part) => renderRow(part.cells, part.height))
  return renderRow([rowStack(lines)], row.height)
}

function renderRow(cells: CellLayout[], height: number, bottom = 0): RowFragment {
  const items: Item[] = []
  const backgrounds: Item[] = []
  const seams: Item[] = []
  for (const cell of cells) {
    const unused = height - bottom - lineHeight(cell.lines)
    let y = cell.align === 'center' ? unused / 2 : cell.align === 'bottom' ? unused : 0
    for (const line of cell.lines) {
      const frame = cell.rowStack ? (line.frameCount ?? 0) : 0
      for (let i = 0; i < line.items.length; i++) {
        const item = line.items[i]
        const copy = { ...item, x: cell.x + item.x, y: y + item.y }
        if (i < frame) {
          if (line === cell.lines.at(-1)) copy.height += unused + bottom
          backgrounds.push(copy)
        } else items.push(copy)
      }
      y += line.height
    }
    for (const segment of cell.seams ?? []) seams.push({ kind: 'rect', ...segment, y: 0, height })
    if (cell.rowStack) continue
    backgrounds.push({
      kind: 'rect',
      x: cell.x,
      y: 0,
      width: cell.width,
      height,
      fill: cell.fill,
      borders: cell.borders,
      omitTop: cell.omitTop,
      omitBottom: cell.omitBottom,
    })
  }
  return {
    items: [...backgrounds, ...seams, ...items],
    height,
    frameCount: backgrounds.length + seams.length,
  }
}

// Find the common bottom edge before positioning centered and bottom-aligned
// cells. Each column resumes at its own first unconsumed line.
export function* splitRow(
  row: TableRow,
  capacity: number,
  legacy = false,
): Generator<RowFragment, void, number | undefined> {
  const tolerance = legacy ? 0 : halfWordUnit
  const edge = legacy ? 0 : (row.exposedBottom ?? 0)
  if (row.height + (row.lift ?? 0) + edge <= capacity + tolerance) {
    const piece = wholeRow(row)
    piece.exposedBottom = edge
    yield piece
    return
  }
  const flow = rowFlow(row, legacy)
  do {
    const piece = flow.take(capacity)
    if (!flow.more) piece.exposedBottom = edge
    if (flow.startsKeep) piece.startsKeep = true
    capacity = (yield piece) ?? capacity
  } while (flow.more)
}

interface RowFlow {
  readonly startsKeep: boolean
  first(): number
  take(capacity: number): RowFragment
  readonly more: boolean
}

function placeNested(piece: RowFragment, left: number, edge: number, more: boolean) {
  const frame = { items: piece.items, start: 0, count: piece.frameCount }
  // No preceding half-rule shares a nested row's upper edge
  // when the containing cell resumes on another page.
  if (edge) {
    expose(frame, 'top')
    piece.height += edge
  }
  for (const [i, item] of piece.items.entries()) {
    item.x += left
    if (i < piece.frameCount && item.y === 0) item.height += edge
    else item.y += edge
  }
  if (more) expose(frame, 'bottom')
}

// A nested row is normally a single measured line. At a page edge
// resume its cells independently, just as for the containing row.
function rowFlow(row: TableRow, legacy = false): RowFlow {
  const tolerance = legacy ? 0 : halfWordUnit
  const flow = (row.span?.columns ?? row.cells).map(cellFlow)
  // Reserve the unshared rule for the fit test. Only expand the
  // frame if this fragment actually ends the page.
  const exposed = legacy ? 0 : (row.exposedBottom ?? 0)
  let minimum = row.minimum ?? 0
  let continuing = false
  function first() {
    if (legacy) return 0
    let shortest = Infinity,
      opening = 0
    for (const part of flow) {
      const height = firstLine(part)
      shortest = Math.min(shortest, height)
      // Allow an indivisible opening to displace the outer repeated
      // header if the combination would exceed a fresh page.
      if (continuing && part.next < part.end && part.cell.lines[part.next].opening)
        opening = Math.max(opening, height)
    }
    return Math.max(shortest, opening) + exposed
  }
  function take(capacity: number) {
    // Even an oversized indivisible line must make progress.
    let limit = Math.max(capacity, first()) - exposed + tolerance
    let height = 0
    const cells = flow.map((part) => {
      const { cell, next, top, bottom } = part
      const lines: CellLine[] = []
      let used = top + bottom
      while (part.next < part.end) {
        const line = part.cell.lines[part.next]
        const tail = line.reflow?.(limit - used, !lines.length)
        if (tail === 'break') break
        if (tail) {
          part.cell = { ...cell, lines: tail }
          part.next = 0
          part.end = tail.length
          continue
        }
        if (line.opening && used + line.opening > limit) break
        // A fresh page may be shorter than an entire kept paragraph.
        // Permit a split there so even an oversized paragraph can advance.
        if (part.next > next && line.keep && used + line.keep > limit) break
        const nested = line.nested
        const edge = part.next === next ? (nested?.row.exposedTop ?? 0) : 0
        const finish = used + edge + line.height + (nested?.row.exposedBottom ?? 0)
        if (nested && (cell.rowStack || edge || part.child || finish > limit)) {
          if (used + edge + (part.child?.first() ?? nested.first) > limit) break
          if (!part.child && finish > limit) part.child = rowFlow(nested.row)
          const piece = part.child?.take(limit - used - edge - tolerance) ?? wholeRow(nested.row)
          placeNested(piece, nested.left, edge, !!part.child?.more)
          lines.push(piece)
          used += piece.height
          if (part.child?.more) break
          part.child = undefined
          part.next++
          continue
        }
        if (used + line.height > limit && (!legacy || part.next > next)) break
        lines.push(line)
        used += line.height
        part.next++
      }
      if (lines.length) {
        // If the page cuts between two nested rows the measured lower
        // seam belongs to the preceding row alone on this page.
        const last = lines.at(-1)!
        const exposedBottom =
          !part.child && part.next < part.end
            ? part.cell.lines[part.next - 1]?.nested?.row.exposedBottom
            : undefined
        if (exposedBottom && last.frameCount) {
          const count = last.frameCount
          const items = last.items.map((item, i) => (i < count ? { ...item } : item))
          expose({ items, start: 0, count, exposedBottom }, 'bottom')
          lines[lines.length - 1] = { ...last, items, height: last.height + exposedBottom }
          used += exposedBottom
        }
        height = Math.max(height, used)
        if (top) lines.unshift({ items: [], height: top })
        if (bottom) lines.push({ items: [], height: bottom })
      }
      // The merged column may grow the last row only. Before
      // that row starts, stop at the preceding physical break.
      if (cell.rowStack && lines.length && part.next + (part.child ? 1 : 0) < part.end)
        limit = Math.min(limit, used + tolerance)
      if (cell.rowStack && !lines.length) {
        // The last row continues as empty cells while a longer column flows.
        const child = cell.lines[Math.min(part.next, part.end - 1)].nested!.row
        lines.push(
          renderRow(
            child.cells.map((c) => ({ ...c, lines: [] })),
            0,
          ),
        )
      }
      return { ...cell, lines, align: !legacy && !continuing ? cell.align : 'top' }
    })
    const extra = exposed && more() ? exposed : 0
    height = Math.max(height + extra, Math.min(capacity, minimum + extra))
    // Each fragment retains an atLeast minimum. Continuations start
    // at the top even if the first fragment was centered or bottom aligned.
    if (legacy || row.exact) minimum = 0
    continuing = true
    return renderRow(cells, height, extra)
  }
  function more() {
    return flow.some((part) => part.next < part.end)
  }
  return {
    first,
    take,
    get startsKeep() {
      return flow.some(({ cell, next, end, child }) => {
        if (next >= end) return false
        const line = cell.lines[next]
        return child ? line.nested?.leading !== false && child.startsKeep : line.keepNext
      })
    },
    get more() {
      return more()
    },
  }
}
