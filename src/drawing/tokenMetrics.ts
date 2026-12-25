import { apply, numericAdvance, type Row, type Run, type TextFrame } from './typography.js'

// A full-width substitute loses Meiryo UI's proportional kana. Measure
// the actual CSS stack without tracking before using script averages.
export function fullWidthKana(c: TextFrame['c'], font: string) {
  c.save()
  c.font = font.replace(/[\d.]+px/, '256px')
  c.letterSpacing = '0px'
  const full = Array.from('かなカナ').every(
    (ch) => Math.abs(c.measureText(ch).width - 256) < 1 / 64,
  )
  c.restore()
  return full
}

// Changing the generic tail must change the primary-only measurement.
// Only Noto Sans CJK JP has a measured Roman deficit. Verify the resolved
// stack matches that actual face independently of the generic tail.
export function narrowFallback(c: TextFrame['c'], font: string, digits: boolean) {
  const probe = font.replace(/[\d.]+px/, '256px')
  const primary = probe.split(',', 1)[0]
  const sample = digits ? '0123456789' : 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
  c.save()
  c.letterSpacing = '0px'
  function measure(face: string) {
    c.font = face
    return c.measureText(sample).width
  }
  const width = measure(probe)
  const missing = measure(primary + ', monospace') !== measure(primary + ', sans-serif')
  const noto = primary.replace(/"[^"]+"$/, '"Noto Sans CJK JP"')
  const narrow =
    missing &&
    (digits
      ? width < 10 * 256 * 0.621
      : width === measure(noto + ', monospace') && width === measure(noto + ', sans-serif'))
  c.restore()
  return narrow
}

// The two generic tails distinguish missing families. Check ink as
// well as advance: even different kana fonts often have full-em cells.
// A Latin-only alias must not inherit the Japanese fallback's kerning.
function hasKana(c: TextFrame['c'], primary: string, pair: string) {
  c.font = primary + 'monospace, "Noto Sans CJK JP"'
  const a = c.measureText(pair + '0')
  c.font = primary + 'sans-serif, "Noto Serif CJK JP"'
  const b = c.measureText(pair + '0')
  return (
    a.width === b.width &&
    a.actualBoundingBoxLeft === b.actualBoundingBoxLeft &&
    a.actualBoundingBoxRight === b.actualBoundingBoxRight &&
    a.actualBoundingBoxAscent === b.actualBoundingBoxAscent &&
    a.actualBoundingBoxDescent === b.actualBoundingBoxDescent
  )
}

// Only use the installed Meiryo family. A missing UI face can fall
// through to regular Meiryo or another full-width Japanese family.
export function meiryoWidths(frame: TextFrame, run: Run) {
  const c = frame.c
  if (run.shift || run.tracking || run.caps === 'small' || !('fontKerning' in c)) return
  const fonts = (frame.meiryoWidths ??= new Map())
  if (fonts.has(run.font)) return fonts.get(run.font) ?? undefined
  if (fonts.size >= 64) return
  const primary = run.font.split(',', 1)[0].replace(/[\d.]+px/, '256px')
  c.save()
  try {
    c.letterSpacing = '0px'
    const face = primary + (run.meiryoUI ? ', "Meiryo UI", ' : ', "Meiryo", ')
    const widths = hasKana(c, face, 'かなカナ') ? new Map<string, number>() : null
    fonts.set(run.font, widths)
    return widths ?? undefined
  } finally {
    c.restore()
  }
}

// The Japanese Noto faces keep commas and stops inside the line even
// when kerning is disabled. Verify coverage before changing a line break.
export function keepStop(c: TextFrame['c'], run: Run) {
  if (!run.stopFace) return false
  c.save()
  try {
    c.letterSpacing = '0px'
    const primary = run.font.slice(0, run.font.indexOf('px ') + 3) + run.stopFace
    return hasKana(c, primary, run.text)
  } finally {
    c.restore()
  }
}

