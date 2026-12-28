import { children, get, type NodeRef } from '../container/package.js'
import { extent } from './borderStyles.js'
import { fontParts } from './fontSlots.js'
import { leadingMark, trailingMark } from './japanese.js'
import { westernWord } from './wordBreaks.js'
import type { Note } from './model.js'
import type { Layout } from './paragraph.js'
import { paragraphStyle } from './paragraphStyle.js'
import { blocks, paragraphRuns } from './runs.js'
import { enabled, number, property, twips, value, type Font } from './styles.js'
import { tableStyles } from './tableStyles.js'
import { east, tokens } from './typography.js'

interface Widths {
  min: number
  natural: number
  padding: number
}

interface Plan {
  min: number[]
  pref: number[]
  percentage: boolean
  nested: boolean
  padding: number[]
}

const sum = (list: number[]) => list.reduce((a, b) => a + b, 0)
const maxSize = 31680 / 15

function cellPreference(tc: NodeRef, pref: number[], column: number, row: number, fixed = false) {
  const kind = value(tc, 'type') ?? 'auto'
  const amount = number(value(tc, 'w'))
  if (kind !== 'dxa' && kind !== 'pct' && kind !== 'auto') return
  if (kind !== 'auto' && amount <= 0) return
  if (row && pref[column] !== amount && !(fixed && kind === 'pct')) return
  pref[column] = amount
  return kind
}

