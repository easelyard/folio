import { bundledFamilies, japaneseFamily } from '../fonts/family.js'
import {
  century,
  deviceLatinWidths,
  deviceProfile,
  missingLatinWidths,
} from '../fonts/latinWidths.js'
import { meiryoMetrics } from '../fonts/meiryoPairs.js'
import { romanMetrics } from '../fonts/romanAdvances.js'
import { wordMathWidths } from '../fonts/wordSymbols.js'
import { documentCells } from '../fonts/fallback.js'
import { deviceAsianWidths, missingAsian, yuMedium } from '../fonts/wordAsianWidths.js'
import { deviceJapaneseWidths, japaneseAdvance, japaneseWidths } from '../fonts/japaneseWidths.js'
import {
  calibratedWidth,
  fontIdentity,
  sourceMetrics,
  textCell,
  type MeasuredFont,
} from '../fonts/metrics.js'
import {
  applyFont,
  bitmapFamily,
  fontAvailable,
  installedFace,
  layoutAdvance,
  measureAdvance,
} from '../render/advances.js'
import { east, type GlyphWidths, type Row, type Run, type TextFrame } from './typography.js'

// A bare arrow is text. Keep joined sequences, selectors and
// combining marks on the original shaping path.
export const romanMark = /[·•\u2190-\u21ff]/u
const simSun = (family?: string) => family === 'SimSun' || family === 'NSimSun'
const simSunLatin = /^[ -~°\u00a0–—‘’“”•…]+$/u
const simSunWide = /^[\u3000-\u301f㎝\u3400-\u9fff\uf900-\ufaff\uff01-\uff5e]$/u

// Dividing by the design em and scaling can land just below an
// exact half step, for example (575 / 1000) * 100.
function masterUnits(eighths: number) {
  return Math.round(eighths * (1 + 2 * Number.EPSILON))
}

type DeviceWidths = NonNullable<
  ReturnType<typeof deviceLatinWidths> | ReturnType<typeof deviceAsianWidths>
>
// A compressed synthetic bold reduces the design em by two percent.
// GDI quantizes advances to 1/64 of a design unit before rounding
// to whole units and adding one unit for the stroke.
function prepareDeviceWidths(
  run: Run,
  metrics: DeviceWidths,
  latin: boolean,
  positioned?: (left: number, right: number) => number,
) {
  const { em, compressed, simulatedBold } = metrics
  const scale = compressed ? (em - Math.floor(em / 50)) / em : 1
  const pair = 'pair' in metrics && metrics.pair
  function adjustment(s: string) {
    const a = s.charCodeAt(0),
      b = s.charCodeAt(1)
    if (pair) {
      const shift = pair(a, b)
      if (!run.worksheetWidths) return shift
      // Excel rounds each pair independently and breaks signed
      // half ties away from zero on the same 1/200 pt grid.
      const units = run.font.size * 150
      return (Math.sign(shift) * masterUnits(Math.abs(shift) * units)) / units
    }
    const shift = positioned?.(a, b)
    if (!shift) return 0
    const units = metrics.units(s[0])
    if (!units) return 0
    // With OpenType positioning only, the leading glyph moves before
    // rounding. Express the difference in em for layout and paint.
    const size = run.font.size * 6
    const raw = (units / em) * size
    return (masterUnits(raw + shift * size) - masterUnits(raw)) / size
  }
  run.substituteWidths = {
    latin,
    nominal(ch) {
      const units = metrics.units(ch)
      if (!units) return 0
      const advance = compressed ? Math.round(Math.round(units * scale * 64) / 64) : units
      return (advance + Number(simulatedBold)) / em
    },
    steps: new Map(),
    pairs: pair || positioned ? { get: adjustment } : undefined,
  }
}

// A named fallback may be a caller-supplied subset.
const compatibleLatin = new Map([
  ['Arial', 'Liberation Sans'],
  ['Times New Roman', 'Liberation Serif'],
  ['Courier New', 'Liberation Mono'],
  ['Calibri', 'Carlito'],
])

