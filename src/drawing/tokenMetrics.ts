import { meiryoMetrics } from '../fonts/meiryoPairs.js'
import { documentCells } from '../fonts/fallback.js'
import { japaneseAdvance, japaneseWidths } from '../fonts/japaneseWidths.js'
import { calibratedWidth, type MeasuredFont } from '../fonts/metrics.js'
import {
  applyFont,
  bitmapFamily,
  fontAvailable,
  installedFace,
  layoutAdvance,
  measureAdvance,
} from '../render/advances.js'
import type { GlyphWidths, Row, Run, TextFrame } from './typography.js'

// PowerPoint rounds the nominal advances before adding tracking and
// pair adjustments. Prefer measured advances if the face is available.
// Only use a shared design profile after verifying both scripts are absent.
export function prepareJapaneseWidths(frame: TextFrame, run: Run) {
  const { identity, kerning } = run.font
  const { family, alias, embedded, bold, italic } = identity
  const fonts = frame.theme.fonts
  if (!fonts || alias || embedded || run.shift || run.upright || run.caps === 'small') return
  if (family !== 'Meiryo' && family !== 'Meiryo UI' && family !== 'MS PGothic') return
  const cells = documentCells(fonts)
  if (cells.available(identity.name)) {
    run.slideWidths = new Map()
  } else {
    if (!cells.missingCjk(identity)) return
    const regular = japaneseWidths.get(family)!
    let table = (bold && regular.bold) || regular
    const metrics =
      family !== 'MS PGothic' ? meiryoMetrics(bold, italic, kerning === 'normal') : undefined
    if (metrics?.ascii) table = { ...table, ascii: metrics.ascii }
    run.substituteWidths = {
      table,
      extra: Number(bold && !regular.bold),
      steps: new Map(),
      pairs: metrics?.adjustments,
    }
    // The substitute face cannot supply the requested kana pair spacing.
    run.kernFace = undefined
  }
  // Both paths supersede the approximate Meiryo class advances.
  run.meiryoLatin = run.meiryoDigits = run.meiryoUI = false
}

// DrawingML places each glyph on an eighth-point grid. Tracking follows
// the rounding. Keep complex clusters on the original shaping path.
function substituteAdvance(c: TextFrame['c'], text: string, style: Run) {
  const { substituteWidths: profile, font } = style
  if (!profile || (text.length !== 1 && !/^[\x20-\x7e]+$/.test(text))) return
  const { table, extra, steps } = profile
  let width = 0
  let previous = ''
  const kern = profile.pairs
  for (const ch of text) {
    let step = steps.get(ch)
    if (!step) {
      const units = japaneseAdvance(ch, table)
      if (!units) return
      const nominal = Math.round(((units + extra) * (font.size * 6)) / 256) / 6
      const advance = (nominal + font.spacing) * font.widthScale
      if (advance <= 0) return
      const measured = measureAdvance(c, ch, font, { maxWidth: advance })
      step = { ...measured, advance, end: advance }
      if (ch.charCodeAt(0) <= 126) steps.set(ch, step)
    }
    if (text.length === 1) return step
    if (kern && previous) width += (kern.get(previous + ch) ?? 0) * font.size
    previous = ch
    width += step.advance
  }
  return layoutAdvance(text, font, width)
}

// Only use the installed Meiryo family. A missing UI face can fall
// through to regular Meiryo or another full-width Japanese family.
export function meiryoWidths(frame: TextFrame, run: Run) {
  const c = frame.c
  if (run.shift || run.font.spacing || run.caps === 'small' || !('fontKerning' in c)) return
  const fonts = (frame.meiryoWidths ??= new Map())
  if (fonts.has(run.font.face)) return fonts.get(run.font.face) ?? undefined
  if (fonts.size >= 64) return
  const primary = run.font.face.split(',', 1)[0].replace(/[\d.]+px/, '256px')
  const face = primary + (run.meiryoUI ? ', "Meiryo UI", ' : ', "Meiryo", ')
  const widths: GlyphWidths | null = fontAvailable(c, face, 'かなカナ') ? new Map() : null
  fonts.set(run.font.face, widths)
  return widths ?? undefined
}

