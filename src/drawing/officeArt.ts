import type { Binary } from '../container/binary.js'
import { rgb, type LegacyParts } from '../container/legacy.js'
import { propertyArrays, type ArtRecord } from '../container/officeArt.js'

function resolveColor(value: number, scheme: string[]) {
  return value & 0x08000000 ? (scheme[value & 255] ?? scheme[1]) : rgb(value)
}

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export function rectangle(anchor: Binary, child: boolean): Rect | undefined {
  const short = anchor.length < 16
  if (anchor.length < 8) return
  const read = (i: number) => (short ? anchor.i16(i * 2) : anchor.i32(i * 4))
  const x = read(child ? 0 : 1),
    y = read(child ? 1 : 0)
  return { x, y, w: read(2) - x, h: read(3) - y }
}

export const presets: Record<number, string> = {
  1: 'rect',
  2: 'roundRect',
  3: 'ellipse',
  4: 'diamond',
  5: 'triangle',
  6: 'rtTriangle',
  7: 'parallelogram',
  8: 'trapezoid',
  9: 'hexagon',
  10: 'octagon',
  11: 'plus',
  12: 'star5',
  13: 'rightArrow',
  15: 'homePlate',
  19: 'arc',
  20: 'line',
  23: 'donut',
  32: 'line',
  33: 'bentConnector2',
  34: 'bentConnector3',
  37: 'curvedConnector2',
  38: 'curvedConnector3',
  55: 'chevron',
  56: 'pentagon',
  66: 'leftArrow',
  67: 'downArrow',
  68: 'upArrow',
  69: 'leftRightArrow',
  75: 'rect',
  85: 'leftBracket',
  86: 'rightBracket',
}

export function flag(opts: Map<number, number>, id: number, bit: number, fallback: boolean) {
  const value = opts.get(id) ?? 0
  return value & (bit << 16) ? !!(value & bit) : fallback
}

