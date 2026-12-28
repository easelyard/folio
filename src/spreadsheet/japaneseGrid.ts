import type { Cell } from '../api.js'
import { documentCells } from '../fonts/fallback.js'
import { japaneseFamily, substitute } from '../fonts/family.js'
import type { FontIdentity, MeasuredFont } from '../fonts/metrics.js'
import { wrapScale } from './typography.js'

// Apply one policy to all hard lines. Keep the ink check on fixed
// substitutes even when the text needs the browser's own shaping.
export function japaneseKind(cell: Cell, text: string, identity: FontIdentity) {
  if (identity.italic) return
  const fixed = identity.family !== 'Noto Sans JP'
  if (fixed && /^[\u3000-\u3096\u30a0-\u30ff\u3400-\u9fff\uff01-\uff60…※‐]+$/.test(text))
    return text.includes('\u3000') ? 'cells' : 'wide'
  if (fixed && cell.text.length > 4096 && /[a-z\u00c0-\u00ff]/i.test(text)) return
  if (
    /[ぁ-ゖァ-ヺ\u3400-\u9fff]/.test(text) &&
    /^[ -~０-９ぁ-ゖァ-ヺー・「」、。？：…\u3000\u3400-\u9fff]+$/.test(text)
  ) {
    if (/[ -]/.test(text)) return 'words'
    return /[!-~\u3000]/.test(text) ? 'cells' : 'wide'
  }
  if (
    fixed &&
    /[a-z\u00c0-\u00ff]/i.test(text) &&
    /^[ -~\u00a0-\u00ff\u3000-\u30ff\u3400-\u9fff\uff01-\uff60…※‐]+$/.test(text)
  )
    return 'mixed'
}

// Isolate punctuation in keep-all phrases. Only a verified half-width
// feature needs separate ASCII runs, including the digits.
export function japaneseLabels(half?: number) {
  return half === undefined
    ? / +|\t+|\n|[A-Za-z0-9\uff66-\uff9fぁ-ゖァ-ヺー\u3400-\u9fff０-９]+|(\u3000+|.)/g
    : / +|\n|[A-Za-z0-9]+|[ぁ-ゖァ-ヺー\u3400-\u9fff０-９]+|(\u3000+|.)/g
}

function alternateAvailable(fonts: ReadonlyMap<string, string>, alternate: string) {
  if (substitute(fonts, alternate)) return false
  for (const target of fonts.values())
    if (target.trim().toLowerCase() === alternate.toLowerCase()) return false
  return true
}

// Regional and collection names may supply the same Noto design. Probe
// the selected cut through the paint stack before rounding ASCII advances.
function notoGrid(
  c: CanvasRenderingContext2D,
  font: MeasuredFont,
  fonts: ReadonlyMap<string, string>,
) {
  const { name, bold } = font.identity
  const cells = documentCells(fonts)
  const alternate = 'Noto Sans CJK JP'
  const em = Math.round(2 * font.size)
  if (em < 18 || em > 60 || !alternateAvailable(fonts, alternate)) return
  if (!cells.localFamily(name) && !cells.localFamily(alternate)) return
  for (const variant of [name, alternate]) {
    if (!cells.localFamily(variant) && !cells.missingLatin({ ...font.identity, name: variant }))
      return
  }
  const design = font.face.replace(/[\d.]+px/, '1000px')
  const units = (ch: string) => {
    c.font = design
    return Math.round(c.measureText(ch).width)
  }
  if (
    units('0') !== (bold ? 590 : 555) ||
    units(' ') !== (bold ? 227 : 224) ||
    units('一') !== 1000 ||
    units('W') !== (bold ? 915 : 878) ||
    units('i') !== (bold ? 304 : 275)
  )
    return
  // GDI rounds the 16.16 scale before it rounds the glyph advance.
  // At a 1000-unit em, those steps can straddle a device midpoint.
  const scale = Math.round((em * 65536) / 1000) / 65536
  const advance = (ch: string) => (ch <= '~' ? Math.round(units(ch) * scale) : em)
  return { full: em, fullCells: true, advance }
}

// Fixed faces double a rounded half-em. U+3000 retains the undoubled em.
export function japaneseGrid(
  c: CanvasRenderingContext2D,
  font: MeasuredFont,
  mdw: number,
  installed: boolean,
  fonts?: ReadonlyMap<string, string>,
) {
  const { name, family, bold } = font.identity
  if (family === 'Noto Sans JP') return fonts && notoGrid(c, font, fonts)
  const cells = fonts && documentCells(fonts)
  const fullCells =
    cells &&
    (japaneseFamily(name) ?? [name]).every((variant) =>
      installed
        ? cells.localFamily(variant)
        : cells.missingCjk({ ...font.identity, name: variant }),
    )
  if (!installed && !fullCells) return
  const em = Math.round((2 * font.size) / wrapScale(mdw))
  const half = Math.round(em / 2)
  const advance = (ch: string) =>
    (ch <= '~' ? half : ch === '\u3000' ? em : 2 * half) + Number(bold)
  return { full: advance('一'), fullCells, advance }
}

// Feature support alone does not imply half-width glyphs. Test both
// narrow and wide outlines once per workbook, stack and weight.
function halfWidthCut(face: string) {
  const box = document.createElement('span')
  try {
    box.inert = true
    box.style.cssText =
      'all:initial;position:fixed;visibility:hidden;pointer-events:none;white-space:pre'
    box.style.font = face
    const samples = Array.from('Wi0. ', (ch) => {
      const item = document.createElement('span')
      item.style.cssText = 'all:unset;display:inline-block'
      item.textContent = ch
      box.append(item)
      return item
    })
    document.body.appendChild(box)
    if (samples[0].offsetWidth === samples[1].offsetWidth) return false
    box.style.fontFeatureSettings = '"hwid"'
    return samples.every((item) => item.offsetWidth === 64)
  } catch {
    return false
  } finally {
    box.remove()
  }
}

export function halfWidthSpacing(
  c: CanvasRenderingContext2D,
  font: MeasuredFont,
  digit: number,
  fonts: ReadonlyMap<string, string>,
  cache: Map<string, boolean>,
) {
  const alternate = font.identity.family === 'MS Gothic' ? 'Noto Sans CJK JP' : 'Noto Serif CJK JP'
  if (
    !font.face.includes('"' + alternate + '"') ||
    !alternateAvailable(fonts, alternate) ||
    !documentCells(fonts).localFamily(alternate)
  )
    return
  const face = font.face.replace(/[\d.]+px/, '128px')
  if (!cache.has(face)) cache.set(face, halfWidthCut(face))
  if (!cache.get(face)) return
  c.font = font.face
  const full = c.measureText('一').width
  if (full > 0 && Number.isFinite(full)) return { width: full / 2, spacing: (digit - full) / 2 }
}