function worksheetLatin(run: Run, fonts: ReadonlyMap<string, string>) {
  const { identity } = run.font
  const { name, family } = identity
  const cells = documentCells(fonts)
  if (cells.declaredCss(name)) return
  const other = family && compatibleLatin.get(family)
  if (run.kernAscii && !other) {
    const profile = deviceLatinWidths(identity, fonts, true, true)
    if (profile?.pair) prepareDeviceWidths(run, profile, true)
    return
  }
  if (/^Microsoft Sans Serif$/i.test(name.trim())) {
    // The bold cut is simulated, including on matching local faces.
    const metrics = deviceLatinWidths(identity, fonts, false, true)
    if (metrics) return prepareDeviceWidths(run, metrics, true)
  }
  const local = cells.localFamily(name)
  if (!local && other && (fonts.has(other.toLowerCase()) || cells.declaredCss(other))) return
  if (
    local ||
    (other &&
      cells.missingLatin(identity) &&
      (cells.localFamily(other) || (family === 'Calibri' && bundledFamilies.has(fonts))))
  ) {
    // Preserve pair shaping on the requested or compatible face.
    // If both are missing, use the nominal advances below.
    if (!run.kernAscii) run.slideWidths = new Map()
    return
  }
  if (family === 'Courier New' && cells.missingLatin(identity)) {
    run.substituteWidths = {
      latin: true,
      nominal: (ch) => (/^[ -~]$/.test(ch) ? sourceMetrics['Courier New'].averageWidth : 0),
      steps: new Map(),
    }
    return
  }
  const profile = missingLatinWidths(identity, fonts, false)
  if (profile)
    run.substituteWidths = {
      latin: true,
      nominal: (ch) => profile.units(ch) / profile.em,
      steps: new Map(),
    }
}

// Leave caller-supplied, covered and unconfirmed East Asian slots
// alone. Keep the requested face for paint and diagnostics.
const cjkWide = /^[\u3000-\u301fぁ-ゖゝゞァ-ヾ\u3400-\u9fff\uf900-\ufaff\uff01-\uff5e]$/u
function fallbackCjk(run: Run, fonts: ReadonlyMap<string, string>, host: 'table' | 'worksheet') {
  const { identity } = run.font
  const { name, family } = identity
  if (
    identity.alias ||
    identity.embedded ||
    run.eastScript === 'Hant' ||
    (host === 'worksheet' && run.eastScript === 'Hang')
  )
    return
  const western =
    /^(Arial|Calibri|Aptos|Times New Roman)$/i.test(name.trim()) ||
    (host === 'table' && /^(Courier New|Segoe UI)$/i.test(name.trim()))
  if (!western && (family || textCell(identity))) return
  const cells = documentCells(fonts)
  const serif = family === 'Times New Roman'
  const fallback = serif ? 'SimSun' : 'Microsoft YaHei'
  const localized = serif ? '宋体' : '微软雅黑'
  if (
    fonts.has(fallback.toLowerCase()) ||
    fonts.has(localized) ||
    cells.declaredCss(fallback) ||
    cells.declaredCss(localized) ||
    cells.declaredCss(name) ||
    cells.available(name) === undefined ||
    cells.coversCjk(identity) !== false ||
    (!western && !cells.missingLatin(identity))
  )
    return
  return fallback
}

// Tables align the ink of an uncovered slot inside the line established
// by the authored font. Base alignment and the row pitch stay unchanged.
export function tableCjkCell(run: Run, fonts?: ReadonlyMap<string, string>) {
  if (!fonts || run.shift || run.cellFont || !cjkWide.test(run.text)) return
  const family = fallbackCjk(run, fonts, 'table')
  return family && sourceMetrics[family]
}

// Worksheet glyphs in an uncovered slot use a separate line cell.
// The serif fallback adds one design unit for bold.
function worksheetCjk(run: Run, fonts: ReadonlyMap<string, string>) {
  const fallback = fallbackCjk(run, fonts, 'worksheet')
  if (!fallback) return
  const serif = fallback === 'SimSun'
  const { bold } = run.font.identity
  run.cellFont = { ...run.font, identity: fontIdentity(fallback) }
  run.worksheetWidths = true
  const em = serif && bold ? 257 / 256 : 1
  run.substituteWidths = { nominal: (ch) => (cjkWide.test(ch) ? em : 0), steps: new Map() }
}

