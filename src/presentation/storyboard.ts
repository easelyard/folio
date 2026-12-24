import type { SlideFrame, Storyboard, PageSize } from '../api.js'
import { attr, children, get, yes, type Parts } from '../container/package.js'
import { pages, type PaintContext } from '../render/pages.js'
import { readTiming, type Timeline } from './timing.js'

export const shapeId = (shape: Element) =>
  attr(get(shape.firstElementChild, 'cNvPr'), 'id') ?? attr(shape, 'legacyId')
type State = ReadonlySet<string>
const paragraphKey = (id: string, index: number) => id + ':' + index
export function hiddenParagraphs(hidden: State, id: string) {
  return (index: number) => hidden.has(paragraphKey(id, index))
}

interface Content {
  id?: string
  parents: string[]
  paragraphs: Element[]
  ink: boolean
}
function contents(root: Element) {
  const all: Content[] = []
  const ids = new Map<string, Content>()
  let remaining = 16000
  function walk(parent: Element, parents: string[], depth: number) {
    if (depth > 48) throw Error('Excessive group depth')
    for (const shape of children(parent)) {
      if (!['sp', 'cxnSp', 'pic', 'grpSp', 'graphicFrame'].includes(shape.localName)) continue
      if (--remaining < 0) throw Error('Excessive storyboard shapes')
      if (yes(attr(get(shape.firstElementChild, 'cNvPr'), 'hidden'))) continue
      const id = shapeId(shape)
      const paragraphs = children(get(shape, 'txBody'), 'p')
      if ((remaining -= paragraphs.length) < 0) throw Error('Excessive storyboard paragraphs')
      const group = shape.localName === 'grpSp'
      const ink =
        !group &&
        (!paragraphs.length ||
          !!get(shape, 'spPr', 'solidFill') ||
          !!get(shape, 'spPr', 'blipFill') ||
          !!get(shape, 'spPr', 'gradFill') ||
          !!get(shape, 'spPr', 'pattFill') ||
          !!get(shape, 'spPr', 'ln', 'solidFill'))
      const entry = { id, parents, paragraphs, ink }
      if (id) {
        if (ids.has(id)) throw Error('Duplicate shape ID')
        ids.set(id, entry)
      }
      if (group) walk(shape, id ? [...parents, id] : parents, depth + 1)
      else all.push(entry)
    }
  }
  walk(root, [], 0)
  return { all, ids }
}

// Character ranges are safe only when they enclose complete paragraphs.
// Partial glyph drawing could alter wrapping and expose hidden text.
function paragraphOffsets(paragraphs: Element[]) {
  let pos = 0
  const offsets = [0]
  for (const p of paragraphs) {
    for (const child of children(p)) {
      if (child.localName === 'br') pos++
      else pos += get(child, 't')?.textContent?.length ?? 0
    }
    offsets.push(++pos)
  }
  return offsets
}

function states(root: Element, timeline: Timeline) {
  const { all, ids } = contents(root)
  let partial = timeline.partial
  const steps = new Map<number, Map<string, boolean>>()
  const offsets = new Map<string, number[]>()
  const hidden = new Set<string>(),
    seen = new Set<string>()
  let remaining = 16000
  for (const action of timeline.actions) {
    const { id, step, show, range } = action
    const shape = ids.get(id)
    if (!shape) {
      partial = true
      continue
    }
    const batch = steps.get(step) ?? new Map<string, boolean>()
    steps.set(step, batch)
    function set(key: string) {
      if (--remaining < 0) throw Error('Excessive slide targets')
      if (!seen.has(key) && show) hidden.add(key)
      seen.add(key)
      batch.set(key, show)
    }
    if (!range) set(id)
    else {
      let [first, last] = range
      if (action.characters) {
        if ((remaining -= shape.paragraphs.length) < 0) throw Error('Excessive character builds')
        const positions = offsets.get(id) ?? paragraphOffsets(shape.paragraphs)
        offsets.set(id, positions)
        first = positions.indexOf(first)
        const end = last
        last = positions.findIndex((pos) => end === pos - 1 || end === pos - 2) - 1
      }
      if (first < 0 || last < first || last >= shape.paragraphs.length) {
        partial = true
        continue
      }
      for (let i = first; i <= last; i++) set(paragraphKey(id, i))
    }
  }
  const builds: State[] = []
  if (!seen.size) return { builds, partial }
  const units: string[][] = []
  for (const { id, parents, paragraphs, ink } of all) {
    const ancestry = id ? [...parents, id] : parents
    if (ink) units.push(ancestry)
    for (const [i, p] of paragraphs.entries()) {
      if (!p.textContent?.trim()) continue
      units.push(id ? [...ancestry, paragraphKey(id, i)] : ancestry)
    }
  }
  if (
    steps.size > 512 ||
    (steps.size + 1) * (units.reduce((sum, unit) => sum + unit.length, 0) + seen.size) > 500000
  )
    throw Error('Excessive storyboard')
  let previous = ''
  // Automatic actions before the first click belong to the initial
  // state. Suppress changes hidden by an ancestor or a repeated action.
  for (const key of new Set([0, ...steps.keys()])) {
    for (const [target, show] of steps.get(key) ?? []) {
      if (show) hidden.delete(target)
      else hidden.add(target)
    }
    const signature = units.map((keys) => (keys.some((k) => hidden.has(k)) ? '0' : '1')).join('')
    if (signature === previous || (!builds.length && !signature.includes('1'))) continue
    builds.push(new Set(hidden))
    previous = signature
  }
  if (!builds.length) partial = true
  return { builds, partial }
}

export function storyboard(
  pkg: Parts,
  slides: string[],
  size: () => PageSize,
  draw: (index: number, page: PaintContext, hidden?: State) => Promise<void>,
  legacy?: Map<string, () => Timeline>,
): Storyboard | undefined {
  const frames: SlideFrame[] = [],
    masks: (State | undefined)[] = []
  let active = false,
    remaining = 10000,
    maskBudget = 500000
  for (const [slideIndex, path] of slides.entries()) {
    let builds: State[] = [],
      partial = false
    try {
      if (remaining <= 0 || maskBudget <= 0) throw Error('Storyboard limit reached')
      const slide = pkg.xml(path)
      const timing = get(slide, 'timing')
      const timeline = legacy?.get(path)?.() ?? (timing ? readTiming(timing) : undefined)
      if (timeline) {
        const root = get(slide, 'cSld', 'spTree')
        if (!root) throw Error('Missing slide tree')
        ;({ builds, partial } = states(root, timeline))
        maskBudget -= builds.reduce((sum, b) => sum + b.size, 0)
        if (builds.length > remaining || maskBudget < 0) throw Error('Excessive frames')
      }
    } catch {
      builds = []
      partial = true
    }
    if (builds.length === 1 && !builds[0].size) builds = []
    if (partial || builds.length) active = true
    if (!builds.length) {
      frames.push(partial ? { slideIndex, partial: true } : { slideIndex })
      masks.push(undefined)
    } else {
      remaining -= builds.length
      for (const [stepIndex, mask] of builds.entries()) {
        frames.push(partial ? { slideIndex, stepIndex, partial: true } : { slideIndex, stepIndex })
        masks.push(mask)
      }
    }
  }
  if (!active) return
  return {
    frames,
    ...pages(frames.length, size, (index, page) =>
      draw(frames[index].slideIndex, page, masks[index]),
    ),
  }
}
