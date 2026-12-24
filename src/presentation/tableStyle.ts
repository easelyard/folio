import { attr, children, get, type NodeRef } from '../container/package.js'
import { color, fillNode, type Theme } from '../drawing/style.js'

// MS-OE376 §5.1.6.10. Medium Style 2 accent variants often have only
// a GUID in the package. Explicit tableStyle parts take priority.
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

// Build the standard base only if it was omitted from the package.
function darkBase(doc: Document) {
  const style = doc.createElement('tblStyle')
  function add(parent: Element, name: string, val?: string) {
    const node = parent.appendChild(doc.createElement(name))
    if (val) node.setAttribute('val', val)
    return node
  }
  for (const name of [
    'wholeTbl',
    'band1H',
    'band1V',
    'firstCol',
    'lastCol',
    'lastRow',
    'firstRow',
  ]) {
    const region = add(style, name)
    const band = name.startsWith('band')
    if (!band) {
      const tx = add(region, 'tcTxStyle')
      if (name !== 'wholeTbl') tx.setAttribute('b', 'on')
      if (name === 'wholeTbl' || name === 'firstRow')
        add(tx, 'schemeClr', name === 'firstRow' ? 'lt1' : 'dk1')
    }
    if (name.endsWith('Col')) continue
    const cell = add(region, 'tcStyle')
    const fill = add(add(add(cell, 'fill'), 'solidFill'), 'schemeClr', 'dk1')
    if (name !== 'firstRow') add(fill, 'tint', band ? '40000' : '20000')
    if (name === 'lastRow') {
      const line = add(add(add(cell, 'tcBdr'), 'top'), 'ln')
      line.setAttribute('w', '50800')
      line.setAttribute('cmpd', 'dbl')
      add(add(line, 'solidFill'), 'schemeClr', 'dk1')
    }
  }
  return style
}

// At most two shallow color maps per table. The shared style and
// theme definitions remain untouched across slides and variants.
function accentTheme(doc: Document, theme: Theme, index: number): Theme {
  const map = theme.map ? (theme.map.cloneNode(false) as Element) : doc.createElement('clrMap')
  const key = 'accent' + index
  map.setAttribute('dk1', attr(theme.map, key) ?? key)
  return { ...theme, map }
}

export function resolveTableStyle(tbl: Element, styles: NodeRef, theme: Theme) {
  const doc = tbl.ownerDocument
  const options = get(tbl, 'tblPr')
  // tblStyleLst.def is a creation default. An invalid reference does
  // not select another style (MS-OI29500 §2.1.1423).
  const id = styleId(get(options, 'tableStyleId')?.textContent)
  const named = (key: string) =>
    children(styles, 'tblStyle').find((n) => styleId(attr(n, 'styleId')) === key)
  const explicit = get(options, 'tableStyle') ?? (id ? named(id) : undefined)
  const variant = id ? dark2.indexOf(id) : -1
  const builtIn = !explicit && id ? medium2.indexOf(id) : -1
  const style = explicit ?? (variant >= 0 ? (named(dark2[0]) ?? darkBase(doc)) : undefined)
  const lastTop = variant >= 0 ? get(style, 'lastRow', 'tcStyle', 'tcBdr', 'top') : undefined
  const first = get(style, 'firstRow', 'tcStyle')
  const pair = !explicit && variant > 0 ? variant * 2 : 0
  const head = pair ? accentTheme(doc, theme, pair) : theme
  const body = pair ? accentTheme(doc, theme, pair - 1) : theme
  // Office replaces dk1 in tcStyle only, except for the last-row top
  // rule. The run and tcTxStyle colors retain their original mapping.
  function cellTheme(node: NodeRef) {
    if (!pair || !node || !style?.contains(node) || lastTop?.contains(node)) return theme
    return first?.contains(node) ? head : body
  }

  // Bold-only regions inherit wholeTbl ink. Resolve that color once and
  // keep the original text properties untouched.
  const inherited = new Map<Element, Element>()
  const ink = variant >= 0 ? color(get(style, 'wholeTbl', 'tcTxStyle'), theme, '') : ''
  function textStyle(regions: NodeRef[]) {
    const tx = regions.map((n) => get(n, 'tcTxStyle')).find(Boolean)
    if (!tx || !ink) return tx
    const cached = inherited.get(tx)
    if (cached) return cached
    let resolved = tx
    if (!fillNode(tx) && !children(tx).some((n) => n.localName.endsWith('Clr'))) {
      resolved = tx.cloneNode(false) as Element
      resolved.appendChild(doc.createElement('srgbClr')).setAttribute('val', ink.slice(1))
    }
    inherited.set(tx, resolved)
    return resolved
  }
  return { style, builtIn, lastTop, cellTheme, textStyle }
}