export function shapePaint(
  parts: LegacyParts,
  scheme: string[],
  picture: (id: number) => Uint8Array | undefined,
) {
  const add = parts.add.bind(parts)
  function fill(
    pr: Element,
    opts: Map<number, number>,
    defaultFill: boolean,
    group: ArtRecord[],
    frame = false,
  ) {
    const type = opts.get(384) ?? 0
    const fixed = (id: number, fallback = 0) => ((opts.get(id) ?? fallback) | 0) / 65536
    const percent = (n: number) => Math.round(Math.max(0, Math.min(1, n)) * 100000)
    const front = opts.get(385) ?? 0x08000004
    const back = opts.get(387) ?? 0x08000000
    const opacity = fixed(386, 65536),
      backOpacity = fixed(388, 65536)
    function ink(parent: Element, color: number, alpha: number) {
      // OfficeArt system colors may derive a shade from the current fill.
      const source = color & 255
      const derived = color & 0x10000000 && (source === 0xf0 || source === 0xf5)
      const base = derived ? (source === 0xf0 ? front : back) : color
      const node = add(parent, 'srgbClr', { val: resolveColor(base, scheme) })
      const operation = (color >>> 8) & 15
      if (derived && (operation === 1 || operation === 2))
        add(node, operation === 1 ? 'shade' : 'tint', {
          val: percent(((color >>> 16) & 255) / 255),
        })
      if (alpha !== 1) add(node, 'alpha', { val: percent(alpha) })
    }
    // Picture frames use pib independently of the shape's fill properties.
    const pib = opts.get(260)
    const photo = pib && (frame || !opts.has(384)) && picture(pib)
    if (photo) {
      const node = parts.image(pr, photo)
      const crop = (id: number) => Math.round(fixed(id) * 100000)
      add(node, 'srcRect', { t: crop(256), b: crop(257), l: crop(258), r: crop(259) })
      return
    }
    if (type === 9 || !flag(opts, 447, 16, defaultFill || opts.has(385) || type !== 0)) {
      add(pr, 'noFill')
      return
    }
    if (type === 1 || type === 2 || type === 3) {
      const index = opts.get(390)
      const image = index && picture(index)
      // Pattern BLIPs are monochrome masks. Never recolor a stale photograph.
      const mask =
        image && image.length >= 54 && image[0] === 66 && image[1] === 77 && image[28] === 1
      if (image && (type !== 1 || mask)) {
        const node = parts.image(pr, image)
        const blip = node.firstElementChild!
        if (type === 1) {
          const duo = add(blip, 'duotone')
          ink(duo, front, opacity)
          ink(duo, back, backOpacity)
        } else if (opacity !== 1) add(blip, 'alphaModFix', { amt: percent(opacity) })
        add(node, type === 3 ? 'stretch' : 'tile')
        return
      }
      if (type === 1) {
        const pattern = add(pr, 'pattFill', { prst: 'diagCross' })
        ink(add(pattern, 'fgClr'), front, opacity)
        ink(add(pattern, 'bgClr'), back, backOpacity)
        return
      }
    }
    if (type >= 4 && type <= 8) {
      const gradient = add(pr, 'gradFill')
      const list = add(gradient, 'gsLst')
      const radial = type === 5 || type === 6
      const stops = propertyArrays(group).get(407)
      const colors: [number, number][] = []
      if (stops && stops.u16(4) === 8) {
        const count = Math.min(stops.u16(0), 4096)
        for (let i = 6; i + 8 <= stops.length && colors.length < count; i += 8)
          colors.push([stops.u32(i + 4) / 65536, stops.u32(i)])
      }
      if (colors.length < 2) colors.splice(0, colors.length, [0, front], [1, back])
      const focus = Math.max(-1, Math.min(1, ((opts.get(396) ?? 0) | 0) / 100))
      for (const [pos, color] of colors) {
        const alpha = opacity + (backOpacity - opacity) * pos
        const stop = (p: number) => ink(add(list, 'gs', { pos: percent(p) }), color, alpha)
        // OfficeArt starts with the back color at the focal point.
        const t = !radial && focus < 0 ? pos : 1 - pos
        const center = Math.abs(focus)
        if (center > 0 && center < 1 && !radial) {
          stop(t * center)
          stop(1 - t * (1 - center))
        } else stop(center === 1 && !radial ? 1 - t : t)
      }
      if (radial) {
        const path = add(gradient, 'path', { path: type === 5 ? 'rect' : 'circle' })
        const coord = (id: number) => percent(opts.has(id) ? fixed(id) : type === 6 ? 0.5 : 0)
        add(path, 'fillToRect', {
          l: coord(397),
          t: coord(398),
          r: 100000 - coord(399),
          b: 100000 - coord(400),
        })
      } else
        add(gradient, 'lin', {
          ang: Math.round((90 - fixed(395)) * 60000),
          scaled: type === 7 ? 1 : 0,
        })
      return
    }
    ink(add(pr, 'solidFill'), front, opacity)
  }

  function outline(pr: Element, opts: Map<number, number>, enabled: boolean) {
    // Line colour alone can be stored even on text boxes with no stroke.
    const drawLine = flag(opts, 511, 8, enabled)
    if (drawLine && opts.get(449) !== 0) {
      const ln = add(pr, 'ln', { w: opts.get(459) ?? 12700 })
      const lineColor = add(add(ln, 'solidFill'), 'srgbClr', {
        val: resolveColor(opts.get(448) ?? 0x08000001, scheme),
      })
      if (opts.has(449))
        add(lineColor, 'alpha', { val: Math.round((opts.get(449)! * 100000) / 65536) })
      const dash = opts.get(462)
      if (dash)
        add(ln, 'prstDash', {
          val: [
            'solid',
            'sysDash',
            'sysDot',
            'sysDashDot',
            'sysDashDotDot',
            'dot',
            'dash',
            'lgDash',
            'dashDot',
            'lgDashDot',
            'lgDashDotDot',
          ][dash],
        })
      for (const [key, id] of [
        ['headEnd', 464],
        ['tailEnd', 465],
      ] as const)
        if (opts.has(id))
          add(ln, key, {
            type: ['none', 'triangle', 'stealth', 'diamond', 'oval', 'arrow'][opts.get(id)!],
          })
    }
  }
  return { fill, outline }
}