// Excel isolates unkerned Latin glyphs and Japanese glyphs. Use
// the authored base family to distinguish a simulated weight from
// a separately named heavier face.
export function prepareWorksheetWidths(frame: TextFrame, run: Run, asian = false) {
  const { identity } = run.font
  const { alias, embedded, bold, name } = identity
  const fonts = frame.theme.fonts
  if (!fonts || alias || embedded || run.upright || run.caps === 'small') return
  const names = japaneseFamily(name)
  const family = names?.[0] ?? identity.family
  const bitmap = !!family && family.startsWith('MS ') && bitmapFamily.test(family)
  if (!family || (!bitmap && !/^(?:Yu (?:Gothic|Mincho)|Meiryo)(?: |$)/.test(family))) {
    if (run.worksheetWidths) return worksheetLatin(run, fonts)
    if (asian) worksheetCjk(run, fonts)
    return
  }
  const cells = documentCells(fonts)
  const local = cells.localFamily(name)
  const device = deviceJapaneseWidths.get(family)
  const localized = names?.[1] ?? device?.[0] ?? family
  if (!local && !missingAsian(identity, fonts, family, localized)) return
  const regular =
    family === 'Yu Gothic Medium'
      ? yuMedium
      : family === 'Yu Gothic Bold'
        ? japaneseWidths.get('Yu Gothic')?.bold
        : (device?.[1] ?? japaneseWidths.get(family))
  const table = (bold && regular?.bold) || regular
  if (!table && !bitmap) return
  // These cuts use a compressed synthetic bold. Check local
  // advances and coverage before changing the spacing of an
  // installed face. Keep the requested face for painting.
  const compressed =
    bold &&
    /^(?:Yu Mincho(?: Light)?|Yu Gothic (?:Medium|Light|UI (?:Light|Semilight)))$/.test(family)
  const cut = Number(identity.italic)
  // Some hosts group Yu Mincho Demibold under the base family.
  // Verify both cuts before reusing the base design for bold.
  const verified =
    local &&
    compressed &&
    table &&
    (cells.matchesAscii(name, 2 + cut, table, true) ||
      (family === 'Yu Mincho' &&
        cells.matchesAscii(name, cut, table, true) &&
        cells.matchesAscii(name, 2 + cut, japaneseWidths.get('Yu Mincho Demibold')!))) &&
    cells.coversCjk(identity)
  if (local && !verified) run.slideWidths = new Map()
  else {
    const em = table?.em ?? 256
    prepareDeviceWidths(
      run,
      {
        em,
        compressed,
        simulatedBold: compressed || (bold && bitmap),
        units(ch) {
          if (table) return japaneseAdvance(ch, table) * (em / 256)
          if (/^[ -~]$/.test(ch)) return 128
          return cjkWide.test(ch) ? 256 : 0
        },
      },
      false,
    )
  }
  run.meiryoUI = run.meiryoDigits = run.meiryoLatin = false
  run.worksheetWidths = true
}

