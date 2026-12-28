import { attr, children, get, num, yes, type NodeRef } from '../container/package.js'
import { fillNode, type Theme } from '../drawing/style.js'

// MS-OE376 §5.1.6.10. Medium Style 2 accent variants often have only
// a GUID in the package.
const medium2 = [
  '5C22544A-7EE6-4342-B048-85BDC9FD1C3A',
  '21E4AEA4-8DFA-4A89-87EB-49C32662AFE0',
  'F5AB1C69-6EDB-4FF4-983F-18BD219EF322',
  '00A15C55-8517-42AA-B614-E9B94910E393',
  '7DF18680-E054-41AD-8BC1-D1AEF772440D',
  '93296810-A885-4BE3-A3E7-6D5BEEA58F35',
]

// MS-OE376 §5.1.6.10, Dark Style 2 and its three accent pairs.
const dark2 = [
  '5202B0CA-FC54-4496-8BCA-5EF66A818D29',
  '0660B408-B3CF-4A94-85FC-2B1E0A45F4A2',
  '91EBBBCC-DAD2-459C-BE2E-F6DE35CF9A28',
  '46F890A9-2807-4EBB-B81D-B2AA78EC7F39',
]

function styleId(id?: string | null) {
  return id
    ?.trim()
    .replace(/^\{(.+)\}$/, '$1')
    .toUpperCase()
}

// Keep the stock palette separate from cached emphasis in tblStyleLst.
// PowerPoint can use the former even when a matching entry is present.
function builtIn(doc: Document, id: string | undefined, options: NodeRef, theme?: Theme) {
  const medium = medium2.indexOf(id ?? '')
  const dark = dark2.indexOf(id ?? '')
  const light = id === '69012ECD-51FC-41F1-AA8D-1B2483CD663E'
  if (id && !light && medium < 0 && dark < 0) return
  const pen = light ? get(theme?.root, 'fmtScheme', 'lnStyleLst')?.firstElementChild : undefined
  const thin = pen?.localName === 'ln' && num(pen, 'w') > 0 && fillNode(pen) ? pen : undefined
  const style = doc.createElement('tblStyle')
  const region = (key: string) => get(style, key) ?? add(style, key)
  function add(parent: Element, name: string, val?: string) {
    const node = parent.appendChild(doc.createElement(name))
    if (val) node.setAttribute('val', val)
    return node
  }
  function rule(key: string, width: number, ink: string, ...sides: string[]) {
    const part = region(key)
    const cell = get(part, 'tcStyle') ?? add(part, 'tcStyle')
    const border = get(cell, 'tcBdr') ?? add(cell, 'tcBdr')
    for (const side of sides) {
      const edge = add(border, side)
      // The light grid takes its pen from the theme. Resolve phClr
      // here so solid corners can join directly formatted borders.
      if (thin && key === 'wholeTbl') {
        const line = edge.appendChild(doc.importNode(thin, true))
        for (const scheme of line.getElementsByTagNameNS('*', 'schemeClr'))
          if (attr(scheme, 'val') === 'phClr') scheme.setAttribute('val', ink)
        continue
      }
      const line = add(edge, 'ln')
      line.setAttribute('w', String(width * 12700))
      if (key === 'lastRow' && medium < 0) line.setAttribute('cmpd', 'dbl')
      const solid = add(line, 'solidFill')
      if (ink.startsWith('#')) add(solid, 'srgbClr', ink.slice(1))
      else add(solid, 'schemeClr', ink)
    }
  }
  const box = ['top', 'bottom', 'left', 'right']
  const grid = [...box, 'insideH', 'insideV']
  if (!id) {
    rule('wholeTbl', 1, '#000000', ...grid)
    return style
  }
  const accent = dark > 0 ? 2 * dark - 1 : Math.max(1, medium + 1)
  const body = dark === 0 ? 'dk1' : 'accent' + accent
  const head = dark > 0 ? 'accent' + 2 * dark : body
  for (const key of [
    'wholeTbl',
    'band1H',
    'band1V',
    'firstCol',
    'lastCol',
    'lastRow',
    'firstRow',
  ]) {
    const part = region(key)
    const band = key.startsWith('band')
    const header = !band && key !== 'wholeTbl'
    const highlight = key === 'firstRow' || (medium >= 0 && header)
    if (!band) {
      const tx = add(part, 'tcTxStyle')
      if (header) tx.setAttribute('b', 'on')
      add(tx, 'schemeClr', highlight ? 'lt1' : 'dk1')
    }
    if ((light && !highlight) || (dark >= 0 && key.endsWith('Col'))) continue
    const cell = add(part, 'tcStyle')
    const ink = add(add(add(cell, 'fill'), 'solidFill'), 'schemeClr', highlight ? head : body)
    if (!highlight) add(ink, 'tint', band ? '40000' : '20000')
  }
  if (medium >= 0) {
    rule('wholeTbl', 1, 'lt1', ...grid)
    rule('firstRow', 3, 'lt1', 'bottom')
    rule('lastRow', 3, 'lt1', 'top')
  } else {
    if (light) {
      rule('wholeTbl', 0.5, body, ...box)
      if (yes(attr(options, 'bandRow'))) rule('wholeTbl', 0.5, body, 'insideH')
      if (yes(attr(options, 'bandCol'))) rule('wholeTbl', 0.5, body, 'insideV')
    }
    rule('lastRow', 4, light ? body : 'dk1', 'top')
  }
  return style
}

