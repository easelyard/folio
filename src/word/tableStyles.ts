import { children, get, type NodeRef } from '../container/package.js'
import { edge, shading, sideProperty } from './borders.js'
import { sides, type Borders, type Side } from './model.js'
import { number, property, twips, value, type WordStyles } from './styles.js'
import { snapWordLength } from './typography.js'

function padding(layers: NodeRef[], key: Side, rtl: boolean, fallback: number) {
  for (const layer of layers) {
    const n = sideProperty(layer, key, rtl)
    if (!n) continue
    // MS-OI29500 §2.1.177: a nil vertical margin is ignored;
    // an explicit zero dxa margin still overrides inherited padding.
    if (key === 'top' || key === 'bottom') {
      if ((value(n, 'type') ?? 'dxa') !== 'dxa') continue
      return Math.max(0, twips(value(n, 'w')))
    }
    return value(n, 'type') === 'nil' ? 0 : twips(value(n, 'w'), fallback)
  }
  return fallback
}

// Resolve the style chain and index conditional regions once per table.
export function tableStyles(
  props: NodeRef,
  rows: Element[],
  word: WordStyles,
  paddedPercentage: boolean,
  bodyFloat = false,
) {
  const id = value(get(props, 'tblStyle'))
  const styles = word.table(id)
  const base = [props, ...styles.map((n) => get(n, 'tblPr'))]
  const look = property(base, 'tblLook')
  const flags = parseInt(value(look) ?? '0', 16)
  const enabledRegion = (name: string, mask: number) =>
    value(look, name) != null ? ['1', 'true', 'on'].includes(value(look, name)!) : !!(flags & mask)
  const firstRow = enabledRegion('firstRow', 32)
  const firstCol = enabledRegion('firstColumn', 128)
  const conditions = new Map<string, Element[]>()
  for (const style of styles)
    for (const region of children(style, 'tblStylePr')) {
      const name = value(region, 'type') ?? ''
      if (!conditions.has(name)) conditions.set(name, [])
      const variants = conditions.get(name)!
      if (variants.length < 24) variants.push(region)
    }
  const bandSize = Math.max(1, number(value(property(base, 'tblStyleRowBandSize')), 1))
  const inline = !word.legacy && (word.compatibilityMode || 12) >= 11 && !get(props, 'tblpPr')
  // An unresolved style reference falls back to the document's default
  // table style, without creating borders for the requested style name.
  const fallback = id === 'TableGrid' && !inline
  // The normal table inset is 108 twips. Without a default table
  // style, Word starts an inline grid with half a point instead.
  const modern = !word.legacy && word.compatibilityMode >= 15
  const padded = paddedPercentage || bodyFloat
  const horizontal = inline
    ? word.table().length
      ? 108 / 15
      : 10 / 15
    : (modern || padded) && !id && !styles.length
      ? 10 / 15
      : 7
  const defaultStyle = ['1', 'true'].includes(value(styles[0], 'default') ?? '')

  function cellStyle(
    cp: NodeRef,
    i: number,
    column: number,
    end: number,
    count: number,
    rtl: boolean,
  ) {
    const exception = get(rows[i], 'tblPrEx')
    const legacy = word.legacy && exception
    const regions = [
      firstRow && i === 0 ? 'firstRow' : '',
      enabledRegion('lastRow', 64) && i === rows.length - 1 ? 'lastRow' : '',
      firstCol && column === 0 ? 'firstCol' : '',
      enabledRegion('lastColumn', 256) && end >= count ? 'lastCol' : '',
      !enabledRegion('noHBand', 512) && i >= Number(firstRow)
        ? Math.floor((i - Number(firstRow)) / bandSize) % 2
          ? 'band2Horz'
          : 'band1Horz'
        : '',
      !enabledRegion('noVBand', 1024) && column >= Number(firstCol)
        ? (column - Number(firstCol)) % 2
          ? 'band2Vert'
          : 'band1Vert'
        : '',
      'wholeTable',
    ].flatMap((name) => (name ? (conditions.get(name) ?? []) : []))
    const context = [...regions, ...styles]
    const cellsProps = context.map((n) => get(n, 'tcPr'))
    const tableProps = [exception, props, ...context.map((n) => get(n, 'tblPr'))]
    const cellEdges = cellsProps.map((n) => get(n, 'tcBorders'))
    const explicitEdges = tableProps.slice(0, 2).map((n) => get(n, 'tblBorders'))
    const styleEdges = tableProps.slice(2).map((n) => get(n, 'tblBorders'))
    const borders: Borders = {}
    for (const side of sides) {
      const outer =
        side === 'top'
          ? i === 0
          : side === 'bottom'
            ? i === rows.length - 1
            : (side === 'left') !== rtl
              ? column === 0
              : end >= count
      const key = outer ? side : side === 'left' || side === 'right' ? 'insideV' : 'insideH'
      // In Word a direct DOCX none still looks up the cell style
      // and then row/table rules. nil explicitly suppresses the edge.
      const direct = edge(word, [get(cp, 'tcBorders')], side, 4, rtl)
      borders[side] =
        (!legacy && direct?.kind === 'none' ? undefined : direct) ??
        edge(word, cellEdges, side, 3, rtl) ??
        edge(word, explicitEdges, key, 2, rtl) ??
        edge(word, styleEdges, key, 1, rtl) ??
        (fallback
          ? { color: '#000000', width: 2 / 3, kind: 'single', priority: 0, space: 0 }
          : undefined)
    }
    const cellMargins = [cp, ...cellsProps].map((n) => get(n, 'tcMar'))
    const tableMargins = tableProps.map((n) => get(n, 'tblCellMar'))
    const margins = [...cellMargins, ...tableMargins]
    const inset =
      i === 0 && column === 0
        ? padding(margins, rtl ? 'right' : 'left', rtl, inline || padded ? horizontal : 0)
        : 0
    const margin = (key: Side, fallback: number) => {
      const amount = padding(margins, key, rtl, fallback)
      const border = borders[key]?.width ?? 0
      return legacy
        ? amount
        : Math.max(bodyFloat || word.compatibilityMode >= 11 ? border / 2 : border, amount)
    }
    const left = margin('left', horizontal)
    const right = margin('right', horizontal)
    const top = word.legacy ? margin('top', 2) : snapWordLength(padding(margins, 'top', rtl, 0)),
      bottom = word.legacy
        ? margin('bottom', 2)
        : snapWordLength(padding(margins, 'bottom', rtl, 0))

    return {
      context,
      borders,
      margins: { inset, left, right, top, bottom },
      fill: shading(word, [cp, ...cellsProps, ...tableProps]),
      align: value(property([cp, ...cellsProps], 'vAlign')),
    }
  }
  return { base, cellStyle, defaultStyle }
}