// PowerPoint rounds the nominal advances before adding tracking and
// pair adjustments. Prefer measured advances if the face is available.
// Apply synthetic bold only to absent faces or a matching installed cut.
export function prepareEastAsianWidths(frame: TextFrame, run: Run, latin: boolean) {
  const { identity, kerning } = run.font
  const { family, alias, embedded, bold, italic } = identity
  const fonts = frame.theme.fonts
  if (run.reduced) {
    run.meiryoLatin = run.meiryoDigits = run.meiryoUI = false
    run.kernFace = undefined
  }
  if (!fonts || run.upright || (!run.reduced && (run.shift || run.caps === 'small'))) return
  if (alias || embedded) {
    const supplied = !frame.cell && deviceAsianWidths(identity, fonts, true)
    if (supplied) {
      prepareDeviceWidths(run, supplied, latin)
      run.kernFace = undefined
    }
    return
  }
  // A fractional slide em can fall between master units. Round the
  // nominal full cell before tracking, leaving proportional glyphs alone.
  if (
    !latin &&
    !run.reduced &&
    !Number.isInteger(run.font.size * 6) &&
    (!frame.cell ||
      frame.cell.ownerDocument.documentElement.namespaceURI?.includes('/presentationml/'))
  ) {
    const cells = documentCells(fonts)
    const custom = Array.from(run.font.face.matchAll(/"([^"]+)"/g)).some(([, name]) =>
      cells.declaredCss(name),
    )
    const cell = masterUnits(run.font.size * 6) / 6
    if (!custom && Math.min(cell, run.font.size) + run.font.spacing > 0) run.fullEm = cell
  }
  if (simSun(family)) {
    const cells = documentCells(fonts)
    if (cells.localFamily(identity.name)) {
      if (latin) run.slideWidths = new Map()
      return
    }
    if (!cells.missingCjk(identity)) return
    const localized = family === 'SimSun' ? '宋体' : '新宋体'
    const name = identity.name.trim() === localized ? family : localized
    if (fonts.has(name.toLowerCase()) || !cells.missingCjk({ ...identity, name })) return
    // Keep full-width glyphs out of the Latin paint cache. PowerPoint
    // adds one native unit to either cell when simulating bold.
    run.substituteWidths = {
      latin,
      nominal(ch) {
        if (!(latin ? simSunLatin : simSunWide).test(ch)) return 0
        const units = /^[ -~•]$/u.test(ch) ? 128 : 256
        return (units + Number(bold)) / 256
      },
      steps: new Map(),
    }
    run.kernFace = undefined
    return
  }
  if (latin && (family === 'Yu Gothic' || family === 'Yu Gothic Bold')) {
    // The base family's weight selects the table. A named bold family
    // has its own identity. Check both local spellings before substituting.
    const names = japaneseFamily(identity.name)
    if (names?.[0] !== 'Yu Gothic') return
    const cells = documentCells(fonts)
    if (cells.localFamily(identity.name)) {
      // Office leaves Latin pairs unkerned in both base weights.
      if (run.font.kerning === 'normal') run.font = { ...run.font, kerning: 'none' }
      return
    }
    if (!cells.missingCjk(identity)) return
    const regular = japaneseWidths.get(names[0])!
    const table = bold ? regular.bold! : regular
    run.substituteWidths = {
      nominal: (ch) => (ch === '°' ? 1 : (table.ascii[ch.charCodeAt(0) - 32] ?? 0) / table.em),
      latin: true,
      steps: new Map(),
    }
    return
  }
  if (family !== 'Meiryo' && family !== 'Meiryo UI' && family !== 'MS PGothic') {
    const device = !frame.cell && deviceAsianWidths(identity, fonts, true)
    if (device) {
      prepareDeviceWidths(run, device, latin)
      run.kernFace = undefined
    }
    return
  }
  const cells = documentCells(fonts)
  const installed = cells.available(identity.name)
  if (!installed && !cells.missingCjk(identity)) return
  const explicit = run.kernAscii && !cells.declaredCss(identity.name)
  const kern = kerning === 'normal' || !!run.reduced?.pairs
  const metrics =
    family !== 'MS PGothic' && (!installed || explicit)
      ? meiryoMetrics(bold, italic, explicit || kern)
      : undefined
  if (explicit) run.meiryoPairs = metrics?.adjustments
  if (installed) {
    run.slideWidths = new Map()
  } else {
    const regular = japaneseWidths.get(family)!
    let table = (bold && regular.bold) || regular
    if (metrics?.ascii) table = { ...table, ascii: metrics.ascii }
    const extra = Number(bold && !regular.bold)
    const { meiryoMarks } = run
    run.substituteWidths = {
      latin: meiryoMarks,
      nominal(ch) {
        // Both Meiryo families share these advances in all four cuts.
        if (meiryoMarks) {
          if (ch === '×') ch = '+'
          if (ch === '–') ch = '0'
          if (ch === '—') return 1
        }
        const units = japaneseAdvance(ch, table)
        return units && (units + extra) / 256
      },
      steps: new Map(),
      pairs: kern ? metrics?.adjustments : undefined,
    }
    // The substitute face cannot supply the requested kana pair spacing.
    run.kernFace = undefined
  }
  // Both paths supersede the approximate Meiryo class advances.
  run.meiryoLatin = run.meiryoDigits = run.meiryoUI = false
}

