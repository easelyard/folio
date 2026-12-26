import type { Cell, Sheet } from '../api.js'
import {
  fontIdentity,
  sourceMetrics,
  type FontIdentity,
  type MeasuredFont,
} from '../fonts/metrics.js'
import { measureAdvance, setTextFont } from '../render/advances.js'

type Style = Partial<CSSStyleDeclaration>
const defaultFamily = 'Arial, "Microsoft YaHei", sans-serif'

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
): { pitch: number; below?: number } | undefined {
  if (name.length > 100) return
  const identity = fontIdentity(name, aliases)
  const family = identity.alias ? fontIdentity(identity.alias).family : identity.family
  const em = gridEm(points)
  const units = (ratio: number) => Math.round(em * ratio)
  type Bounds = { ascent: number; leading: number }
  const measured = (face: Bounds, height: number, adjustment = 0) => ({
    pitch: (height + 1) / 2,
    below: units(face.leading - face.ascent + adjustment) / 2,
  })
  const bounds = (face: Bounds, gap: number, sides = 1) =>
    measured(face, units(face.ascent) + units(face.leading - face.ascent) + sides * units(gap))
  switch (family) {
    case 'SimSun':
      return measured(
        sourceMetrics.SimSun,
        em + units(sourceMetrics.SimSun.externalLeading) + 2 * units(0.05),
      )
    case 'Calibri':
      return bounds(sourceMetrics.Calibri, 0.05)
    case 'Aptos':
    case 'Aptos Narrow':
    case 'Aptos Display':
      return measured(sourceMetrics.Aptos, units(sourceMetrics.Aptos.leading + 0.05))
    case 'Arial':
      return bounds(sourceMetrics[family], 0.105)
    case 'Verdana':
      return measured(sourceMetrics[family], units(sourceMetrics[family].leading - 0.015), -0.015)
    case 'Times New Roman':
      return measured(
        sourceMetrics[family],
        units(sourceMetrics[family].leading + sourceMetrics[family].externalLeading + 0.094),
      )
    case 'Lucida Sans Typewriter':
      return bounds(sourceMetrics[family], sourceMetrics[family].externalLeading + 0.035)
    case 'MS Gothic':
    case 'MS PGothic':
    case 'MS PMincho':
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
    c.fontKerning = style?.fontKerning === 'none' ? 'none' : 'auto'
    const scale = setTextFont(c, font.face, font.spacing)
    const measure = (s: string) => measureAdvance(c, s, font, undefined, scale).advance
    if (!/[\t\r\n]/.test(text)) return measure(text)
    let result = 0
    for (const line of displayText(text).split('\n')) {
      let advance = 0
      if (!line.includes('\t')) advance = measure(line)
      else {
        // CSS Text §4.2 defaults to eight-space tab stops. Skip a stop
        // less than half a space from the current position.
        const space = measure(' ')
        for (const [i, run] of line.split('\t').entries()) {
          if (i && space) advance = (Math.floor((advance / space + 0.5) / 8) + 1) * 8 * space
          advance += measure(run)
        }
      }
      result = Math.max(result, advance)
    }
    return result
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
  box.textContent = text
}
