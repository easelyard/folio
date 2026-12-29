import officeData from '../fonts/data/officeAdvances.json' with { type: 'json' }

const { clusters, joinedClusters } = officeData
import { readyFont } from '../fonts/ready.js'
import { kanaFamily, yuLatinPair } from '../fonts/japaneseKerning.js'
import { japaneseWidths, type JapaneseWidths } from '../fonts/japaneseWidths.js'
import { latin, type FeatureHost } from './features.js'
import { gbLetters, gbSymbols, gbText, japaneseSymbols, greekFallback } from './fontSlots.js'
import { punctuationMark, wordJapaneseAdvance } from './japanese.js'
import { applyFont, fontAvailable, layoutAdvance, measureAdvance } from '../render/advances.js'
import { japaneseFamily } from '../fonts/family.js'
import { narrowFace } from '../fonts/fallback.js'
import { asianDesignCells, averageWidthEm, sourceMetrics, textCell } from '../fonts/metrics.js'
import { measureBounds, syntheticBold } from '../fonts/probe.js'
import { dotsPerPixel, type TextItem } from './characters.js'
import type { CaseSpan, FieldValues, Item } from './model.js'
import type { paragraphStyle } from './paragraphStyle.js'
import type { Inline } from './runs.js'
import { value, twips, type Font } from './styles.js'

const hebrewOrArabic = /[\u0590-\u06ff]/u
const standardLigatures = new Set([
  ...clusters,
  ...joinedClusters,
  'fft',
  'tf',
  'ttf',
  'tti',
  'fﬁ',
  'fﬂ',
])
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
export const east = /[\u2e80-\u9fff\uac00-\ud7ff\uf900-\ufaff\uff00-\uffef]/u
// Break Latin compounds at a dash without splitting Asian dash sequences.
export const tokens =
  /[\p{Script=Latin}0-9]+[–—](?=[\p{Script=Latin}0-9])|[^\s\u2e80-\u9fff\uac00-\ud7ff\uf900-\ufaff\uff00-\uffef\-/‐]+[-/‐]?|./gu
const fullEm = { fullEm: true }
// Bold design average and the four verification advances (W, i, m, 0)
// in the same 2048-unit em as Word's automatic DE/DN spacing.
const boldSamples = new Map([
  ['Times New Roman', [874, 2048, 569, 1706, 1024]],
  ['Cambria', [1228, 1969, 644, 1823, 1213]],
  ['Arial', [980, 1933, 569, 1821, 1139]],
  ['Calibri', [1098, 1856, 503, 1666, 1038]],
])

// Word's line and page fit decisions use 4096 subdivisions of a point.
const unitsPerPixel = (4096 * 3) / 4
export const wordUnits = (px: number) => Math.round(px * unitsPerPixel)

// Round each authored distance before accumulating layout advances.
// A half unit distinguishes a one-unit overflow from arithmetic noise.
export const halfWordUnit = 0.5 / unitsPerPixel
export const snapWordLength = (px: number, legacy = false) =>
  legacy ? px : wordUnits(px) / unitsPerPixel

export const leaderUnitsPerPixel = dotsPerPixel

// Page and tab positions convert directly from Word units to print dots.
export function positionDots(px: number) {
  return Math.round((wordUnits(px) * dotsPerPixel) / unitsPerPixel)
}

// A 21-bit fractional scale reproduces print rounding on long text advances.
const advancePrecision = 2 ** 21
const advanceScale = Math.round((dotsPerPixel * advancePrecision) / unitsPerPixel)
export function advanceDots(px: number) {
  return Math.round((wordUnits(px) * advanceScale) / advancePrecision)
}

// Case (§17.3.2.5) and Japanese backslash substitution only affect the
// displayed glyphs. Preserve one-to-one mapping and selection offsets.
export function displayText(text: string, font: Font) {
  if (font.symbolGlyph && text.length === 1) return font.symbolGlyph
  if (font.yenSign && text.includes('\\') && !font.eastAsianCell) text = text.replaceAll('\\', '¥')
  if (font.caps !== 'all') return text
  const upper = text.toUpperCase()
  if (upper.length === text.length) return upper
  return text.replace(/\p{Ll}/gu, (ch) => {
    const mapped = ch.toUpperCase()
    return mapped.length === ch.length ? mapped : ch
  })
}

// A nonbreaking space keeps the full em. Isolate it so painting a merged
// line does not add a second pair adjustment across the boundary.
const caseRuns = /[\p{Ll} ][\p{Ll}\p{M} ]*|[^\p{Ll} \u00a0]+|\u00a0\p{M}*/gu
const capitalLatin = /^[\x20-\x7e\u00a0]+$/
const reduced = /[\p{Ll} ]/u
const fixedDashes = /[—―]/u
const cellText = /^[—―\x20-\x7e\u00b7\u3041-\u3096\u309d-\u30ff\u3400-\u9fff\uf900-\ufaff]+$/u
type CellProfile = {
  scale: number
  ink: Font
  substitute: boolean
  letters?: Map<string, Font>
  bases?: string
  table?: JapaneseWidths
  extra: number
  ligatures?: ReadonlyMap<string, number>
  latin?: Font['latinWidths']
  em: number
}
// Simulated weight also advances the full-width punctuation cells.
function fullCell(text: string, font: Font) {
  return (
    (cellText.test(text) && (font.fixedJapanese || !fixedDashes.test(text))) ||
    ((font.japanese || font.chinese) && font.fixedJapanese && japaneseSymbols.test(text)) ||
    (font.identity.family === 'SimSun' &&
      (font.chinese || font.japanese || font.regional ? gbSymbols : gbLetters).test(text)) ||
    ((font.regional || font.latinOnly) && /^[、。，]$/u.test(text)) ||
    (font.fullWidthSymbols &&
      (font.chinese || font.japanese ? /^[“”‘’—]+$/u.test(text) : gbText.test(text)))
  )
}

// Use the design advance before weight and scale. The fixed-pitch
// Japanese faces use half a cell for the middle dot, nonbreaking
// hyphen, em dash and Greek letters outside the JIS alphabet.
// A horizontal bar (U+2015) instead occupies the whole cell.
function cellUnits(text: string, font: Font, { table, em }: CellProfile) {
  if (table) return (wordJapaneseAdvance(text[0], table, font) * em) / 256
  return text.charCodeAt(0) < 128 ||
    (font.fixedJapanese && (text === '·' || text === '‑' || text === '—' || greekFallback(text[0])))
    ? em / 2
    : em
}

export function* fixedClusters(text: string) {
  for (const { segment } of graphemes.segment(text)) yield segment
}

// The line can merge words after wrapping. Preserve combining marks
// with their base and leave complex scripts in their original spans.
function* capitalPieces(text: string) {
  if (supportedLatin(text)) {
    yield* text
    return
  }
  for (const [span] of text.matchAll(caseRuns)) {
    if (/^[\x20-\x7e\u00a0\p{Script=Latin}\p{M}]+$/u.test(span)) yield* fixedClusters(span)
    else yield span
  }
}

const singleWeight = /^(?:N?SimSun|SimHei|FangSong|KaiTi|MS UI Gothic|MS P?(?:Gothic|Mincho))$/

// Width percentages in Word are integral. Scale the face's average
// advance in design units first, truncating the fractional part.
const scaledAverage = (units: number, scale: number) =>
  Math.floor((units * Math.round(scale * 100)) / 100)

function plainLatin(font: Font, allowSpacing = false) {
  return (
    (allowSpacing || (!font.spacing && font.widthScale === 1)) &&
    !font.shift &&
    !font.vertical &&
    !font.pgothic &&
    !font.japanese
  )
}

function simpleLatin(text: string, font: Font) {
  return latin.test(text) || (!!font.measuredMarks && supportedLatin(text, font.measuredMarks))
}

// A decomposed vowel retains the advance of its base in these cuts.
// Other combining sequences still require the browser's full shaper.
const vowelMark = /([aeiouy])[\u0300-\u0303\u0308]/giu
function latinBases(text: string) {
  return text.replace(vowelMark, '$1')
}

function supportedLatin(text: string, widths?: Font['latinWidths']) {
  if (/^[\x20-\x7e]+$/.test(text)) return true
  if (!widths?.symbols || !text) return false
  for (const ch of text) if (!/[ -~¥]/.test(ch) && !widths.symbols[ch]) return false
  return true
}

// Keep pair indices aligned with the source text. Some cuts isolate
// fi and fl, while others isolate ff and only the last letter of fl.
function kerningText(text: string, font: Font) {
  const separate = (font.latinWidths ?? font.localLatin)?.separateLigatures
  if (!separate || font.noLigatures || font.spacing || !text.includes('f')) return text
  if (separate === 'fi') return text.replace(/f[il]/g, '\ufffc\ufffc')
  return text.replace(/ff/g, '\ufffc\ufffc').replace(/fl/g, 'f\ufffc')
}

// Match the longest measured ligature first. The keys are literal
// lowercase letters from the built-in width tables. Contiguous Han
// share an origin in the Japanese substitute's paint pass.
const hanPieces = /[\u3400-\u9fff\uf900-\ufaff]+|./gu
const ligaturePatterns = new WeakMap<ReadonlyMap<string, number>, RegExp>()
function glyphs(text: string, ligatures?: CellProfile['ligatures'], table?: JapaneseWidths) {
  if (!ligatures || text.length < 2 || !/[ft]/.test(text))
    return table ? (text.match(hanPieces) ?? []) : text
  let pattern = ligaturePatterns.get(ligatures)
  if (!pattern) {
    const keys = [...ligatures.keys()].sort((a, b) => b.length - a.length)
    pattern = new RegExp(keys.join('|') + '|' + hanPieces.source, 'gu')
    ligaturePatterns.set(ligatures, pattern)
  }
  return text.match(pattern) ?? []
}

