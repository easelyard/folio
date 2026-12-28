import { attr, children, get, num, yes, type NodeRef } from '../container/package.js'
import { fillNode, type Theme } from '../drawing/style.js'

// MS-OE376 §2.1.1343. Index zero is the base style, then accents
// 1–6. Themed styles have no neutral variant. Dark Style 2 uses
// the three adjacent pairs of accents after its neutral variant.
const families = {
  themed1: [
    null,
    '3C2FFA5D-87B4-456A-9821-1D502468CF0F',
    '284E427A-3D55-4303-BF80-6455036E1DE7',
    '69C7853C-536D-4A76-A0AE-DD22124D55A5',
    '775DCB02-9BB8-47FD-8907-85C794F793BA',
    '35758FB7-9AC5-4552-8A53-C91805E547FA',
    '08FB837D-C827-4EFA-A057-4D05807E0F7C',
  ],
  themed2: [
    null,
    'D113A9D2-9D6B-4929-AA2D-F23B5EE8CBE7',
    '18603FDC-E32A-4AB5-989C-0864C3EAD2B8',
    '306799F8-075E-4A3A-A7F6-7FBC6576F1A4',
    'E269D01E-BC32-4049-B463-5C60D7B0CCD2',
    '327F97BB-C833-4FB7-BDE5-3F7075034690',
    '638B1855-1B75-4FBE-930C-398BA8C253C6',
  ],
  light1: [
    '9D7B26C5-4107-4FEC-AEDC-1716B250A1EF',
    '3B4B98B0-60AC-42C2-AFA5-B58CD77FA1E5',
    '0E3FDE45-AF77-4B5C-9715-49D594BDF05E',
    'C083E6E3-FA7D-4D7B-A595-EF9225AFEA82',
    'D27102A9-8310-4765-A935-A1911B00CA55',
    '5FD0F851-EC5A-4D38-B0AD-8093EC10F338',
    '68D230F3-CF80-4859-8CE7-A43EE81993B5',
  ],
  light2: [
    '7E9639D4-E3E2-4D34-9284-5A2195B3D0D7',
    '69012ECD-51FC-41F1-AA8D-1B2483CD663E',
    '72833802-FEF1-4C79-8D5D-14CF1EAF98D9',
    'F2DE63D5-997A-4646-A377-4702673A728D',
    '17292A2E-F333-43FB-9621-5CBBE7FDCDCB',
    '5A111915-BE36-4E01-A7E5-04B1672EAD32',
    '912C8C85-51F0-491E-9774-3900AFEF0FD7',
  ],
  light3: [
    '616DA210-FB5B-4158-B5E0-FEB733F419BA',
    'BC89EF96-8CEA-46FF-86C4-4CE0E7609802',
    '5DA37D80-6434-44D0-A028-1B22A696006F',
    '8799B23B-EC83-4686-B30A-512413B5E67A',
    'ED083AE6-46FA-4A59-8FB0-9F97EB10719F',
    'BDBED569-4797-4DF1-A0F4-6AAB3CD982D8',
    'E8B1032C-EA38-4F05-BA0D-38AFFFC7BED3',
  ],
  medium1: [
    '793D81CF-94F2-401A-BA57-92F5A7B2D0C5',
    'B301B821-A1FF-4177-AEE7-76D212191A09',
    '9DCAF9ED-07DC-4A11-8D7F-57B35C25682E',
    '1FECB4D8-DB02-4DC6-A0A2-4F2EBAE1DC90',
    '1E171933-4619-4E11-9A3F-F7608DF75F80',
    'FABFCF23-3B69-468F-B69F-88F6DE6A72F2',
    '10A1B5D5-9B99-4C35-A422-299274C87663',
  ],
  medium2: [
    '073A0DAA-6AF3-43AB-8588-CEC1D06C72B9',
    '5C22544A-7EE6-4342-B048-85BDC9FD1C3A',
    '21E4AEA4-8DFA-4A89-87EB-49C32662AFE0',
    'F5AB1C69-6EDB-4FF4-983F-18BD219EF322',
    '00A15C55-8517-42AA-B614-E9B94910E393',
    '7DF18680-E054-41AD-8BC1-D1AEF772440D',
    '93296810-A885-4BE3-A3E7-6D5BEEA58F35',
  ],
  medium3: [
    '8EC20E35-A176-4012-BC5E-935CFFF8708E',
    '6E25E649-3F16-4E02-A733-19D2CDBF48F0',
    '85BE263C-DBD7-4A20-BB59-AAB30ACAA65A',
    'EB344D84-9AFB-497E-A393-DC336BA19D2E',
    'EB9631B5-78F2-41C9-869B-9F39066F8104',
    '74C1A8A3-306A-4EB7-A6B1-4F7E0EB9C5D6',
    '2A488322-F2BA-4B5B-9748-0D474271808F',
  ],
  medium4: [
    'D7AC3CCA-C797-4891-BE02-D94E43425B78',
    '69CF1AB2-1976-4502-BF36-3FF5EA218861',
    '8A107856-5554-42FB-B03E-39F5DBC370BA',
    '0505E3EF-67EA-436B-97B2-0124C06EBD24',
    'C4B1156A-380E-4F78-BDF5-A606A8083BF9',
    '22838BEF-8BB2-4498-84A7-C5851F593DF1',
    '16D9F66E-5EB9-4882-86FB-DCBF35E3C3E4',
  ],
  dark1: [
    'E8034E78-7F5D-4C2E-B375-FC64B27BC917',
    '125E5076-3810-47DD-B79F-674D7AD40C01',
    '37CE84F3-28C3-443E-9E96-99CF82512B78',
    'D03447BB-5D67-496B-8E87-E561075AD55C',
    'E929F9F4-4A8F-4326-A1B4-22849713DDAB',
    '8FD4443E-F989-4FC4-A0C8-D5A2AF1F390B',
    'AF606853-7671-496A-8E4F-DF71F8EC918B',
  ],
  dark2: [
    '5202B0CA-FC54-4496-8BCA-5EF66A818D29',
    '0660B408-B3CF-4A94-85FC-2B1E0A45F4A2',
    '91EBBBCC-DAD2-459C-BE2E-F6DE35CF9A28',
    '46F890A9-2807-4EBB-B81D-B2AA78EC7F39',
  ],
}
type Family = keyof typeof families
const stockStyles = new Map<string, { family: Family; accent: number }>()
for (const family of Object.keys(families) as Family[]) {
  families[family].forEach((id, accent) => {
    if (id) stockStyles.set(id, { family, accent })
  })
}
const tableGrid = '5940675A-B579-460E-94D1-54222C63F5DA'

