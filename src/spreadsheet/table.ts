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
import { accent, slideColor } from '../drawing/colors.js'
import { position } from './grid.js'
import { tint } from './tint.js'

type Style = Partial<CSSStyleDeclaration>

// Built-in styles are not serialized as tableStyle elements. Each group
// starts with neutral, then the theme accents. Dark 9–11 pair two accents.
function roles(name: string, themePart: NodeRef) {
  const match = /^TableStyle(Light|Medium|Dark)([1-9]\d?)$/i.exec(name)
  if (!match) return
  const family = match[1].toLowerCase()
  const n = Number(match[2]) - 1
  if (n >= (family === 'light' ? 21 : family === 'medium' ? 28 : 11)) return
  const group = Math.floor(n / 7)
  const paired = family === 'dark' && group === 1
  const index = n % 7
  const theme = { root: get(themePart, 'themeElements'), map: undefined }
  const dark = slideColor(theme, 'tx1').slice(0, 7),
    light = slideColor(theme, 'bg1').slice(0, 7)
  const tone = (i: number) => (i ? accent(theme, i - 1).slice(0, 7) : dark)
  const base = tone(index && paired ? index * 2 - 1 : index)
  const pale = tint(base, index ? 0.8 : 0.85),
    band = tint(base, index ? 0.6 : 0.65)
  const shade = index ? tint(base, -0.25) : dark
  const rule = '1px solid ' + base
  const lines = { borderTop: rule, borderBottom: rule }
  const grid = { ...lines, borderLeft: rule }
  const normal = { backgroundColor: light, color: dark }
  const header = { backgroundColor: base, color: light, fontWeight: 'bold' }
  const total = { ...normal, fontWeight: 'bold', borderBottom: rule }

  if (family === 'light' && group === 0) {
    const body = { ...normal, color: shade }
    const edge = { ...body, ...lines, fontWeight: 'bold' }
    return {
      header: edge,
      body,
      stripe: { ...body, backgroundColor: pale, borderTop: rule },
      total: edge,
    }
  }
  if ((family === 'light' && group === 1) || (family === 'medium' && group === 0)) {
    const body = { ...normal, ...lines }
    return {
      header: { ...header, ...lines },
      body,
      stripe: family === 'light' ? body : { ...body, backgroundColor: pale },
      total,
    }
  }
  if (group === 2) {
    const plain = family === 'light'
    const ruled = plain || !index
    const body = { ...normal, ...(ruled ? grid : undefined) }
    return {
      header: { ...(plain ? total : header), ...(ruled ? grid : lines) },
      body,
      stripe: { ...body, borderTop: rule, backgroundColor: plain ? pale : tint(dark, 0.85) },
      total: {
        ...total,
        ...(ruled ? { borderLeft: rule } : undefined),
        fontWeight: plain ? 'bold' : 'normal',
      },
    }
  }
  if (family === 'medium') {
    const body = { ...normal, backgroundColor: pale, ...grid }
    const edge = group === 1 ? { ...header, borderLeft: rule } : { ...body, fontWeight: 'bold' }
    return {
      header: { ...edge, borderBottom: rule },
      body,
      stripe: { ...body, backgroundColor: band },
      total: { ...edge, borderTop: rule },
    }
  }
  if (group === 0) {
    const body = { backgroundColor: index ? base : tint(dark, 0.45), color: light }
    return {
      header: { ...header, backgroundColor: dark, borderBottom: rule },
      body,
      stripe: { ...body, backgroundColor: index ? shade : tint(dark, 0.25), borderTop: rule },
      total: { ...header, backgroundColor: tint(base, index ? -0.5 : 0.15), borderTop: rule },
    }
  }
  const body = { ...normal, backgroundColor: pale }
  return {
    header: { color: light, backgroundColor: tone(index * 2) },
    body,
    stripe: { ...body, backgroundColor: band },
    total: { ...body, fontWeight: 'bold' },
  }
}

// Count rows before an address using only deviations from the sheet
// default. Missing rows are visible unless zeroHeight is set.
function visibleRows(heights: ReadonlyMap<number, number>, hiddenDefault: boolean) {
  const exceptions: number[] = []
  for (const [row, height] of heights) {
    if ((height === 0) !== hiddenDefault) exceptions.push(row)
  }
  exceptions.sort((a, b) => a - b)
  return (row: number) => {
    let lo = 0,
      hi = exceptions.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (exceptions[mid] < row) lo = mid + 1
      else hi = mid
    }
    return hiddenDefault ? lo : row - lo
  }
}

export function tableStyles(
  pkg: Package,
  path: string,
  root: Element,
  theme: NodeRef,
  heights: ReadonlyMap<number, number>,
  hiddenDefault: boolean,
) {
  let visible: ReturnType<typeof visibleRows> | undefined
  return children(get(root, 'tableParts'), 'tablePart').flatMap((link) => {
    const table = pkg.xml(pkg.link(path, undefined, rel(link)))
    const info = get(table, 'tableStyleInfo')
    const [a, b = a] = (attr(table, 'ref') ?? '').split(':').map(position)
    if (!a || !b || a.row > b.row || a.col > b.col) return []
    const look = roles(attr(info, 'name') ?? '', theme)
    if (!look) return []
    const first = a.row + num(table, 'headerRowCount', 1)
    const last = b.row - num(table, 'totalsRowCount')
    const rows = yes(attr(info, 'showRowStripes')),
      cols = yes(attr(info, 'showColumnStripes'))
    const rank = rows ? (visible ??= visibleRows(heights, hiddenDefault)) : undefined
    const start = rank?.(first) ?? 0
    let previous = -1,
      striped = false
    return [
      {
        a,
        b,
        style(row: number, col: number): Style {
          if (row < first) return look.header
          if (row > last) return look.total
          if (rank && row !== previous) {
            previous = row
            striped = (rank(row) - start) % 2 === 0
          }
          if (striped || (cols && (col - a.col) % 2 === 0)) return look.stripe
          return look.body
        },
      },
    ]
  })
}

// A Normal XF's theme ink is a default. Direct formatting takes
// precedence over table roles, including on sparse column cells.
export function tableCell(role: Style, style?: Style, customInk = false): Style {
  return { ...role, ...style, color: customInk && style?.color ? style.color : role.color }
}