// The Japanese Noto faces keep commas and stops inside the line even
// when kerning is disabled. Verify coverage before changing a line break.
export function keepStop(c: TextFrame['c'], run: Run) {
  if (!run.stopFace) return false
  const primary = run.font.face.slice(0, run.font.face.indexOf('px ') + 3) + run.stopFace
  return fontAvailable(c, primary, run.text)
}

// Isolate actual pair positioning from other shaping. Some canvas
// implementations skip kana kerning unless legibility is requested.
export function kanaKerning(frame: TextFrame, left: Run, right: Run) {
  if (
    !left.kernFace ||
    simulation(frame.c, left.font) ||
    left.kernFace !== right.kernFace ||
    left.font.face !== right.font.face ||
    !/^[ぁ-ゖゝゞァ-ヺーヽヾ]$/u.test(left.text) ||
    !/^[ぁ-ゖゝゞァ-ヺーヽヾ、。]$/u.test(right.text)
  )
    return 0
  const c = frame.c
  const cache = (frame.pairAdjustments ??= new Map<string, number>())
  const pair = left.text + right.text
  const key = left.font.face + pair
  const prior = cache.get(key)
  if (prior !== undefined) return prior
  if (cache.size >= 512 || !('fontKerning' in c) || !('textRendering' in c)) return 0
  c.save()
  try {
    c.letterSpacing = '0px'
    c.textRendering = 'optimizeLegibility'
    c.fontKerning = 'normal'
    const font = left.font.face.replace(/[\d.]+px/, '1024px')
    const probe = { ...left.font, face: font, size: 1024, spacing: 0 }
    const together = measureAdvance(c, pair, probe).advance
    c.fontKerning = 'none'
    const delta = together - measureAdvance(c, pair, probe).advance
    // PowerPoint rounds the change in advance to eighths of a point.
    const rounded = Math.round((delta * (left.size * 6)) / 1024) / 6
    let adjustment = 0
    if (rounded && Math.abs(rounded) < left.width) {
      c.fontKerning = 'normal'
      const primary = font.slice(0, font.indexOf('px ') + 3) + left.kernFace
      if (fontAvailable(c, primary, pair)) adjustment = rounded
    }
    cache.set(key, adjustment)
    return adjustment
  } finally {
    c.restore()
  }
}

// Added tracking is optional. Never spend space needed by the fitted text.
const romanText = (text: string) => /^[!-~]+$/.test(text) && /[a-z]/.test(text)
function romanDeficit(run: Run) {
  return calibratedWidth(run.font, run.displayText ?? run.text, run.width, 'latin') - run.width
}

export function recoverTracking(c: TextFrame['c'], row: Row, available: number) {
  let spare = available - row.left - row.width
  if (spare <= 0) return
  let wanted = 0
  for (const run of row.runs) {
    if (run.text === '\t') return // Preserve tab stops and aligned fields.
    if (run.meiryoLatin) wanted += romanDeficit(run)
  }
  if (!wanted) return
  const share = Math.min(1, spare / wanted)
  for (const run of row.runs) {
    if (!run.meiryoLatin) continue
    const text = run.displayText ?? run.text
    const extra = romanDeficit(run) * share
    if (!extra) continue
    const font = { ...run.font, spacing: run.font.spacing + extra / text.length }
    const measured = measureAdvance(c, text, font)
    const delta = measured.advance - run.width
    if (delta > 0 && delta <= spare + 1e-9) {
      run.font = font
      run.measured = measured
      run.width = measured.advance
      row.width += delta
      spare -= delta
    }
  }
}

// Use one design em across canvas backends. Even at integral font
// sizes a rounded backend can otherwise change a glyph by an eighth.
function designFont(font: MeasuredFont): MeasuredFont {
  return { ...font, face: font.face.replace(/[\d.]+px/, '2048px'), size: 2048, spacing: 0 }
}

