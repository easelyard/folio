import { conditional, type Value } from './conditional'
import { Images } from './images'
import { attr, children, get, num, px, rel, yes, type NodeRef, type Package } from './package'
import { formatNumber } from './formats'

export interface Cell {
  text: string
  style?: Partial<CSSStyleDeclaration>
  rowSpan?: number
  colSpan?: number
  covered?: boolean
  ownerRow?: number
  ownerCol?: number
}

export interface Picture {
  row: number
  col: number
  x: number
  y: number
  width: number
  height: number
  render(canvas: HTMLCanvasElement): Promise<void>
}

export interface Sheet {
  pictures: Picture[]
  entries(): Iterable<{ row: number; col: number; cell: Cell }>
  name: string
  rows: number
  columns: number
  frozenRows: number
  frozenColumns: number
  rowHeight(row: number): number
  columnWidth(col: number): number
  cell(row: number, col: number): Cell | undefined
}

const maxRows = 1048576,
  maxCols = 16384
const key = (row: number, col: number) => row * maxCols + col
const indexed = (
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
    .map((n) => (n.localName === 't' ? n.textContent : get(n, 't')?.textContent))
    .join('')
    .replace(/_x([a-f\d]{4})_/gi, (_, code) => String.fromCharCode(parseInt(code, 16)))
}

function styles(root: NodeRef, theme: NodeRef) {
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
    const name = attr(get(font, 'name'), 'val')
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

export function workbook(pkg: Package, path: string): Sheet[] {
  const book = pkg.xml(path)
  const part = (type: string) => pkg.xml(pkg.link(path, type))
  const date1904 = yes(attr(get(book, 'workbookPr'), 'date1904'))
  const strings = children(part('sharedStrings'), 'si').map(richString)
  const images = new Images(pkg)
  const { formats, color, dxfs } = styles(part('styles'), part('theme'))
  const sheets: Sheet[] = []
  let budget = 2_000_000
  for (const tab of children(get(book, 'sheets'), 'sheet')) {
    if (['hidden', 'veryHidden'].includes(attr(tab, 'state') ?? '')) continue
    const root = pkg.xml(pkg.link(path, undefined, rel(tab)))
    if (root?.localName !== 'worksheet') continue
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
      const end = Math.min(maxCols, num(col, 'max'))
      for (let i = Math.max(0, num(col, 'min') - 1); i < end; i++) {
        if (--budget < 0) throw Error('Workbook too large')
        widths.set(i, width)
        columnStyle.set(i, num(col, 'style'))
      }
    }
    let row = -1
    for (const line of children(get(root, 'sheetData'), 'row')) {
      row = num(line, 'r', row + 2) - 1
      if (row < 0 || row >= maxRows) continue
      const height = (num(line, 'ht', defaultHeight * 0.75) * 4) / 3
      heights.set(row, yes(attr(line, 'hidden')) ? 0 : Math.max(0, Math.min(1000, height)))
      let col = -1
      for (const node of children(line, 'c')) {
        if (--budget < 0) throw Error('Workbook too large')
        col = position(attr(node, 'r') ?? '')?.col ?? col + 1
        if (col >= maxCols) continue
        const xf = formats[num(node, 's', num(line, 's', columnStyle.get(col)))]
        const type = attr(node, 't') ?? 'n'
        const raw = get(node, 'v')?.textContent ?? ''
        const formula = get(node, 'f')?.textContent
        let text = raw
        if (type === 'inlineStr') text = richString(get(node, 'is'))
        else if (!raw && formula && !get(node, 'v')) text = '=' + formula
        else if (type === 's') text = strings[Number(raw)] ?? ''
        else if (type === 'b') text = yes(raw) ? 'TRUE' : 'FALSE'
        else if (type === 'n') text = formatNumber(raw, xf?.id ?? 0, xf?.format, date1904)
        const style = xf?.style
        const align =
          type === 'n' || type === 'd' ? 'right' : type === 'b' || type === 'e' ? 'center' : undefined
        const cell = { text, style: align && !style?.textAlign ? { ...style, textAlign: align } : style }
        cells.set(key(row, col), cell)
        if (text)
          values.push({ row, col, cell, raw: type === 'n' && raw && Number.isFinite(+raw) ? +raw : text })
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
          cells.set(
            k,
            y === a.row && x === a.col
              ? { text: '', ...cells.get(k), rowSpan: b.row - y + 1, colSpan: b.col - x + 1 }
              : { text: '', covered: true, ownerRow: a.row, ownerCol: a.col },
          )
        }
      }
    }
    const pictures: Picture[] = []
    const drawing = pkg.xml(
      pkg.link(pkg.paths.get(root.ownerDocument)!, undefined, rel(get(root, 'drawing'))),
    )
    for (const anchor of children(drawing)) {
      const fill = get(anchor, 'pic', 'blipFill')
      if (!fill) continue
      const from = get(anchor, 'from'),
        to = get(anchor, 'to')
      const coordinate = (n: NodeRef, name: string) => {
        const amount = Number(get(n, name)?.textContent)
        return Number.isFinite(amount) ? Math.trunc(amount) : 0
      }
      const row = coordinate(from, 'row'),
        col = coordinate(from, 'col')
      if (row < 0 || row >= maxRows || col < 0 || col >= maxCols) continue
      const x = px(from ? coordinate(from, 'colOff') : num(get(anchor, 'pos'), 'x'))
      const y = px(from ? coordinate(from, 'rowOff') : num(get(anchor, 'pos'), 'y'))
      const extent = get(anchor, 'ext') ?? get(anchor, 'pic', 'spPr', 'xfrm', 'ext')
      let width = px(num(extent, 'cx')),
        height = px(num(extent, 'cy'))
      if (to) {
        const endCol = Math.min(maxCols, coordinate(to, 'col'))
        const endRow = Math.min(maxRows, coordinate(to, 'row'))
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
        rows = Math.max(rows, endRow)
        columns = Math.max(columns, endCol)
      }
      if (!(width > 0 && height > 0) || width > 50000 || height > 50000) continue
      rows = Math.max(rows, row + 1)
      columns = Math.max(columns, col + 1)
      pictures.push({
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
          await images.draw(c, fill, canvas.width, canvas.height)
        },
      })
    }
    const pane = get(root, 'sheetViews', 'sheetView', 'pane')
    const frozen = (name: string, limit: number) =>
      attr(pane, 'state')?.startsWith('frozen')
        ? Math.max(0, Math.min(limit, Math.floor(num(pane, name))))
        : 0
    sheets.push({
      name: attr(tab, 'name') ?? 'Sheet ' + (sheets.length + 1),
      rows: Math.max(1, rows),
      columns: Math.max(1, columns),
      frozenRows: frozen('ySplit', rows),
      frozenColumns: frozen('xSplit', columns),
      rowHeight,
      columnWidth,
      pictures,
      *entries() {
        for (const [index, cell] of cells) {
          const row = Math.floor(index / maxCols),
            col = index % maxCols
          if (!cell.covered && rowHeight(row) > 0 && columnWidth(col) > 0) yield { row, col, cell }
        }
      },
      cell: (row, col) =>
        row < 0 || col < 0 || col >= columns || row >= rows ? undefined : cells.get(key(row, col)),
    })
  }
  return sheets
}
