import type { Binary } from '../../container/binary.js'
import { logicalFont, textOut, type Font, type TextState } from './wmfText.js'
import { maskedDib, solidBlt } from '../metafile.js'
import { rgb } from '../../container/legacy.js'

export type Pair = [number, number]
export type Frame = [number, number, number, number]
type Tool =
  | { kind: 'brush'; color?: string }
  | { kind: 'pen'; color?: string; width: number; style: number }
  | Font
  | { kind: 'region'; path: Path2D }
  | { kind: 'other' }

export function pen(style: number, width: number, color: number): Tool {
  return {
    kind: 'pen',
    color: (style & 15) === 5 ? undefined : '#' + rgb(color),
    width: Math.abs(width),
    style: style & 15,
  }
}
export function brush(style: number, color: number): Tool {
  return { kind: 'brush', color: style === 0 ? '#' + rgb(color) : undefined }
}
function stock(id: number) {
  if (id <= 5) return brush(id === 5 ? 1 : 0, [0xffffff, 0xc0c0c0, 0x808080, 0x404040, 0][id])
  if (id <= 8) return pen(id === 8 ? 5 : 0, 0, id === 6 ? 0xffffff : 0)
}

interface State extends TextState {
  origin: Pair
  extent?: Pair
  viewport: Pair
  size?: Pair
  world: DOMMatrix
  regions: Path2D[]
  pen: Tool
  brush: Tool
  rule: CanvasFillRule
}