// Split substitutions at marked vowels. Calibri can keep the mark on
// the final letter of a ligature. Other cuts shape that vowel separately.
function* markedGlyphs(text: string, profile: CellProfile) {
  let start = 0
  for (const { index } of text.matchAll(vowelMark)) {
    const join = profile.ink.identity.family === 'Calibri'
    const end = index + Number(join)
    let cursor = start
    for (const glyph of glyphs(text.slice(start, end), profile.ligatures)) {
      cursor += glyph.length
      yield join && cursor === end ? glyph + text[end] : glyph
    }
    if (!join) yield text.slice(index, index + 2)
    start = index + 2
  }
  yield* glyphs(text.slice(start), profile.ligatures)
}

function classicText(text: string, font: Font) {
  return (
    !font.caps &&
    !font.shift &&
    !font.vertical &&
    (!font.eastAsianCell || !!font.latinWidths) &&
    !font.pgothic &&
    !font.fixedJapanese &&
    supportedLatin(
      font.latinWidths && /[\u0300-\u0303\u0308]/u.test(text) ? latinBases(text) : text,
      font.latinWidths ?? font.localLatin,
    )
  )
}

function scaledLatin(text: string, font: Font) {
  if (font.localLatin && font.widthScale !== 1 && classicText(text, font)) return font.localLatin
}

// Superscripts and subscripts still form script boundaries (§17.3.1.2–3).
// Use their reduced em for spacing, except on raised note labels.
function allowsScriptGap(font: Font) {
  return !font.shift || (font.referenceSize !== undefined && !font.noteMark)
}

// One font cache and work budget per document layout.
export class WordMeasure {
  private budget = 1_000_000
  private bidiBudget = 262144
  private activeFont?: Font
  private fontScale = 1
  private precise = false
  private fractionalEm = 0
  private readonly glyphUnits = new Map<string, number>()
  private readonly kernPairs = new Map<string, number>()
  private readonly cells = new WeakMap<Font, CellProfile | null>()
  private readonly present = new Map<string, boolean>()
  private readonly compatibleAverage = new Map<string, boolean>()
  private readonly synthesized = new Map<string, boolean>()
  private readonly pairFonts = new WeakMap<Font, Font>()
  private readonly classicScale = new WeakMap<Font, number>()
  private readonly latinFonts = new WeakMap<Font, Font>()
  private readonly cambriaFonts = new WeakMap<Font, Font>()
  private readonly boldInk = new WeakMap<Font, { font: Font; advance: number }>()
  private readonly capitals = new WeakMap<Font, Font>()
  private readonly smallFonts = new WeakMap<Font, Font>()
  private readonly boldFonts = new WeakMap<Font, Font>()
  private readonly originalFonts = new WeakMap<Font, Font>()

  private c: CanvasRenderingContext2D
  constructor(
    private readonly standard: CanvasRenderingContext2D,
    private readonly host?: FeatureHost,
  ) {
    this.c = standard
  }

  // A terminal joining control can leave the Arabic shaping run
  // under an LTR base direction. Match the direction used for ink.
  private rtl<T>(measure: () => T) {
    const previous = this.standard.direction
    this.standard.direction = 'rtl'
    try {
      return measure()
    } finally {
      this.standard.direction = previous
    }
  }

  joinedAdvance(text: string, font: Font) {
    return this.rtl(() => this.measure(text, font))
  }

  // Cap synchronous browser layout probes independently. Exhaustion
  // leaves the same word-level ordering used in detached documents.
  bidiRoot(cost: number) {
    if ((this.bidiBudget -= cost) > 0) return this.host?.isolatedRoot()
  }

  private activate(font: Font, precise = false, simple = false) {
    const next = (simple && font.features && this.host?.context(font.features)) || this.standard
    if (font !== this.activeFont || precise !== this.precise || next !== this.c) {
      this.c = next
      // Canvas can suppress optional ligatures independently of pair
      // kerning. Restore normal shaping before measuring the next face.
      if (this.c === this.standard)
        this.c.textRendering = font.noLigatures ? 'optimizeSpeed' : 'auto'
      this.fontScale = applyFont(this.c, font, precise)
      this.fractionalEm = 0
      if (font.face !== this.activeFont?.face || font.features !== this.activeFont?.features)
        this.glyphUnits.clear()
      if (precise && plainLatin(font)) {
        const { embedded, family, name } = font.identity
        const em = textCell(font.identity)?.unitsPerEm
        if (
          em &&
          wordUnits(font.size) % em &&
          !embedded?.eastAsianUnits &&
          !(family && Object.hasOwn(asianDesignCells, family)) &&
          (embedded || this.installed(name))
        )
          this.fractionalEm = em
      }
      this.activeFont = font
      this.precise = precise
    }
  }

  readonly measure = (text: string, font: Font) => this.advance(text, font, east.test(text))

  readonly averageWidth = (font: Font) => {
    const average = averageWidthEm(font.identity, this.boldInk.has(font))
    if (average && (font.identity.embedded || this.installed(font.identity.name))) return average
  }

  // Apply installed-face rules only to the requested family. A browser
  // substitute may have its own kerning pairs and a real bold weight.
  private installed(family: string) {
    if (family.length > 256) return false
    family = family.toLowerCase()
    let found = this.present.get(family)
    if (found === undefined) {
      found = fontAvailable(this.standard, '256px "' + family + '", ')
      this.present.set(family, found)
    }
    return found
  }

