import type { Cell } from '../api.js'
import { fontIdentity, type FontIdentity, type MeasuredFont } from '../fonts/metrics.js'
import { measureAdvance, setTextFont } from '../render/advances.js'

type Style = Partial<CSSStyleDeclaration>
const defaultFamily = 'Arial, "Microsoft YaHei", sans-serif'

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
  box.style.lineHeight = '1.2'
  box.style.width = width + 'px'
  for (const key of [
    'whiteSpace',
    'overflowWrap',
    'textAlign',
    'paddingLeft',
    'paddingRight',
    'borderLeft',
    'borderRight',
    'borderTop',
    'borderBottom',
  ] as const) {
    if (style?.[key]) box.style[key] = style[key]
  }
  box.textContent = text
}