// Tokenization splits words, spaces, punctuation and formatted runs.
// Keep pair positioning across those boundaries only on the same line.
export function latinKerning(frame: TextFrame, left: Run, right: Run, widths: GlyphWidths) {
  if (
    left.font.kerning !== 'normal' ||
    left.font.face !== right.font.face ||
    simulation(frame.c, left.font)
  )
    return 0
  const a = (left.displayText ?? left.text).at(-1)!
  const b = (right.displayText ?? right.text)[0]
  if (right.substituteWidths)
    return (right.substituteWidths.pairs?.get(a + b) ?? 0) * right.font.size
  const first = widths.get(a),
    second = widths.get(b)
  if (!first || !second) return 0
  const cache = (frame.pairAdjustments ??= new Map<string, number>())
  const key = right.font.face + a + b
  const prior = cache.get(key)
  if (prior !== undefined) return prior
  const probe = designFont(right.font)
  const pair = measureAdvance(frame.c, a + b, probe).advance
  const delta = (pair - first.raw - second.raw) * (right.font.size / probe.size)
  if (cache.size < 512) cache.set(key, delta)
  return delta
}

// PowerPoint simulates bold before rounding to master units. A light
// face contracts by 40 of its 2048 design units. The older bitmap
// families keep their design em. Both add one native unit per glyph.
function simulation(c: TextFrame['c'], font: MeasuredFont) {
  const { family, bold, alias, embedded } = font.identity
  if (!bold || alias || embedded || !family) return
  const light =
    family === 'Yu Gothic UI Light' ||
    family === 'Yu Gothic UI Semilight' ||
    family === 'Yu Gothic Light'
  if ((light || bitmapFamily.test(family)) && installedFace(c, font))
    return light ? 'light' : 'legacy'
}

const simulatedWidths = new WeakMap<MeasuredFont, GlyphWidths>()

// PowerPoint rounds each nominal advance to an eighth of a point,
// then adds the unrounded pair adjustments.
function roundedAdvance(
  c: TextFrame['c'],
  text: string,
  style: Run,
  widths: GlyphWidths,
  isolated = false,
) {
  const { font } = style
  const mode = simulation(c, font)
  const probe = designFont(font)
  const scale = applyFont(c, probe)
  const measure = (s: string) => measureAdvance(c, s, probe, undefined, scale).advance
  const ratio = font.size / probe.size
  // Multiply by eighths per design unit before rounding. Converting to
  // fractional CSS pixels first can move an exact half step below the tie.
  const toEighths = ratio * 6
  let units = 0,
    natural = 0
  for (const ch of text) {
    let glyph = widths.get(ch)
    if (!glyph) {
      const raw = measure(ch)
      const nominal = mode === 'light' ? Math.round(raw * (2008 / 2048)) + 1 : mode ? raw + 8 : raw
      const advance = Math.round(nominal * toEighths) / 6
      glyph = { raw, advance }
      if (widths.size < 256) widths.set(ch, glyph)
    }
    units += Math.round(glyph.advance * 6)
    natural += glyph.raw
  }
  // The simulated face uses isolated positions even above the authored
  // kerning threshold. Preserve the requested glyphs for painting.
  const shaped =
    mode || (isolated && style.slideWidths) || text.length === 1 || font.kerning === 'none'
      ? natural
      : measure(text)
  if (isolated && (shaped !== natural || units <= 0 || widths.size >= 256)) return
  const advance = units / 6 + (shaped - natural) * ratio + font.spacing * text.length
  return layoutAdvance(text, font, advance, undefined, shaped * ratio + font.spacing * text.length)
}

