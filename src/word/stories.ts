import { get, type NodeRef, type Parts } from '../container/package.js'
import { floatingStory, type FloatingTable, type Exclusion } from './floatingTables.js'
import type { FieldValues as Fields, Item, Line } from './model.js'
import { noteFragments } from './notes.js'
import type { Sheet } from './pagination.js'
import type { Layout } from './paragraph.js'
import { blocks } from './runs.js'
import { value } from './styles.js'
import { splitRow, tableRows } from './table.js'

type Side = 'header' | 'footer'

// Headers, footers and notes share block measurement, but only the
// repeated stories collect floating tables and remeasure page fields.
export function storyLines(
  root: NodeRef,
  width: number,
  layout: Layout,
  capacity: number,
  vertical: boolean,
  tables?: FloatingTable[],
) {
  const lines: (Line & { before?: number; after?: number })[] = []
  let keepNext = false
  for (const block of blocks(root)) {
    if (block.localName === 'tbl') {
      keepNext = false
      let target = lines
      // Bound the exclusion checks per line. Additional tables retain
      // the in-flow layout used for unsupported positioning modes.
      if (tables && tables.length < 32 && !layout.styles.legacy) {
        const props = get(block, 'tblPr', 'tblpPr')
        if (props && !value(props, 'tblpYSpec')) {
          target = []
          tables.push({ props, at: lines.length, rows: target })
        }
      }
      for (const row of tableRows(block, width, layout)) {
        for (const fragment of splitRow(row, capacity, layout.styles.legacy)) target.push(fragment)
      }
    } else if (block.localName === 'p') {
      const p = layout.paragraph(
        block,
        width,
        0,
        [],
        undefined,
        vertical ? { vertical } : undefined,
      )
      p.lines[0].items.push(...p.floats)
      if (root?.localName === 'footnote') {
        const fragments = noteFragments(p, capacity)
        const prior = lines.at(-1)
        if (keepNext && prior && prior.height + fragments[0].height <= capacity) {
          const first = fragments.shift()!
          for (const item of first.items) prior.items.push({ ...item, y: item.y + prior.height })
          prior.height += first.height
        }
        for (const line of fragments) lines.push(line)
        keepNext = p.keepNext
      } else if (root?.localName === 'endnote') {
        // Keep endnote margins with their paragraph for page fitting.
        const index = lines.length
        lines.push(...p.lines)
        lines[index].before = p.before
        lines[lines.length - 1].after = p.after
      } else {
        if (p.before) lines.push({ items: [], height: p.before })
        lines.push(...p.lines)
        if (p.after) lines.push({ items: [], height: p.after })
      }
    }
  }
  return lines
}

// Reserve the cached story's height during pagination. Once page counts
// are known, reuse the latest layout until a field changes its advance.
function repeatedStory(root: NodeRef, sheet: Sheet, layout: Layout, side: Side) {
  const styles: NonNullable<Layout['decoration']>['styles'] = new WeakMap()
  function measure(values?: Fields) {
    const tables: FloatingTable[] = []
    const previous = layout.decoration
    layout.decoration = { styles, values, sheet }
    let lines: Line[]
    try {
      lines = storyLines(root, sheet.content, layout, Infinity, false, tables)
    } finally {
      layout.decoration = previous
    }
    if (tables.length)
      return floatingStory(
        lines,
        tables,
        sheet,
        side === 'header' ? sheet.header : undefined,
        layout.styles.compatibilityMode,
      )
    const items: Item[] = []
    let height = 0
    for (const line of lines) {
      for (const item of line.items) items.push({ ...item, y: item.y + height })
      height += line.height
    }
    return { items, height, areas: undefined }
  }
  let current = measure()
  function changed(items: Item[], values: Fields): boolean {
    return items.some((item) => {
      if (item.kind === 'image' && item.textBox) return changed(item.textBox, values)
      if (item.kind !== 'text' || !item.field) return false
      const text = values(item.field)
      return (
        text !== item.text &&
        (item.field.paired || layout.measurement.advance(text, item.font) !== item.width)
      )
    })
  }
  return {
    initial: current,
    resolve(values: Fields) {
      if (changed(current.items, values)) current = measure(values)
      return current
    },
  }
}

// Physical page coordinates in CSS pixels, including on vertical pages.
// The margin is a minimum. Reserve at most 45% of the page on each side.
function bounds(sheet: Sheet, side: Side, depth: number) {
  const edge = sheet[side]
  const margin = side === 'header' ? sheet.top : sheet.bottom
  return {
    reserved: Math.min(sheet.height * 0.45, Math.max(margin, edge + depth)),
    left: sheet.left,
    top: side === 'header' ? edge : sheet.height - edge - depth,
  }
}

export interface Decoration {
  reserved: number
  areas?: Exclusion[]
  resolve(values: Fields): { items: Item[]; left: number; top: number; resized: boolean }
}

// Measured lines can be shared by many sections. The reservation and
// final position always use the sheet of the page requesting the story.
export function pageDecorations(pkg: Parts, layout: Layout) {
  const stories = new Map<string, ReturnType<typeof repeatedStory>>()
  return (part: string, sheet: Sheet, side: Side, known?: Fields): Decoration => {
    const key = part + ':' + sheet.content
    // Anchored stories can depend on the paper, margins and edge
    // distance even when the text column width has not changed.
    const anchored = [
      key,
      sheet.width,
      sheet.height,
      sheet.left,
      sheet.top,
      sheet.bottom,
      sheet[side],
      side === 'header',
    ].join(':')
    let story = stories.get(key) ?? stories.get(anchored)
    if (!story) {
      story = repeatedStory(pkg.xml(part), sheet, layout, side)
      const { areas, items } = story.initial
      const placed = areas || items.some((item) => item.kind === 'image' && item.textBox)
      stories.set(placed ? anchored : key, story)
    }
    const { height, areas } = known ? story.resolve(known) : story.initial
    const { reserved } = bounds(sheet, side, height)
    return {
      reserved,
      areas,
      resolve(values) {
        const { items, height } = story.resolve(values)
        const final = bounds(sheet, side, height)
        return { items, left: final.left, top: final.top, resized: final.reserved !== reserved }
      },
    }
  }
}