  private browserBold(font: Font) {
    const { name, family, italic } = font.identity
    if (
      !name ||
      name.length > 256 ||
      /["\\\p{Cc}]/u.test(name) ||
      font.legacyCell ||
      family === 'Symbol' ||
      family === 'Wingdings' ||
      (family && (singleWeight.test(family) || Object.hasOwn(asianDesignCells, family)))
    )
      return false
    const primary = (italic ? 'italic ' : '') + '512px "' + name + '", '
    let found = this.synthesized.get(primary)
    if (found === undefined) {
      if (this.synthesized.size >= 256) return false
      found = syntheticBold(this.standard, primary)
      this.synthesized.set(primary, found)
    }
    return found && !font.eastAsianCell
  }

  latinFont(text: string, font: Font): Font {
    const { family, name, bold, alias, embedded } = font.identity
    if ((alias && !embedded) || font.vertical || font.japanese) return font
    // Contextual shaping can drop the initial tonos in a sequence of
    // capitals. Keep verified Cambria advances on the affected words.
    // Cyrillic words use these widths for fallback ink and classic italic pairs.
    const scripts = font.cambriaScripts
    if (
      scripts &&
      !font.caps &&
      !font.shift &&
      /[Ά-ώА-яЁё]/u.test(text) &&
      supportedLatin(text, scripts)
    ) {
      let selected = this.cambriaFonts.get(font)
      if (!selected) {
        selected = { ...font, cambriaScripts: undefined, latinWidths: scripts }
        this.cambriaFonts.set(font, selected)
      }
      font = selected
    }
    if (!alias && !embedded && /^Arial Narrow$/i.test(name.trim())) {
      if (!/^[\x20-\x7e]+$/.test(text)) return font
      const prior = this.latinFonts.get(font)
      if (prior) return prior
      const selected = narrowFace(this.standard, bold, font.identity.italic)
      if (selected) {
        // This cut has only classic kern pairs. As for supplied faces,
        // Word uses them with character spacing or legacy shaping.
        const kerning = font.spacing || font.noLigatures ? font.kerning : 'none'
        const widthScale = font.widthScale * selected.scale
        const resolved: Font = {
          ...font,
          face: font.face.replace(/"\s*Arial Narrow\s*"/i, '"' + selected.name + '"'),
          kerning,
          modernKerning: false,
          unscaledKern: font.widthScale !== 1 && kerning === 'normal',
          spacing: font.spacing / selected.scale,
          widthScale,
        }
        if (kerning === 'normal') this.classicScale.set(resolved, selected.scale)
        this.latinFonts.set(font, resolved)
        this.latinFonts.set(resolved, resolved)
        return resolved
      }
    }
    // The Japanese substitute already positions each Latin glyph. Apply
    // the source pairs only to words fully covered by its width table.
    if (
      font.modernKerning &&
      font.kerning === 'normal' &&
      !font.caps &&
      family?.startsWith('Yu ') &&
      supportedLatin(text) &&
      this.cellProfile(font, text)?.substitute
    ) {
      const pair = yuLatinPair(font.identity, font.openTypePairs)
      if (pair) {
        let selected = this.pairFonts.get(font)
        if (!selected) {
          selected = {
            ...font,
            kerning: 'none',
            classicPair: pair,
            pairSize: font.size * font.widthScale,
          }
          this.pairFonts.set(font, selected)
        }
        return selected
      }
    }
    // Word does not use the legacy kern pairs in these Latin slots
    // even when the run meets the kerning threshold.
    const unkerned =
      !embedded &&
      font.kerning === 'normal' &&
      (family === 'Microsoft YaHei' ||
        family === 'Microsoft JhengHei' ||
        family === 'Malgun Gothic')
    // A verified substitute already includes the requested weight.
    // Preserve the bold paint face and its registered family.
    const substitute =
      font.registeredLatin &&
      font.latinWidths &&
      !font.caps &&
      supportedLatin(text, font.latinWidths)
    const canSimulate =
      !substitute && bold && font.caps !== 'small' && (!embedded || embedded.syntheticBold)
    const widths = font.latinWidths ?? font.localLatin
    // Combining tracking and horizontal scaling selects classic pairs.
    const modernPairs = font.modernKerning && (!font.spacing || font.widthScale === 1)
    const classicPair =
      // The decoded ASCII table cannot position punctuation outside ASCII.
      // Use the verified pair table for its full set of supported symbols.
      (font.registeredLatin && widths ? undefined : embedded?.classicPair) ??
      // Tracking and disabled ligatures restore pairs between separate letters.
      (widths?.substitutePair && (font.noLigatures || font.spacing)
        ? widths.classicPair
        : undefined) ??
      widths?.substitutePair ??
      (font.openTypePairs || (modernPairs && widths?.legacyPairsOnly)
        ? undefined
        : widths?.classicPair)
    if ((classicPair || font.localLatin) && font.kerning === 'normal' && classicText(text, font)) {
      const known = this.pairFonts.get(font)
      if (known) return known
      // Do not add the browser's GPOS kerning to the classic adjustments.
      const plain: Font = { ...font, kerning: 'none', classicPair }
      const selected = this.latinFont(text, plain)
      this.pairFonts.set(font, selected)
      return selected
    }
    if ((!unkerned && !canSimulate) || !simpleLatin(text, font)) return font
    const prior = this.latinFonts.get(font)
    if (prior) return prior
    const cssBold = canSimulate && !embedded && this.browserBold(font)
    // Measure the regular outlines when Word simulates bold. A supplied
    // real weight or explicit Yu Mincho Demibold keeps its own advances.
    let resolved = font
    if (unkerned && this.installed(family)) resolved = { ...font, kerning: 'none' }
    else if (
      canSimulate &&
      (embedded ||
        cssBold ||
        (family === 'Yu Mincho Demibold' &&
          japaneseFamily(name)?.[0] === 'Yu Mincho' &&
          this.installed('Yu Mincho')))
    ) {
      resolved = { ...font, face: font.face.replace(/^(italic )?bold /, '$1') }
      // One design unit per glyph. Prefer the decoded or verified em
      // of the selected face before the usual Windows TrueType em.
      const unit = font.size / (textCell(font.identity)?.unitsPerEm ?? 2048)
      this.boldInk.set(resolved, {
        font: cssBold || embedded?.unitsPerEm ? { ...font, spacing: font.spacing + unit } : font,
        advance: unit * font.widthScale,
      })
      this.latinFonts.set(resolved, resolved)
    }
    this.latinFonts.set(font, resolved)
    return resolved
  }

  // The single-weight faces use one extra design unit per glyph in
  // simulated bold, including ordinary spaces. Keep the Japanese symbol
  // and balanced-cell rules when the requested face is substituted.
  boldAdvance(text: string, font: Font, japaneseRun: boolean) {
    const { family, bold, alias, embedded } = font.identity
    if (!bold || alias || embedded || !family) return 0
    // Bold on the base Yu Mincho face adds one unit per full-width
    // cell. The named Demibold face has its own design advances.
    if (
      family === 'Yu Mincho Demibold' &&
      font.japanese &&
      japaneseFamily(font.identity.name)?.[0] === 'Yu Mincho' &&
      this.installed('Yu Mincho') &&
      wordJapaneseAdvance(text, japaneseWidths.get('Yu Mincho')!, font) === 256
    )
      return (font.size * font.widthScale) / 2048
    if (!singleWeight.test(family)) return 0
    const japanese =
      (font.fixedJapanese ||
        font.pgothic ||
        (family === 'MS UI Gothic' && this.installed(family))) &&
      (((font.japanese || font.legacyLid === 0x0411) && east.test(text)) ||
        (japaneseRun && /^[\x21-\x7e\u00a1-\u00ff\u2010-\u27ff]+$/u.test(text)))
    if (japanese || (fullCell(text, font) && this.installed(family)))
      return (font.size * font.widthScale) / 256
    return 0
  }

  // A measured substitute can preserve the exact design average
  // used at a script boundary. Keep unknown cuts on the browser path.
  private substitutedAverage(font: Font, regional: boolean) {
    const { name, alias, embedded, bold, italic, family } = font.identity
    if (alias || embedded || italic || (bold && !regional)) return
    if (!family || name.trim().toLowerCase() !== family.toLowerCase()) return
    if (family === 'Cambria' && font.latinWidths)
      return font.latinWidths.average / font.latinWidths.em
    const expected = bold ? boldSamples.get(family) : undefined
    if (!expected && (bold || family !== 'Calibri')) return
    const face = font.face.replace(/[\d.]+px/, '2048px')
    const key = name + '|' + face
    let matches = this.compatibleAverage.get(key)
    if (matches === undefined) {
      const c = this.standard
      c.save()
      try {
        c.font = readyFont(face, c.canvas)
        c.letterSpacing = '0px'
        c.fontKerning = 'none'
        matches = expected
          ? expected.slice(1).every((n, i) => c.measureText('Wim0'[i]).width === n)
          : c.measureText('0123456789').width === 20480 * sourceMetrics.Calibri.digit
        if (this.compatibleAverage.size < 32) this.compatibleAverage.set(key, matches)
      } finally {
        c.restore()
      }
    }
    if (matches) return expected ? expected[0] / 2048 : sourceMetrics.Calibri.averageWidth
  }

  // Balanced Japanese spaces use the Asian half cell, including
  // the face's design-unit rounding, with full double-byte tracking.
  balancedSpace(font: Font) {
    const { size, widthScale, spacing } = font
    const profile = widthScale !== 1 ? this.cellProfile(font) : undefined
    const cell = profile ? this.scaledCell(profile.em / 2, profile) / profile.em : widthScale / 2
    return Math.max(0, size * cell + spacing * widthScale)
  }

  repeatedSpace(font: Font, asian: Font, average: number) {
    // Each space carries Latin tracking and half the East Asian tracking.
    const size = font.caps === 'small' ? this.smallFont(font).size : font.size
    return Math.max(0, (size * average + font.spacing + asian.spacing / 2) * font.widthScale)
  }

  // Keep a marked vowel on its Latin base cell when the requested
  // face is missing. These MS Mincho forms use a full cell instead.
  pinyinAdvance(text: string, font: Font) {
    if (font.identity.family === 'MS Mincho' && /[ǎǐǒǔǖǘǚǜ]/u.test(text)) {
      if (--this.budget < 0) throw Error('Document layout too large')
      return this.fixedAdvance(font)
    }
    return this.measure(text.normalize('NFD')[0], font)
  }

  // The scaled em of a fixed Japanese face rounds in design units.
  // The same cell controls full-width punctuation, spaces and digits.
  fixedAdvance(font: Font) {
    const profile = this.cellProfile(font)
    const scale = profile ? this.scaledCell(profile.em, profile) / profile.em : font.widthScale
    return Math.max(0, font.size * scale + font.spacing * font.widthScale)
  }

  scriptAverage(font: Font, regional = false) {
    return this.averageWidth(font) ?? this.substitutedAverage(font, regional)
  }

  automaticGap(
    style: ReturnType<typeof paragraphStyle>,
    left: string,
    right: string,
    previous: Font,
    font: Font,
  ) {
    if (
      (previous.latinOnly && font.latinOnly) ||
      !style.scriptBoundary(left, right) ||
      !allowsScriptGap(previous) ||
      !allowsScriptGap(font)
    )
      return 0
    const balanced =
      style.wrapping.balanceWidths && !!(font.japanese || font.chinese) && !font.regional
    return this.scriptGap(previous, balanced, font.regional)
  }

  // Automatic DE/DN spacing uses a quarter of the preceding
  // run's full Asian cell or two average Latin advances.
  readonly scriptGap = (font: Font, balanced = false, regional = false) => {
    font = this.authoredFont(font)
    const { size, spacing, widthScale, identity } = font
    // A balanced Latin-to-Japanese boundary uses a full scaled em
    // with the tracking of a double-byte cell.
    if (balanced && !font.japanese) return Math.max(0, (size + 2 * spacing) * widthScale) / 4
    const average = this.scriptAverage(font, regional)
    let cell = widthScale
    if (average && !identity.embedded?.eastAsianUnits) {
      const em = textCell(identity)?.unitsPerEm ?? 2048
      cell = (2 * scaledAverage(Math.round(average * em), widthScale)) / em
    } else if (identity.bold || widthScale !== 1) return this.fixedAdvance(font) / 4
    return Math.max(0, size * cell + spacing * widthScale) / 4
  }

  // Only older faces round scaled advances in design units. Newer
  // faces retain fractional scaling, including the automatic script gap.
  private scaledCell(units: number, { scale, extra, table }: CellProfile) {
    const scaled = (units + extra) * scale
    return table?.fractional ? scaled : Math.round(scaled)
  }

  private rememberCell(font: Font, profile: CellProfile | null) {
    this.cells.set(font, profile)
    if (profile && font !== profile.ink) {
      this.cells.set(profile.ink, profile)
      this.originalFonts.set(profile.ink, font)
    }
  }

  cellProfile(font: Font, text?: string) {
    // Apply a partial cut only to runs containing a verified gap.
    const partial = font.partialLatin
    if (partial && (!text || !partial.symbols.some((ch) => text.includes(ch)))) return
    const latin = font.latinWidths ?? partial?.widths
    if (latin) {
      // Retain browser shaping for any unsupported cluster. Keep a distinct
      // ink font so adjacent non-ASCII text cannot absorb a measured span.
      if (!text || font.caps || font.vertical) return
      const bases =
        /[\u0300-\u0303\u0308]/u.test(text) &&
        (latin.ligatures || font.identity.family === 'Cambria')
          ? latinBases(text)
          : undefined
      if (!supportedLatin(bases ?? text, latin)) return
      let profile = this.cells.get(font)
      if (!profile) {
        profile = {
          scale: scaledAverage(latin.average, font.widthScale) / latin.average,
          extra: Number(font.identity.bold && !!latin.simulatedBold),
          letters: new Map(),
          ligatures: !font.noLigatures && !font.spacing ? latin.ligatures : undefined,
          latin,
          em: latin.em,
          ink: { ...font, kerning: 'none' },
          substitute: true,
        }
        this.rememberCell(font, profile)
      }
      return bases ? { ...profile, bases } : profile
    }
    const { name, alias, embedded } = font.identity
    const family = font.identity.family ?? (font.measuredAsian && name.trim())
    if (!family || alias || embedded) return
    const korean = family === 'Batang' || family === 'Malgun Gothic'
    if (korean && (!text || !/^[\uac00-\ud7a3]+$/u.test(text))) return
    let profile = this.cells.get(font)
    if (profile === undefined) {
      // FontIdentity selects the line cell of the named weight. Only
      // apply the base family's bold profile to a request for that base.
      const base =
        family === 'Yu Gothic Bold' || family === 'Yu Mincho Demibold'
          ? (japaneseFamily(name)?.[0] ?? family)
          : family
      const regular = font.measuredAsian ?? japaneseWidths.get(base)
      if (!regular && !korean && !singleWeight.test(family)) return
      const bold = font.identity.bold ? regular?.bold : undefined
      const widths = bold ?? regular
      const em = korean ? (family === 'Batang' ? 1024 : 2048) : (widths?.em ?? 256)
      const average = widths?.average ?? em / 2
      const local =
        this.installed(name.trim()) ||
        (korean && this.installed(family === 'Batang' ? '바탕' : '맑은 고딕')) ||
        japaneseFamily(base)?.some((n) => this.installed(n)) ||
        (base !== family && japaneseFamily(family)?.some((n) => this.installed(n)))
      // An installed single-weight face still needs the simulated
      // weight's extra design unit before scaling.
      profile = null
      if (
        font.measuredAsian ||
        !local ||
        em === 256 ||
        (!korean && !widths?.fractional && font.identity.bold)
      ) {
        // Separate calibrated runs from complex scripts and punctuation
        // when the line coalesces adjacent searchable fragments.
        const ink = local
          ? font.widthScale === 1
            ? font
            : { ...font }
          : { ...font, kerning: 'none' as const }
        profile = {
          scale: widths?.fractional
            ? font.widthScale
            : scaledAverage(average, font.widthScale) / average,
          extra: Number(
            font.identity.bold &&
              (font.measuredAsian
                ? !!font.measuredAsian.simulatedBold
                : !bold && family !== 'Malgun Gothic'),
          ),
          ligatures: !local && !font.noLigatures && !font.spacing ? widths?.ligatures : undefined,
          ink,
          substitute: !local,
          table: local ? undefined : widths,
          em,
        }
      }
      this.rememberCell(font, profile)
    }
    if (!profile) return
    if (text !== undefined) {
      if (
        (!profile.substitute && profile.em === 256 && font.widthScale === 1) ||
        font.caps ||
        font.vertical ||
        (font.shift && !profile.substitute)
      )
        return
      if (profile.table) {
        for (const ch of text) {
          if (wordJapaneseAdvance(ch, profile.table, font)) continue
          // Yu's accented Latin letters normally keep the base advance.
          // Preserve each combining sequence for selection and painting.
          if (
            !profile.substitute ||
            !/^Yu (Gothic|Mincho)(?: (?:Light|Medium|Bold|Demibold))?$/.test(family)
          )
            return
          const bases = text.replace(/([A-Za-z])[\u0300-\u036f]+/gu, '$1')
          if (bases === text || !/^[A-Za-z ]+$/.test(bases)) return
          return { ...profile, bases, ligatures: undefined }
        }
      } else if (!korean && !fullCell(text, font)) {
        if (!profile.substitute || !font.fixedJapanese) return
        // The nonbreaking space also occupies a half cell in fixed
        // Japanese faces. Keep the source character for wrapping.
        if (text === '\u00a0') return { ...profile, bases: ' ' }
        // Count an accented Latin base once in a fixed face. Preserve
        // the full grapheme when wrapping and fitting the ink.
        const bases = text.replace(/([A-Za-z])[\u0300-\u036f]+/gu, '$1')
        if (!/^[ -~‑]+$/u.test(bases) && !cellText.test(bases)) return
        if (bases !== text) return { ...profile, bases }
      }
    }
    return profile
  }

  private substituteWidth(text: string, font: Font, profile: CellProfile) {
    const { em, ligatures, latin } = profile
    const glyph = text.length > 1 ? ligatures?.get(text) : undefined
    const units =
      glyph ??
      (text === '¥' || (text === '\\' && displayText(text, font) === '¥')
        ? latin?.yen
        : (latin?.ascii[text.charCodeAt(0) - 32] ?? latin?.symbols?.[text])) ??
      cellUnits(text, font, profile)
    const width =
      (this.scaledCell(units, profile) * font.size) / em + font.spacing * font.widthScale
    return Math.max(0, width) * (glyph === undefined ? text.length : 1)
  }

  // Round each installed glyph in its native design units before
  // applying the run's tracking. Keep the browser's shaped advance.
  private scaledAdvance(
    text: string,
    font: Font,
    { scale, em, extra }: Pick<CellProfile, 'scale' | 'em' | 'extra'>,
    natural: number,
  ) {
    const { widthScale, size, spacing } = font
    let design = 0,
      units = 0
    // A standard ligature rounds as a single installed glyph. Preserve
    // the shaped advance below when a different substitution occurred.
    const ligatures = spacing || font.noLigatures ? undefined : font.localLatin?.ligatures
    for (const ch of glyphs(text, ligatures)) {
      let glyph = this.glyphUnits.get(ch)
      if (glyph === undefined) {
        if (--this.budget < 0) throw Error('Document layout too large')
        const { advance } = measureAdvance(this.c, ch, font, undefined, this.fontScale)
        glyph = Math.round(((advance / widthScale - spacing) * em) / size)
        this.glyphUnits.set(ch, glyph)
      }
      design += glyph
      units += Math.round((glyph + extra) * scale)
    }
    // Preserve shaping if isolated glyphs differ from their run.
    if (design !== Math.round(((natural / widthScale - spacing * text.length) * em) / size))
      return natural + ((size * widthScale * extra) / em) * text.length
    return Math.max(0, (size * units) / em + spacing * widthScale * text.length)
  }

  // Fit the paint on a merged run or a grapheme before fitText
  // distributes its own stretch. Never stretch a tab to its stop.
  cellInk(text: string, font: Font, width: number) {
    const profile = this.cellProfile(font, text)
    if (width > 0 && profile) {
      const ink = profile.extra
        ? this.withBoldSpacing(font, (font.size * font.widthScale) / profile.em)
        : font
      return this.fittedInk(text, ink, width)
    }
    return font
  }

  // Retain the synthetic weight's extra advance when neighbouring cells
  // are painted as one run. A calibrated substitute may stretch the ink.
  withBoldSpacing(font: Font, advance: number) {
    const prior = this.boldFonts.get(font)
    if (prior) return prior
    const spaced = { ...font, spacing: font.spacing + advance / font.widthScale }
    this.boldFonts.set(font, spaced)
    this.originalFonts.set(spaced, font)
    return spaced
  }

  // Kerning eligibility uses the run's authored letter spacing.
  authoredFont(font: Font) {
    return this.originalFonts.get(font) ?? font
  }

  private smallFont(font: Font) {
    const prior = this.smallFonts.get(font)
    if (prior) return prior
    // MS-OI29500 §2.1.95 rules out a fixed two-point reduction. Word
    // uses four fifths of the original em rounded to a half point.
    const halfPoints = Math.round(((font.size * 3) / 2) * 0.8)
    const size = Math.min(font.size, (halfPoints * 2) / 3)
    const face = font.face.replace(/[\d.]+px/, size + 'px')
    const small: Font = { ...font, caps: 'all', size, face }
    this.smallFonts.set(font, small)
    return small
  }

  private capitalFont(face: Font) {
    let plain = this.capitals.get(face)
    if (!plain) {
      plain = {
        ...face,
        caps: undefined,
        capitalMetrics: undefined,
        pairSize: face.pairSize !== undefined ? face.size * face.widthScale : undefined,
      }
      this.capitals.set(face, plain)
    }
    return plain
  }

  // Classic Word kerns the displayed capitals across size changes and
  // spaces. The adjustment uses the left em, after horizontal scaling.
  private capitalPair(left: string, right: string, font: Font) {
    const face = reduced.test(left) ? this.smallFont(font) : font
    const pair = (left + right).toUpperCase().replaceAll('\u00a0', ' ')
    const lookup = face.latinWidths?.classicPair
    if (lookup) return lookup(pair.charCodeAt(0), pair.charCodeAt(1)) * face.size
    const key = 'caps' + pair + face.face
    const prior = this.kernPairs.get(key)
    if (prior !== undefined) return prior
    if ((this.budget -= 3) < 0) throw Error('Document layout too large')
    this.activate(face, true, true)
    const delta =
      (this.c.measureText(pair).width -
        this.c.measureText(pair[0]).width -
        this.c.measureText(pair[1]).width) /
      this.fontScale
    if (this.kernPairs.size < 1024) this.kernPairs.set(key, delta)
    return delta
  }

  // Keep each word intact for the line breaker. Only its ink changes
  // size. Combining marks follow their base and ASCII spaces use the reduced em.
  private smallCaps(text: string, font: Font, spans?: CaseSpan[]) {
    let x = 0
    if (font.capitalMetrics === 'classic') {
      let start = 0,
        prior = ''
      for (const part of capitalPieces(text)) {
        if (prior && capitalLatin.test(prior + part)) x += this.capitalPair(prior, part, font)
        const face = reduced.test(part) ? this.smallFont(font) : font
        const width = capitalLatin.test(part)
          ? this.advance(part === '\u00a0' ? ' ' : part.toUpperCase(), this.capitalFont(face))
          : this.glyphWidth(part, face, east.test(part))
        const end = start + part.length
        spans?.push({ start, end, x, font: this.fittedInk(part, face, width) })
        start = end
        x += width
        prior = part
      }
      return x
    }
    for (const part of text.matchAll(caseRuns)) {
      const face = reduced.test(part[0]) ? this.smallFont(font) : font
      // Use the same substitute metrics and synthetic weight as full
      // capitals, but measure each span at its own rounded half-point size.
      if (face.capitalMetrics === 'profile' && !face.vertical && capitalLatin.test(part[0])) {
        const plain = this.capitalFont(face)
        const letters = part[0] === '\u00a0' ? ' ' : displayText(part[0], face)
        const selected = this.latinFont(letters, plain)
        // Fitting the entire span obscures differences between the
        // requested and painted advances. Position each ASCII letter
        // with the selected face's pair adjustment before fitting its ink.
        if (
          spans &&
          letters.length > 1 &&
          (this.cellProfile(selected, letters)?.substitute || this.boldInk.has(selected))
        ) {
          let previous = 0
          for (let i = 0; i < letters.length; i++) {
            const ch = letters[i]
            const start = part.index + i
            const width = this.advance(ch, selected)
            if (i) x += this.advance(letters[i - 1] + ch, selected) - previous - width
            previous = width
            spans.push({ start, end: start + 1, x, font: this.fittedInk(ch, face, width) })
            x += width
          }
          continue
        }
        const width = this.advance(letters, selected)
        if (spans)
          spans.push({
            start: part.index,
            end: part.index + part[0].length,
            x,
            font: this.fittedInk(part[0], face, width),
          })
        x += width
      } else {
        spans?.push({ start: part.index, end: part.index + part[0].length, x, font: face })
        x += this.glyphWidth(part[0], face, east.test(part[0]))
      }
    }
    return x
  }

  // Keep each grapheme shaped as a unit even when a substitute paints
  // more than one glyph. Neighbouring sequences may need different fits.
  private pictographs(text: string, font: Font, em: number, spans?: CaseSpan[]) {
    const advance = Math.max(0, (em * font.size + font.spacing) * font.widthScale)
    let x = 0
    for (const { segment, index } of graphemes.segment(text)) {
      if (--this.budget < 0) throw Error('Document layout too large')
      spans?.push({
        start: index,
        end: index + segment.length,
        x,
        font: this.fittedInk(segment, font, advance),
      })
      x += advance
    }
    return x
  }

  advance(text: string, font: Font, normalize = false) {
    if (font.pictographEm) return this.pictographs(text, font, font.pictographEm)
    font = this.latinFont(text, font)
    if (font.caps === 'small' && (font.capitalMetrics || reduced.test(text)))
      return this.smallCaps(text, font)
    return this.glyphWidth(text, font, normalize)
  }

  private glyphWidth(text: string, font: Font, normalize: boolean) {
    if (--this.budget < 0) throw Error('Document layout too large')
    if (font.bidiUnits && hebrewOrArabic.test(text)) {
      const units = font.bidiUnits(
        text,
        font.identity.bold,
        font.identity.italic && !font.syntheticItalic,
      )
      if (units !== undefined) return (units * font.size * font.widthScale) / 2048
    }
    const profile = this.cellProfile(font, text)
    const original = text
    text = displayText(profile?.bases ?? text, font)
    // Fractional ems can truncate to 1/64 px, and bitmap strikes can
    // round individual glyphs even at whole sizes. Use design precision
    // for simple Latin even when the face has an East Asian line cell.
    const simple = simpleLatin(text, font)
    if (profile?.substitute) {
      let width = 0
      if (profile.latin && profile.bases) {
        for (const ch of markedGlyphs(original, profile))
          width += this.substituteWidth(latinBases(ch), font, profile)
      } else
        for (const ch of glyphs(text, profile.ligatures))
          width += this.substituteWidth(ch, font, profile)
      return this.classicAdvance(text, font, width)
    }
    // At small sizes a fractional CSS em can accumulate rounding
    // error across tracked words before the horizontal transform.
    const precise =
      (font.kerning === 'normal' || font.kerning === 'none') &&
      (font.identity.embedded || font.unscaledKern
        ? !font.vertical && !font.japanese
        : !font.identity.alias &&
          plainLatin(font, !!font.spacing && (font.widthScale === 1 || !!font.eastAsianCell))) &&
      simple
    const local = scaledLatin(text, font)
    this.activate(font, !!profile || precise || !!local, simple)
    let { advance } = measureAdvance(
      this.c,
      text,
      font,
      normalize ? fullEm : undefined,
      this.fontScale,
    )
    if (profile) return this.scaledAdvance(text, font, profile, advance)
    if (local) {
      const { em, average } = local
      const scale = scaledAverage(average, font.widthScale) / average
      // Synthetic italic outlines can obscure the bold ink expansion.
      // A verified single-weight registration still adds a unit per glyph.
      const extra = Number(
        this.boldInk.has(font) ||
          (font.registeredLatin && font.identity.bold && local.simulatedBold),
      )
      return this.classicAdvance(
        text,
        font,
        this.scaledAdvance(text, font, { em, scale, extra }, advance),
      )
    }
    // Classic Word scales the glyphs before applying the pair adjustment.
    // Read the same run without kerning to isolate the unscaled delta.
    if (font.classicPair) advance = this.classicAdvance(text, font, advance)
    else if (font.unscaledKern && precise && text.length > 1 && font.kerning === 'normal') {
      this.c.fontKerning = 'none'
      const plain = this.c.measureText(text).width / this.fontScale
      this.c.fontKerning = 'normal'
      const delta = advance / font.widthScale - plain
      // A calibrated substitute must still apply its intrinsic compression.
      advance = Math.max(
        0,
        advance + delta * ((this.classicScale.get(font) ?? 1) - font.widthScale),
      )
    }
    // Keep the simulated weight's extra design unit out of authored tracking.
    const simulation = this.boldInk.get(font)
    if (simulation) advance += text.length * simulation.advance
    if (!this.fractionalEm) return advance

    // Truncate each glyph after the weight adjustment. The usual
    // 2048-unit face at half-point sizes already scales exactly. Keep
    // the shaped run intact if kerning or substitutions change its sum.
    const em = this.fractionalEm
    const size = wordUnits(font.size)
    let design = 0,
      width = 0
    for (const ch of text) {
      let glyph = this.glyphUnits.get(ch)
      if (glyph === undefined) {
        if (--this.budget < 0) throw Error('Document layout too large')
        const measured = measureAdvance(this.c, ch, font, undefined, this.fontScale)
        glyph = Math.round((measured.advance * em) / font.size)
        this.glyphUnits.set(ch, glyph)
      }
      const units = glyph + (simulation ? 1 : 0)
      design += units
      width += Math.floor((units * size) / em)
    }
    return design === Math.round((advance * em) / font.size) ? width / unitsPerPixel : advance
  }

  // Word can measure a sequence as a single advance even if the
  // last letter stays separate. Compare the unkerned advances so that
  // ordinary kern pairs remain independent and ff can precede i or l.
  private *wordParts(text: string, font: Font, probe: Font) {
    const parts = /^[\x21-\x7e]+$/.test(text) ? text : fixedClusters(text)
    if (font.noLigatures || font.spacing || font.caps || !/[ft]/.test(text)) {
      yield* parts
      return
    }
    const profile =
      this.cellProfile(font, text)?.ligatures ??
      font.latinWidths?.ligatures ??
      font.localLatin?.ligatures
    const checked = new Map<string, boolean>()
    let prior = ''
    for (const part of parts) {
      const pair = prior + part
      if (
        standardLigatures.has(pair) ||
        (part.length === 2 && standardLigatures.has(latinBases(pair)))
      ) {
        let merge = checked.get(pair)
        if (merge === undefined) {
          merge =
            !!(pair.length === 2 && profile?.has(pair)) ||
            Math.abs(
              this.measure(pair, probe) - this.measure(prior, probe) - this.measure(part, probe),
            ) > 0.001
          checked.set(pair, merge)
        }
        if (merge) {
          prior = pair
          continue
        }
      }
      if (prior) yield prior
      prior = part
    }
    if (prior) yield prior
  }

  // The breaker measures complete words. Only split them after wrapping
  // when their independent glyph advances reproduce the shaped run.
  splitWord(item: TextItem, out: Item[]) {
    const { text } = item
    // When the whole run used browser shaping, keep its cut throughout.
    const font =
      item.font.latinWidths && !this.cellProfile(item.font, text)
        ? { ...item.font, latinWidths: undefined }
        : item.font
    const probe: Font =
      font.kerning === 'none' && !font.classicPair
        ? font
        : { ...font, kerning: 'none', classicPair: undefined }
    const parts = this.wordParts(text, item.font, probe)
    const from = out.length
    let x = item.x,
      prior = ''
    for (const segment of parts) {
      const width = this.measure(segment, font)
      if (prior) {
        const pair = prior + segment
        // Keep accents and substitutions on both sides when measuring
        // a kern pair. Reuse the normal pair cache for simple letters.
        x +=
          font !== probe && !/^[a-z0-9]{2}$/i.test(pair)
            ? this.measure(pair, font) - this.measure(pair, probe)
            : this.pairKerning(prior, segment, font)
      }
      if (width <= 0) {
        out.length = from
        break
      }
      out.push({ ...item, font, text: segment, x, width, autoGap: undefined })
      prior = segment
      x += width
    }
    const count = Math.abs(x - item.x - item.width) <= 0.01 ? out.length - from : 0
    if (count <= 1) {
      out.length = from
      out.push(item)
    }
    return count
  }

  // A forced line break can split a ligature or kern pair. Shape complete
  // prefixes. Limit each search to the current line so narrow columns
  // do not rescan the entire remaining word.
  wordPrefix(text: string, start: number, font: Font, room: number) {
    const fits = (n: number) =>
      wordUnits(this.advance(text.slice(start, start + n), font)) <= wordUnits(room)
    let lower = 0,
      upper = 1
    while (start + upper <= text.length && fits(upper)) {
      lower = upper
      upper *= 2
    }
    upper = Math.min(upper, text.length - start + 1)
    while (lower + 1 < upper) {
      const mid = (lower + upper) >>> 1
      if (fits(mid)) lower = mid
      else upper = mid
    }
    return lower
  }

  private classicAdvance(text: string, font: Font, advance: number) {
    const pair = font.classicPair
    if (!pair) return advance
    if ((this.budget -= text.length >>> 5) < 0) throw Error('Document layout too large')
    text = kerningText(text, font)
    let delta = 0
    for (let i = 1; i < text.length; i++) delta += pair(text.charCodeAt(i - 1), text.charCodeAt(i))
    return Math.max(0, advance + delta * (font.pairSize ?? font.size))
  }

  // Spaces and punctuation may be measured separately for wrapping.
  // Preserve the pair advance across a boundary between shaped pieces.
  pairKerning(left: string, right: string, font: Font): number {
    if (font.classicPair)
      return (
        font.classicPair(left.charCodeAt(left.length - 1), right.charCodeAt(0)) *
        (font.pairSize ?? font.size)
      )
    if (font.kerning !== 'normal') return 0
    const source = (left.at(-1) ?? '') + (right[0] ?? '')
    if (font.capitalMetrics === 'classic' && source.length === 2 && capitalLatin.test(source))
      return /^.\p{M}/u.test(right) ? 0 : this.capitalPair(source[0], source[1], font)
    // At word boundaries keep the substitute's ink face out of
    // the pair adjustment. Modern small caps kern within one size.
    if (
      font.capitalMetrics === 'profile' &&
      font.latinWidths &&
      source.length === 2 &&
      supportedLatin(source)
    ) {
      if (reduced.test(source[0]) !== reduced.test(source[1])) return 0
      const face = reduced.test(source[0]) ? this.smallFont(font) : font
      const pair = source.toUpperCase()
      return this.pairKerning(pair[0], pair[1], this.latinFont(pair, this.capitalFont(face)))
    }
    if (this.cellProfile(font, source)?.substitute) return 0
    const spaces = font.identity.embedded?.spacePairs
    if (spaces && source.includes(' ') && font.caps !== 'small') {
      // Canvas shapes each word separately, dropping kern pairs with
      // the space glyph. Like other classic pairs these follow scaling.
      return (spaces.get(displayText(source, font)) ?? 0) * font.size
    }
    const classic = this.classicScale.get(font)
    const punctuation = /^[a-z][.,/-]$/i.test(source) || /^[“‘][a-z]$/i.test(source)
    if (punctuation) {
      // Proportional East Asian faces also kern Latin punctuation.
      if (
        font.fixedJapanese ||
        font.pgothic ||
        font.spacing ||
        font.widthScale !== 1 ||
        font.caps === 'small'
      )
        return 0
    } else {
      // Word 2013+ retains space kerning with tracking and horizontal scaling.
      const space =
        (classic !== undefined || font.modernKerning) && font.caps !== 'all' && source.includes(' ')
      if (!plainLatin(font, space) || font.fixedJapanese || font.eastAsianCell) return 0
    }
    if (font.caps === 'small') {
      if (!/\p{Ll}/u.test(source)) return 0
      font = this.smallFont(font)
    }
    const pair = displayText(source, font)
    const wordPair = /^(?:[a-z]{2}|\d{2})$/i.test(pair)
    if (
      !wordPair &&
      !punctuation &&
      !/^(?: [\p{Script=Latin}\p{Script=Greek}]|[\p{Script=Latin}\p{Script=Greek}’] )$/u.test(pair)
    )
      return 0
    // Cache the untracked adjustment. Modern shaping stretches it with
    // the glyphs, while classic Word adds it after horizontal scaling.
    const scale = classic ?? (font.unscaledKern ? 1 : font.widthScale)
    // An unbroken pair avoids the canvas word boundary for classic kern
    // tables. Only measure it here, leaving the document's space untouched.
    const sample = classic === 1 ? pair.replace(' ', '\u00a0') : pair
    const key = (font.features ?? (font.noLigatures ? '-' : '')) + sample + font.face
    const prior = this.kernPairs.get(key)
    if (prior !== undefined) return prior * scale
    if (font.spacing || font.widthScale !== 1) {
      font = { ...font, spacing: 0, widthScale: 1, unscaledKern: false }
      // This face was resolved before wrapping. Do not apply a substitute's
      // intrinsic scale to its advances a second time during the probe.
      if (classic) this.latinFonts.set(font, font)
    }
    const first = this.advance(pair[0], font)
    const second = this.advance(pair[1], font)
    // Across differently painted runs, preserve kerning but do not
    // borrow the width of a ligature which cannot be painted together.
    const unkerned =
      wordPair || sample !== pair
        ? this.advance(sample, { ...font, kerning: 'none' })
        : first + second
    const delta = this.advance(sample, font) - unkerned
    const adjustment = Math.abs(delta) < Math.min(first, second) ? delta : 0
    if (this.kernPairs.size < 1024) this.kernPairs.set(key, adjustment)
    return adjustment * scale
  }

  // Match small-size ink to the resolved advance, including fractional
  // ems and browser-dependent synthetic bold expansion.
  private fittedInk(text: string, font: Font, width: number) {
    this.activate(font, false, !font.bidiUnits || !hebrewOrArabic.test(text))
    const natural = measureAdvance(this.c, displayText(text, font), font, undefined, this.fontScale)
    return natural.advance > 0 && natural.advance !== width
      ? { ...font, widthScale: (font.widthScale * width) / natural.advance }
      : font
  }

  // A compact, single-direction run keeps its logical order. Its
  // word origins for both paint and decoration start at the right.
  private rtlWords({ text, rtl, font, joinedText }: TextItem) {
    return (
      !joinedText &&
      text.includes(' ') &&
      ((rtl ?? font.rtl) || text.trim() === text) &&
      /^[ \u05d0-\u05ea\u0621-\u063a\u0640-\u064a]+(?:\d+)?$/u.test(text)
    )
  }

  // Scaling a line uniformly can move individual words by several
  // points. Keep their measured origins without detaching any letters
  // or exposing a different logical string. Mixed punctuation stays
  // with Canvas so its contextual direction is resolved as a whole.
  private fitBidi(item: TextItem) {
    const { text, width, font } = item
    const rtl = item.rtl ?? font.rtl
    if (this.rtlWords(item)) {
      const spans: CaseSpan[] = []
      let x = width,
        word = '',
        prior = 0
      for (const { 0: part, index: start } of text.matchAll(/ +|[^ ]+/gu)) {
        // Match Arabic trailing-space positioning from line fitting.
        const amount =
          part === ' ' && /\p{Script=Arabic}$/u.test(word)
            ? this.advance(word + part, font) - prior
            : this.advance(part, font)
        x -= amount
        if (part[0] !== ' ') {
          word = part
          prior = amount
          spans.push({
            start,
            end: start + part.length,
            x,
            font: this.fittedInk(part, font, amount),
          })
        }
      }
      if (Math.abs(x) < 0.01 && spans.length) {
        item.caseSpans = spans
        return
      }
    }
    const fit = () => this.fittedInk(item.joinedText ?? text, font, width)
    item.font = rtl ? this.rtl(fit) : fit()
  }

  // MS Mincho and MS Gothic join horizontal bars edge to edge.
  // Substitutes can form short ligatures with blank side bearings.
  // Fit the visible stroke to one cell, keeping tracking outside it.
  private horizontalBar(font: Font, profile: CellProfile) {
    // Use the upright stroke and let oblique ink overhang its
    // advance. Probe at the design em to avoid coarse bounds
    // reported for large canvas fonts.
    const c = this.standard
    c.save()
    try {
      const face = font.face.replace(/^italic /, '').replace(/[\d.]+px/, profile.em + 'px')
      c.font = readyFont(face, c.canvas)
      c.letterSpacing = '0px'
      const { inkLeft, inkRight } = measureBounds(c, '―')
      if (inkLeft === undefined || inkRight === undefined || inkLeft + inkRight <= 0) return
      const widthScale = this.scaledCell(profile.em, profile) / (inkLeft + inkRight)
      return {
        font: { ...font, widthScale, spacing: 0 },
        offset: (inkLeft * widthScale * font.size) / profile.em,
      }
    } finally {
      c.restore()
    }
  }

  private finishInk(item: TextItem) {
    const { text, font, width } = item
    if (width <= 0 || font.vertical || font.caps === 'small') return
    if (font.bidiUnits && !item.fitted && hebrewOrArabic.test(text)) {
      this.fitBidi(item)
      if (font.declaredPreset)
        item.font = {
          ...item.font,
          declaredPreset: { ...font.declaredPreset, missingName: font.identity.name },
        }
      return
    }
    if (font.pictographEm) {
      const spans: CaseSpan[] = []
      this.pictographs(text, font, font.pictographEm, spans)
      item.caseSpans = spans
      return
    }
    // Classic SimSun text can assign a half-cell bullet or full-cell
    // dashes even without a profile for those substitute glyphs.
    const symbols = font.identity.family === 'SimSun' && (font.chinese || font.fullWidthSymbols)
    let spans = item.caseSpans
    let limit = width
    if (
      !spans &&
      !item.fitted &&
      symbols &&
      (text === '•' || /^—+$/u.test(text)) &&
      !this.cellProfile(font, text) &&
      this.cellProfile(font)?.substitute
    ) {
      limit = item.naturalWidth ?? width
      spans = [{ start: 0, end: text.length, x: 0, font }]
    }
    if (spans) {
      // Leave complex clusters to the shaper and ASCII to its own profile.
      if (!/[ -~\p{M}\p{Cf}\u{10000}-\u{10ffff}]/u.test(text)) {
        // Repeated headers can share the original span positions.
        if (item.caseSpans && symbols && text.includes('•'))
          spans = spans.map((span) => ({ ...span }))
        for (const [i, span] of spans.entries()) {
          const advance = (spans[i + 1]?.x ?? limit) - span.x
          const fragment = text.slice(span.start, span.end)
          // Keep the bullet round. Fit a shaped dash sequence as one.
          if (symbols && fragment === '•') {
            const natural = this.measure(fragment, font)
            if (natural > 0 && Number.isFinite(natural)) span.x += (advance - natural) / 2
          } else span.font = this.fittedInk(fragment, font, advance)
        }
        item.caseSpans = spans
        return
      }
      item.caseSpans = undefined
    }
    if (!item.fitted && text !== '\t') {
      const profile = this.cellProfile(font, text)
      // Painting one Latin glyph at a time loses RTL punctuation
      // ordering and mirrored brackets. Keep those runs together.
      if (profile?.latin && font.bidiUnits && (item.rtl ?? font.rtl) && /[^a-z0-9 ]/i.test(text)) {
        item.font = this.rtl(() => this.fittedInk(text, font, width))
        return
      }
      // Layout already assigned every adjusted kana origin. Suppress
      // canvas kerning when classic mode or tracking disabled a pair.
      if (
        font.japanese &&
        text.length > 1 &&
        !profile?.substitute &&
        (kanaFamily(font.identity) || (font.fixedJapanese && this.cellProfile(font)?.substitute))
      ) {
        const ink =
          font.fixedJapanese || font.kerning === 'none'
            ? font
            : { ...font, kerning: 'none' as const }
        item.font = ink
        // Contextual half-width forms can tighten punctuation even with
        // kerning off. A fixed-pitch substitute can also do this before
        // an ideographic space. Keep the searchable run intact.
        let start = 0,
          x = 0
        let spans: CaseSpan[] | undefined
        for (let end = 1; end < text.length; end++) {
          if (!punctuationMark(text[end - 1])) continue
          if (!punctuationMark(text[end]) && !(font.fixedJapanese && text[end] === '\u3000'))
            continue
          spans ??= []
          spans.push({ start, end, x, font: ink })
          x += this.measure(text.slice(start, end), ink)
          start = end
        }
        if (spans) {
          spans.push({ start, end: text.length, x, font: ink })
          item.caseSpans = spans
        }
        return
      }
      const dashes = font.fixedJapanese && fixedDashes.test(text)
      if (
        profile?.substitute &&
        (dashes ||
          (text.length > 1 &&
            (profile.letters ||
              // A proportional substitute needs an origin for every full-width
              // Greek or Cyrillic letter and its surrounding quotes.
              (font.identity.family === 'SimSun' && gbSymbols.test(text)) ||
              (font.fixedJapanese && japaneseSymbols.test(text)) ||
              (profile.table ? /[^\u3400-\u9fff\uf900-\ufaff]/u : /[ -~]/).test(text))))
      ) {
        // Latin and proportional kana need their own origins. Preserve
        // contiguous full-em ideographs in a single paint operation.
        this.budget -= text.length
        if (this.budget < 0) throw Error('Document layout too large')
        const spans: CaseSpan[] = []
        let x = 0,
          start = 0
        const bar = dashes && text.includes('―') ? this.horizontalBar(font, profile) : undefined
        const keys = font.classicPair ? kerningText(profile.bases ?? text, font) : text
        const parts = profile.bases
          ? profile.latin
            ? markedGlyphs(text, profile)
            : fixedClusters(text)
          : glyphs(text, profile.ligatures, profile.table)
        let key = 0
        for (const ch of parts) {
          if (key && font.classicPair)
            x +=
              font.classicPair(keys.charCodeAt(key - 1), keys.charCodeAt(key)) *
              (font.pairSize ?? font.size)
          const base = profile.bases ? (profile.latin ? latinBases(ch) : ch[0]) : ch
          const length = this.substituteWidth(base, font, profile)
          key += base.length
          // Only the supported Latin glyphs share the bounded ink cache.
          // Its pair spacing moves the pen independently of the glyph fit.
          const stroke = ch === '―' ? bar : undefined
          let ink = stroke?.font ?? profile.letters?.get(ch)
          if (!ink) {
            ink = this.fittedInk(ch, font, length)
            profile.letters?.set(ch, ink)
          }
          const end = start + ch.length
          spans.push({ start, end, x: x + (stroke?.offset ?? 0), font: ink })
          start = end
          x += length
        }
        if (profile.letters) item.latinSpans = spans
        else item.caseSpans = spans
        return
      }
      // Bearing removal and kerning change the following origin.
      // Keep the glyph at its original design width even if its
      // selection advance also absorbs the following leading bearing.
      const cell = profile?.substitute && font.japanese && text.length === 1 && east.test(text)
      const fitted = profile
        ? this.cellInk(
            text,
            font,
            cell || font.classicPair
              ? this.substituteWidth(text, font, profile)
              : (item.naturalWidth ?? width),
          )
        : font
      if (fitted !== font) {
        item.font = fitted
        return
      }
    }
    if (!simpleLatin(text, font)) return
    const ink = this.boldInk.get(font)?.font ?? font
    const exact = font.classicPair
    const classic = this.classicScale.get(font) === 1
    if (
      ink === font &&
      !font.identity.embedded &&
      !font.unscaledKern &&
      !classic &&
      !exact &&
      !scaledLatin(text, font)
    )
      return
    // Preserve one searchable run but place the ink on either side of
    // adjusted pairs separately. Stretching the whole line moves letters.
    if (exact || ((classic || font.identity.embedded?.spacePairs) && font.kerning === 'normal')) {
      let start = 0,
        x = 0
      const spans: CaseSpan[] = []
      const keys = exact ? kerningText(text, font) : text
      for (let i = 0; i < text.length; i++) {
        let delta = 0
        if (exact) {
          if (i + 1 < text.length)
            delta = exact(keys.charCodeAt(i), keys.charCodeAt(i + 1)) * (font.pairSize ?? font.size)
        } else if (text[i] === ' ') {
          if (i) delta += this.pairKerning(text[i - 1], ' ', font)
          if (i + 1 < text.length) delta += this.pairKerning(' ', text[i + 1], font)
        }
        if (!delta) continue
        const part = text.slice(start, i + 1)
        const length = this.advance(part, font)
        spans.push({ start, end: i + 1, x, font: this.fittedInk(part, ink, length) })
        start = i + 1
        x += length + delta
      }
      if (start < text.length) {
        // A pair across a colour change contributes to the previous
        // box's width, but must not stretch the preceding letter.
        const tail = text.slice(start)
        const fitted = this.fittedInk(tail, ink, this.advance(tail, font))
        if (!start) {
          item.font = fitted
          return
        }
        spans.push({ start, end: text.length, x, font: fitted })
      }
      item.caseSpans = spans
      return
    }
    item.font = this.fittedInk(text, ink, width)
  }

  // Tab leaders use print cells. Round the nominal em and the glyph's
  // advance before applying the scaled average and independent tracking.
  private leaderAdvance(text: string, font: Font) {
    if (font.vertical) return this.advance(text, font)
    const { widthScale, size, spacing, identity } = font
    const plain = widthScale === 1 && !spacing ? font : { ...font, spacing: 0, widthScale: 1 }
    const em = Math.round(size * leaderUnitsPerPixel)
    // The print path adds synthetic weight after rounding. Start
    // from unemboldened design advances even with a substitute face.
    const single = !identity.alias && !identity.embedded && singleWeight.test(identity.family ?? '')
    const profile = single ? this.cellProfile(plain) : undefined
    const nominal =
      profile?.substitute && !profile.latin
        ? cellUnits(text, font, profile) / profile.em
        : this.advance(text, plain) / size
    // The print path rounds through sixteenths of a device unit.
    let advance = Math.round(Math.round(nominal * em * 16) / 16)
    if (single && identity.bold) advance++
    if (widthScale !== 1) {
      const latin = font.latinWidths ?? font.localLatin
      const average = latin
        ? latin.average / latin.em
        : (averageWidthEm(identity) ?? this.scriptAverage(font, true) ?? (single ? 0.5 : 0))
      const cell = average && Math.round(average * em)
      advance = Math.round(
        cell ? (advance * scaledAverage(cell, widthScale)) / cell : advance * widthScale,
      )
    }
    const tracking =
      Math.sign(spacing) * Math.round(Math.abs(spacing) * widthScale * leaderUnitsPerPixel)
    return Math.max(1, advance + tracking) / leaderUnitsPerPixel
  }

  // Repeated decorations already have their final field advances.
  finishText(item: TextItem, values: FieldValues, aligned = false) {
    if (item.ruby) return
    const { field, font } = item
    if (field) {
      const text = values(field)
      // A measured advance can include the pair with the next run.
      if (!aligned && text !== item.text) item.width = this.advance(text, font)
      item.text = text
      item.field = undefined
      if (font.underline === 'words') item.underlineSpans = [[0, item.width]]
    }
    this.finishInk(item)
    item.naturalWidth = undefined
    if (field) return
    if (item.leader && item.leaderAdvance === undefined)
      item.leaderAdvance = this.leaderAdvance(item.leader, font)
    if (
      font.caps === 'small' &&
      !item.caseSpans &&
      (font.capitalMetrics || reduced.test(item.text))
    ) {
      const spans: CaseSpan[] = []
      this.smallCaps(item.text, font, spans)
      item.caseSpans = spans
    }
    if (font.underline !== 'words' || item.underlineSpans) return
    // A joining control changes the width of the outer letter.
    if (item.joinedText) {
      item.underlineSpans = [[0, item.width]]
      return
    }
    const rtl = hebrewOrArabic.test(item.text) && this.rtlWords(item)
    // Each word and intervening gap is measured once, even on a long line.
    const spans: [number, number][] = []
    let end = 0,
      x = 0
    for (const word of item.text.matchAll(/\S+/gu)) {
      if (word.index > end) {
        const gap = item.text.slice(end, word.index)
        x += this.pairKerning(item.text[end - 1] ?? '', gap, font)
        x += this.advance(gap, font) + this.pairKerning(gap, word[0], font)
      }
      const width = this.advance(word[0], font)
      spans.push([rtl ? item.width - x - width : x, width])
      x += width
      end = word.index + word[0].length
    }
    item.underlineSpans = spans
  }
}

export function balancedAdvance(text: string, font: Font, length: number) {
  if (font.caps === 'small' && reduced.test(text)) return { font, length }
  if (!font.shift && font.fixedJapanese) {
    const { advance, inkScale } = layoutAdvance(displayText(text, font), font, length, {
      calibration: 'fixed',
      scaleInk: true,
    })
    if (advance !== length && inkScale !== undefined)
      return { font: { ...font, widthScale: inkScale }, length: advance }
  }
  return { font, length }
}

type Grapheme = { text: string; font: Font; ink: Font; width: number; before: number }
export interface FittedRun {
  kind: 'fit'
  fitted: Grapheme[]
  target: number
}

// Group consecutive fitText runs before wrapping. The paragraph treats
// the resulting graphemes as one inline interval, even across styles.
export function* fitRuns(
  runs: Iterable<Inline>,
  measurement: WordMeasure,
  style: ReturnType<typeof paragraphStyle>,
): Generator<Inline | FittedRun> {
  let fitted: Grapheme[] = []
  let fitId: string | undefined,
    target = 0
  for (const run of runs) {
    const fit = run.kind === 'content' ? run.fit : undefined
    const id = value(fit, 'id')
    if (fitted.length && (!fit || id === undefined || id !== fitId)) {
      yield { kind: 'fit', fitted, target }
      fitted = []
    }
    if (run.kind === 'content' && fit) {
      if (!fitted.length) {
        fitId = id
        target = twips(value(fit))
      }
      if (run.text && target > 0 && target <= 31680 / 15) {
        for (const { segment } of graphemes.segment(run.text)) {
          const slot = run.slot?.(segment) ?? (east.test(segment) ? run.asian : run.latin)
          const font = measurement.latinFont(segment, slot)
          const width = measurement.measure(segment, font)
          // Automatic spacing uses the original em before fitText stretches
          // the group (§17.3.2.14) or substitute glyphs are scaled to fit.
          const prev = fitted.at(-1)
          const before =
            prev && !style.metrics.legacy
              ? measurement.automaticGap(style, prev.text, segment, prev.font, font)
              : 0
          const ink = measurement.cellInk(segment, font, width)
          fitted.push({ text: segment, font, ink, width, before })
        }
        continue
      }
    }
    yield run
  }
  if (fitted.length) yield { kind: 'fit', fitted, target }
}

// Balanced Japanese table entries fit uniform ideographs by adjusting
// the tracking or rounding a whole width percentage in design units.
function fittedCell({ fitted, target }: FittedRun, measurement: WordMeasure) {
  const n = fitted.length
  const { font, width } = fitted[0]
  const { family, bold } = font.identity
  if (!font.japanese || !family || !/^MS P?(?:Gothic|Mincho)$/.test(family) || n < 2 || !width)
    return
  if (
    !fitted.every(
      ({ text, font: g, before }, i) =>
        !before &&
        /^\p{Script=Han}$/u.test(text) &&
        g.japanese &&
        !g.shift &&
        !g.identity.alias &&
        !g.identity.embedded &&
        g.identity.family === family &&
        g.identity.bold === bold &&
        g.size === font.size &&
        g.widthScale === font.widthScale &&
        (!g.spacing || (i === n - 1 && g.spacing > 0)),
    )
  )
    return
  const tail = fitted.at(-1)!.font.spacing * font.widthScale
  const original = measurement.fixedAdvance(font)
  const spare = target - original * n
  // Half a point of error preserves the authored scale and tracking.
  if (Math.abs(spare - tail) <= 2 / 3) return { width: original, gap: 0 }
  if (spare > tail) {
    // Divide in layout units, truncate to twips, then double the
    // tracking for balanced text. The last glyph absorbs the residual.
    const count = n - 1
    const room = wordUnits(spare)
    const units = Math.floor(room / count)
    const tracking = Math.floor((units * 15) / unitsPerPixel)
    const advance = 2 * wordUnits(tracking / 15)
    // Word redistributes once the final correction exceeds 4.1pt.
    // Approximate that pass with even gaps, keeping the last cell positive.
    const residual = advance * count - room
    const gap =
      residual > wordUnits(82 / 15) || residual >= wordUnits(original)
        ? spare / count
        : advance / unitsPerPixel
    return { width: original, gap }
  }
  // The final glyph may carry the residual tracking from a previous fit.
  // Recompute the percentage from full cells at the unscaled size.
  const natural = measurement.fixedAdvance({ ...font, widthScale: 1 })
  const units = Math.floor(wordUnits(target) / n)
  const percent = Math.floor((100 * units) / wordUnits(natural))
  if (percent > 0 && percent <= 100)
    return { width: measurement.fixedAdvance({ ...font, widthScale: percent / 100 }), gap: 0 }
}

// Expand inter-grapheme spacing or compress the run horizontally.
export function placeFit(items: Item[], x: number, run: FittedRun, cellMeasure?: WordMeasure) {
  const { fitted, target } = run
  const natural = fitted.reduce((sum, g) => sum + g.before + g.width, 0)
  const cell = cellMeasure && fittedCell(run, cellMeasure)
  const scale = cell
    ? cell.width / fitted[0].width
    : natural > 0 && (natural > target || fitted.length === 1)
      ? target / natural
      : 1
  const gap =
    cell?.gap ?? (fitted.length > 1 ? Math.max(0, target - natural) / (fitted.length - 1) : 0)
  const start = x
  for (const g of fitted) {
    x += g.before * scale
    const font = scale === 1 ? g.ink : { ...g.ink, widthScale: g.ink.widthScale * scale }
    const width = cell?.width ?? g.width * scale
    items.push({
      kind: 'text',
      text: g.text,
      font,
      x,
      y: 0,
      width,
      height: font.size,
      fitted: true,
    })
    x += width + gap
  }
  return start + target
}
