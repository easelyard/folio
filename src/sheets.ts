import type { TextItem, Cell, Picture, Sheet } from './api.js'
import { diagram } from './diagram'
import { chartPart, drawChart } from './chart'
import { conditional, type Value } from './conditional'
import { Images } from './images'
import { attr, children, get, num, px, rel, yes, type NodeRef, type Package } from './package'
import { formatNumber } from './formats'

export const validIndex = (i: number, limit: number) => Number.isInteger(i) && i >= 0 && i < limit

// Style records are shared; conditional formatting replaces the affected
// cell's style rather than mutating the shared alignment variants.
export function alignmentStyles() {
  type Style = Partial<CSSStyleDeclaration>
  const variants = new Map<Style | undefined, Map<string, Style>>()
  return (style: Style | undefined, align?: string) => {
    if (!align || style?.textAlign) return style
    let map = variants.get(style)
    if (!map) {
      map = new Map()
      variants.set(style, map)
    }
    let result = map.get(align)
    if (!result) {
      result = { ...style, textAlign: align }
      map.set(align, result)
    }
    return result
  }
}

const maxRows = 1048576,
  maxCols = 16384
const key = (row: number, col: number) => row * maxCols + col
export const indexed = (
  '000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF ' +
  '000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF ' +
  '800000 008000 000080 808000 800080 008080 C0C0C0 808080 ' +
  '9999FF 993366 FFFFCC CCFFFF 660066 FF8080 0066CC CCCCFF ' +
  '000080 FF00FF FFFF00 00FFFF 800080 800000 008080 0000FF ' +
  '00CCFF CCFFFF CCFFCC FFFF99 99CCFF FF99CC CC99FF FFCC99 ' +
  '3366FF 33CCCC 99CC00 FFCC00 FF9900 FF6600 666699 969696 ' +
  '003366 339966 003300 333300 993300 993366 333399 333333'
).split(' ')

function position(address: string) {
  const match = /^\$?([A-Z]{1,3})\$?(\d{1,7})$/i.exec(address)
  if (!match) return
  let column = 0
  for (const c of match[1].toUpperCase()) column = column * 26 + c.charCodeAt(0) - 64
  const row = Number(match[2])
  if (row && row <= maxRows && column <= maxCols) return { row: row - 1, col: column - 1 }
}