export class Surface {
  private tools = new Map<number, Tool>()
  private next = 0
  private stack: State[] = []
  private canvas = document.createElement('canvas')
  private c: CanvasRenderingContext2D
  private painted = false
  private draws = 0
  private clips = 0
  private pixels = 8000000
  private masks = 256
  private characters = 65536
  state: State = {
    origin: [0, 0],
    viewport: [0, 0],
    world: new DOMMatrix(),
    current: [0, 0],
    font: logicalFont(),
    textColor: '#000000',
    background: '#ffffff',
    opaque: true,
    align: 0,
    extra: 0,
    regions: [],
    pen: pen(0, 0, 0),
    brush: brush(0, 0xffffff),
    rule: 'evenodd',
  }
  constructor(
    private frame: Frame,
    private emf: boolean,
  ) {
    const [, , w, h] = frame
    if (!(w > 0 && h > 0)) throw Error('Invalid metafile bounds')
    const scale = Math.min(2048 / Math.max(w, h), Math.sqrt(2_000_000 / (w * h)))
    this.canvas.width = Math.max(1, Math.floor(w * scale))
    this.canvas.height = Math.max(1, Math.floor(h * scale))
    const context = this.canvas.getContext('2d')
    if (!context) throw Error('Canvas unavailable')
    this.c = context
    this.c.save()
  }
  create(tool: Tool, index?: number) {
    const id = index ?? this.next
    if (id >= 8192) throw Error('Excessive metafile objects')
    this.tools.set(id, tool)
    while (this.tools.has(this.next)) this.next++
  }
  remove(id: number) {
    if (this.tools.delete(id)) this.next = Math.min(id, this.next)
  }
  select(id: number) {
    const flag = this.emf ? 0x80000000 : 0x8000
    const tool = id >= flag ? stock(id - flag) : this.tools.get(id)
    if (tool?.kind === 'font') this.state.font = tool
    else if (tool?.kind === 'pen' || tool?.kind === 'brush') this.state[tool.kind] = tool
  }
  selectClip(id: number) {
    const tool = this.tools.get(id)
    // Index zero is also a valid region handle. A null selection with
    // no such region restores the original playback clip.
    if (tool?.kind === 'region') this.clip(tool.path, true)
    else if (id === 0) this.clip(undefined, true)
  }
  text(r: Binary, extended: boolean) {
    if (r.length < (this.emf ? 60 : extended ? 14 : 12)) return
    const length = this.emf ? r.u32(44) : r.i16(extended ? 10 : 6)
    if (length < 0 || length > 8192) return
    if ((this.characters -= length) < 0 || ++this.draws > 20000)
      throw Error('Excessive metafile text')
    this.map()
    this.c.save()
    try {
      if (textOut(this.c, this.state, r, extended, length, this.emf)) this.painted = true
    } finally {
      this.c.restore()
    }
  }
  masked(mask: Binary, ink: Binary) {
    const area = ink.i32(40) * ink.i32(44)
    if (area <= 0 || area > this.pixels || --this.masks < 0) return
    this.pixels -= area
    const image = maskedDib(mask, ink)
    if (!image) return
    if (++this.draws > 20000) throw Error('Excessive metafile draws')
    const source = document.createElement('canvas')
    source.width = image.width
    source.height = image.height
    const context = source.getContext('2d')
    if (!context) return
    context.putImageData(image, 0, 0)
    this.map()
    this.c.drawImage(source, ink.i32(24), ink.i32(28), ink.i32(72), ink.i32(76))
    this.painted = true
  }
  bitBlt(r: Binary) {
    const { brush } = this.state
    const color = solidBlt(r.u32(40), brush.kind === 'brush' ? brush.color : undefined)
    if (!color) return
    if (++this.draws > 20000) throw Error('Excessive metafile draws')
    this.map()
    this.c.fillStyle = color
    this.c.fillRect(r.i32(24), r.i32(28), r.i32(32), r.i32(36))
    this.painted = true
  }
  save() {
    if (this.stack.length >= 64) throw Error('Excessive metafile state depth')
    this.stack.push({ ...this.state })
  }
  restore(level: number) {
    const target = level < 0 ? this.stack.length + level : level - 1
    if (target < 0 || target >= this.stack.length) return
    const old = this.state.regions
    this.state = this.stack[target]
    this.stack.length = target
    if (old !== this.state.regions) this.restoreClips()
  }
  // Translate logical coordinates through the window, viewport, and
  // device bounds. A placeable WMF supplies its own playback viewport.
  private map() {
    const [x, y, w, h] = this.frame
    const { origin, extent, viewport, size, world } = this.state
    const viewportSize = size ?? (this.emf || !extent ? extent : [w, h])
    const sx = extent && viewportSize ? viewportSize[0] / extent[0] : 1
    const sy = extent && viewportSize ? viewportSize[1] / extent[1] : 1
    const tx = viewport[0] - (this.emf || !extent || size ? x : 0) - origin[0] * sx
    const ty = viewport[1] - (this.emf || !extent || size ? y : 0) - origin[1] * sy
    const transform = new DOMMatrix()
      .scale(this.canvas.width / w, this.canvas.height / h)
      .translate(tx, ty)
      .scale(sx, sy)
      .multiply(world)
    if (
      ![transform.a, transform.b, transform.c, transform.d, transform.e, transform.f].every(
        (v) => Number.isFinite(v) && Math.abs(v) <= 1e7,
      )
    )
      throw Error('Invalid metafile transform')
    this.c.setTransform(transform)
    return Math.max(Math.abs(sx), Math.abs(sy))
  }
  draw(path: Path2D, fill: boolean) {
    if (++this.draws > 20000) throw Error('Excessive metafile draws')
    const { brush, pen, rule } = this.state,
      c = this.c
    const scale = this.map()
    if (fill && brush.kind === 'brush' && brush.color) {
      c.fillStyle = brush.color
      c.fill(path, rule)
      this.painted = true
    }
    if (pen.kind === 'pen' && pen.color && scale) {
      c.strokeStyle = pen.color
      c.lineWidth = pen.width || 1 / scale
      const dash = [[], [4, 2], [1, 2], [4, 2, 1, 2], [4, 2, 1, 2, 1, 2]][pen.style] ?? []
      c.setLineDash(dash.map((d) => d * c.lineWidth))
      c.stroke(path)
      this.painted = true
    }
  }
  private restoreClips() {
    this.c.restore()
    this.c.save()
    for (const region of this.state.regions) this.c.clip(region)
  }
  clip(path?: Path2D, replace = false) {
    if (++this.clips > (this.emf ? 128 : 4096) || (!replace && this.state.regions.length >= 128))
      throw Error('Excessive metafile clips')
    if (replace) {
      this.state.regions = []
      this.restoreClips()
    }
    if (!path) return
    this.map()
    // Preserve the region in device space even if the window later changes.
    const region = new Path2D()
    region.addPath(path, this.c.getTransform())
    this.state.regions = [...this.state.regions, region]
    this.c.resetTransform()
    this.c.clip(region)
  }
  result() {
    if (this.painted) return createImageBitmap(this.canvas)
  }
}
