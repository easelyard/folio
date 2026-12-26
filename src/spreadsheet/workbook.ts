import { SheetLinks } from './links.js'
import { rowFloors, rowPixels } from './typography.js'
import { columnPitches, WrappedRows } from './rowHeight.js'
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
  maxRows,
  maxCols,
  validIndex,
  key,
  position,
} from './grid.js'
import { drawings } from './drawings.js'
import { styles } from './styles.js'

function richString(node: NodeRef) {
  return children(node)
    .filter(
      (n) => n.namespaceURI === node?.namespaceURI && (n.localName === 't' || n.localName === 'r'),
    )
    .map((n) =>
      n.localName === 't'
        ? n.textContent
        : children(n, 't')
            .filter((t) => t.namespaceURI === n.namespaceURI)
            .map((t) => t.textContent)
            .join(''),
    )
    .join('')
    .replace(/_x([a-f\d]{4})_/gi, (_, code) => String.fromCharCode(parseInt(code, 16)))
}

export function workbook(pkg: Package, path: string) {
  const book = pkg.xml(path)
  const part = (type: string) => pkg.xml(pkg.link(path, type))
  const date1904 = yes(attr(get(book, 'workbookPr'), 'date1904'))
  // Flattened rich text does not retain individual run sizes.
  const rich = new Set<number>()
  const strings = children(pkg.sheetPart(pkg.link(path, 'sharedStrings'), 'sst'), 'si').map(
    (item, i) => {
      if (get(item, 'r')) rich.add(i)
      return richString(item)
    },
  )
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
  const { formats, mdw } = bookStyles
  const sheets: Sheet[] = []
  const links = new SheetLinks()
  const wrapped = new WrappedRows(maxCols)
  const rawNumbers = new WeakMap<Cell, number>()
  // For charts with no serialized cache, accept only local, one-dimensional
  // A1 references. Never evaluate a formula or follow a workbook link.
  function lookup(formula: string, current: string) {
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
    return Array.from({ length }, (_, i) => {
      const cell = sheet.cell(a.row + (a.row === b.row ? 0 : i), a.col + (a.col === b.col ? 0 : i))
      return cell ? String(rawNumbers.get(cell) ?? cell.text) : ''
    })
  }
  let budget = 2_000_000
  for (const [index, tab] of children(get(book, 'sheets'), 'sheet').entries()) {
    if (['hidden', 'veryHidden'].includes(attr(tab, 'state') ?? '')) continue
    const sheetPath = pkg.link(path, undefined, rel(tab))
    const root = pkg.sheetPart(sheetPath, 'worksheet')
    if (!root) continue
    if (index === activeTab) activeSheet = sheets.length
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
    // Mixed faces share a baseline. The largest extents above and below
    // it can come from different cells, including blank styled columns.
    const normal = bookStyles.normalHeight ?? storedHeight
    const above = columnPitches(maxCols, normal - bookStyles.normalBelow, columnStyle, formats)
    const below = columnPitches(maxCols, bookStyles.normalBelow, columnStyle, formats, true)
    const automatic = above.height + below.height
    const defaultHeight = yes(attr(defaults, 'customHeight')) ? storedHeight : automatic
    const singleLines = new Map<number, number>()
    const exceptions = new Map<number, number>()
    const cells = new Map<number, Cell>()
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
    const wrappedCells = new Map<Cell, number>()
    for (const [i, line] of lines.entries()) {
      const row = indices[i]
      if (row < 0) continue
      if ((budget -= tables.length) < 0) throw Error('Workbook too large')
      const active = tables.filter(({ a, b }) => row >= a.row && row <= b.row)
      const rowStyle = attr(line, 's')
      const resize = !fixed.has(row) && rowHeight(row) > 0
      let canShrink = resize && line.hasAttribute('ht')
      const rowXF = rowStyle ? formats[Number(rowStyle)] : undefined
      let down = rowStyle ? (rowXF?.below ?? below.height) : 0
      let up = rowStyle ? (rowXF?.pitch ?? automatic) - down : 0
      let hasWrap = false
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
        const xf =
          formats[num(node, 's', rowStyle == null ? columnStyle.get(col) : Number(rowStyle))]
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
            ? formatCellNumber(value, xf?.id ?? 0, xf?.format, date1904)
            : { text: value }
        // Empty shared formulas and cached empty strings still carry content.
        if (type === 'n' && !expression && !cached && !get(node, 'is')) cell.blank = true
        if (uncached) cell.text = '=' + formula
        else if (type === 'inlineStr') cell.text = richString(get(node, 'is'))
        else if (type === 's') cell.text = /^\d+$/.test(value) ? (strings[Number(value)] ?? '') : ''
        else if (type === 'b')
          cell.text = /^(1|true)$/i.test(value) ? 'TRUE' : /^(0|false)$/i.test(value) ? 'FALSE' : ''
        const align = uncached
          ? undefined
          : type === 'n' || type === 'd'
            ? 'right'
            : type === 'b' || type === 'e'
              ? 'center'
              : undefined
        cell.style = aligned(xf?.style, align)
        if (active.length) {
          if ((budget -= active.length) < 0) throw Error('Workbook too large')
          const style = active.find(({ a, b }) => col >= a.col && col <= b.col)?.style(row, col)
          if (style) cell.style = tableCell(style, cell.style, xf?.customInk)
        }
        const { text } = cell
        const index = key(row, col)
        cells.set(index, cell)
        const numeric = cell.numberKind !== undefined
        if (xf?.pitch && xf.measurable) {
          if (!rowStyle) {
            above.replace(col)
            below.replace(col)
          }
          up = Math.max(up, xf.pitch - xf.below)
          down = Math.max(down, xf.below)
        }
        if ((text || numeric) && resize && columnWidth(col)) {
          if (
            canShrink &&
            (type === 's' ? rich.has(Number(value)) : type === 'inlineStr' && get(node, 'is', 'r'))
          )
            canShrink = false
          if (uncached || !xf?.measurable || !xf.pitch) canShrink = false
          if (!uncached && xf?.measurable && !numeric && xf.style.whiteSpace === 'pre-wrap') {
            hasWrap = true
            if (!wrapped.consider(index)) canShrink = false
            else if (xf.pitch) wrappedCells.set(cell, xf.below)
          }
        }
        // Preserve formatted numeric inputs for charts on other worksheets.
        if (numeric && (text === '' || +text !== +value)) rawNumbers.set(cell, +value)
        // Compare stored values, including numbers hidden by their format.
        // Never use a displayed formula or error in place of a cached value.
        if (rules.length && !uncached) {
          // A cached empty string is distinct from an absent value.
          const storedText =
            (type === 'str' && cached) ||
            (type === 'inlineStr' && get(node, 'is')) ||
            (type === 's' && /^\d+$/.test(value) && strings[Number(value)] !== undefined)
          if (numeric || storedText || ((type === 'b' || type === 'd') && text)) {
            const scalar = numeric ? +value : type === 'b' ? text === 'TRUE' : text
            values.push({ row, col, cell, raw: scalar })
          }
        }
        rows = Math.max(rows, row + 1)
        columns = Math.max(columns, col + 1)
      }
      if (!rowStyle) {
        up = Math.max(up, above.remaining())
        down = Math.max(down, below.remaining())
      }
      const floor = up + down
      // Only the last wrapped line shares the row's baseline.
      for (const [cell, descent] of wrappedCells) {
        if (down > descent) cell.style = { ...cell.style, paddingBottom: down - descent + 'px' }
      }
      wrappedCells.clear()
      if (floor !== automatic) exceptions.set(row, floor)
      if (resize && floor !== rowHeight(row)) {
        if (hasDrawings && !hasWrap && !extra.has(row)) canShrink = false
        // A cached, taller single-line font can be more precise than its
        // estimated pitch. Discard stale caches for ordinary uniform rows.
        if (!line.hasAttribute('ht') || (!hasWrap && canShrink && floor <= automatic))
          singleLines.set(row, floor)
        else if (hasWrap && canShrink && rowHeight(row) > floor) {
          reflow.set(row, floor)
          if (hasDrawings && !extra.has(row)) guarded.add(row)
        }
      }
    }
    const views = children(get(root, 'sheetViews'), 'sheetView')
    const view = views.find((n) => num(n, 'workbookViewId') === 0) ?? views[0]
    conditional(rules, values, bookStyles, yes(attr(view, 'rightToLeft')), date1904, rawNumbers)
    for (const merge of children(get(root, 'mergeCells'), 'mergeCell')) {
      const [a, b] = (attr(merge, 'ref') ?? '').split(':').map(position)
      if (!a || !b || a.row > b.row || a.col > b.col) continue
      rows = Math.max(rows, b.row + 1)
      columns = Math.max(columns, b.col + 1)
      for (let y = a.row; y <= b.row; y++) {
        reflow.delete(y)
        singleLines.delete(y)
        exceptions.delete(y)
        extra.delete(y)
        if (a.row !== b.row) fixed.add(y)
        for (let x = a.col; x <= b.col; x++) {
          if (--budget < 0) throw Error('Workbook too large')
          const k = key(y, x)
          if (y === a.row && x === a.col) {
            const anchor = cells.get(k) ?? { text: '' }
            delete anchor.blank
            cells.set(k, Object.assign(anchor, { rowSpan: b.row - y + 1, colSpan: b.col - x + 1 }))
          } else cells.set(k, { text: '', covered: true, ownerRow: a.row, ownerCol: a.col })
        }
      }
    }
    for (const [row, height] of singleLines) heights.set(row, height)
    // Cached row heights include any thick edges. Reapply those margins
    // only once, after comparing the available text height with the fit.
    for (const [row, margin] of extra) {
      const floor = exceptions.get(row) ?? automatic
      if (rowHeight(row) > floor) heights.set(row, Math.max(floor, rowHeight(row) - margin))
    }
    wrapped.fit(cells, heights, fixed, rowHeight, columnWidth, reflow, guarded)
    for (const [row, margin] of extra) {
      heights.set(row, Math.min(1000, rowHeight(row) + margin))
    }
    const name = attr(tab, 'name') ?? 'Sheet ' + (sheets.length + 1)
    for (const link of children(get(root, 'hyperlinks'), 'hyperlink')) {
      if (rel(link) !== undefined) continue
      const ref = position(attr(link, 'ref') ?? '')
      const cell = ref && cells.get(key(ref.row, ref.col))
      if (cell && !cell.covered) links.add(cell, name, attr(link, 'location'))
    }
    const media = drawings(
      pkg,
      root,
      images,
      part('theme'),
      (formula) => lookup(formula, name),
      { name, rows, columns, rowHeight, columnWidth },
      links,
      budget,
    )
    rows = media.rows
    columns = media.columns
    budget = media.budget
    const pane = get(view, 'pane')
    const frozen = (name: string, limit: number) =>
      ['frozen', 'frozenSplit'].includes(attr(pane, 'state') ?? '') &&
      Number.isInteger(num(pane, name))
        ? Math.max(0, Math.min(limit, num(pane, name)))
        : 0
    sheets.push({
      name,
      rows: Math.max(1, rows),
      columns: Math.max(1, columns),
      frozenRows: frozen('ySplit', rows),
      frozenColumns: frozen('xSplit', columns),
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
          if (!cell.covered && rowHeight(row) > 0 && columnWidth(col) > 0) yield { row, col, cell }
        }
      },
      cell(row, col) {
        if (!validIndex(row, rows) || !validIndex(col, columns)) return
        const cell = cells.get(key(row, col))
        if (cell) return cell
        const index = columnStyle.get(col)
        const column = index ? formats[index] : undefined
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
    rowFloors.set(sheets[sheets.length - 1], { standard: automatic, exceptions, extra })
  }
  links.resolve(sheets)
  return { sheets, activeSheet }
}
