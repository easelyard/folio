import type { Cell, Sheet } from '../api.js'
import { fallbackCell } from '../fonts/fallback.js'
import {
  fontIdentity,
  metricFace,
  sourceCell,
  sourceMetrics,
  type FontIdentity,
  type MeasuredFont,
} from '../fonts/metrics.js'
import { measureAdvance, setTextFont } from '../render/advances.js'

type Style = Partial<CSSStyleDeclaration>
const defaultFamily = 'Arial, "Microsoft YaHei", sans-serif'

// Workbooks often retain unused formats and strings. Resolve each entry
// only on first use so stale fonts need no measurements or diagnostics.
export function indexedLookup<T, R>(entries: T[], read: (entry: T, index: number) => R) {
  const cache: R[] = []
  return (index: number) => {
    const entry = entries[index]
    if (entry !== undefined) return (cache[index] ??= read(entry, index))
  }
}

// Excel lays out the grid in half pixels. The em is rounded before the
// advances and the vertical font metrics are converted to grid units.
export const gridEm = (points: number) => Math.round((points * 8) / 3)

// Stored row heights use points in XML and twentieths of a point in BIFF.
// Truncate only after conversion, keeping the original half-pixel boundary.
export const rowPixels = (points: number) =>
  Math.max(0, Math.min(1000, Math.floor((points * 8) / 3) / 2))

// The line pitch includes space above and below the ink and one grid unit.
// Round Windows ascent and descent separately where available. The extra
// leading is specific to spreadsheet rows and scales with the font size.
export function rowMetrics(
  name: string,
  points: number,
  aliases?: ReadonlyMap<string, string>,
  bold = false,
  italic = false,
): { pitch: number; below?: number; estimated?: true } | undefined {
  if (name.length > 100) return
  const identity = fontIdentity(name, aliases, bold, italic)
  const selected = metricFace(identity)
  const family = selected.family
  const em = gridEm(points)
  const units = (ratio: number) => Math.round(em * ratio)
  type Bounds = { ascent: number; leading: number }
  const measured = (face: Bounds, height: number, adjustment = 0) => ({
    pitch: (height + 1) / 2,
    below: units(face.leading - face.ascent + adjustment) / 2,
  })
  const bounds = (face: Bounds, gap: number, sides = 1) =>
    measured(face, units(face.ascent) + units(face.leading - face.ascent) + sides * units(gap))
  if (identity.embedded) return bounds(identity.embedded, 0)
  switch (family) {
    case 'SimSun':
    case 'NSimSun':
    case 'SimHei':
    case 'FangSong':
    case 'KaiTi': {
      // Split external leading evenly after reserving one grid unit.
      // Each side rounds down to a whole half-pixel.
      const face = sourceMetrics[family]
      const descent = units(face.leading - face.ascent)
      const pad = Math.max(0, Math.floor((units(face.externalLeading) - 1) / 2))
      return { pitch: (em + descent + 2 * pad + 1) / 2, below: (descent + pad) / 2 }
    }
    case 'Calibri':
      return bounds(sourceMetrics.Calibri, 1 - sourceMetrics.Calibri.ascent)
    case 'Aptos':
    case 'Aptos Narrow':
    case 'Aptos Display':
      return measured(sourceMetrics.Aptos, units(sourceMetrics.Aptos.leading + 0.05))
    case 'Arial': {
      const face = sourceMetrics.Arial
      // The design bounds are common to all four faces. Approximate
      // their separately rounded bottom leading from the measured
      // spreadsheet pitches. One grid unit sits above the shared em.
      const descent = face.leading - face.ascent
      const gap = face.externalLeading
      const below = italic
        ? bold
          ? units(descent - gap / 2) + units(gap)
          : units(descent + 0.75 * gap)
        : bold
          ? units(4 * gap) + units(descent / 2)
          : units(descent + 2 * gap) - units(descent / 4)
      return { pitch: (em + below + 1) / 2, below: below / 2 }
    }
    case 'Verdana':
      return measured(sourceMetrics[family], units(sourceMetrics[family].leading - 0.015), -0.015)
    case 'Times New Roman':
      return measured(
        sourceMetrics[family],
        units(sourceMetrics[family].leading + sourceMetrics[family].externalLeading + 0.094),
      )
    case 'Lucida Sans Typewriter':
      return bounds(sourceMetrics[family], sourceMetrics[family].externalLeading + 0.035)
    case 'MS PMincho':
    case 'Microsoft JhengHei': {
      // Excel reserves the em above the baseline for these faces.
      const face = sourceMetrics[family]
      return measured(face, em + units(face.leading - face.ascent))
    }
    case 'MS Gothic':
    case 'MS PGothic':
    case 'MS Mincho':
      return { pitch: (units(1.145) + 1) / 2 }
    case 'Meiryo':
    case 'Meiryo UI':
      return bounds(sourceMetrics.Meiryo, 0.06)
    case 'Microsoft YaHei':
      return bounds(sourceMetrics[family], 0)
    case 'Yu Gothic':
    case 'Yu Gothic Light':
    case 'Yu Gothic Medium':
    case 'Yu Gothic Bold':
      return bounds(sourceMetrics[family], 0.15, 2)
  }
  const face = sourceCell(selected) ?? fallbackCell(aliases, identity)
  // The default grid line height still gives an em-relative floor on
  // hosts without font bounds. An estimate cannot invalidate a saved height.
  if (!face) return { pitch: Math.max(1, Math.ceil(1.2 * em)) / 2, estimated: true }
  // Estimate the spreadsheet clearance around the em. Allow a full em
  // above the baseline and mirror any excess ascent below the cell.
  const gap = 'externalLeading' in face ? Number(face.externalLeading) : 0
  const above = units(face.ascent + gap)
  const below = units(face.leading - face.ascent) + Math.max(0, above - em)
  return { pitch: (Math.max(em, above) + below + 1) / 2, below: below / 2 }
}

