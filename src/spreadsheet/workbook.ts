import { setTextFormat } from './textFormat.js'
import { SheetLinks } from './links.js'
import {
  displayText,
  numericDate,
  indexedLookup,
  richCells,
  setCellRotation,
  shrinkToFit,
  hideZeros,
  sheetMetrics,
  rowPixels,
  type CellRun,
} from './typography.js'
import { columnPitches, WrappedRows } from './rowHeight.js'
import { wrapThemes } from './wrapSpacing.js'
import type { Cell, Sheet } from '../api.js'
import { conditional, sheetRules, type Value } from './conditional.js'
import { tableStyles, tableCell } from './table.js'
import { Images } from '../drawing/images.js'
import {
  attr,
  children,
  get,
  num,
  rel,
  yes,
  type NodeRef,
  type Package,
} from '../container/package.js'
import { formatCellNumber } from '../render/numbers.js'
import {
  basePixels,
  columnPixels,
  alignmentStyles,
  resolveCenters,
  maxRows,
  maxCols,
  validIndex,
  key,
  position,
} from './grid.js'
import { drawings } from './drawings.js'
import { styles } from './styles.js'

// SpreadsheetML stores formatting on shared and inline strings. Phonetic
// guides are independent annotations, never part of the displayed value.
function richString(node: NodeRef, book: ReturnType<typeof styles>) {
  const decode = (s: string) =>
    s.replace(/_x([a-f\d]{4})_/gi, (_, code) => String.fromCharCode(parseInt(code, 16)))
  const parts = children(node).filter(
    (n) => n.namespaceURI === node?.namespaceURI && (n.localName === 'r' || n.localName === 't'),
  )
  const raw = parts.map((n) =>
    n.localName === 't'
      ? (n.textContent ?? '')
      : children(n, 't')
          .filter((t) => t.namespaceURI === n.namespaceURI)
          .map((t) => t.textContent)
          .join(''),
  )
  const text = decode(raw.join(''))
  if (!parts.some((n) => n.localName === 'r')) return { text }
  // Bound the span count even when a shared value is referenced repeatedly.
  if (parts.length > 4096) return { text, measurable: false }
  const runs: CellRun[] = []
  let measurable = true,
    up = 0,
    down = 0
  for (const [i, part] of parts.entries()) {
    const label = displayText(decode(raw[i]))
    if (!label) continue
    const { style, pitch, below, inherits, estimated } = book.fontStyle(get(part, 'rPr'), true)
    if (((!pitch || estimated) && !inherits) || style.verticalAlign) measurable = false
    runs.push({ style, text: label })
    if (label.includes('\n')) down = 0
    if (pitch) {
      up = Math.max(up, pitch - below)
      down = Math.max(down, below)
    }
  }
  // An escape sequence or a CRLF can straddle two XML runs.
  if (runs.map((r) => r.text).join('') !== displayText(text)) return { text, measurable: false }
  return { text, runs, measurable, up: up || undefined, down: down || undefined }
}

// Keep the pane element out of the closure shared by the live sheet
// callbacks. A single captured element retains the whole worksheet DOM.
function frozen(pane: NodeRef, key: string, limit: number) {
  const value = num(pane, key)
  return ['frozen', 'frozenSplit'].includes(attr(pane, 'state') ?? '') && Number.isInteger(value)
    ? Math.max(0, Math.min(limit, value))
    : 0
}