export function resolveTableStyle(
  tbl: Element,
  styles: NodeRef,
  rows: number,
  cols: number,
  theme: Theme,
) {
  const doc = tbl.ownerDocument
  const options = get(tbl, 'tblPr')
  // tblStyleLst.def applies to newly created tables only.
  const inline = get(options, 'tableStyle')
  const id = styleId(attr(inline, 'styleId') ?? get(options, 'tableStyleId')?.textContent)
  const explicit =
    inline ??
    (id ? children(styles, 'tblStyle').find((n) => styleId(attr(n, 'styleId')) === id) : undefined)
  const stock = inline && !id ? undefined : builtIn(doc, id, options, theme)
  // Retain authored regions as a fallback for styles without a known palette.
  // No Style, No Grid can also appear without its stored style.
  const noGrid = id === '2D5ABB26-0587-4C30-8999-92F81FD0307C'
  const style =
    stock ?? explicit ?? (noGrid ? doc.createElement('tblStyle') : builtIn(doc, undefined, options))
  const on = (key: string) => yes(attr(options, key))
  const firstRow = on('firstRow'),
    firstCol = on('firstCol')
  const lastRow = on('lastRow'),
    lastCol = on('lastCol')
  const bandRow = on('bandRow'),
    bandCol = on('bandCol')
  function resolve(names: string[]) {
    const regions = names.map((k) => get(style, k))
    const cells = regions.map((n) => get(n, 'tcStyle'))
    const ink = regions
      .map((n) => get(n, 'tcTxStyle'))
      .find((n) => fillNode(n) || children(n).some((c) => c.localName.endsWith('Clr')))
    const tx = (ink?.cloneNode(true) as Element | undefined) ?? doc.createElement('tcTxStyle')
    // Weight and slant cascade independently of the chosen ink.
    const flags = names.map((k) => get(explicit ?? style, k, 'tcTxStyle'))
    for (const k of ['b', 'i']) {
      const v = flags.map((n) => attr(n, k)).find((s) => s && s !== 'def')
      if (v) tx.setAttribute(k, v)
      else tx.removeAttribute(k)
    }
    // A region supplies a single fill, either inline or through the
    // theme matrix. Compare both at that region's priority.
    const fill = cells.map((n) => fillNode(get(n, 'fill')) ?? get(n, 'fillRef')).find(Boolean)
    function edge(side: string, inside: string) {
      for (const [i, name] of names.entries()) {
        const own =
          name.endsWith('Cell') ||
          (inside === 'insideH'
            ? name.endsWith('Row') || name.endsWith('H')
            : name.endsWith('Col') || name.endsWith('V'))
        const border = get(cells[i], 'tcBdr', own ? side : inside)
        if (border) return border
      }
    }
    return { tx, fill, edge }
  }
  const lastTop = lastRow ? get(style, 'lastRow', 'tcStyle', 'tcBdr', 'top') : undefined
  const cache = new Map<string, ReturnType<typeof resolve>>()
  function at(i: number, j: number) {
    const top = !i && firstRow,
      bottom = i === rows - 1 && lastRow
    const left = !j && firstCol,
      right = j === cols - 1 && lastCol
    const corner =
      (top || bottom) && (left || right) ? (top ? 'n' : 's') + (left ? 'w' : 'e') + 'Cell' : ''
    const names = [
      corner,
      top ? 'firstRow' : '',
      bottom ? 'lastRow' : '',
      left ? 'firstCol' : '',
      right ? 'lastCol' : '',
      bandRow && !top && !bottom ? ((i + Number(firstRow)) % 2 === 0 ? 'band1H' : 'band2H') : '',
      bandCol && !left && !right ? ((j + Number(firstCol)) % 2 === 0 ? 'band1V' : 'band2V') : '',
      'wholeTbl',
    ].filter(Boolean)
    const key = names.join(' ')
    let result = cache.get(key)
    if (!result) {
      result = resolve(names)
      cache.set(key, result)
    }
    return result
  }
  return { at, lastTop, plain: !inline && !id, stock: !!stock }
}
