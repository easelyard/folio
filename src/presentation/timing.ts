import { attr, children, get, yes } from '../container/package.js'

export interface Action {
  step: number
  id: string
  show: boolean
  range?: [number, number]
  characters?: boolean
}
export interface Timeline {
  actions: Action[]
  partial: boolean
}

const behaviors = new Set([
  'set',
  'anim',
  'animEffect',
  'animMotion',
  'animRot',
  'animScale',
  'animClr',
])
const clickTypes = new Set(['clickEffect', 'clickPar'])
const unsupported = new Set([
  'audio',
  'video',
  'cmd',
  'excl',
  'animMotion',
  'animRot',
  'animScale',
  'animClr',
])

function visibility(node: Element) {
  if (node.localName === 'set') {
    const name = get(node, 'cBhvr', 'attrNameLst', 'attrName')?.textContent
    if (name && name !== 'style.visibility') return
    const v = attr(get(node, 'to', 'strVal'), 'val') ?? get(node, 'to', 'strVal')?.textContent
    if (v === 'visible' || v === 'hidden') return v === 'visible'
  }
  if (node.localName === 'animEffect') {
    const transition = attr(node, 'transition')
    if (transition === 'in' || transition === 'out') return transition === 'in'
  }
}

// Start conditions are alternatives. PowerPoint can pair its indefinite click
// wait with the start of the enclosing main sequence for the opening group.
function openingGroup(main: Element) {
  const id = attr(main, 'id') ?? ''
  if (!/^\d{1,10}$/.test(id) || Number(id) > 0xffffffff) return
  const [first] = children(get(main, 'childTnLst'))
  if (first?.localName !== 'par') return
  const group = get(first, 'cTn')
  if (attr(group, 'nodeType') !== 'clickPar') return
  const lists = children(group, 'stCondLst')
  if (lists.length !== 1) return
  const start = children(lists[0])
  if (start.length !== 2 || start.some((n) => n.localName !== 'cond')) return
  const wait = start.find((n) => attr(n, 'evt') === undefined)
  const begin = start.find((n) => attr(n, 'evt') === 'onBegin')
  if (
    attr(wait, 'delay') === 'indefinite' &&
    children(wait).length === 0 &&
    attr(begin, 'delay') === '0' &&
    children(begin).length === 1 &&
    attr(get(begin, 'tn'), 'val') === id
  )
    return group
}

// ECMA-376 §19.5. Reduce the main sequence to visibility at click
// boundaries. Timed interpolation and interactive sequences are not played.
export function readTiming(timing: Element): Timeline {
  const actions: Action[] = []
  let step = 0,
    partial = false,
    remaining = 16000
  function visit(node: Element, depth: number, preset?: string, opening?: Element) {
    if (depth > 48 || --remaining < 0 || actions.length >= 1024)
      throw Error('Excessive slide timing')
    const kind = node.localName
    if (unsupported.has(kind)) partial = true
    const common = kind === 'cTn' ? node : get(node, 'cBhvr', 'cTn')
    if (common) {
      const type = attr(common, 'nodeType') ?? ''
      const start = children(get(common, 'stCondLst'), 'cond')
      if (type === 'mainSeq') opening = openingGroup(common)
      const onOpen = step === 0 && common === opening
      const triggered = start.some(
        (n) =>
          get(n, 'tgtEl', 'spTgt') ||
          ['onMouseOver', 'onMouseOut', 'onDblClick', 'onStopAudio', 'onBegin', 'onEnd'].includes(
            attr(n, 'evt') ?? '',
          ),
      )
      if (type === 'interactiveSeq' || (triggered && !onOpen)) {
        partial = true
        return
      }
      // ECMA-376 cTn.repeatCount is measured in thousandths of one iteration.
      const repeat = attr(common, 'repeatCount')
      if (
        yes(attr(common, 'autoRev')) ||
        (repeat !== undefined && !/^\+?0*1000$/.test(repeat.trim())) ||
        attr(common, 'repeatDur')
      ) {
        partial = true
        return
      }
      const click =
        clickTypes.has(type) ||
        (!['withEffect', 'afterEffect', 'withGroup', 'afterGroup', 'tmRoot', 'mainSeq'].includes(
          type,
        ) &&
          start.some((n) => attr(n, 'evt') === 'onClick' || attr(n, 'delay') === 'indefinite'))
      if (click && !onOpen) step++
      preset = attr(common, 'presetClass') ?? preset
      if (preset && !['entr', 'exit'].includes(preset)) {
        partial = true
        return
      }
    }
    if (behaviors.has(kind)) {
      const target = get(node, 'cBhvr', 'tgtEl', 'spTgt')
      const id = attr(target, 'spid')
      const show =
        visibility(node) ?? (preset === 'entr' ? true : preset === 'exit' ? false : undefined)
      if (!id || !/^\d{1,10}$/.test(id) || show === undefined) {
        partial = true
        return
      }
      const tx = get(target, 'txEl')
      const range = get(tx, 'pRg') ?? get(tx, 'charRg')
      if (
        (tx && !range) ||
        get(target, 'graphicEl') ||
        get(target, 'oleChartEl') ||
        get(target, 'bg') ||
        get(target, 'subSp')
      ) {
        partial = true
        return
      }
      const action: Action = { id, step, show }
      if (range) {
        const a = Number(attr(range, 'st')),
          b = Number(attr(range, 'end'))
        if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || a < 0 || b < a) {
          partial = true
          return
        }
        action.range = [a, b]
        action.characters = range.localName === 'charRg'
      }
      actions.push(action)
      return
    }
    const before = actions.length
    for (const child of children(node)) visit(child, depth + 1, preset, opening)
    if (
      kind === 'cTn' &&
      (attr(node, 'presetClass') || clickTypes.has(attr(node, 'nodeType') ?? '')) &&
      before === actions.length
    )
      partial = true
  }
  const list = get(timing, 'tnLst')
  if (list) visit(list, 0)
  const targets = new Set(actions.map((a) => a.id))
  const textTargets = new Set(actions.filter((a) => a.range).map((a) => a.id))
  for (const build of children(get(timing, 'bldLst'))) {
    const id = attr(build, 'spid') ?? ''
    if (
      build.localName !== 'bldP' ||
      !targets.has(id) ||
      (attr(build, 'build') === 'p' && !textTargets.has(id))
    )
      partial = true
  }
  return { actions, partial }
}
