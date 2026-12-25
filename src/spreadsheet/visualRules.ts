import { attr, children, get, yes, type NodeRef } from '../container/package.js'
import { threshold } from './gradient.js'
import { axisImage, barImage, iconImage, type Visual } from './visuals.js'

type Paint = (value: number) => Visual

// MS-XLSX §§2.6.26–30. Both cfvo@val and x14's xm:f can hold
// numeric constants. Do not interpret expressions or resolve links.
function stop(node: Element, data: number[]) {
  const type = attr(node, 'type')
  if (type === 'autoMin') return Math.min(0, data[0])
  if (type === 'autoMax') return Math.max(0, data[data.length - 1])
  const raw = (attr(node, 'val') ?? get(node, 'f')?.textContent)?.trim()
  const value = raw ? Number(raw) : NaN
  if ((type === 'percent' || type === 'percentile') && (value < 0 || value > 100)) return NaN
  if (type !== 'min' && type !== 'max' && !Number.isFinite(value)) return NaN
  return threshold({ type, value }, data)
}

export function iconRule(set: NodeRef, data: number[]): Paint | undefined {
  if (!set || !data.length || yes(attr(set, 'custom'))) return
  const name = attr(set, 'iconSet') ?? '3TrafficLights1'
  if (
    !/^(?:[345]Arrows(?:Gray)?|3(?:Flags|TrafficLights[12]|Signs|Symbols2?)|4(?:RedToBlack|TrafficLights)|[45]Rating|5Quarters)$/.test(
      name,
    )
  )
    return
  const controls = children(set, 'cfvo')
  if (controls.length !== Number(name[0])) return
  // The first control is a placeholder. The others separate adjacent icons.
  const cuts = controls
    .slice(1)
    .map((n) => ({ bound: stop(n, data), inclusive: yes(attr(n, 'gte') ?? '1') }))
  if (cuts.some(({ bound }, i) => !Number.isFinite(bound) || (i > 0 && bound < cuts[i - 1].bound)))
    return
  const show = yes(attr(set, 'showValue') ?? '1')
  const icons = controls.map((_, i) => ({ show, image: iconImage(name, i, controls.length) }))
  if (yes(attr(set, 'reverse'))) icons.reverse()
  return (value) => {
    let index = 0
    for (const { bound, inclusive } of cuts) {
      if (value < bound || (value === bound && !inclusive)) break
      index++
    }
    return icons[index]
  }
}

export function barRule(
  base: NodeRef,
  extension: NodeRef,
  data: number[],
  color: (n: NodeRef) => string | undefined,
  rtl: boolean,
): Paint | undefined {
  const bar = extension ?? base
  if (!bar || !data.length) return
  const controls = children(bar, 'cfvo')
  if (controls.length !== 2) return
  const [low, high] = controls.map((n) => stop(n, data))
  if (low > high) return
  const min = Number(attr(bar, 'minLength') ?? 10),
    max = Number(attr(bar, 'maxLength') ?? 90)
  if (!Number.isInteger(min) || !Number.isInteger(max) || min < 0 || min > max || max > 100) return
  const rgb = (node: NodeRef) => {
    const value = color(node)
    if (value && /^#[0-9a-f]{6}$/i.test(value)) return value
  }
  const positive = rgb(get(bar, 'fillColor')) ?? rgb(get(base, 'color'))
  if (!positive) return
  const negative = yes(attr(bar, 'negativeBarColorSameAsPositive'))
    ? positive
    : (rgb(get(bar, 'negativeFillColor')) ?? positive)
  const gradient = yes(attr(bar, 'gradient') ?? '1')
  const show = yes(attr(bar, 'showValue') ?? attr(base, 'showValue') ?? '1')
  const direction = attr(bar, 'direction') ?? 'context'
  const flip = direction === 'rightToLeft' || (direction === 'context' && rtl)
  const position = attr(bar, 'axisPosition') ?? 'automatic'
  // Project the thresholds onto the cell. A centered axis uses a
  // common scale for both signs; an automatic axis sits at zero.
  const magnitude = Math.max(-low, high)
  const from = position === 'middle' ? -magnitude : low
  const to = position === 'middle' ? magnitude : high
  if (!Number.isFinite(to - from)) return
  const project = (value: number) => Math.min(1, Math.max(0, (value - from) / (to - from)))
  const axis = position === 'none' || from >= 0 ? 0 : to <= 0 ? 1 : project(0)
  const origin = flip ? 1 - axis : axis
  const split = axis > 0 && axis < 1
  const line = split ? axisImage(origin, rgb(get(bar, 'axisColor')) ?? '#000000') : undefined
  return (value) => {
    // ISO 29500 §18.3.1.28 interpolation on each side of zero.
    const x = to === from ? 1 - axis : project(value)
    const left = x < axis || axis === 1
    const span = left ? axis : 1 - axis
    const length =
      value === 0 && (split || low === high)
        ? 0
        : (span * min + Math.abs(x - axis) * (max - min)) / 100
    const tip = origin + (left !== flip ? -length : length)
    return {
      show,
      axis: line,
      image: barImage(origin, tip, value < 0 ? negative : positive, gradient),
    }
  }
}
