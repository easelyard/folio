import { children, get } from '../container/package.js'
import type { Item } from './model.js'
import type { paragraphStyle } from './paragraphStyle.js'
import { number, value } from './styles.js'
import type { WordMeasure } from './typography.js'

const leaders = new Map([
  ['dot', '.'],
  ['hyphen', '-'],
  ['middleDot', '·'],
  ['underscore', '_'],
  ['heavy', '_'],
])

function tabTarget(next: number, stop?: Element, alignment?: string) {
  return {
    next,
    explicit: !!stop,
    alignment: ['center', 'end', 'right', 'decimal'].includes(alignment ?? '')
      ? alignment
      : undefined,
    leader: leaders.get(value(stop, 'leader') ?? ''),
  }
}

// A positional tab ignores the paragraph's stops. Its reference interval
// ends at the full text margin, even when the right indent limits placement.
export function positionTab(stop: Element, left: number, margin: number) {
  const alignment = value(stop, 'alignment')
  const start = value(stop, 'relativeTo') === 'indent' ? left : 0
  const next =
    alignment === 'center' ? (start + margin) / 2 : alignment === 'right' ? margin : start
  return tabTarget(next, stop, alignment ?? value(stop))
}

export function tabStops(style: ReturnType<typeof paragraphStyle>) {
  const { props, first, label, defaultTabTwips: interval } = style
  const stops = new Map<number, { pos: number; tab: Element; kind?: string }>()
  for (let i = props.length - 1; i >= 0; i--) {
    for (const tab of children(get(props[i], 'tabs'), 'tab')) {
      const pos = number(value(tab, 'pos'))
      const kind = value(tab)
      if (kind === 'clear') {
        const radius = number(value(tab, 'radius'))
        for (const existing of stops.keys())
          if (Math.abs(existing - pos) <= radius) stops.delete(existing)
      } else if (kind === 'bar') stops.delete(pos)
      else if (stops.size < 64 || stops.has(pos)) stops.set(pos, { pos, tab, kind })
    }
  }
  const tabs = [...stops.values()].sort((a, b) => a.pos - b.pos)
  return (x: number, left: number, numbering: boolean, pageRef: boolean) => {
    // A numbering suffix or cached TOC reference can start exactly on
    // a stop. Compare in twips. A typed tab must still advance past it.
    const at = Math.round(x * 15)
    const typed = !numbering && !pageRef
    const ahead = (pos: number) =>
      typed && style.metrics.legacy ? pos > x + 0.1 : Math.round(pos * 15) >= at + Number(typed)
    // Cached TOC references skip heading tabs and hanging indents.
    const stop = tabs.find(
      ({ pos, kind }) => ahead(pos / 15) && (!pageRef || kind === 'right' || kind === 'end'),
    )
    if (pageRef && !stop)
      return { explicit: true, next: style.metrics.end, alignment: 'right', leader: '.' }
    // A label ending in the margin can advance to the content origin.
    const multiple = numbering
      ? at < 0
        ? 0
        : Math.max(1, Math.ceil(at / interval))
      : Math.floor((x * 15) / interval) + 1
    const next = (stop?.pos ?? multiple * interval) / 15
    // Normally the indent competes with explicit stops. With
    // doNotUseIndentAsNumberingTabStop it competes only with default stops.
    const custom = !numbering || label?.numberingIndent
    if (
      !pageRef &&
      style.hangingTab &&
      first < 0 &&
      ahead(left) &&
      (custom ? !stop || left < next : !stop && left < next)
    )
      return tabTarget(left)
    return tabTarget(next, stop?.tab, stop?.kind)
  }
}

// Split only an ordinary Western word. Return the first item that
// must move with the overhanging suffix of a right-aligned field.
export function splitRightTab(items: Item[], room: number, measurement: WordMeasure) {
  let i = 1
  for (; i < items.length && room > 0; i++) {
    const item = items[i]
    if (item.width <= room) {
      room -= item.width
      continue
    }
    if (
      item.kind === 'text' &&
      !item.field &&
      !item.note &&
      !item.fitted &&
      /^[a-z0-9]+$/i.test(item.text)
    ) {
      const { text, font } = item
      const n = measurement.wordPrefix(text, 0, font, room)
      if (n && n < text.length) {
        const part = text.slice(0, n)
        const width = measurement.measure(part, font)
        items.splice(i, 0, { ...item, text: part, width })
        i++
        item.text = text.slice(n)
        item.width = measurement.measure(item.text, font)
        item.x += width
      }
    }
    break
  }
  return i
}