// Isolate actual pair positioning from other shaping. Some canvas
// implementations skip kana kerning unless legibility is requested.
export function kanaKerning(frame: TextFrame, left: Run, right: Run) {
  if (
    !left.kernFace ||
    left.kernFace !== right.kernFace ||
    left.font !== right.font ||
    !/^[ぁ-ゖゝゞァ-ヺーヽヾ]$/u.test(left.text) ||
    !/^[ぁ-ゖゝゞァ-ヺーヽヾ、。]$/u.test(right.text)
  )
    return 0
  const c = frame.c
  const cache = (frame.kanaPairs ??= new Map<string, number>())
  const pair = left.text + right.text
  const key = left.font + pair
  const prior = cache.get(key)
  if (prior !== undefined) return prior
  if (cache.size >= 512 || !('fontKerning' in c) || !('textRendering' in c)) return 0
  c.save()
  try {
    c.letterSpacing = '0px'
    c.textRendering = 'optimizeLegibility'
    c.fontKerning = 'normal'
    const font = left.font.replace(/[\d.]+px/, '1024px')
    c.font = font
    const together = c.measureText(pair).width
    c.fontKerning = 'none'
    const delta = together - c.measureText(pair).width
    // PowerPoint rounds the change in advance to eighths of a point.
    const rounded = Math.round((delta * (left.size * 6)) / 1024) / 6
    let adjustment = 0
    if (rounded && Math.abs(rounded) < left.width) {
      c.fontKerning = 'normal'
      const primary = font.slice(0, font.indexOf('px ') + 3) + left.kernFace
      if (hasKana(c, primary, pair)) adjustment = rounded
    }
    cache.set(key, adjustment)
    return adjustment
  } finally {
    c.restore()
  }
}

function kanaAdvance(ch: string, size: number) {
  if (/[ぁ-ゖゝ-ゟ]/u.test(ch)) return size * 0.782
  if (ch === 'ー') return size * 0.813
  if (/[ァ-ヺヽ-ヿ]/u.test(ch)) return size * 0.743
  // Regular and bold Meiryo UI share this advance. Round before tracking.
  if (ch === '、' || ch === '。') return Math.round((1360 * (size * 6)) / 2048) / 6
  if (ch === '「' || ch === '」' || ch === '・') return size * 0.5
}

// Use the conservative end of the measured Roman deficit. Added
// tracking is optional: never spend space needed by the fitted text.
const romanText = (text: string) => /^[!-~]+$/.test(text) && /[a-z]/.test(text)
function romanDeficit(text: string, width: number, tracking: number) {
  if (!romanText(text)) return 0
  return Math.max(0, width - tracking * text.length) * 0.04
}

export function recoverTracking(c: TextFrame['c'], row: Row, available: number) {
  let spare = available - row.left - row.width
  if (spare <= 0) return
  let wanted = 0
  for (const run of row.runs) {
    if (run.text === '\t') return // Preserve tab stops and aligned fields.
    if (run.meiryoLatin)
      wanted += romanDeficit(run.displayText ?? run.text, run.width, run.tracking)
  }
  if (!wanted) return
  const share = Math.min(1, spare / wanted)
  for (const run of row.runs) {
    if (!run.meiryoLatin) continue
    const text = run.displayText ?? run.text
    const extra = romanDeficit(text, run.width, run.tracking) * share
    if (!extra) continue
    const tracking = run.tracking + extra / text.length
    const scale = apply(c, { ...run, tracking })
    const width = c.measureText(text).width / scale
    const delta = width - run.width
    if (delta > 0 && delta <= spare + 1e-9) {
      run.tracking = tracking
      run.width = width
      row.width += delta
      spare -= delta
    }
  }
}

// Canvas can truncate a fractional em to 1/64 px before measuring.
// For untracked slide Latin, normalize both isolated and shaped widths
// from the same large em before rounding. Keep painting at the run size.
function measurementRatio(c: TextFrame['c'], style: Run, widths?: Map<string, number>) {
  if (!widths || Number.isInteger(style.size * 64)) return 1 / apply(c, style)
  c.font = style.font.replace(/[\d.]+px/, '2048px')
  c.letterSpacing = '0px'
  return style.size / 2048
}

// PowerPoint advances simple Latin glyphs in eighths of a point (six
// steps per CSS pixel). Measure the shaping difference of the intact token.
function roundedAdvance(
  c: TextFrame['c'],
  text: string,
  ratio: number,
  widths: Map<string, number>,
) {
  const toEighths = ratio * 6
  let units = 0,
    natural = 0
  for (const ch of text) {
    let width = widths.get(ch)
    if (width === undefined) {
      width = c.measureText(ch).width
      if (widths.size < 256) widths.set(ch, width)
    }
    units += Math.round(width * toEighths)
    natural += width
  }
  const shaping = text.length === 1 ? 0 : c.measureText(text).width - natural
  return { width: units / 6, shaping: shaping * ratio }
}