// Use the same per-glyph fitting and paint steps as the Japanese profiles.
// PowerPoint adds one native design unit when it simulates bold.
export function prepareRomanWidths(
  frame: TextFrame,
  run: Run,
  kern: boolean,
  marks: boolean | 'mixed' = false,
) {
  const fonts = frame.theme.fonts
  if (!fonts || run.upright || (!run.reduced && (run.shift || run.caps === 'small'))) return
  const pairs = run.reduced ? !!run.reduced.pairs : kern
  const { identity } = run.font
  const cells =
    !identity.alias && !identity.embedded && identity.family === 'Century' && documentCells(fonts)
  const metrics =
    cells && (cells.missingLatin(identity) || cells.matchesClassic(identity, century))
      ? century
      : romanMetrics(fonts, identity, pairs, marks)
  if (!metrics) {
    // Cambria Math has a single cut. Slides compress its synthetic
    // bold before rounding each glyph and adding the stroke.
    const math = identity.family === 'Cambria Math' && wordMathWidths(identity, fonts, true)
    const device = math
      ? deviceProfile(math, identity.bold, pairs ? math.classicPair : undefined, true)
      : deviceLatinWidths(identity, fonts, pairs, true)
    if (device) {
      // Some cuts expose positioning through OpenType alone.
      const positioned = pairs && !device.pair && !run.reduced ? device.positioned : undefined
      prepareDeviceWidths(run, device, true, positioned)
    }
    return
  }
  if (marks === 'mixed') run.kernAscii = pairs
  const extra = Number(metrics.simulatedBold && run.font.identity.bold)
  run.substituteWidths = {
    latin: true,
    nominal(ch) {
      const units = metrics.units(ch)
      return units && (units + extra) / metrics.em
    },
    steps: new Map(),
    pairs: pairs ? metrics.adjustments?.() : undefined,
  }
}

function substituteGlyph(
  c: TextFrame['c'],
  ch: string,
  font: MeasuredFont,
  profile: NonNullable<Run['substituteWidths']>,
  grid = 6,
) {
  let em = profile.nominal(ch)
  // One uncovered mark can use the actual fallback without discarding
  // the surrounding Latin design advances.
  if (!em && profile.latin && font.kerning && romanMark.test(ch)) {
    const probe = { ...designFont(font), widthScale: 1 }
    em = measureAdvance(c, ch, probe).advance / probe.size
  }
  if (!em) return
  const nominal = masterUnits(em * (font.size * grid)) / grid
  const advance = (nominal + font.spacing) * font.widthScale
  if (advance <= 0) return
  const measured = measureAdvance(c, ch, font, { maxWidth: advance })
  return { ...measured, advance, end: advance }
}

// Mixed Latin text keeps explicit pairs across tokens and run boundaries.
export function explicitPairs(run: Run) {
  return !!(run.meiryoPairs || (run.kernAscii && run.substituteWidths?.pairs))
}

// PowerPoint stops Meiryo pair positioning on both sides of a hard hyphen.
export function pairOffset(run: Run, a: string, b: string) {
  if (run.meiryoPairs && (a === '-' || b === '-')) return 0
  return (run.meiryoPairs ?? run.substituteWidths?.pairs)?.get(a + b) ?? 0
}