// AutoFit (ECMA-376 §17.18.87). Measure a rectangular grid from
// the inside out, then assign widths during normal top-down layout.
// Keep the authored grid if any subtree needs more than simple text
// metrics or any column lacks a consistent width across its rows.
export function tableGrids(root: Element, layout: Layout, linePitch: number) {
  // Limit both the scan and its use of the shared document measure budget.
  if (
    root.getElementsByTagName('*')[16384] ||
    root.getElementsByTagNameNS('*', 'footnoteReference')[0] ||
    root.getElementsByTagNameNS('*', 'endnoteReference')[0]
  )
    return
  const floating = !!get(root, 'tblPr', 'tblpPr')
  const positioned = !!root.getElementsByTagNameNS('*', 'tblpPr')[0]
  const plans = new WeakMap<Element, Plan>()
  const cache = layout.decoration?.styles ?? (layout.columnStyles ??= new WeakMap())
  const notes = new WeakMap<Element, Note>()
  let cells = 512,
    blocksLeft = 1024,
    chars = 16384,
    words = 4096

  function textWidth(p: Element, context: NodeRef[]): Widths | undefined {
    let style = cache.get(p)
    if (!style) {
      style = paragraphStyle(layout.styles, p, 0, linePitch, context, false, layout.sectionPitch)
      cache.set(p, style)
    }
    if (style.label || style.left || style.right || style.first || style.bidi) return
    let min = 0,
      natural = 0,
      word = 0,
      line = 0
    let previous: Font | undefined,
      last = ''
    let attach = false,
      priorCell = false
    const modern = layout.styles.compatibilityMode >= 15
    const breakCells =
      modern || (layout.styles.compatibilityMode >= 12 && layout.styles.scriptSpacing)
    for (const run of paragraphRuns(p, style.runs, layout.styles, notes)) {
      if (run.kind === 'hint') continue
      if (run.kind === 'break') {
        previous = undefined
        attach = priorCell = false
        word = line = 0
        continue
      }
      if (run.kind !== 'content' || run.fit || run.latin.vertical || (chars -= run.text.length) < 0)
        return
      for (const [token] of run.text.matchAll(tokens)) {
        if (--words < 0) return
        const asian = east.test(token)
        const font = run.slot?.(token) ?? (asian ? run.asian : run.latin)
        let width = 0
        if (run.slot && token.length > 1 && /[^\p{ASCII}]/u.test(token)) {
          for (const part of fontParts(token, run.slot))
            width += layout.measurement.measure(part.text, part.font)
        } else width = layout.measurement.measure(token, font)
        if (
          previous &&
          style.scriptBoundary(last, token[0]) &&
          !(font.latinOnly && previous.latinOnly)
        ) {
          const balanced =
            style.metrics.balanceWidths && !!(font.japanese || font.chinese) && !font.regional
          const gap = layout.measurement.scriptGap(previous, balanced, font.regional)
          line += gap
          if (!modern && (!breakCells || previous.koreanLanguage || font.koreanLanguage))
            word += gap
        }
        previous = font
        last = token.at(-1)!
        line += width
        if (style.wrapping.betweenLetters && !font.koreanLanguage && westernWord.test(token)) {
          // An explicit letter break only needs the widest glyph.
          for (const ch of token) {
            if (--words < 0) return
            min = Math.max(min, layout.measurement.measure(ch, run.slot?.(ch) ?? font))
          }
          natural = Math.max(natural, line)
          word = 0
          attach = priorCell = false
          continue
        }
        if (token === ' ') {
          word = 0
          attach = priorCell = false
          continue
        }
        // Classic Word uses cell boundaries for East Asian defaults.
        // Hangul keeps the entire word in both layouts.
        const cell = breakCells && asian && !font.koreanLanguage
        if ((cell || priorCell) && !attach && !(style.wrapping.kinsoku && trailingMark.test(token)))
          word = 0
        word += width
        min = Math.max(min, word)
        natural = Math.max(natural, line)
        attach = cell && style.wrapping.kinsoku && leadingMark.test(token)
        priorCell = cell
        if (style.wrapping.wordEnd.test(token)) word = 0
      }
    }
    return { min, natural, padding: 0 }
  }

  function visit(table: Element, depth: number): Widths | undefined {
    if (depth > 8) return
    const props = get(table, 'tblPr')
    const rows = Array.from(blocks(table, 'tr'))
    const count =
      children(get(table, 'tblGrid'), 'gridCol').length ||
      (floating && !depth && rows.length ? Array.from(blocks(rows[0], 'tc')).length : 0)
    if (
      !count ||
      count > 63 ||
      !rows.length ||
      rows.length * count > cells ||
      get(props, 'tblCellSpacing')
    )
      return
    const { base, cellStyle } = tableStyles(props, rows, layout.styles, false, floating && !depth)
    if (!depth && value(property(base, 'tblLayout'), 'type') === 'fixed') return
    const rtl = enabled(property(base, 'bidiVisual'))
    const width = get(props, 'tblW')
    const absolute = value(width, 'type') === 'dxa' ? twips(value(width, 'w')) : 0
    // A positioned child of explicit width participates in its parent's
    // minimum, even in a vertical merge with matching grid columns.
    if (depth && get(props, 'tblpPr') && !(absolute > 0)) return
    const min: number[] = [],
      natural: number[] = [],
      pref: number[] = [],
      bare: number[] = []
    let type = '',
      rules = 0,
      nested = false
    for (const [i, row] of rows.entries()) {
      if (get(row, 'trPr', 'gridBefore') || get(row, 'trPr', 'gridAfter')) return
      let j = 0
      for (const node of blocks(row, 'tc')) {
        const cp = get(node, 'tcPr')
        if (
          j >= count ||
          --cells < 0 ||
          number(value(get(cp, 'gridSpan')), 1) !== 1 ||
          (!positioned && get(cp, 'vMerge')) ||
          get(cp, 'hMerge') ||
          get(cp, 'textDirection') ||
          enabled(get(cp, 'noWrap'))
        )
          return
        const kind = cellPreference(get(cp, 'tcW'), pref, j, i)
        if (!kind || (type && type !== kind)) return
        type = kind
        const { margins, borders, context } = cellStyle(cp, i, j, j + 1, count, rtl)
        if (i === 0) {
          const before = borders[rtl ? 'right' : 'left'],
            after = borders[rtl ? 'left' : 'right']
          if (!j && before) rules += extent(before) / 2
          if (j === count - 1 && after) rules += extent(after) / 2
        }
        // A blank AutoFit cell still reserves six twips of text.
        let lower = 6 / 15,
          upper = lower,
          childMargins = 0
        for (const item of blocks(node)) {
          if (--blocksLeft < 0) return
          const child = item.localName === 'tbl'
          nested ||= child
          const range = child ? visit(item, depth + 1) : textWidth(item, context)
          if (!range) return
          childMargins = Math.max(childMargins, range.padding)
          lower = Math.max(lower, range.min)
          upper = Math.max(upper, range.natural)
        }
        const padding = margins.left + margins.right
        bare[j] = Math.max(bare[j] ?? 0, childMargins + padding)
        min[j] = Math.max(min[j] ?? 0, lower + padding)
        natural[j] = Math.max(natural[j] ?? 0, upper + padding)
        j++
      }
      if (j !== count) return
    }
    if (type === 'pct' && sum(pref) !== 5000) return
    // A percentage grid preserves its shares at the smallest width
    // that contains each column's unwrapped content.
    const unit = type === 'pct' ? Math.max(...natural.map((n, i) => n / pref[i])) : 1 / 15
    const target = type === 'auto' ? natural : pref.map((w) => w * unit)
    const ideal = target.map((n, i) => Math.max(n, min[i]))
    const bottom = Math.max(absolute, sum(min))
    const top = absolute ? bottom : Math.min(maxSize, sum(ideal))
    const indent = twips(value(property(base, 'tblInd'), 'w'))
    if (!(bottom > 0 && bottom <= maxSize && Number.isFinite(sum(ideal)))) return
    plans.set(table, { min, pref: ideal, percentage: type === 'pct', nested, padding: bare })
    // A nested table contributes its two outside half-rules as well as
    // its requested width or, if larger, the sum of its content minima.
    return {
      padding: rules + indent + sum(bare),
      min: rules + indent + bottom,
      natural: rules + indent + top,
    }
  }
  return visit(root, 0) ? plans : undefined
}

