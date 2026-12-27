import { children, get, yes, type NodeRef } from '../container/package.js'
import type { Line, Paragraph } from './model.js'
import { enabled, number, twips, value } from './styles.js'

// ECMA-376 §§17.6.3–4. With equalWidth turned off each col supplies
// its width and the following space. The last one has no trailing gap.
export function sectionColumns(section: NodeRef, content: number, pageWidth: number) {
  const props = get(section, 'cols')
  if (!props) return
  const explicit = !yes(value(props, 'equalWidth') ?? '1')
  const entries = explicit ? children(props, 'col') : []
  const count = number(value(props, 'num'), 1)
  // Limit both the work per page and the number of distinct line widths.
  if (!Number.isInteger(count) || count < (explicit ? 1 : 2) || count > 45) return
  const gap = Math.max(0, twips(value(props, 'space'), 48))
  const equal = (content - gap * (count - 1)) / count
  const frames: { left: number; width: number }[] = []
  let left = 0
  for (let i = 0; i < count; i++) {
    const width = explicit ? twips(value(entries[i], 'w')) : equal
    const space = explicit ? Math.max(0, twips(value(entries[i], 'space'))) : gap
    if (width < 1 || left + width > pageWidth) return
    frames.push({ left, width })
    left += width + space
  }
  if (count === 1 && frames[0].width === content) return
  if (enabled(get(section, 'bidi'))) frames.reverse()
  return {
    frames,
    separate: yes(value(props, 'sep')),
    variable: frames.some((f) => f.width !== frames[0].width),
  }
}

type Columns = NonNullable<ReturnType<typeof sectionColumns>>

// Let the line builder switch measures at the next column, even
// when a single paragraph crosses multiple unequal columns.
export function columnWidths(
  columns: Columns,
  index: number,
  room: number,
  height: number,
  full: number,
) {
  let next = index
  return (line: Line, tail = 0) => {
    // A manual break at the bottom margin takes the place of automatic overflow.
    if (line.pageBreak) next = line.pageBreak === true ? 0 : (index + 1) % columns.frames.length
    if (line.pageBreak || index !== next) {
      index = next
      if (!index) height = full
      room = height
    }
    room -= line.height
    if (room + 0.01 < line.height - tail) next = (index + 1) % columns.frames.length
    return columns.frames[next].width
  }
}

interface Balance {
  columnCount: number
  paragraphs: Paragraph[]
  initial: number
  room: number
  full: number
  gap: (after: number, before: number) => number
  required: (p: Paragraph, terminal?: boolean) => number
  measure?: (index: number, column: number, room: number, height: number) => Paragraph
}

// Only the page immediately preceding a continuous section is balanced.
// Probe a common column height using measured lines without producing
// page items, repeating headers or advancing numbering.
export function balanceColumns({
  columnCount,
  paragraphs,
  initial,
  room,
  full,
  gap,
  required,
  measure,
}: Balance) {
  let lastManual = -1
  // Revisit only the paragraph that started the last page and its successors.
  let start = { page: 0, column: 0, used: 0, after: 0, i: 0 }
  function fit(target = -1, limit = full) {
    let { page, column, used, after } = start
    let height = page === target ? limit : page ? full : room
    function next(force = false) {
      if (force || ++column === columnCount) {
        column = 0
        page++
      }
      height = page === target ? limit : page ? full : room
      used = after = 0
    }
    for (let i = start.i; i < paragraphs.length; i++) {
      const before = target < 0 ? { page, column, used, after, i } : undefined
      let p = paragraphs[i]
      const following = paragraphs[i + 1]
      const keep =
        p.keepNext && following && !following.breakBefore
          ? gap(p.after, following.before) + required(following)
          : 0
      const need = required(p, !keep) + keep
      const space = used ? gap(after, p.before) : !i && target !== 0 ? initial : 0
      // Nothing fits in any column when a shared page is already full.
      if (
        !i &&
        room < full &&
        !p.lines[0]?.pageBreak &&
        (p.breakBefore || (need <= full && need > room + 0.01))
      )
        next(true)
      else if (
        (p.breakBefore && (used || column)) ||
        (used && need <= full && used + space + need > height + 0.01)
      )
        next(p.breakBefore)
      else used += space
      if (page === target && need <= full && need > height + 0.01) return page + 1
      if (measure) p = measure(i, column, height - used, height)
      for (let j = 0; j < p.lines.length; j++) {
        const line = p.lines[j]
        if (line.pageBreak) {
          if (line.pageBreak === 'column') lastManual = page
          next(line.pageBreak === true)
          continue
        }
        let need = line.height - (line.gridTail ?? 0)
        if (p.widow && j >= 2 && j === p.lines.length - 2)
          need = line.height + p.lines[j + 1].height - (p.lines[j + 1].gridTail ?? 0)
        if (need > height + 0.01 && page === target) return target + 1
        if (used && used + need > height + 0.01) next()
        used += line.height
        if (page > target && target >= 0) return page
      }
      after = p.after
      if (before && page !== before.page) start = before
    }
    return page
  }
  const page = fit()
  if (lastManual === page) return
  let low = 0,
    high = page ? full : room
  for (let i = 0; i < 16 && high - low > 0.03; i++) {
    const mid = (low + high) / 2
    if (fit(page, mid) > page) low = mid
    else high = mid
  }
  // The first column keeps its opening space after balancing.
  return { page, height: page ? high : Math.min(room, high + initial) }
}