function richString(node: NodeRef) {
  return children(node)
    .filter((n) => n.namespaceURI === node?.namespaceURI && (n.localName === 't' || n.localName === 'r'))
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

function styles(root: NodeRef, theme: NodeRef, aliases: ReadonlyMap<string, string>) {
  const scheme = get(theme, 'themeElements', 'clrScheme')
  const colors = [
    'lt1',
    'dk1',
    'lt2',
    'dk2',
    'accent1',
    'accent2',
    'accent3',
    'accent4',
    'accent5',
    'accent6',
    'hlink',
    'folHlink',
  ].map((name) => {
    const node = children(get(scheme, name))[0]
    return attr(node, 'lastClr') ?? attr(node, 'val')
  })
  const palette = children(get(root, 'colors', 'indexedColors'))
  function color(n: NodeRef) {
    const index = num(n, 'indexed', -1)
    const rgb = attr(n, 'rgb') ?? colors[num(n, 'theme', -1)] ?? attr(palette[index], 'rgb') ?? indexed[index]
    if (!rgb || !/^(?:[\da-f]{2})?[\da-f]{6}$/i.test(rgb)) return
    const tint = Math.max(-1, Math.min(1, num(n, 'tint')))
    return (
      '#' +
      rgb.slice(-6).replace(/../g, (pair) => {
        const v = parseInt(pair, 16)
        return Math.round(tint < 0 ? v * (1 + tint) : v + (255 - v) * tint)
          .toString(16)
          .padStart(2, '0')
      })
    )
  }
  const fonts = children(get(root, 'fonts'))
  const fills = children(get(root, 'fills'))
  const borders = children(get(root, 'borders'))
  const codes = new Map(
    children(get(root, 'numFmts')).map((n) => [num(n, 'numFmtId'), attr(n, 'formatCode')]),
  )
  const bases = children(get(root, 'cellStyleXfs'))
  const formats = children(get(root, 'cellXfs'), 'xf').map((xf) => {
    const base = bases[num(xf, 'xfId')]
    const index = (name: string) => num(xf, name, num(base, name))
    const font = fonts[index('fontId')]
    const fill = get(fills[index('fillId')], 'patternFill')
    const border = borders[index('borderId')]
    const align = get(xf, 'alignment') ?? get(base, 'alignment')
    const style: Partial<CSSStyleDeclaration> = {}
    const on = (key: string) =>
      get(font, key) && !['0', 'false', 'none'].includes(attr(get(font, key), 'val') ?? '')
    if (on('b')) style.fontWeight = 'bold'
    if (on('i')) style.fontStyle = 'italic'
    if (on('u') || on('strike'))
      style.textDecoration = (on('u') ? 'underline ' : '') + (on('strike') ? 'line-through' : '')
    const original = attr(get(font, 'name'), 'val')
    const name = original && (aliases.get(original.toLowerCase()) ?? original)
    if (name && /^[\p{L}\p{N} ._-]{1,100}$/u.test(name))
      style.fontFamily = '"' + name + '", "Microsoft YaHei", sans-serif'
    if (get(font, 'sz')) style.fontSize = Math.min(400, Math.max(1, num(get(font, 'sz'), 'val'))) + 'pt'
    const ink = color(get(font, 'color'))
    if (ink) style.color = ink
    const bg = color(get(fill, 'fgColor')) ?? color(get(fill, 'bgColor'))
    if (bg && attr(fill, 'patternType') !== 'none') style.backgroundColor = bg
    const ha = attr(align, 'horizontal'),
      va = attr(align, 'vertical')
    if (ha && ['center', 'left', 'right', 'justify'].includes(ha)) style.textAlign = ha
    if (va && ['top', 'center', 'bottom'].includes(va)) style.verticalAlign = va === 'center' ? 'middle' : va
    if (yes(attr(align, 'wrapText'))) {
      style.whiteSpace = 'pre-wrap'
      style.overflowWrap = 'anywhere'
    }
    if (num(align, 'indent') > 0) style.paddingLeft = Math.min(100, num(align, 'indent')) + 'em'
    for (const side of ['Left', 'Right', 'Top', 'Bottom'] as const) {
      const edge = get(border, side.toLowerCase())
      const kind = attr(edge, 'style')
      if (!kind || kind === 'none') continue
      const width = /thick|double/.test(kind) ? 3 : /medium/i.test(kind) ? 2 : 1
      const rule =
        kind === 'double' ? 'double' : /dash/i.test(kind) ? 'dashed' : kind === 'dotted' ? 'dotted' : 'solid'
      style[`border${side}`] = width + 'px ' + rule + ' ' + (color(get(edge, 'color')) ?? 'black')
    }
    const id = index('numFmtId')
    return { style, id, format: codes.get(id) }
  })
  return { formats, color, dxfs: children(get(root, 'dxfs'), 'dxf') }
}

function pixels(width: number) {
  return Math.max(0, Math.min(3000, Math.floor(width * 7 + 0.5)))
}

export function workbook(pkg: Package, path: string) {
  const book = pkg.xml(path)
  const part = (type: string) => pkg.xml(pkg.link(path, type))
  const date1904 = yes(attr(get(book, 'workbookPr'), 'date1904'))
  const strings = children(pkg.sheetPart(pkg.link(path, 'sharedStrings'), 'sst'), 'si').map(richString)
  const aligned = alignmentStyles()
  const activeTab = num(get(book, 'bookViews', 'workbookView'), 'activeTab', 0)
  let activeSheet = 0
  const images = new Images(pkg)
  const { formats, color, dxfs } = styles(part('styles'), part('theme'), pkg.fonts)
  const sheets: Sheet[] = []
  const rawNumbers = new WeakMap<Cell, number>()
  // For charts with no serialized cache, accept only local, one-dimensional
  // A1 references. Never evaluate a formula or follow a workbook link.
  function lookup(formula: string, current: string) {
    const match =
      /^(?:(?:'((?:[^']|'')+)'|([^!\[\]]+))!)?(\$?[A-Z]{1,3}\$?\d+)(?::(\$?[A-Z]{1,3}\$?\d+))?$/i.exec(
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
    const hasRules = !!get(root, 'conditionalFormatting')
    const defaults = get(root, 'sheetFormatPr')
    const defaultWidth = pixels(num(defaults, 'defaultColWidth', 9.14))
    const defaultHeight = Math.max(1, Math.min(1000, (num(defaults, 'defaultRowHeight', 15) * 4) / 3))
    const widths = new Map<number, number>(),
      heights = new Map<number, number>()
    const columnStyle = new Map<number, number>()
    const cells = new Map<number, Cell>()
    const values: Value[] = []
    const hiddenDefault = yes(attr(defaults, 'zeroHeight'))
    const rowHeight = (i: number) => heights.get(i) ?? (hiddenDefault ? 0 : defaultHeight)
    const columnWidth = (i: number) => widths.get(i) ?? defaultWidth
    let rows = 0,
      columns = 0
    for (const col of children(get(root, 'cols'), 'col')) {
      const width = yes(attr(col, 'hidden')) ? 0 : pixels(num(col, 'width', defaultWidth / 7))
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
      const height = (num(line, 'ht', defaultHeight * 0.75) * 4) / 3
      heights.set(row, yes(attr(line, 'hidden')) ? 0 : Math.max(0, Math.min(1000, height)))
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
        const xf = formats[num(node, 's', rowStyle == null ? columnStyle.get(col) : Number(rowStyle))]
        const type = attr(node, 't') ?? 'n'
        const cached = get(node, 'v')
        const raw = cached?.textContent ?? ''
        const value = type === 'str' ? raw : raw.trim()
        const formula = get(node, 'f')?.textContent
        // A stored formula without a cache is useful for reading, but never
        // execute it. An explicit empty string result remains empty.
        const uncached = formula && (!cached || (!value && type !== 'str'))
        let text = value
        if (uncached) text = '=' + formula
        else if (type === 'inlineStr') text = richString(get(node, 'is'))
        else if (type === 's') text = /^\d+$/.test(value) ? (strings[Number(value)] ?? '') : ''
        else if (type === 'b')
          text = /^(1|true)$/i.test(value) ? 'TRUE' : /^(0|false)$/i.test(value) ? 'FALSE' : ''
        else if (type === 'n' && value) text = formatNumber(value, xf?.id ?? 0, xf?.format, date1904)
        const align = uncached
          ? undefined
          : type === 'n' || type === 'd'
            ? 'right'
            : type === 'b' || type === 'e'
              ? 'center'
              : undefined
        const cell = { text, style: aligned(xf?.style, align) }
        cells.set(key(row, col), cell)
        const numeric = type === 'n' && value !== '' && Number.isFinite(+value)
        // Preserve formatted numeric inputs for charts on other worksheets.
        if (numeric && (text === '' || +text !== +value)) rawNumbers.set(cell, +value)
        if (hasRules && text) values.push({ row, col, cell, raw: numeric ? +value : text })
        rows = Math.max(rows, row + 1)
        columns = Math.max(columns, col + 1)
      }
    }
    conditional(root, values, position, dxfs, color)
    for (const merge of children(get(root, 'mergeCells'), 'mergeCell')) {
      const [a, b] = (attr(merge, 'ref') ?? '').split(':').map(position)
      if (!a || !b || a.row > b.row || a.col > b.col) continue
      rows = Math.max(rows, b.row + 1)
      columns = Math.max(columns, b.col + 1)
      for (let y = a.row; y <= b.row; y++) {
        for (let x = a.col; x <= b.col; x++) {
          if (--budget < 0) throw Error('Workbook too large')
          const k = key(y, x)
          if (y === a.row && x === a.col) {
            const anchor = cells.get(k) ?? { text: '' }
            cells.set(k, Object.assign(anchor, { rowSpan: b.row - y + 1, colSpan: b.col - x + 1 }))
          } else cells.set(k, { text: '', covered: true, ownerRow: a.row, ownerCol: a.col })
        }
      }
    }
    const pictures: Picture[] = []
    const drawing = pkg.xml(
      pkg.link(pkg.paths.get(root.ownerDocument)!, undefined, rel(get(root, 'drawing'))),
    )
    for (const anchor of children(drawing)) {
      const fill = get(anchor, 'pic', 'blipFill')
      const ref = get(anchor, 'graphicFrame', 'graphic', 'graphicData', 'chart')
      const chart = ref && chartPart(pkg, ref)
      const diagramRef = get(anchor, 'graphicFrame', 'graphic', 'graphicData', 'relIds')
      if (!fill && !chart && !diagramRef) continue
      const from = get(anchor, 'from'),
        to = get(anchor, 'to')
      const coordinate = (n: NodeRef, name: string) => {
        const amount = Number(get(n, name)?.textContent ?? 0)
        return Number.isSafeInteger(amount) ? amount : NaN
      }
      const row = coordinate(from, 'row'),
        col = coordinate(from, 'col')
      if (!validIndex(row, maxRows) || !validIndex(col, maxCols)) continue
      const x = px(from ? coordinate(from, 'colOff') : num(get(anchor, 'pos'), 'x'))
      const y = px(from ? coordinate(from, 'rowOff') : num(get(anchor, 'pos'), 'y'))
      const extent = get(anchor, 'ext') ?? get(anchor, 'pic', 'spPr', 'xfrm', 'ext')
      let width = px(num(extent, 'cx')),
        height = px(num(extent, 'cy'))
      if (!Number.isFinite(x + y)) continue
      if (to) {
        const endCol = coordinate(to, 'col')
        const endRow = coordinate(to, 'row')
        if (
          !validIndex(endCol, maxCols + 1) ||
          !validIndex(endRow, maxRows + 1) ||
          endCol < col ||
          endRow < row
        )
          continue
        width = px(coordinate(to, 'colOff')) - x
        height = px(coordinate(to, 'rowOff')) - y
        for (let i = col; i < endCol; i++) {
          if (--budget < 0) throw Error('Workbook too large')
          width += columnWidth(i)
        }
        for (let i = row; i < endRow; i++) {
          if (--budget < 0) throw Error('Workbook too large')
          height += rowHeight(i)
        }
        rows = Math.min(maxRows, Math.max(rows, endRow + (coordinate(to, 'rowOff') > 0 ? 1 : 0)))
        columns = Math.min(maxCols, Math.max(columns, endCol + (coordinate(to, 'colOff') > 0 ? 1 : 0)))
      }
      if (!(width > 0 && height > 0) || width > 50000 || height > 50000) continue
      rows = Math.max(rows, row + 1)
      columns = Math.max(columns, col + 1)
      if (!to) {
        let remaining = x + width
        for (let i = col; i < maxCols && remaining > 0; i++) {
          if (--budget < 0) throw Error('Workbook too large')
          remaining -= columnWidth(i)
          columns = Math.max(columns, i + 1)
        }
        remaining = y + height
        for (let i = row; i < maxRows && remaining > 0; i++) {
          if (--budget < 0) throw Error('Workbook too large')
          remaining -= rowHeight(i)
          rows = Math.max(rows, i + 1)
        }
      }
      const textItems: TextItem[] | undefined = chart || diagramRef ? [] : undefined
      pictures.push({
        ...(textItems ? { textItems } : {}),
        row,
        col,
        x,
        y,
        width,
        height,
        async render(canvas) {
          const c = canvas.getContext('2d')
          if (!c) throw Error('Canvas unavailable')
          canvas.width = canvas.width
          if (textItems) {
            c.scale(canvas.width / width, canvas.height / height)
            textItems.length = 0
            const page = { canvas: c, inverse: c.getTransform().inverse(), items: textItems, compact: false }
            const theme = { root: get(part('theme'), 'themeElements'), map: undefined, fonts: pkg.fonts }
            if (chart)
              drawChart(page, pkg, chart, theme, width, height, (formula) =>
                lookup(formula, attr(tab, 'name') ?? ''),
              )
            else if (diagramRef) await diagram(page, pkg, images, diagramRef, theme, width, height)
          } else if (fill) await images.draw(c, fill, canvas.width, canvas.height)
        },
      })
    }
    const views = children(get(root, 'sheetViews'), 'sheetView')
    const view = views.find((n) => num(n, 'workbookViewId') === 0) ?? views[0]
    const pane = get(view, 'pane')
    const frozen = (name: string, limit: number) =>
      ['frozen', 'frozenSplit'].includes(attr(pane, 'state') ?? '') && Number.isInteger(num(pane, name))
        ? Math.max(0, Math.min(limit, num(pane, name)))
        : 0
    sheets.push({
      name: attr(tab, 'name') ?? 'Sheet ' + (sheets.length + 1),
      rows: Math.max(1, rows),
      columns: Math.max(1, columns),
      frozenRows: frozen('ySplit', rows),
      frozenColumns: frozen('xSplit', columns),
      showGridLines: !['0', 'false', 'off'].includes(attr(view, 'showGridLines') ?? '1'),
      rowHeight: (i) => (validIndex(i, Math.max(1, rows)) ? rowHeight(i) : 0),
      columnWidth: (i) => (validIndex(i, Math.max(1, columns)) ? columnWidth(i) : 0),
      pictures,
      *entries() {
        for (const [index, cell] of cells) {
          const row = Math.floor(index / maxCols),
            col = index % maxCols
          if (!cell.covered && rowHeight(row) > 0 && columnWidth(col) > 0) yield { row, col, cell }
        }
      },
      cell: (row, col) =>
        validIndex(row, rows) && validIndex(col, columns) ? cells.get(key(row, col)) : undefined,
    })
  }
  return { sheets, activeSheet }
}