export function workbook(pkg: Package, path: string) {
  const book = pkg.xml(path)
  const part = (type: string) => pkg.xml(pkg.link(path, type))
  const date1904 = yes(attr(get(book, 'workbookPr'), 'date1904'))
  const aligned = alignmentStyles()
  const activeTab = num(get(book, 'bookViews', 'workbookView'), 'activeTab', 0)
  let activeSheet = 0
  const images = new Images(pkg)
  const bookStyles = styles(
    part('styles'),
    part('theme'),
    pkg.fonts,
    num(get(book, 'workbookPr'), 'defaultThemeVersion'),
  )
  const strings = indexedLookup(
    children(pkg.sheetPart(pkg.link(path, 'sharedStrings'), 'sst'), 'si'),
    (item) => richString(item, bookStyles),
  )
  const { format, mdw, report } = bookStyles
  const sheets: Sheet[] = []
  const links = new SheetLinks()
  const wrapped = new WrappedRows(maxCols, mdw, pkg.fonts)
  const rawNumbers = new WeakMap<Cell, number>()
  const uncachedFormulas = new WeakSet<Cell>()
  // Excel can serialize an uncached chart through a hidden defined
  // name. Resolve one such reference, respecting the worksheet scope.
  const ranges = new Map<string, string>()
  for (const entry of children(get(book, 'definedNames'), 'definedName')) {
    const name = attr(entry, 'name')
    if (!name || name.length > 255) continue
    ranges.set(
      (attr(entry, 'localSheetId') ?? '') + ':' + name.toLowerCase(),
      entry.textContent ?? '',
    )
  }
  // For charts with no serialized cache, accept only local, one-dimensional
  // A1 references. Never evaluate a formula or follow a workbook link.
  function lookup(formula: string, current: string, index: number, labelCount?: number) {
    if (formula.length <= 255 && !formula.includes('!')) {
      const key = ':' + formula.toLowerCase()
      formula = ranges.get(index + key) ?? ranges.get(key) ?? formula
    }
    const match =
      /^(?:(?:'((?:[^']|'')+)'|([^![\]]+))!)?(\$?[A-Z]{1,3}\$?\d+)(?::(\$?[A-Z]{1,3}\$?\d+))?$/i.exec(
        formula,
      )
    if (!match) return []
    const name = match[1]?.replace(/''/g, "'") ?? match[2] ?? current
    const sheet = sheets.find((s) => s.name === name)
    const a = position(match[3]),
      b = position(match[4] ?? match[3])
    if (!sheet || !a || !b || (a.row !== b.row && a.col !== b.col)) return []
    const length = Math.max(b.row - a.row, b.col - a.col) + 1
    if (length > 100000 || length < 1) return []
    // Label ranges use the displayed string, bounded by the series length.
    return Array.from({ length: Math.min(length, labelCount ?? length) }, (_, i) => {
      const cell = sheet.cell(a.row + (a.row === b.row ? 0 : i), a.col + (a.col === b.col ? 0 : i))
      if (!cell) return ''
      if (labelCount != null) return uncachedFormulas.has(cell) ? '' : cell.text
      return String(rawNumbers.get(cell) ?? cell.text)
    })
  }
  let budget = 2_000_000
  for (const [index, tab] of children(get(book, 'sheets'), 'sheet').entries()) {
    if (['hidden', 'veryHidden'].includes(attr(tab, 'state') ?? '')) continue
    const sheetPath = pkg.link(path, undefined, rel(tab))
    const root = pkg.sheetPart(sheetPath, 'worksheet')
    if (!root) continue
    if (index === activeTab) activeSheet = sheets.length
    const views = children(get(root, 'sheetViews'), 'sheetView')
    const view = views.find((n) => num(n, 'workbookViewId') === 0) ?? views[0]
    const rightToLeft = yes(attr(view, 'rightToLeft'))
    const zeros = ['0', 'false', 'off'].includes(attr(view, 'showZeros') ?? '')
      ? new Set<Cell>()
      : undefined
    const rules = sheetRules(root)
    const defaults = get(root, 'sheetFormatPr')
    const stored = num(defaults, 'defaultColWidth', NaN)
    const defaultWidth = Number.isFinite(stored)
      ? columnPixels(stored, mdw)
      : basePixels(num(defaults, 'baseColWidth', 8), mdw)
    // A custom sheet default sizes absent rows. A present row without its
    // own height still uses the Normal style's automatic pitch.
    const storedHeight = Math.max(1, rowPixels(num(defaults, 'defaultRowHeight', 15)))
    const widths = new Map<number, number>(),
      heights = new Map<number, number>()
    const fixed = new Set<number>()
    const reflow = new Map<number, number>()
    // Drawing extents can depend on cached row heights.
    const hasDrawings = get(root, 'drawing') || get(root, 'legacyDrawing')
    const guarded = new Set<number>()
    const extra = new Map<number, number>()
    const columnStyle = new Map<number, number>()
    for (const col of children(get(root, 'cols'), 'col')) {
      const authored = num(col, 'width', NaN)
      const width = yes(attr(col, 'hidden'))
        ? 0
        : Number.isFinite(authored)
          ? columnPixels(authored, mdw)
          : defaultWidth
      const start = num(col, 'min', NaN) - 1,
        end = num(col, 'max', NaN)
      if (!validIndex(start, maxCols) || !validIndex(end - 1, maxCols)) continue
      for (let i = start; i < end; i++) {
        if (--budget < 0) throw Error('Workbook too large')
        widths.set(i, width)
        columnStyle.set(i, num(col, 'style'))
      }
    }
    // Bottom-aligned faces share a baseline, including blank styled
    // columns. The other cells each contribute a whole line.
    const normal = Math.max(
      bookStyles.normalHeight ?? storedHeight,
      bookStyles.normalEstimated ? storedHeight : 0,
    )
    const above = columnPitches(
      maxCols,
      normal - bookStyles.normalBelow,
      columnStyle,
      format,
      'above',
    )
    const below = columnPitches(maxCols, bookStyles.normalBelow, columnStyle, format, 'below')
    const whole = columnPitches(maxCols, 0, columnStyle, format, 'whole')
    const automatic = Math.max(above.height + below.height, whole.height)
    const defaultHeight = yes(attr(defaults, 'customHeight')) ? storedHeight : automatic
    const exceptions = new Map<number, number>()
    const cells = new Map<number, Cell>()
    // Share blank cells by style without discarding their addresses or
    // row-height contributions. Merges, links and callers get independent cells.
    const blanks = new Map<Cell['style'], Cell>()
    function materialize(index: number) {
      const cell = cells.get(index)
      if (!cell?.blank || cell !== blanks.get(cell.style)) return cell
      const own = { ...cell }
      cells.set(index, own)
      return own
    }
    let centers = false
    const values: Value[] = []
    const hiddenDefault = yes(attr(defaults, 'zeroHeight'))
    const rowHeight = (i: number) => heights.get(i) ?? (hiddenDefault ? 0 : defaultHeight)
    const columnWidth = (i: number) => widths.get(i) ?? defaultWidth
    let rows = 0,
      columns = 0
    // A sheet may hide the entire unused grid. Keep its explicit visible
    // dimensions without materializing cells or extending a whole-sheet style.
    if (!defaultWidth) {
      let last = 0
      for (const [col, width] of widths) if (width) last = Math.max(last, col + 1)
      if (last < maxCols) columns = last
    }
    const lines = children(get(root, 'sheetData'), 'row')
    let previous = -1
    const indices = lines.map((line) => {
      const rowRef = attr(line, 'r')
      const row = rowRef === undefined ? previous + 1 : Number(rowRef) - 1
      if (!validIndex(row, maxRows)) return -1
      previous = row
      if (yes(attr(line, 'customHeight'))) fixed.add(row)
      const height = yes(attr(line, 'hidden')) ? 0 : rowPixels(num(line, 'ht', automatic * 0.75))
      heights.set(row, height)
      if (hiddenDefault && height && row + 1 < maxRows) rows = Math.max(rows, row + 1)
      if (!fixed.has(row) && height) {
        const edges = Number(yes(attr(line, 'thickTop'))) + Number(yes(attr(line, 'thickBot')))
        if (edges) extra.set(row, edges / 2)
      }
      return row
    })
    const tables = tableStyles(pkg, sheetPath, root, part('theme'), heights, hiddenDefault)
    for (const { b } of tables) {
      rows = Math.max(rows, b.row + 1)
      columns = Math.max(columns, b.col + 1)
    }
    // Vertically merged cells, including formatted blanks under the
    // anchor, do not participate in any single row's baseline.
    const merges = children(get(root, 'mergeCells'), 'mergeCell').map((merge) =>
      (attr(merge, 'ref') ?? '').split(':', 2).map(position),
    )
    const vertical = new Set<number>()
    const horizontal = new Set<number>()
    for (const [a, b] of merges) {
      if (!a || !b || a.row > b.row || a.col > b.col) continue
      if ((budget -= (b.row - a.row + 1) * (b.col - a.col + 1)) < 0)
        throw Error('Workbook too large')
      if (a.row !== b.row)
        for (let y = a.row; y <= b.row; y++)
          for (let x = a.col; x <= b.col; x++) vertical.add(key(y, x))
      else if (a.col !== b.col) horizontal.add(key(a.row, a.col))
    }
    const wrappedCells = new Map<Cell, number>()
    for (const [i, line] of lines.entries()) {
      const row = indices[i]
      if (row < 0) continue
      if ((budget -= tables.length) < 0) throw Error('Workbook too large')
      const active = tables.filter(({ a, b }) => row >= a.row && row <= b.row)
      const rowStyle = attr(line, 's')
      const resize = !fixed.has(row) && rowHeight(row) > 0
      const rowXF = rowStyle ? format(Number(rowStyle)) : undefined
      let canShrink =
        resize && line.hasAttribute('ht') && !(rowXF ? rowXF.estimated : bookStyles.normalEstimated)
      let own = rowXF && !rowXF.baseline ? (rowXF.pitch ?? automatic) : 0
      let down = rowStyle && !own ? (rowXF?.below ?? below.height) : 0
      let up = rowStyle && !own ? (rowXF?.pitch ?? automatic) - down : 0
      let hasWrap = false
      let hasRotation = false
      let hasRich = false
      let col = -1
      for (const node of children(line, 'c')) {
        if (--budget < 0) throw Error('Workbook too large')
        const address = attr(node, 'r')
        if (address === undefined) col++
        else {
          const pos = position(address)
          if (!pos || pos.row !== row) continue
          col = pos.col
        }
        if (!validIndex(col, maxCols)) continue
        const xf = format(
          num(node, 's', rowStyle == null ? columnStyle.get(col) : Number(rowStyle)),
        )
        const type = attr(node, 't') ?? 'n'
        const cached = get(node, 'v')
        const raw = cached?.textContent ?? ''
        const value = type === 'str' ? raw : raw.trim()
        const expression = get(node, 'f')
        const formula = expression?.textContent
        // A stored formula without a cache is useful for reading, but never
        // execute it. An explicit empty string result remains empty.
        const uncached = formula && (!cached || (!value && type !== 'str'))
        const cell: Cell =
          type === 'n' && value
            ? formatCellNumber(value, xf?.id ?? 0, xf?.format, date1904, zeros)
            : { text: value }
        // Empty shared formulas and cached empty strings still carry content.
        if (type === 'n' && !expression && !cached && !get(node, 'is')) cell.blank = true
        let label
        if (uncached) {
          uncachedFormulas.add(cell)
          cell.text = '=' + formula
        } else if (type === 'inlineStr' || type === 's') {
          label =
            type === 'inlineStr'
              ? richString(get(node, 'is'), bookStyles)
              : /^\d+$/.test(value)
                ? strings(Number(value))
                : undefined
          cell.text = label?.text ?? ''
          if (label?.runs?.length) {
            richCells.set(cell, label.runs)
            if (label.measurable && xf?.measurable && columnWidth(col)) hasRich = true
          }
        } else if (type === 'b')
          cell.text = /^(1|true)$/i.test(value) ? 'TRUE' : /^(0|false)$/i.test(value) ? 'FALSE' : ''
        // A cached empty string is distinct from an absent value.
        const storedText =
          !uncached &&
          ((type === 'str' && !!cached) ||
            (type === 'inlineStr' && !!get(node, 'is')) ||
            (type === 's' && label !== undefined))
        if (storedText && xf) setTextFormat(cell, xf.id, xf.format)
        const align = uncached
          ? undefined
          : type === 'n' || type === 'd'
            ? 'right'
            : type === 'b' || type === 'e'
              ? 'center'
              : undefined
        const face = xf?.dateStyle && numericDate(cell) ? xf.dateStyle : xf?.style
        cell.style = aligned(face, align, cell.text)
        if (xf?.centerAcross) {
          cell.centerAcross = 1
          centers = true
        }
        if (xf?.indent) bookStyles.indent(cell, xf.indent, rightToLeft)
        setCellRotation(cell, xf?.rotation)
        if (xf?.shrink && !cell.blank) shrinkToFit.add(cell)
        if (active.length) {
          if ((budget -= active.length) < 0) throw Error('Workbook too large')
          const style = active.find(({ a, b }) => col >= a.col && col <= b.col)?.style(row, col)
          if (style) cell.style = tableCell(style, cell.style, xf?.customInk)
        }
        const { text } = cell
        const index = key(row, col)
        // Center Across and table styles depend on the specific address.
        if (cell.blank && !cell.centerAcross && !active.length) {
          const template = blanks.get(cell.style)
          if (!template) blanks.set(cell.style, cell)
          cells.set(index, template ?? cell)
        } else cells.set(index, cell)
        const numeric = cell.numberKind !== undefined
        const descent = label?.down ?? xf?.below ?? 0
        if (xf?.estimated) canShrink = false
        // A wrapped horizontal anchor with a value cannot size the row.
        // Styled blanks still contribute, including under the merge.
        const wraps = xf?.style.whiteSpace === 'pre-wrap'
        const excluded = vertical.has(index) || (wraps && !cell.blank && horizontal.has(index))
        if (xf?.pitch && xf.measurable && !excluded) {
          if (!rowStyle) {
            above.replace(col)
            below.replace(col)
            whole.replace(col)
          }
          const ascent = label?.up ?? xf.pitch - xf.below
          if (xf.baseline) {
            up = Math.max(up, ascent)
            down = Math.max(down, descent)
          } else own = Math.max(own, ascent + descent)
        }
        if ((text || numeric || storedText) && columnWidth(col)) {
          if (report && rowHeight(row)) report.cell(text, face, label?.runs)
          // A stored height can be a stale automatic measurement in
          // either direction. Measure the final label after merges.
          if (uncached || !xf?.pitch || label?.measurable === false) canShrink = false
          if (resize && !uncached && xf?.rotation) {
            if (wrapped.considerRotation(index, cell)) hasRotation = true
            else canShrink = false
          } else if (!xf?.measurable) canShrink = false
          if (!uncached && xf?.measurable && !numeric && wraps && !excluded) {
            if (resize) {
              hasWrap = true
              // Conditional formatting can still expand the displayed value.
              const stable = rules.length || !xf.pitch || columnWidth(col) <= 4 ? undefined : cell
              if (!wrapped.consider(index, stable)) canShrink = false
              else if (xf.wrapTheme && !label?.runs && text.length > 1)
                wrapThemes.set(cell, xf.wrapTheme)
            }
            if (xf.pitch && xf.baseline) wrappedCells.set(cell, descent)
          }
        }
        // Preserve formatted numeric inputs for charts on other worksheets.
        if (numeric && (text === '' || +text !== +value)) rawNumbers.set(cell, +value)
        // Compare stored values, including numbers hidden by their format.
        // Never use a displayed formula or error in place of a cached value.
        if (rules.length && !uncached) {
          if (numeric || storedText || ((type === 'b' || type === 'd') && text)) {
            const scalar = numeric ? +value : type === 'b' ? text === 'TRUE' : text
            values.push({ row, col, cell, raw: scalar, storedText })
          }
        }
        rows = Math.max(rows, row + 1)
        columns = Math.max(columns, col + 1)
      }
      if (!rowStyle) {
        up = Math.max(up, above.remaining())
        down = Math.max(down, below.remaining())
        own = Math.max(own, whole.remaining())
      }
      const floor = Math.max(own, up + down)
      // Only the last wrapped line shares the row's baseline.
      for (const [cell, descent] of wrappedCells) {
        if (down > descent) cell.style = { ...cell.style, paddingBottom: down - descent + 'px' }
      }
      wrappedCells.clear()
      if (floor !== automatic) exceptions.set(row, floor)
      if (resize && floor !== rowHeight(row)) {
        // Automatic heights can be stale in either direction. Keep a
        // stored single-line height when the face is only estimated.
        if (
          !line.hasAttribute('ht') ||
          ((hasRich || hasRotation) && floor > rowHeight(row)) ||
          (!hasWrap && !hasRotation && canShrink)
        )
          heights.set(row, floor)
        else if ((hasRotation || hasWrap) && canShrink && rowHeight(row) > floor) {
          reflow.set(row, floor)
          if (hasDrawings && !hasRotation && !extra.has(row)) guarded.add(row)
        }
      }
    }
    vertical.clear()
    horizontal.clear()
    conditional(rules, values, bookStyles, rightToLeft, date1904, rawNumbers, zeros)
    if (zeros) hideZeros(zeros)
    for (const [a, b] of merges) {
      if (!a || !b || a.row > b.row || a.col > b.col) continue
      rows = Math.max(rows, b.row + 1)
      columns = Math.max(columns, b.col + 1)
      for (let y = a.row; y <= b.row; y++) {
        for (let x = a.col; x <= b.col; x++) {
          const k = key(y, x)
          if (y === a.row && x === a.col) {
            const anchor = materialize(k) ?? { text: '' }
            delete anchor.blank
            cells.set(k, Object.assign(anchor, { rowSpan: b.row - y + 1, colSpan: b.col - x + 1 }))
          } else cells.set(k, { text: '', covered: true, ownerRow: a.row, ownerCol: a.col })
        }
      }
    }
    // Cached row heights include any thick edges. Reapply those margins
    // only once, after comparing the available text height with the fit.
    for (const [row, margin] of extra) {
      const floor = exceptions.get(row) ?? automatic
      if (rowHeight(row) > floor) heights.set(row, Math.max(floor, rowHeight(row) - margin))
    }
    if (centers) resolveCenters(cells, maxCols, columnWidth)
    wrapped.fit(cells, heights, fixed, rowHeight, columnWidth, reflow, guarded)
    for (const [row, margin] of extra) {
      heights.set(row, Math.min(1000, rowHeight(row) + margin))
    }
    const name = attr(tab, 'name') ?? 'Sheet ' + (sheets.length + 1)
    for (const link of children(get(root, 'hyperlinks'), 'hyperlink')) {
      if (rel(link) !== undefined) continue
      const ref = position(attr(link, 'ref') ?? '')
      const cell = ref && materialize(key(ref.row, ref.col))
      if (cell && !cell.covered) links.add(cell, name, attr(link, 'location'))
    }
    const media = drawings(
      pkg,
      root,
      images,
      part('theme'),
      (formula, labelCount) => lookup(formula, name, index, labelCount),
      { name, rows, columns, rowHeight, columnWidth },
      links,
      budget,
    )
    rows = media.rows
    columns = media.columns
    budget = media.budget
    const pane = get(view, 'pane')
    sheets.push({
      name,
      rows: Math.max(1, rows),
      columns: Math.max(1, columns),
      frozenRows: frozen(pane, 'ySplit', rows),
      frozenColumns: frozen(pane, 'xSplit', columns),
      rightToLeft,
      showGridLines:
        root.localName !== 'chartsheet' &&
        !['0', 'false', 'off'].includes(attr(view, 'showGridLines') ?? '1'),
      rowHeight: (i) => (validIndex(i, Math.max(1, rows)) ? rowHeight(i) : 0),
      columnWidth: (i) => (validIndex(i, Math.max(1, columns)) ? columnWidth(i) : 0),
      pictures: media.pictures,
      *entries() {
        for (const [index, cell] of cells) {
          const row = Math.floor(index / maxCols),
            col = index % maxCols
          if (!cell.covered && rowHeight(row) > 0 && columnWidth(col) > 0)
            yield { row, col, cell: cell.blank ? { ...cell } : cell }
        }
      },
      cell(row, col) {
        if (!validIndex(row, rows) || !validIndex(col, columns)) return
        const cell = materialize(key(row, col))
        if (cell) return cell
        const index = columnStyle.get(col)
        const column = index ? format(index) : undefined
        const style = tables
          .find(({ a, b }) => row >= a.row && row <= b.row && col >= a.col && col <= b.col)
          ?.style(row, col)
        if (style || column)
          return {
            text: '',
            blank: true,
            style: style ? tableCell(style, column?.style, column?.customInk) : column?.style,
          }
      },
    })
    sheetMetrics.set(sheets[sheets.length - 1], {
      anchors: media.anchors,
      standard: automatic,
      grid: wrapped.grid,
      exceptions,
      extra,
    })
  }
  links.resolve(sheets)
  return { sheets, activeSheet }
}