// A subsequent manual auto-fit uses the original single-line floor even
// after the model has grown wrapped rows. Retain only exceptions to the
// sheet default, and release them with the sheet.
export const rowFloors = new WeakMap<
  Sheet,
  { standard: number; exceptions?: Map<number, number>; extra?: Map<number, number> }
>()

// The pitch repeats for every wrapped line and includes the vertical margins.
export function setRowPitch(style: Style, pitch?: number) {
  if (!pitch) return
  style.lineHeight = pitch + 'px'
  style.paddingTop = style.paddingBottom = '0px'
}

export function sheetFont(identity: FontIdentity, family: string, size: number): MeasuredFont {
  const face =
    (identity.italic ? 'italic ' : '') + (identity.bold ? 'bold ' : '') + size + 'px ' + family
  return { identity, face, size, spacing: 0, widthScale: 1 }
}

function fontSize(style?: Style) {
  const size = style?.fontSize
  return size ? parseFloat(size) * (size.endsWith('pt') ? 4 / 3 : 1) : 14
}

// Cell styles already contain the CSS stack, including any local substitution.
// Resolve the final weight and slant after table and conditional overrides.
function cellFont(style?: Style) {
  const family = style?.fontFamily ?? defaultFamily
  const name = family
    .split(',', 1)[0]
    .trim()
    .replace(/^["']|["']$/g, '')
  const identity = fontIdentity(
    name,
    undefined,
    style?.fontWeight === 'bold',
    style?.fontStyle === 'italic',
  )
  return sheetFont(identity, family, fontSize(style))
}

export function cellPadding(style: Style | undefined, side: 'paddingLeft' | 'paddingRight') {
  const pad = style?.[side]
  return pad ? parseFloat(pad) * (pad.endsWith('em') ? fontSize(style) : 1) : 2
}

// CSS preserves line feeds in text nodes. Normalize standalone CR from
// BIFF and escaped SpreadsheetML without changing the stored cell value.
export const displayText = (text: string) =>
  text.includes('\r') ? text.replace(/\r\n?/g, '\n') : text

// Store only parsed properties. Shared string runs can be reused by many
// cells without retaining the worksheet DOM or changing the public Cell.
export type CellRun = { text: string; style: Style }
export const richCells = new WeakMap<Cell, readonly CellRun[]>()

// A single grid item keeps adjacent runs in the same inline formatting
// context. Suppress the parent font strut so small lines can shrink.
export function paintCellText(box: HTMLElement, cell: Cell | undefined, text: string) {
  const runs = cell && !cell.numberKind && richCells.get(cell)
  if (!runs || text !== displayText(cell.text)) {
    box.textContent = text
    return
  }
  const inline = document.createElement('span')
  inline.style.lineHeight = '0'
  // The containing block's font supplies the eight-space tab stops.
  if (!text.includes('\t')) inline.style.fontSize = '0'
  for (const run of runs) {
    const span = document.createElement('span')
    span.style.fontSize = cell?.style?.fontSize ?? '14px'
    span.style.lineHeight = cell?.style?.lineHeight ?? '1.2'
    Object.assign(span.style, run.style)
    let label = run.text
    // The break belongs to its own run and can raise the previous line.
    // Give it that run's pitch without adding a second font baseline.
    if (label.startsWith('\n') && inline.lastChild) {
      const newline = document.createElement('span')
      newline.style.lineHeight = span.style.lineHeight
      newline.style.verticalAlign = 'bottom'
      newline.textContent = '\n'
      inline.append(newline)
      label = label.slice(1)
    }
    if (label) {
      span.textContent = label
      inline.append(span)
    }
  }
  box.replaceChildren(inline)
}

let context: CanvasRenderingContext2D | null
export function cellMetrics(cell: Cell) {
  const { style } = cell
  const font = cellFont(style)
  const inset =
    cellPadding(style, 'paddingLeft') +
    cellPadding(style, 'paddingRight') +
    (parseFloat(style?.borderLeft ?? '') || 0) +
    (parseFloat(style?.borderRight ?? '') || 0)
  function width(text: string) {
    const c = (context ??= document.createElement('canvas').getContext('2d'))
    if (!c) throw Error('Canvas unavailable')
    // Match the DOM's language and bitmap strikes. A larger nominal em
    // can select different glyph widths, particularly for MS PGothic.
    const lang = document.documentElement?.lang
    if (c.canvas && c.canvas.lang !== lang) c.canvas.lang = lang ?? ''
    // Canvas auto can omit kerning between adjacent kana that the grid retains.
    c.textRendering = 'optimizeLegibility'
    let result = 0,
      advance = 0
    const runs = !cell.numberKind && text === cell.text && richCells.get(cell)
    let tab: number | undefined
    if (runs && text.includes('\t')) {
      const scale = setTextFont(c, font.face, font.spacing)
      tab = measureAdvance(c, ' ', font, undefined, scale).advance
    }
    const append = (label: string, face: MeasuredFont, runStyle?: Style) => {
      c.fontKerning = runStyle?.fontKerning === 'none' ? 'none' : 'auto'
      const scale = setTextFont(c, face.face, face.spacing)
      const measure = (s: string) => measureAdvance(c, s, face, undefined, scale).advance
      if (!/[\t\n]/.test(label)) {
        advance += measure(label)
        return
      }
      for (const [i, line] of label.split('\n').entries()) {
        if (i) {
          result = Math.max(result, advance)
          advance = 0
        }
        if (!line.includes('\t')) advance += measure(line)
        else {
          // CSS Text §4.2 defaults to eight-space tab stops. Skip a stop
          // less than half a space from the current position.
          const space = tab ?? measure(' ')
          for (const [j, run] of line.split('\t').entries()) {
            if (j && space) advance = (Math.floor((advance / space + 0.5) / 8) + 1) * 8 * space
            advance += measure(run)
          }
        }
      }
    }
    if (runs) {
      for (const run of runs) {
        const resolved = { ...style, ...run.style }
        append(run.text, cellFont(resolved), resolved)
      }
    } else append(displayText(text), font, style)
    return Math.max(result, advance)
  }
  return { inset, width }
}

// A natural-height copy of the grid cell. Both the imported row model
// and the live auto-fit use CSS for fallback glyphs and Unicode breaks.
export function measureBox(
  box: HTMLElement,
  cell: Cell,
  width: number,
  text = displayText(cell.text),
) {
  const style = cell.style
  box.style.cssText =
    'display:grid;box-sizing:border-box;padding:1px 2px;white-space:pre;overflow:hidden'
  box.style.font = cellFont(style).face
  box.style.lineHeight = style?.lineHeight ?? '1.2'
  box.style.width = width + 'px'
  for (const key of [
    'whiteSpace',
    'fontKerning',
    'overflowWrap',
    'textAlign',
    'paddingLeft',
    'paddingRight',
    'paddingTop',
    'paddingBottom',
    'borderLeft',
    'borderRight',
  ] as const) {
    if (style?.[key]) box.style[key] = style[key]
  }
  // Excel draws top and bottom rules inside the available height. They
  // do not add space to an automatically sized row.
  paintCellText(box, cell, text)
}
