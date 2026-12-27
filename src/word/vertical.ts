import { windowsCell } from '../fonts/metrics.js'
import { applyFont, measureBounds, paintAdvance, verticalMarkOffset } from '../render/advances.js'
import type { Font } from './styles.js'
import { ascent, cellHeight } from './characters.js'

// Vertical text centers each run in a common column. The widest
// individual cell sets the natural pitch before snapping to a grid.
export function verticalPitch(font: Font, sideways = false) {
  const { leading, identity } = font
  const cell = windowsCell(identity)
  const em = font.referenceSize ?? font.size
  // Sideways lines reserve one Latin clearance. An upright column without
  // external leading needs a second allowance.
  if (!font.eastAsianCell) return em * (leading + (sideways || cell?.externalLeading ? 0.03 : 0.06))
  if (!cell) return em * (leading + 0.04)
  // Extra clearance is two percent of an em on each side, added
  // to the usual 15% East Asian leading in whole design units.
  const units = cell.eastAsianUnits ?? cell.unitsPerEm ?? (leading === 332 / 256 ? 256 : 2048)
  const pad = Math.ceil((cell.leading * 0.15 + 0.02) * units) / units
  return em * (cell.leading + 2 * pad)
}

// Use sideways glyphs for brackets, dashes and the kana length mark.
// Full-width letters, CJK text and ideographic stops stay upright (UAX #50).
export const columnCell =
  /^[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7ff\uf900-\ufaff\ufe10-\ufe6f\uff01-\uff60\uffe0-\uffe6\p{Script=Han}]/u
const turn = /^[「」『』（）［］｛｝【】〈〉《》〔〕〖〗〘〙〚〛：ー～〜－＝＿]/u
export const uprightCell = (text: string) => columnCell.test(text) && !turn.test(text)

// Keep the original character for both canvas and selection. Map its
// horizontal form to the vertical origin inside one ideographic em.
export function paintCell(
  c: CanvasRenderingContext2D,
  text: string,
  font: Font,
  x: number,
  y: number,
) {
  const scale = applyFont(c, font)
  const cell = windowsCell(font.identity)
  const em = font.size
  // Yu Mincho positions the horizontal glyph relative to its
  // ideographic origin. Most faces center it on the column.
  const across =
    font.identity.family?.startsWith('Yu Mincho') && cell
      ? 0.38 - cell.ascent + cell.leading / 2
      : 0
  let left = (across - 0.5) * em + verticalMarkOffset(c, text, font)
  let baseline =
    (font.identity.family === 'Microsoft YaHei' ? 0.85 : Math.min(0.88, cell?.ascent ?? 0.86)) * em
  // The horizontal stop sits in the lower left corner. Reflect its
  // bounds about the cell center to place it in the upper right.
  if (/^[、。，．]$/u.test(text)) {
    const { inkLeft, inkRight, inkAscent, inkDescent } = measureBounds(c, text, 1 / scale)
    if (
      inkLeft !== undefined &&
      inkRight !== undefined &&
      inkAscent !== undefined &&
      inkDescent !== undefined
    ) {
      left = (across + 0.5) * em - (inkRight - inkLeft) * font.widthScale
      const middle =
        !font.identity.bold && font.identity.family?.startsWith('Meiryo') && /^[，．]$/u.test(text)
      baseline = middle ? (em + inkAscent - inkDescent) / 2 : em - baseline + inkAscent - inkDescent
    }
  }
  c.save()
  try {
    c.translate(x, y - ascent(font) + cellHeight(font) / 2)
    c.rotate(-Math.PI / 2)
    paintAdvance(c, text, font, left, baseline, undefined, scale)
  } finally {
    c.restore()
  }
}