// Compress all columns by the same fraction of their adjustable space.
// When the enclosing column cannot even fit a nested minimum, preserve
// its margins and rules before sharing the remaining space among words.
export function fitGrid(
  { min, pref, nested, padding, percentage }: Plan,
  requested: number,
  limit: number,
  depth: number,
) {
  const floor = sum(min),
    natural = sum(pref)
  let size = Math.max(floor, requested || Math.min(natural, limit))
  if (nested && (depth || requested <= limit)) size = Math.min(size, limit)
  if (!(size > 0 && size <= maxSize)) return
  if (size < floor) {
    const lower = sum(padding)
    if (size <= lower) return
    const scale = (size - lower) / (floor - lower)
    return min.map((w, i) => padding[i] + (w - padding[i]) * scale)
  }
  if (size === floor) return min
  if (size >= natural) return pref.map((w) => (w * size) / natural)
  const target = percentage ? pref.map((w, i) => Math.max(min[i], (w * size) / natural)) : pref
  const scale = (size - floor) / (sum(target) - floor)
  return min.map((w, i) => w + scale * (target[i] - w))
}

// In a fixed grid each column needs its margins plus one point.
// No paragraph measurement is required. Percentage widths can be
// replaced by a later complete row.
export function fixedColumns(
  rows: Element[],
  grid: number[],
  cellStyle: ReturnType<typeof tableStyles>['cellStyle'],
  rtl: boolean,
  requested: number,
  limit: number,
) {
  // With no explicit grid, a complete row of absolute cell widths
  // still defines the columns. Reject spans and mixed types below.
  const count = grid.length || (rows.length ? Array.from(blocks(rows[0], 'tc')).length : 0),
    min: number[] = [],
    pref: number[] = []
  if (!count || count > 63 || !rows.length || count * rows.length > 4096) return
  let type = ''
  for (const [i, row] of rows.entries()) {
    let j = 0
    if (get(row, 'trPr', 'gridBefore') || get(row, 'trPr', 'gridAfter')) return
    for (const node of blocks(row, 'tc')) {
      const cp = get(node, 'tcPr')
      if (j >= count || number(value(get(cp, 'gridSpan')), 1) !== 1 || get(cp, 'hMerge')) return
      const tc = get(cp, 'tcW')
      const kind = cellPreference(tc, pref, j, i, true)
      if (!kind || (type && type !== kind)) return
      type = kind
      const { margins } = cellStyle(cp, i, j, j + 1, count, rtl)
      min[j] = Math.max(min[j] ?? 0, margins.left + margins.right + 20 / 15)
      j++
    }
    if (j !== count || (type === 'pct' && sum(pref) !== 5000)) return
  }
  const percentage = type === 'pct'
  const unit = percentage ? Math.max(...min.map((m, i) => m / pref[i])) : 1 / 15
  if (!grid.length && type !== 'dxa') return
  const target = pref.map((w, i) => Math.max(min[i], type === 'auto' ? grid[i] : w * unit))
  if (!Number.isFinite(sum(target)) || !Number.isFinite(unit)) return
  if (percentage && !requested) {
    const width = Math.min(5000 * unit, limit, maxSize)
    return pref.map((w) => (w * width) / 5000)
  }
  return fitGrid(
    { min, pref: target, percentage, nested: false, padding: min },
    requested,
    maxSize,
    0,
  )
}
