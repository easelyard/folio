import type { Cell } from '../api.js'
import { embeddedFaces } from '../fonts/family.js'
import type { MeasuredFont } from '../fonts/metrics.js'
import { fontAvailable } from '../render/advances.js'
import {
  cellFont,
  displayText,
  richCells,
  wrapScale,
  wrapTrack,
  type CellRun,
} from './typography.js'

// Cell styles already contain the resolved CSS family. Match it only against
// this workbook's loaded faces and the final upright weight of the cell.
function deviceGrid(
  c: CanvasRenderingContext2D,
  font: MeasuredFont,
  em: number,
  aliases?: ReadonlyMap<string, string>,
) {
  const faces = aliases && embeddedFaces.get(aliases)
  if (!faces) return
  for (const [key, variants] of faces) {
    if (aliases.get(key) !== font.identity.name) continue
    const advance = variants.get(font.identity.bold ? 'embedBold' : 'embedRegular')?.deviceAdvance
    if (!advance) return
    const digits = Array.from('0123456789', (ch) => advance(em, ch) ?? 0)
    if (digits.some((width) => !width)) return
    const margin = Math.ceil(Math.max(...digits) / 4)
    const offsets = new Map<string, number>()
    const offset = (ch: string) => {
      const saved = offsets.get(ch)
      if (saved !== undefined) return saved
      const width = advance(em, ch)
      if (!width) return
      c.font = font.face
      const natural = c.measureText(ch).width
      if (!(natural > 0 && Number.isFinite(natural))) return
      const delta = width / 2 - natural
      offsets.set(ch, delta)
      return delta
    }
    return { margin, offset }
  }
}

// Preserve each word's advance and intervening spaces independently. CSS
// still owns the breaks, including after a resize. Require complete coverage.
function deviceRuns(text: string, offset: (ch: string) => number | undefined, budget: number) {
  const runs: CellRun[] = []
  for (const [label] of text.matchAll(/ +|\n|[^ \n]+/g)) {
    if (runs.length >= budget) return
    let delta = 0
    if (label !== '\n') {
      for (const ch of label) {
        const d = offset(ch)
        if (d === undefined) return
        delta += d
      }
    }
    runs.push({ text: label, style: { letterSpacing: delta / label.length + 'px' } })
  }
  return runs
}

// Use design advances at a large em, independent of the display size.
// Windows snaps each unkerned advance to the half-pixel worksheet grid.
function gridFont(
  c: CanvasRenderingContext2D,
  font: MeasuredFont,
  primary: string,
  mdw: number,
  aliases?: ReadonlyMap<string, string>,
) {
  const { name, family, bold } = font.identity
  // A face can provide reliable advances without a Windows height profile.
  // Probe the selected CSS face, including weight, without its fallback stack.
  const large = primary.replace(/[\d.]+px/, '2048px')
  if (!fontAvailable(c, large + ', ')) return
  const fixed = family === 'MS Gothic' || family === 'MS Mincho'
  if (fixed) {
    // Undo wrapCell's scale before rounding. These fixed-width faces
    // round a half-em before doubling, then add one unit for bold.
    const em = Math.round((2 * font.size) / wrapScale(mdw))
    const half = Math.round(em / 2)
    const extra = Number(bold)
    return { margin: Math.ceil((half + extra) / 4), advance: () => 2 * half + extra }
  }

  const em = Math.round(2 * font.size)
  if (em < 18 || em > 60) return
  c.font = large
  const read = (ch: string) => c.measureText(ch).width
  let simulated = false
  if (bold) {
    // Simulated bold preserves proportional advances or adds a uniform
    // overhang. A genuine change of weight supplies its own advances.
    const narrow = read('i'),
      wide = read('W'),
      digit = read('0')
    c.font = large.replace(/^bold /, '')
    const delta = narrow - read('i')
    simulated =
      narrow !== wide && delta >= 0 && wide - read('W') === delta && digit - read('0') === delta
    if (!simulated) c.font = large
  }
  const source = c.font
  const widths = new Map<string, number>()
  // In this range Windows adds one unit for simulated bold, reducing
  // the design em by one above 50 ppem.
  const design = simulated && em > 50 ? em - 1 : em
  // Across 18–60 ppem, GDI rounds regular Times lowercase down most
  // strongly. Its capitals and regular Arial lowercase fall between
  // floor and nearest on average.
  const times = !bold && /^Times New Roman$/i.test(name)
  const arial = !bold && /^Arial$/i.test(name)
  function advance(ch: string) {
    const prior = widths.get(ch)
    if (prior !== undefined) return prior
    c.font = source
    const raw = (read(ch) * design) / 2048
    const lower = ch >= 'a' && ch <= 'z'
    let value = Math.round(raw) + Number(simulated)
    if (times && lower) value = Math.floor(raw)
    else if ((arial && lower) || (times && ch >= 'A' && ch <= 'Z'))
      value = (Math.floor(raw) + value) / 2
    widths.set(ch, value)
    return value
  }
  const margin = Math.ceil(Math.max(...Array.from('0123456789', advance)) / 4)
  return { margin, advance, device: deviceGrid(c, font, em, aliases) }
}