// Meiryo Latin and proportional UI kana use isolated advances. Keep
// ligatures and complex clusters on the browser's whole-token path.
function meiryoAdvance(c: TextFrame['c'], text: string, style: Run) {
  const widths = style.meiryoWidths
  if (
    !widths ||
    !(
      style.eastScript ? /^[ぁ-ヿ、。「」]$/u : /^[\x20-\x7e\p{Script=Latin}\u2010-\u201f\u2026]+$/u
    ).test(text)
  )
    return
  c.save()
  try {
    c.font = style.font.replace(/[\d.]+px/, '2048px')
    c.letterSpacing = '0px'
    c.fontKerning = 'none'
    const { width, shaping } = roundedAdvance(c, text, style.size / 2048, widths)
    if (!shaping && width > 0 && widths.size < 256) return width
  } finally {
    c.restore()
  }
}

function advance(c: TextFrame['c'], text: string, ratio: number, widths?: Map<string, number>) {
  if (!widths) return c.measureText(text).width * ratio
  const { width, shaping } = roundedAdvance(c, text, ratio, widths)
  return width + shaping
}

// Only choose a split point once the natural token cannot fit a full
// line. Use the existing substitute correction without changing the ink.
export function splitWidth(
  c: TextFrame['c'],
  text: string,
  style: Run,
  widths?: Map<string, number>,
) {
  const glyphs = style.caps === 'all' ? text.toUpperCase() : text
  const width =
    meiryoAdvance(c, glyphs, style) ??
    advance(c, glyphs, measurementRatio(c, style, widths), widths)
  return style.meiryoLatin && !style.meiryoUI
    ? width + romanDeficit(glyphs, width, style.tracking)
    : width
}

// Measure the same parts we paint, including punctuation boundaries.
export function tokenWidth(
  c: TextFrame['c'],
  token: string,
  parts: string[],
  style: Run,
  canRecover: boolean,
  widths?: Map<string, number>,
) {
  const recover = canRecover && romanText(token)
  if (!recover && !address(token)) return
  const ratio = measurementRatio(c, style, widths)
  let width = 0
  for (const part of parts) {
    const glyphs = style.caps === 'all' ? part.toUpperCase() : part
    const length = meiryoAdvance(c, glyphs, style) ?? advance(c, glyphs, ratio, widths)
    width += length
    if (recover) width += romanDeficit(glyphs, length, style.tracking)
  }
  return width
}

function address(token: string) {
  if (!/^https?:\/\//i.test(token)) return false
  try {
    new URL(token)
    return true
  } catch {
    return false
  }
}

export function measureToken(
  c: TextFrame['c'],
  token: string,
  style: Run,
  asian: boolean,
  approximate: boolean,
  widths?: Map<string, number>,
): Run {
  if (style.numericAdvance) {
    let width = 0
    for (const ch of token) width += numericAdvance(style, ch)
    return { ...style, text: token, width }
  }
  // DrawingML capitalization changes glyphs and advances only. Keep
  // original text for search, including one-to-many case mappings.
  const displayText = style.caps === 'all' ? token.toUpperCase() : undefined
  const exact = meiryoAdvance(c, displayText ?? token, style)
  if (exact !== undefined) return { ...style, text: token, displayText, width: exact }
  const factor = measurementRatio(c, style, widths)
  const measured = style.upright
    ? style.size + style.tracking
    : advance(c, displayText ?? token, factor, widths)
  // Canvas can quantize font sizes to 1/64 px. Restore full-em advances
  // before accumulating widths, without widening proportional glyphs.
  const em = style.size + style.tracking
  const full = asian && Math.abs(measured - em) < 1 / 64
  const kana = approximate && full ? kanaAdvance(token, style.size) : undefined
  const glyphLimit = kana === undefined ? undefined : Math.max(0, kana + style.tracking)
  const len = glyphLimit ?? (full ? em : measured)
  return { ...style, text: token, displayText, width: len, glyphLimit, meiryoWidths: undefined }
}