function styleId(id?: string | null) {
  return id
    ?.trim()
    .replace(/^\{(.+)\}$/, '$1')
    .toUpperCase()
}

// Keep the stock palette separate from cached emphasis in tblStyleLst.
// PowerPoint can use the former even when a matching entry is present.
function builtIn(doc: Document, id: string | undefined, options: NodeRef, theme?: Theme) {
  const preset = id ? stockStyles.get(id) : undefined
  if (id && id !== tableGrid && !preset) return
  const style = doc.createElement('tblStyle')
  function add(parent: Element, name: string, val?: string) {
    const node = parent.appendChild(doc.createElement(name))
    if (val) node.setAttribute('val', val)
    return node
  }
  const region = (key: string) => get(style, key) ?? add(style, key)
  function cell(key: string) {
    const part = region(key)
    return get(part, 'tcStyle') ?? add(part, 'tcStyle')
  }
  function text(key: string, ink?: string) {
    const tx = add(region(key), 'tcTxStyle')
    if (key !== 'wholeTbl') tx.setAttribute('b', 'on')
    if (ink) add(tx, 'schemeClr', ink)
  }
  function fill(key: string, ink?: string, transform?: 'tint' | 'shade' | 'alpha', percent = 0) {
    const wrapper = add(cell(key), 'fill')
    if (!ink) {
      add(wrapper, 'noFill')
      return
    }
    const pigment = add(add(wrapper, 'solidFill'), 'schemeClr', ink)
    if (transform) add(pigment, transform, String(percent * 1000))
  }
  function fillRef(parent: Element, index: number, ink: string) {
    const ref = add(parent, 'fillRef')
    ref.setAttribute('idx', String(index))
    add(ref, 'schemeClr', ink)
  }
  const pens = { thin: 1, medium: 2, thick: 3 }
  function rule(
    key: string,
    width: number | 'double' | keyof typeof pens,
    ink: string,
    ...sides: string[]
  ) {
    const part = cell(key)
    const border = get(part, 'tcBdr') ?? add(part, 'tcBdr')
    const idx = typeof width === 'number' || width === 'double' ? 0 : pens[width]
    const pen = idx ? get(theme?.root, 'fmtScheme', 'lnStyleLst')?.children[idx - 1] : undefined
    for (const side of sides) {
      const edge = add(border, side)
      // Resolve theme pens here so solid corners can join direct borders.
      if (pen?.localName === 'ln' && num(pen, 'w') > 0 && fillNode(pen)) {
        const line = edge.appendChild(doc.importNode(pen, true))
        for (const scheme of line.getElementsByTagNameNS('*', 'schemeClr'))
          if (attr(scheme, 'val') === 'phClr') {
            scheme.setAttribute('val', ink)
            if (preset?.family === 'themed2' && key === 'wholeTbl') {
              // The reference tint precedes the pen's own transforms.
              const tint = scheme.insertBefore(doc.createElement('tint'), scheme.firstChild)
              tint.setAttribute('val', '50000')
            }
          }
        continue
      }
      const line = add(edge, 'ln')
      if (!width) {
        add(line, 'noFill')
        continue
      }
      const points = typeof width === 'number' ? width : width === 'double' ? 4 : idx / 2
      line.setAttribute('w', String(points * 12700))
      if (width === 'double') line.setAttribute('cmpd', 'dbl')
      const solid = add(line, 'solidFill')
      if (ink.startsWith('#')) add(solid, 'srgbClr', ink.slice(1))
      else add(solid, 'schemeClr', ink)
    }
  }
  const box = ['top', 'bottom', 'left', 'right']
  const grid = [...box, 'insideH', 'insideV']
  if (!preset) {
    if (id) text('wholeTbl', 'tx1')
    rule('wholeTbl', 1, id ? 'tx1' : '#000000', ...grid)
    return style
  }
  const { family, accent } = preset
  const light = family.startsWith('light')
  const index = family === 'dark2' && accent ? 2 * accent - 1 : accent
  const ink = index ? 'accent' + index : light ? 'tx1' : 'dk1'
  const cols = ['firstCol', 'lastCol']
  const bands = ['band1H', 'band1V']
  const bright = family === 'dark1' || family === 'themed2'

  text('wholeTbl', bright ? 'lt1' : light ? 'tx1' : 'dk1')
  text('firstRow', family === 'light2' ? 'bg1' : light || family === 'medium4' ? undefined : 'lt1')
  text('lastRow', family === 'medium2' ? 'lt1' : undefined)
  for (const key of cols)
    text(key, family === 'medium2' || family === 'medium3' ? 'lt1' : undefined)
  function columns(width: number | 'medium', color: string) {
    rule('firstCol', width, color, 'right')
    rule('lastCol', width, color, 'left')
  }

  switch (family) {
    case 'light1':
    case 'light3':
      for (const key of bands) fill(key, ink, 'alpha', 20)
      for (const key of ['firstRow', 'lastRow']) fill(key)
      if (family === 'light1') {
        rule('wholeTbl', 1, ink, 'top', 'bottom')
        rule('firstRow', 1, ink, 'bottom')
        rule('lastRow', 1, ink, 'top')
      } else {
        rule('wholeTbl', 1, ink, ...grid)
        rule('firstRow', 2, ink, 'bottom')
        rule('lastRow', 'double', ink, 'top')
      }
      break
    case 'light2':
      if (fillNode(get(theme?.root, 'fmtScheme', 'fillStyleLst'))) fillRef(cell('firstRow'), 1, ink)
      else fill('firstRow', ink)
      rule('wholeTbl', 'thin', ink, ...box)
      if (yes(attr(options, 'bandRow'))) rule('wholeTbl', 'thin', ink, 'insideH')
      if (yes(attr(options, 'bandCol'))) rule('wholeTbl', 'thin', ink, 'insideV')
      rule('lastRow', 'double', ink, 'top')
      break
    case 'medium1':
    case 'medium3': {
      const third = family === 'medium3'
      const base = third ? 'dk1' : ink
      fill('wholeTbl', 'lt1')
      for (const key of bands) fill(key, base, 'tint', 20)
      fill('firstRow', ink)
      fill('lastRow', 'lt1')
      if (third) {
        for (const key of cols) fill(key, ink)
        for (const key of ['seCell', 'swCell']) text(key, 'dk1')
        rule('wholeTbl', 2, base, 'top', 'bottom')
        rule('firstRow', 2, base, 'bottom')
      } else rule('wholeTbl', 1, base, ...box, 'insideH')
      rule('lastRow', 'double', base, 'top')
      break
    }
    case 'medium2':
    case 'medium4':
    case 'dark2':
      fill('wholeTbl', ink, 'tint', 20)
      for (const key of bands) fill(key, ink, 'tint', 40)
      if (family === 'medium2') {
        for (const key of [...cols, 'firstRow', 'lastRow']) fill(key, ink)
        rule('wholeTbl', 1, 'lt1', ...grid)
        rule('firstRow', 3, 'lt1', 'bottom')
        rule('lastRow', 3, 'lt1', 'top')
      } else {
        fill('lastRow', ink, 'tint', 20)
        if (family === 'medium4') {
          fill('firstRow', ink, 'tint', 20)
          rule('wholeTbl', 1, ink, ...grid)
          rule('lastRow', 2, ink, 'top')
        } else {
          fill('firstRow', accent ? 'accent' + 2 * accent : ink)
          rule('lastRow', 'double', 'dk1', 'top')
        }
      }
      break
    case 'dark1':
      fill('wholeTbl', ink, accent ? undefined : 'tint', 20)
      fill('firstRow', 'dk1')
      for (const key of bands) fill(key, ink, accent ? 'shade' : 'tint', accent ? 60 : 40)
      for (const key of cols) fill(key, ink, accent ? 'shade' : 'tint', 60)
      fill('lastRow', ink, accent ? 'shade' : 'tint', accent ? 40 : 60)
      columns(2, 'lt1')
      rule('firstRow', 2, 'lt1', 'bottom')
      rule('lastRow', 2, 'lt1', 'top')
      for (const corner of ['nwCell', 'swCell']) rule(corner, 0, '', 'right')
      for (const corner of ['neCell', 'seCell']) rule(corner, 0, '', 'left')
      break
    case 'themed1':
      fillRef(add(style, 'tblBg'), 2, ink)
      fill('firstRow', ink)
      fill('lastRow')
      for (const key of bands) fill(key, ink, 'alpha', 40)
      rule('wholeTbl', 'thin', ink, ...grid)
      columns('medium', ink)
      rule('firstRow', 'medium', 'lt1', 'bottom')
      rule('lastRow', 'medium', ink, 'top', 'bottom')
      for (const key of ['firstRow', 'lastRow']) rule(key, 0, '', 'insideV')
      break
    case 'themed2':
      fillRef(add(style, 'tblBg'), 3, ink)
      for (const key of bands) fill(key, 'lt1', 'alpha', 20)
      for (const key of ['firstRow', 'lastRow']) fill(key)
      rule('wholeTbl', 'thin', ink, ...box)
      columns('medium', 'lt1')
      rule('firstRow', 'thick', 'lt1', 'bottom')
      rule('lastRow', 'medium', 'lt1', 'top')
      rule('seCell', 0, '', 'left', 'top')
      rule('swCell', 0, '', 'right', 'top')
      rule('neCell', 0, '', 'bottom')
      break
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
  return {
    at,
    lastTop,
    plain: !inline && !id,
    stock: !!stock,
    background: get(stock, 'tblBg', 'fillRef'),
  }
}