// Called within the workbook's bounded plain-text row fitting pass.
// Preserve the original strings and let CSS choose the line breaks.
export function wrapSpacing(
  mdw: number,
  aliases: ReadonlyMap<string, string> | undefined,
  budget: number,
) {
  const track = wrapTrack(mdw)
  const cache = new Map<string, ReturnType<typeof gridFont>>()
  let canvas: CanvasRenderingContext2D | null | undefined
  return (cell: Cell) => {
    const { style } = cell
    if (
      !track ||
      !style?.fontSize ||
      !style.fontFamily ||
      style.fontStyle === 'italic' ||
      style.paddingLeft ||
      style.paddingRight ||
      style.borderLeft ||
      style.borderRight ||
      style.letterSpacing ||
      cell.numberKind
    )
      return
    const font = cellFont(style)
    const fixed = font.identity.family === 'MS Gothic' || font.identity.family === 'MS Mincho'
    if (fixed !== (style.fontKerning === 'none')) return
    const text = cell.text.replace(/[\r\n]/g, '')
    const supported = fixed ? /^[\u3000-\u3096\u30a0-\u30ff\u3400-\u9fff]+$/ : /^[ -~\u00a0]+$/
    if (!text.trim() || !supported.test(text)) return

    let margin, spacing
    try {
      if (canvas === undefined) canvas = document.createElement('canvas').getContext('2d')
      if (!canvas || !('letterSpacing' in canvas)) return
      canvas.fontKerning = 'none'
      const primary = font.face.split(',', 1)[0]
      if (!cache.has(primary) && cache.size < 128)
        cache.set(primary, gridFont(canvas, font, primary, mdw, aliases))
      const metrics = cache.get(primary)
      if (!metrics) return
      const device = metrics.device
      const runs =
        device && deviceRuns(displayText(cell.text), device.offset, Math.min(4096, budget))
      if (device && runs) {
        margin = device.margin
        const first = runs[0].style.letterSpacing
        if (runs.every((run) => run.style.letterSpacing === first)) spacing = first
        else {
          budget -= runs.length
          richCells.set(cell, runs)
          spacing = '0px'
        }
      } else {
        margin = metrics.margin
        let target = 0
        for (const ch of text) {
          const units = metrics.advance(ch)
          if (!(units > 0 && Number.isFinite(units))) return
          target += units
        }
        canvas.font = font.face
        const natural = canvas.measureText(text).width
        if (!(natural > 0 && Number.isFinite(natural))) return
        spacing = (target / 2 - natural) / text.length + 'px'
      }
    } catch {
      // Some browser policies permit DOM layout but block text metrics.
      canvas = null
      return
    }

    // Only the quarter-digit margins are fixed. The single grid track
    // follows the available width even after a column resize or reset.
    const align = style.textAlign
    cell.style = {
      ...style,
      gridTemplateColumns: track(cell),
      justifyContent: align === 'right' ? 'end' : align === 'center' ? 'center' : 'start',
      fontKerning: 'none',
      letterSpacing: spacing,
      paddingLeft: margin / 2 + 'px',
      paddingRight: margin / 2 + 'px',
    }
  }
}
