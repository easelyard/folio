import { attr, children, get, num, yes, type NodeRef } from '../container/package.js'
import { formatted, title, val, type RangeLookup } from './model.js'

// MS-ODRAWXML §2.24. ChartEx uses a separate chartData table. Both
// numeric and string caches store the value directly in the indexed pt.
export const chartEx = (node: NodeRef) =>
  node?.namespaceURI === 'http://schemas.microsoft.com/office/drawing/2014/chartex'

// Some worksheet writers wrap the anchor, others only its frame.
export function chartChoice(wrapper: NodeRef, anchor = false) {
  for (const choice of children(wrapper, 'Choice')) {
    const holder = anchor ? choice.firstElementChild : choice
    if (holder && chartEx(get(holder, 'graphicFrame', 'graphic', 'graphicData', 'chart')))
      return holder
  }
}

const maxPoints = 10000
function cell(level: NodeRef, key: string, fallback = 0) {
  const n = num(level, key, fallback)
  return Number.isInteger(n) && n >= 0 && n <= maxPoints ? n : -1
}

function dimension(dim: NodeRef, lookup?: RangeLookup) {
  const levels = children(dim, 'lvl')
  if (levels.length > 12) return
  let count = 0
  const data = []
  for (const level of levels) {
    const declared = cell(level, 'ptCount')
    if (declared < 0) return
    count = Math.max(count, declared)
    const row = new Map<number, string>()
    for (const p of children(level, 'pt')) {
      const i = cell(p, 'idx', -1)
      if (i < 0 || i >= maxPoints) return
      const text = p.textContent ?? ''
      if (text.length > 65536) return
      if (text.trim()) row.set(i, text)
      count = Math.max(count, i + 1)
    }
    data.push(row)
  }
  const formula = get(dim, 'f')?.textContent
  if (formula && lookup && !data.some((v) => v.size)) {
    const local = lookup(formula)
    if (local.length > maxPoints) return
    count = local.length
    const row = new Map<number, string>()
    local.forEach((v, i) => {
      if (v.trim()) row.set(i, v)
    })
    data[0] = row
  }
  return { data, count, format: attr(levels[0], 'formatCode') }
}

function caption(node: NodeRef, lookup?: RangeLookup) {
  const tx = get(node, 'tx', 'txData')
  const formula = get(tx, 'f')?.textContent
  return (
    title(node) || get(tx, 'v')?.textContent || (lookup && formula ? lookup(formula)[0] : '') || ''
  )
}

export function readExtended(space: NodeRef, lookup?: RangeLookup) {
  const area = get(space, 'chart', 'plotArea')
  const all = children(get(area, 'plotAreaRegion'), 'series')
  const visible = all.filter((s) => !yes(attr(s, 'hidden')))
  // Never reveal a hidden series through a stale chart preview.
  if (all.length && !visible.length) return null
  // A mixed or unsupported plot cannot be represented by its first series.
  if (visible.length !== 1) return
  const series = visible[0]
  const layout = attr(series, 'layoutId')
  if (layout !== 'funnel' && layout !== 'waterfall' && layout !== 'treemap') return
  const id = val(series, 'dataId')
  if (!id) return
  const data = children(get(space, 'chartData'), 'data').find((d) => attr(d, 'id') === id)
  // Treemap area is a size dimension. A single value dimension also
  // supplies weights when the producer omits a dedicated size.
  const numeric = children(data, 'numDim')
  const areaSize =
    layout === 'treemap' ? numeric.find((d) => attr(d, 'type') === 'size') : undefined
  const values = dimension(areaSize ?? numeric.find((d) => attr(d, 'type') === 'val'), lookup)
  const dimensionNode = children(data, 'strDim').find((d) => attr(d, 'type') === 'cat')
  const cats = dimension(dimensionNode, lookup)
  if (!values || values.data.length !== 1 || !cats) return
  const count = Math.max(values.count, cats.count)
  if (!count) return
  const fmt = new Map(children(series, 'dataPt').map((p) => [num(p, 'idx'), p]))
  const labels = get(series, 'dataLabels')
  const controls = new Map(
    children(labels)
      .filter((n) => n.hasAttribute('idx'))
      .map((n) => [num(n, 'idx'), n]),
  )
  const props = get(series, 'layoutPr')
  const totals = new Set(children(get(props, 'subtotals'), 'idx').map((n) => num(n, 'val')))
  const axes = children(area, 'axis')
  const ids = new Set(children(series, 'axisId').map((a) => a.textContent))
  const axis = (key: string) =>
    axes.find((a) => get(a, key) && (!ids.size || ids.has(attr(a, 'id') ?? '')))
  const name = caption(series, lookup)
  const heading = caption(get(space, 'chart', 'title'), lookup)
  if (heading.length > 65536 || name.length > 65536) return
  const keys = cats.data.reverse()
  const defaults = get(labels, 'visibility')
  const labelFormat = attr(get(labels, 'numFmt'), 'formatCode') ?? values.format
  const delimiter = get(labels, 'separator')?.textContent ?? ', '
  const points = []
  const groups = new Map<string, number>()
  let budget = 1_000_000
  const features = attr(space, 'featureList')?.trim()
  let complete = (!features || features === 'mp') && num(space, 'version', 0) <= 1
  if (!heading && get(space, 'chart', 'title', 'tx', 'txData', 'f')) complete = false
  if (layout !== 'treemap' && keys.length > 1) complete = false
  if (['l', 'r'].includes(attr(get(space, 'chart', 'title'), 'pos') ?? '')) complete = false
  for (let i = 0; i < count; i++) {
    const raw = Number(values.data[0].get(i))
    if (!Number.isFinite(raw) || Math.abs(raw) > 1e100) {
      complete = false
      continue
    }
    const path = keys.map((row) => row.get(i) ?? '')
    const categoryName = path.at(-1)
    if (dimensionNode && !categoryName) complete = false
    const category = categoryName || (dimensionNode ? '' : String(i + 1))
    const item = controls.get(i)
    const individual = get(item, 'visibility')
    // A missing or empty labels block leaves automatic tile names on.
    // A visibility element selects just the explicitly enabled fields.
    const enabled = (key: string) =>
      !individual && !defaults
        ? layout === 'treemap' && key === 'categoryName'
        : yes(attr(individual, key) ?? attr(defaults, key))
    const format = attr(get(item, 'numFmt'), 'formatCode') ?? labelFormat
    const separator = get(item, 'separator')?.textContent ?? delimiter
    if (
      (budget -= name.length + category.length + separator.length * 2 + (format?.length ?? 0)) < 0
    )
      return
    const parts = [
      enabled('seriesName') && name,
      enabled('categoryName') && category,
      enabled('value') && formatted(raw, format),
    ]
    const label = item?.localName === 'dataLabelHidden' ? '' : parts.filter(Boolean).join(separator)
    // Bind colors to top-level categories before sorting tiles by area.
    const key = path[0] || category
    if (!groups.has(key)) groups.set(key, groups.size)
    points.push({
      i,
      raw,
      category,
      path,
      group: groups.get(key)!,
      label,
      item,
      node: fmt.get(i),
      total: totals.has(i),
    })
  }
  if (!points.length) return
  if (layout === 'treemap' && (!points.some((p) => p.raw > 0) || points.some((p) => p.raw < 0)))
    complete = false
  return {
    layout,
    series,
    labels,
    props,
    points,
    groups: [...groups.keys()],
    count,
    heading,
    name,
    format: values.format,
    complete,
    cat: axis('catScaling'),
    value: axis('valScaling'),
  }
}
export type Extended = NonNullable<ReturnType<typeof readExtended>>
