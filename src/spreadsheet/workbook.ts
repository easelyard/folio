import { WrappedRows } from './rowHeight.js'
import type { Cell, Sheet } from '../api.js'
import { conditional, sheetRules, type Value } from './conditional.js'
import { accent, tint } from '../drawing/colors.js'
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
} from './grid.js'
import { drawings } from './drawings.js'
import { styles } from './styles.js'
function position(address: string) {
  const match = /^\$?([A-Z]{1,3})\$?(\d{1,7})$/i.exec(address)
  if (!match) return
  let column = 0
  for (const c of match[1].toUpperCase()) column = column * 26 + c.charCodeAt(0) - 64
  const row = Number(match[2])
  if (row && row <= maxRows && column <= maxCols) return { row: row - 1, col: column - 1 }
}

// The first seven variants in each family use neutral, then theme accents.
function tableStyles(pkg: Package, path: string, root: Element, theme: NodeRef) {
  return children(get(root, 'tableParts'), 'tablePart').flatMap((link) => {
    const table = pkg.xml(pkg.link(path, undefined, rel(link)))
    const info = get(table, 'tableStyleInfo')
    const match = /^TableStyle(Light|Medium|Dark)([1-9]\d?)$/i.exec(attr(info, 'name') ?? '')
    const [a, b = a] = (attr(table, 'ref') ?? '').split(':').map(position)
    if (!match || !a || !b || a.row > b.row || a.col > b.col) return []
    const index = (Number(match[2]) - 1) % 7
    const light = match[1].toLowerCase() === 'light'
    const ink = index
      ? accent({ root: get(theme, 'themeElements'), map: undefined }, index - 1)
      : '#000000'
    const band = { backgroundColor: index ? tint(ink, light ? 0.08 : 0.2) : '#f2f2f2' }
    const rule = '1px solid ' + ink
    const header = light
      ? { fontWeight: 'bold', borderTop: rule, borderBottom: rule }
      : { fontWeight: 'bold', backgroundColor: ink, color: '#ffffff' }
    const first = a.row + num(table, 'headerRowCount', 1)
    const last = b.row - num(table, 'totalsRowCount')
    const stripes = yes(attr(info, 'showRowStripes'))
    return [
      {
        a,
        b,
        style(row: number) {
          if (row < first) return header
          if (row > last) return { fontWeight: 'bold', borderTop: rule }
          if (stripes && (row - first) % 2 === 0) return band
        },
      },
    ]
  })
}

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
  const strings = children(pkg.sheetPart(pkg.link(path, 'sharedStrings'), 'sst'), 'si').map(
    richString,
  )
  const aligned = alignmentStyles()
  const activeTab = num(get(book, 'bookViews', 'workbookView'), 'activeTab', 0)
  let activeSheet = 0
  const images = new Images(pkg)
  const { formats, mdw, color, dxfs } = styles(part('styles'), part('theme'), pkg.fonts)
  const sheets: Sheet[] = []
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
    const defaultHeight = Math.max(
      1,
      Math.min(1000, (num(defaults, 'defaultRowHeight', 15) * 4) / 3),
    )
    const widths = new Map<number, number>(),
      heights = new Map<number, number>()
    const fixed = new Set<number>()
    const columnStyle = new Map<number, number>()
    const cells = new Map<number, Cell>()
    const values: Value[] = []
    const hiddenDefault = yes(attr(defaults, 'zeroHeight'))
    const rowHeight = (i: number) => heights.get(i) ?? (hiddenDefault ? 0 : defaultHeight)
    const columnWidth = (i: number) => widths.get(i) ?? defaultWidth
    let rows = 0,
      columns = 0
    const tables = tableStyles(pkg, sheetPath, root, part('theme'))
    for (const { b } of tables) {
      rows = Math.max(rows, b.row + 1)
      columns = Math.max(columns, b.col + 1)
    }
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
    let row = -1
    for (const line of children(get(root, 'sheetData'), 'row')) {
      const rowRef = attr(line, 'r')
      const next = rowRef === undefined ? row + 1 : Number(rowRef) - 1
      if (!validIndex(next, maxRows)) continue
      row = next
      if (yes(attr(line, 'customHeight'))) fixed.add(row)
      const height = (num(line, 'ht', defaultHeight * 0.75) * 4) / 3
      heights.set(row, yes(attr(line, 'hidden')) ? 0 : Math.max(0, Math.min(1000, height)))
      if ((budget -= tables.length) < 0) throw Error('Workbook too large')
      const active = tables.filter(({ a, b }) => row >= a.row && row <= b.row)
      const rowStyle = attr(line, 's')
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
          const style = active.find(({ a, b }) => col >= a.col && col <= b.col)?.style(row)
          if (style) {
            cell.style = { ...style, ...cell.style }
            if ('color' in style && !xf?.customFont) cell.style.color = style.color
          }
        }
        const { text } = cell
        const index = key(row, col)
        cells.set(index, cell)
        const numeric = cell.numberKind !== undefined
        if (
          !numeric &&
          !uncached &&
          xf?.autoWrap &&
          text &&
          !fixed.has(row) &&
          rowHeight(row) &&
          columnWidth(col)
        )
          wrapped.consider(index)
        // Preserve formatted numeric inputs for charts on other worksheets.
        if (numeric && (text === '' || +text !== +value)) rawNumbers.set(cell, +value)
        // Compare stored values, including numbers hidden by their format.
        // Never use a displayed formula or error in place of a cached value.
        if (rules.length && (numeric || (text && !uncached && type !== 'e')))
          values.push({ row, col, cell, raw: numeric ? +value : text })
        rows = Math.max(rows, row + 1)
        columns = Math.max(columns, col + 1)
      }
    }
    const views = children(get(root, 'sheetViews'), 'sheetView')
    const view = views.find((n) => num(n, 'workbookViewId') === 0) ?? views[0]
    conditional(rules, values, position, dxfs, color, yes(attr(view, 'rightToLeft')))
    for (const merge of children(get(root, 'mergeCells'), 'mergeCell')) {
      const [a, b] = (attr(merge, 'ref') ?? '').split(':').map(position)
      if (!a || !b || a.row > b.row || a.col > b.col) continue
      rows = Math.max(rows, b.row + 1)
      columns = Math.max(columns, b.col + 1)
      for (let y = a.row; y <= b.row; y++) {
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
    wrapped.fit(cells, heights, fixed, rowHeight, columnWidth)
    const name = attr(tab, 'name') ?? 'Sheet ' + (sheets.length + 1)
    const media = drawings(
      pkg,
      root,
      images,
      part('theme'),
      (formula) => lookup(formula, name),
      { rows, columns, rowHeight, columnWidth },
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
        const column = index ? formats[index]?.style : undefined
        const style = tables
          .find(({ a, b }) => row >= a.row && row <= b.row && col >= a.col && col <= b.col)
          ?.style(row)
        if (style || column)
          return {
            text: '',
            blank: true,
            style: style && column ? { ...style, ...column } : (style ?? column),
          }
      },
    })
  }
  return { sheets, activeSheet }
}