// Tracking follows host-specific rounding of each nominal glyph.
// Keep complex clusters on the original shaping path.
function substituteAdvance(c: TextFrame['c'], text: string, style: Run) {
  const { substituteWidths: profile, font } = style
  if (!profile || (!profile.latin && text.length !== 1 && !/^[\x20-\x7e]+$/.test(text))) return
  const { steps } = profile
  let width = 0
  let previous = ''
  for (const ch of text) {
    let step = steps.get(ch)
    if (!step) {
      step = substituteGlyph(c, ch, font, profile, style.worksheetWidths ? 150 : 6)
      if (!step) return
      // Cache only the fixed Latin repertoire or ASCII in Japanese runs.
      if (profile.latin || ch.charCodeAt(0) <= 126) steps.set(ch, step)
    }
    if (text.length === 1) return step
    if (previous) width += pairOffset(style, previous, ch) * font.size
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
    left.kanaLanguage !== right.kanaLanguage ||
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

// Printable pairs positioned by the private bold substitute alone.
// All other pairs retain the browser's own shaping.
const carlitoPairs = new Set(
  (
    "'- '. 'A 'O 'V 'W 'Y 'a 'o (O (o -' -. -A -T -V -W -X -Z .' " +
    "A' C- F? Fn L' L- L. L? Lo O' O) RU V' V? Vf Vt Vv Vx W' W? Y' Y? Z? Zs " +
    "f' n' o' o) oV oW vA"
  ).split(' '),
)

// Hard hyphens interrupt positioning on both sides without creating
// an extra line break opportunity before the punctuation.
function separatePair(style: Run, a: string, b: string) {
  return (
    (style.latinLayout && (a === '-' || b === '-')) ||
    (style.carlitoBold && carlitoPairs.has(a + b))
  )
}

// Tokenization splits words, spaces, punctuation and formatted runs.
// Keep pair positioning across those boundaries only on the same line.
export function tokenKerning(frame: TextFrame, left: Run, right: Run, widths?: GlyphWidths) {
  const a = (left.displayText ?? left.text).at(-1)!
  const b = (right.displayText ?? right.text)[0]
  if (right.reduced?.pairs && left.reduced === right.reduced)
    return reducedPair(frame.c, right, a, b)
  if (explicitPairs(right)) {
    if (
      (!explicitPairs(left) && left.font.kerning !== 'normal') ||
      left.font.face !== right.font.face
    )
      return 0
    return pairOffset(right, a, b) * right.font.size
  }
  if (!widths || right.font.kerning !== 'normal')
    return right.kernFace ? kanaKerning(frame, left, right) : 0
  if (
    left.font.kerning !== 'normal' ||
    left.font.face !== right.font.face ||
    (left.meiryoPairs && a === '-') ||
    simulation(frame.c, left.font)
  )
    return 0
  if (separatePair(right, a, b)) return 0
  if (right.substituteWidths) return pairOffset(right, a, b) * right.font.size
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

const ligatures = new Map([
  ['ff', 'ﬀ'],
  ['fi', 'ﬁ'],
  ['fl', 'ﬂ'],
  ['ffi', 'ﬃ'],
  ['ffl', 'ﬄ'],
])

// Noto Sans JP keeps its standard Latin ligatures with tracking enabled.
// Shape printable ASCII before splitting, keeping each ligature indivisible.
export function notoGlyphs(frame: TextFrame, run: Run, text: string, widths: GlyphWidths) {
  const { font } = run
  const { identity } = font
  const fonts = frame.theme.fonts
  if (
    !fonts ||
    identity.family !== 'Noto Sans JP' ||
    identity.alias ||
    identity.embedded ||
    identity.bold ||
    identity.italic ||
    run.caps === 'all' ||
    !/^[ -~]+$/.test(text)
  )
    return text
  const cells = documentCells(fonts)
  const local =
    cells.localFamily(identity.name) ||
    (cells.missingLatin(identity) &&
      !fonts.has('noto sans cjk jp') &&
      cells.localFamily('Noto Sans CJK JP'))
  if (!local) return text
  const glyphs = text.replace(/ff[il]?|f[il]/g, (key) => ligatures.get(key)!)
  // Guard against incomplete local subsets without changing the visible stack.
  if (
    text !== glyphs &&
    !fontAvailable(frame.c, '1024px "Noto Sans JP", "Noto Sans CJK JP", ', 'ﬀﬁﬂﬃﬄ')
  )
    return text
  const positions = new Float64Array(glyphs.length + 1)
  // Quantize successive origins to 1/200 pt before taking the
  // difference and rounding each advance to a master unit.
  let units = 0,
    origin = 0
  const probe = designFont(font)
  const scale = applyFont(frame.c, probe)
  for (let i = 0; i < glyphs.length; i++) {
    const ch = glyphs[i]
    let glyph = widths.get(ch)
    if (!glyph) {
      const raw = measureAdvance(frame.c, ch, probe, undefined, scale).advance
      glyph = { raw, advance: Math.round(raw * ((font.size * 6) / probe.size)) / 6 }
      if (widths.size < 256) widths.set(ch, glyph)
    }
    units += Math.round((glyph.raw * 1000) / probe.size)
    const next = Math.round((units * (font.size * 150)) / 1000)
    positions[i + 1] = positions[i] + Math.round((next - origin) / 25)
    origin = next
    if (ch === '-' || ch === '\\') units = origin = 0
  }
  run.nominal = positions
  return glyphs
}

// PowerPoint rounds nominal advances to 1/8 pt in regular shapes and
// 1/200 pt in horizontal diagram labels before adding pair adjustments.
function roundedAdvance(
  c: TextFrame['c'],
  text: string,
  style: Run,
  widths: GlyphWidths,
  isolated = false,
) {
  const { font, nominal: positions } = style
  const projected = positions && positions[text.length] - positions[0]
  if (projected !== undefined && font.kerning === 'none')
    return layoutAdvance(text, font, projected / 6 + font.spacing * text.length)
  const mode = simulation(c, font)
  const probe = designFont(font)
  const scale = applyFont(c, probe)
  const measure = (s: string) => measureAdvance(c, s, probe, undefined, scale).advance
  const ratio = font.size / probe.size
  // Scale before rounding to keep exact half steps from slipping below the tie.
  const grid = style.worksheetWidths || style.latinLayout === 'diagram' ? 150 : 6
  const toUnits = ratio * grid
  let units = 0,
    natural = 0,
    adjustment = 0,
    previous = ''
  for (const ch of text) {
    let glyph = widths.get(ch)
    if (!glyph) {
      const raw = measure(ch)
      const nominal = mode === 'light' ? Math.round(raw * (2008 / 2048)) + 1 : mode ? raw + 8 : raw
      const advance = masterUnits(nominal * toUnits) / grid
      glyph = { raw, advance }
      if (widths.size < 256) widths.set(ch, glyph)
    }
    if (style.meiryoPairs) {
      if (previous) adjustment += pairOffset(style, previous, ch)
      previous = ch
    }
    units += Math.round(glyph.advance * grid)
    natural += glyph.raw
  }
  units = projected ?? units
  // The simulated face uses isolated positions even above the authored
  // kerning threshold. Preserve the requested glyphs for painting.
  const shaped =
    mode || (isolated && style.slideWidths) || text.length === 1 || font.kerning === 'none'
      ? natural
      : measure(text)
  if (isolated && (shaped !== natural || units <= 0 || widths.size >= 256)) return
  const advance =
    units / grid + (shaped - natural) * ratio + font.spacing * text.length + adjustment * font.size
  return layoutAdvance(text, font, advance, undefined, shaped * ratio + font.spacing * text.length)
}

// A pair uses the size of the leading glyph, which may be a small capital.
// Cache only printable ASCII pairs and share them between layout and paint.
function reducedPair(c: TextFrame['c'], run: Run, a: string, b: string) {
  const reduced = run.reduced
  const pairs = reduced?.pairs
  if (!pairs || !reduced) return 0
  const key = a + b
  const previous = pairs.get(key)
  if (previous !== undefined) return previous
  if (pairs.size >= 512) return 0
  const left = reduced.steps.get(a),
    right = reduced.steps.get(b)
  if (!left || !right) return 0
  const pair = left.text + right.text
  const profile = run.substituteWidths
  let adjustment = profile?.pairs?.get(pair) ?? 0
  if (!profile && !simulation(c, reduced.regular)) {
    c.save()
    try {
      c.textRendering = 'optimizeSpeed'
      const probe = { ...designFont(reduced.regular), kerning: 'normal' as const }
      adjustment = (measureAdvance(c, pair, probe).advance - left.raw - right.raw) / probe.size
    } finally {
      c.restore()
    }
  }
  const delta = Math.round(adjustment * left.font.size * 150) / 150
  pairs.set(key, delta)
  return delta
}

// Only lowercase Latin letters shrink in small caps. Keep the original text
// for searches and preserve browser shaping for unsupported clusters.
function reducedAdvance(c: TextFrame['c'], text: string, run: Run) {
  const reduced = run.reduced!
  if (text.length === 1 && east.test(text) && !/\p{M}/u.test(text)) {
    return (
      substituteAdvance(c, text, run) ?? roundedAdvance(c, text, run, run.slideWidths ?? new Map())
    )
  }
  if (!/^[\x20-\x7e]+$/.test(text)) return
  const { regular, steps } = reduced
  const profile = run.substituteWidths
  let previous = ''
  let width = 0
  for (const ch of text) {
    let step = steps.get(ch)
    if (!step) {
      // Shifted small capitals share the script em with uppercase letters.
      const glyph = run.caps === 'small' ? ch.toUpperCase() : ch
      const small = !run.shift && glyph !== ch
      if (small && !reduced.small) {
        const size = Math.round(regular.size * 120) / 150
        reduced.small = {
          ...regular,
          size,
          spacing: Math.round(regular.spacing * 120) / 150,
          face: regular.face.replace(/[\d.]+px/, size + 'px'),
        }
      }
      const font = small ? reduced.small! : regular
      const glyphs: GlyphWidths = new Map()
      const measured =
        (profile && substituteGlyph(c, glyph, font, profile)) ??
        roundedAdvance(c, glyph, { ...run, font }, glyphs)
      if (!measured) return
      step = { text: glyph, font, measured, raw: glyphs.get(glyph)?.raw ?? 0 }
      steps.set(ch, step)
    }
    if (previous && reduced.pairs) width += reducedPair(c, run, previous, ch)
    previous = ch
    width += step.measured.advance
  }
  return layoutAdvance(text, regular, width)
}

// Retain the browser's full shaping path for unsupported clusters.
function designAdvance(c: TextFrame['c'], text: string, style: Run) {
  if (style.reduced) return reducedAdvance(c, text, style)
  if (style.substituteWidths) return substituteAdvance(c, text, style)
  // Isolate mixed runs and explicitly positioned pairs so automatic
  // browser kerning cannot move a line break.
  if (
    style.slideWidths &&
    (!style.font.kerning || style.meiryoPairs) &&
    (style.meiryoMarks ||
      (simSun(style.font.identity.family) ? simSunLatin : /^[\x20-\x7e]+$/).test(text))
  )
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
  // Split shaping only. The complete token still wraps and records as one.
  if (
    widths &&
    (style.carlitoBold || (style.latinLayout && font.kerning === 'normal' && text.includes('-')))
  ) {
    let start = 0,
      x = 0
    const fragments = []
    for (let i = 1; i < text.length; i++) {
      if (!separatePair(style, text[i - 1], text[i])) continue
      const part = text.slice(start, i)
      fragments.push({ text: part, x })
      x += roundedAdvance(c, part, style, widths)!.advance
      start = i
    }
    if (start) {
      const rest = text.slice(start)
      fragments.push({ text: rest, x })
      x += roundedAdvance(c, rest, style, widths)!.advance
      return { ...layoutAdvance(text, font, x), fragments }
    }
  }
  if (widths || style.nominal) {
    const rounded = roundedAdvance(c, text, style, widths ?? new Map())
    if (rounded) return rounded
  }
  if (asian && style.fullEm && !approximate && text.length === 1 && !/\p{M}/u.test(text)) {
    // At display sizes even a full-em glyph can miss the em by more
    // than 1/64 px. Check the resolved face at design size instead.
    const probe = designFont(font)
    if (measureAdvance(c, text, probe, { fullEm: true }).advance === probe.size) {
      const advance = style.fullEm + font.spacing
      return layoutAdvance(text, font, advance, undefined, font.size + font.spacing)
    }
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
  if (style.nominal || explicitPairs(style)) return splitWidth(c, token, style, widths)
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
    text: style.nominal ? token.normalize('NFKD') : token,
    displayText: style.nominal ? token : displayText,
    width,
    measured,
    reduced: exact && !asian ? style.reduced : undefined,
    substituteWidths: exact ? style.substituteWidths : undefined,
    meiryoWidths: exact && !style.reduced ? (style.meiryoWidths ?? style.slideWidths) : undefined,
  }
}