// Retain the browser's full shaping path for unsupported clusters.
function designAdvance(c: TextFrame['c'], text: string, style: Run) {
  if (style.substituteWidths) return substituteAdvance(c, text, style)
  // Mixed runs have no Latin kerning override. Keep their ASCII glyphs
  // isolated so the browser's automatic pairs cannot move a line break.
  if (style.slideWidths && !style.font.kerning && /^[\x20-\x7e]+$/.test(text))
    return roundedAdvance(c, text, style, style.slideWidths, true)
  if (
    !style.meiryoWidths ||
    !(
      style.eastScript ? /^[ぁ-ヿ、。「」]$/u : /^[\x20-\x7e\p{Script=Latin}\u2010-\u201f\u2026]+$/u
    ).test(text)
  )
    return
  c.save()
  try {
    c.fontKerning = 'none'
    return roundedAdvance(c, text, style, style.meiryoWidths, true)
  } finally {
    c.restore()
  }
}

function advance(
  c: TextFrame['c'],
  text: string,
  style: Run,
  widths?: GlyphWidths,
  asian = false,
  approximate = false,
) {
  const { font } = style
  if (
    asian &&
    !style.shift &&
    !style.upright &&
    !font.spacing &&
    text.length === 1 &&
    simulation(c, font)
  ) {
    widths = simulatedWidths.get(font)
    if (!widths) simulatedWidths.set(font, (widths = new Map()))
  }
  if (style.slideWidths && text.length === 1 && asian && !/\p{M}/u.test(text))
    widths ??= style.slideWidths
  if (widths) {
    const rounded = roundedAdvance(c, text, style, widths)
    if (rounded) return rounded
  }
  return measureAdvance(c, text, style.font, {
    fullEm: asian,
    calibration: approximate ? 'kana' : undefined,
    scaleInk: approximate,
  })
}

// Only choose a split point once the natural token cannot fit a full
// line. Use the existing substitute correction without changing the ink.
export function splitWidth(c: TextFrame['c'], text: string, style: Run, widths?: GlyphWidths) {
  const glyphs = style.caps === 'all' ? text.toUpperCase() : text
  const width = (designAdvance(c, glyphs, style) ?? advance(c, glyphs, style, widths)).advance
  return style.meiryoLatin && !style.meiryoUI
    ? calibratedWidth(style.font, glyphs, width, 'latin')
    : width
}

// Measure the same parts we paint, including punctuation boundaries.
export function tokenWidth(
  c: TextFrame['c'],
  token: string,
  parts: string[],
  style: Run,
  canRecover: boolean,
  widths?: GlyphWidths,
) {
  const recover = canRecover && romanText(token)
  if (!recover && !address(token)) return
  let width = 0
  for (const part of parts) {
    const glyphs = style.caps === 'all' ? part.toUpperCase() : part
    const length = (designAdvance(c, glyphs, style) ?? advance(c, glyphs, style, widths)).advance
    width += recover ? calibratedWidth(style.font, glyphs, length, 'latin') : length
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
  widths?: GlyphWidths,
): Run {
  if (style.digits) {
    // Position each tabular digit at its calibrated advance, keeping its
    // natural ink. Only digits and the numeric separators enter this cache.
    let width = 0
    for (const ch of token) {
      let step = style.digits.get(ch)
      if (!step) {
        step = measureAdvance(c, ch, style.font, { calibration: 'digits' })
        style.digits.set(ch, step)
      }
      width += step.advance
    }
    return { ...style, text: token, width }
  }
  // Capitalization affects glyphs only. Keep original text for search.
  const displayText = style.caps === 'all' ? token.toUpperCase() : undefined
  const glyphs = displayText ?? token
  const exact = designAdvance(c, glyphs, style)
  const measured = exact ?? advance(c, glyphs, style, widths, asian, approximate)
  const width = style.upright ? style.font.size + style.font.spacing : measured.advance
  return {
    ...style,
    text: token,
    displayText,
    width,
    measured,
    substituteWidths: exact ? style.substituteWidths : undefined,
    meiryoWidths: exact ? (style.meiryoWidths ?? style.slideWidths) : undefined,
  }
}
