import { latin, type FeatureHost } from './features.js'
import {
  applyFont,
  fallbackCalibration,
  fontAvailable,
  layoutAdvance,
  measureAdvance,
} from '../render/advances.js'
import { japaneseFamily } from '../fonts/family.js'
import { narrowFace } from '../fonts/fallback.js'
import { asianDesignCells, averageWidthEm, textCell } from '../fonts/metrics.js'
import { syntheticBold } from '../fonts/probe.js'
import type { TextItem } from './characters.js'
import type { CaseSpan, Item } from './model.js'
import type { Inline } from './runs.js'
import { value, twips, type Font } from './styles.js'

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
export const east = /[\u2e80-\u9fff\uac00-\ud7ff\uf900-\ufaff\uff00-\uffef]/u
export const tokens = /[^\s\u2e80-\u9fff\uac00-\ud7ff\uf900-\ufaff\uff00-\uffef\-/]+[-/]?|./gu
const fullEm = { fullEm: true }

// Word's Latin fit decisions use 4096 subdivisions of a point.
const unitsPerPixel = (4096 * 3) / 4
export const wordUnits = (px: number) => Math.round(px * unitsPerPixel)

// Case is a display property (§17.3.2.5). Word keeps one-to-one mappings,
// so a letter such as sharp s retains its original code point and offset.
export function displayText(text: string, font: Font) {
  if (font.caps !== 'all') return text
  const upper = text.toUpperCase()
  if (upper.length === text.length) return upper
  return text.replace(/\p{Ll}/gu, (ch) => {
    const mapped = ch.toUpperCase()
    return mapped.length === ch.length ? mapped : ch
  })
}

const reduced = /[\p{Ll} ]/u
const singleWeight = /^(?:N?SimSun|SimHei|FangSong|KaiTi|MS UI Gothic|MS P?(?:Gothic|Mincho))$/

function plainLatin(font: Font, allowSpacing = false) {
  return (
    (allowSpacing || (!font.spacing && font.widthScale === 1)) &&
    !font.shift &&
    !font.vertical &&
    !font.pgothic &&
    !font.japanese
  )
}

// One font cache and work budget per document layout.
export class WordMeasure {
  private budget = 1_000_000
  private activeFont?: Font
  private fontScale = 1
  private precise = false
  private fractionalEm = 0
  private readonly glyphUnits = new Map<string, number>()
  private kana?: boolean
  private readonly kernPairs = new Map<string, number>()
  private readonly present = new Map<string, boolean>()
  private readonly synthesized = new Map<string, boolean>()
  private readonly classicScale = new WeakMap<Font, number>()
  private readonly latinFonts = new WeakMap<Font, Font>()
  private readonly boldInk = new WeakMap<Font, { font: Font; advance: number }>()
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
      this.kana = undefined
    }
  }

  // Premeasured word parts may be replayed after another font was active.
  fullKana(font: Font) {
    this.activate(font)
    return (this.kana ??= !!fallbackCalibration(this.c, font, 'kana', this.fontScale))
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

  latinFont(text: string, font: Font) {
    const { family, name, bold, alias, embedded } = font.identity
    if ((alias && !embedded) || font.vertical || font.japanese) return font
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
    // Word does not use the legacy kern pairs in these Latin slots
    // even when the run meets the kerning threshold.
    const unkerned =
      !embedded &&
      font.kerning === 'normal' &&
      (family === 'Microsoft YaHei' ||
        family === 'Microsoft JhengHei' ||
        family === 'Malgun Gothic')
    const canSimulate = bold && font.caps !== 'small' && (!embedded || embedded.syntheticBold)
    if ((!unkerned && !canSimulate) || !latin.test(text)) return font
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
    if (!bold || alias || embedded || !family || !singleWeight.test(family)) return 0
    const japanese =
      (font.fixedJapanese ||
        font.pgothic ||
        (family === 'MS UI Gothic' && this.installed(family))) &&
      (((font.japanese || font.legacyLid === 0x0411) && east.test(text)) ||
        (japaneseRun && /^[\x21-\x7e\u00a1-\u00ff\u2010-\u27ff]+$/u.test(text)))
    if (
      japanese ||
      (/^[\x20-\x7e\u3400-\u9fff\uf900-\ufaff]+$/.test(text) && this.installed(family))
    )
      return (font.size * font.widthScale) / 256
    return 0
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

  // Keep each word intact for the line breaker. Only its ink changes
  // size. Combining marks follow their base and spaces use the reduced em.
  private smallCaps(text: string, font: Font, spans?: CaseSpan[]) {
    let x = 0
    for (const part of text.matchAll(/[\p{Ll} ][\p{Ll}\p{M} ]*|[^\p{Ll} ]+/gu)) {
      const face = reduced.test(part[0]) ? this.smallFont(font) : font
      spans?.push({ start: part.index, end: part.index + part[0].length, x, font: face })
      x += this.glyphWidth(part[0], face, east.test(part[0]))
    }
    return x
  }

  advance(text: string, font: Font, normalize = false) {
    font = this.latinFont(text, font)
    if (font.caps === 'small' && reduced.test(text)) return this.smallCaps(text, font)
    return this.glyphWidth(text, font, normalize)
  }

  private glyphWidth(text: string, font: Font, normalize: boolean) {
    if (--this.budget < 0) throw Error('Document layout too large')
    text = displayText(text, font)
    // Fractional ems can truncate to 1/64 px, and bitmap strikes can
    // round individual glyphs even at whole sizes. Use design precision
    // for simple Latin even when the face has an East Asian line cell.
    const simple = latin.test(text)
    const precise =
      (font.kerning === 'normal' || font.kerning === 'none') &&
      (font.identity.embedded || font.unscaledKern
        ? !font.vertical && !font.japanese
        : !font.identity.alias && plainLatin(font)) &&
      simple
    this.activate(font, precise, simple)
    let { advance } = measureAdvance(
      this.c,
      text,
      font,
      normalize ? fullEm : undefined,
      this.fontScale,
    )
    // Classic Word scales the glyphs before applying the pair adjustment.
    // Read the same run without kerning to isolate the unscaled delta.
    if (font.unscaledKern && precise && text.length > 1 && font.kerning === 'normal') {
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

  // Spaces and punctuation may be measured separately for wrapping.
  // Preserve the pair advance across a boundary between shaped pieces.
  pairKerning(left: string, right: string, font: Font) {
    if (font.kerning !== 'normal') return 0
    const source = (left.at(-1) ?? '') + (right[0] ?? '')
    const spaces = font.identity.embedded?.spacePairs
    if (spaces && source.includes(' ') && font.caps !== 'small') {
      // Canvas shapes each word separately, dropping kern pairs with
      // the space glyph. Like other classic pairs these follow scaling.
      return (spaces.get(displayText(source, font)) ?? 0) * font.size
    }
    const classic = this.classicScale.get(font)
    const punctuation = /^[a-z][.,/-]$/i.test(source)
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
        (classic !== undefined || font.modernKerning) && !font.caps && source.includes(' ')
      if (!plainLatin(font, space) || font.fixedJapanese || font.eastAsianCell) return 0
    }
    if (font.caps === 'small') {
      if (!/\p{Ll}/u.test(source)) return 0
      font = this.smallFont(font)
    }
    const pair = displayText(source, font)
    const letters = /^[a-z]{2}$/i.test(pair)
    if (!letters && !punctuation && !/^(?: \p{Script=Latin}|\p{Script=Latin} )$/u.test(pair))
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
      letters || sample !== pair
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
    this.activate(font, false, true)
    const natural = measureAdvance(this.c, displayText(text, font), font, undefined, this.fontScale)
    return natural.advance > 0 && natural.advance !== width
      ? { ...font, widthScale: (font.widthScale * width) / natural.advance }
      : font
  }

  private finishInk(item: TextItem) {
    const { text, font, width } = item
    if (width <= 0 || font.vertical || font.caps === 'small' || !latin.test(text)) return
    const ink = this.boldInk.get(font)?.font ?? font
    const classic = this.classicScale.get(font) === 1
    if (ink === font && !font.identity.embedded && !font.unscaledKern && !classic) return
    // Preserve one searchable run but place the ink on either side of
    // adjusted spaces separately. Stretching the whole line moves letters.
    if ((classic || font.identity.embedded?.spacePairs) && font.kerning === 'normal') {
      let start = 0,
        x = 0
      const spans: CaseSpan[] = []
      for (let i = text.indexOf(' '); i >= 0; i = text.indexOf(' ', i + 1)) {
        const before = i ? this.pairKerning(text[i - 1], ' ', font) : 0
        const after = i + 1 < text.length ? this.pairKerning(' ', text[i + 1], font) : 0
        if (!before && !after) continue
        const part = text.slice(start, i + 1)
        const length = this.advance(part, font)
        spans.push({ start, end: i + 1, x, font: this.fittedInk(part, ink, length) })
        start = i + 1
        x += length + before + after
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

  // Repeated decorations already have their final field advances.
  finishText(item: TextItem, values: Readonly<Record<string, string>>, aligned = false) {
    const { field, font } = item
    if (field) {
      item.text = values[field]
      if (!aligned) item.width = this.advance(item.text, font)
      item.field = undefined
      if (font.underline === 'words') item.underlineSpans = [[0, item.width]]
    }
    this.finishInk(item)
    if (field) return
    if (item.leader && item.leaderCount === undefined) {
      const step = Math.max(1, this.advance(item.leader, font))
      const length = font.vertical ? item.height : item.width
      item.leaderCount = Math.max(0, Math.min(1024, Math.floor(length / step)))
    }
    if (font.caps === 'small' && !item.caseSpans && reduced.test(item.text)) {
      const spans: CaseSpan[] = []
      this.smallCaps(item.text, font, spans)
      item.caseSpans = spans
    }
    if (font.underline !== 'words' || item.underlineSpans) return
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
      spans.push([x, width])
      x += width
      end = word.index + word[0].length
    }
    item.underlineSpans = spans
  }
}

export function balancedAdvance(text: string, font: Font, length: number) {
  if (font.caps === 'small' && reduced.test(text)) return { font, length }
  if (!font.shift && (font.fixedJapanese || (font.pgothic && !font.vertical))) {
    const { advance, inkScale } = layoutAdvance(displayText(text, font), font, length, {
      calibration: font.fixedJapanese ? 'fixed' : 'kana',
      scaleInk: true,
    })
    if (advance !== length && inkScale !== undefined)
      return { font: { ...font, widthScale: inkScale }, length: advance }
  }
  return { font, length }
}

type Grapheme = { text: string; font: Font; width: number }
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
          fitted.push({ text: segment, font, width: measurement.measure(segment, font) })
        }
        continue
      }
    }
    yield run
  }
  if (fitted.length) yield { kind: 'fit', fitted, target }
}

// Expand inter-grapheme spacing or compress the run horizontally.
export function placeFit(items: Item[], x: number, run: FittedRun) {
  const { fitted, target } = run
  const natural = fitted.reduce((sum, g) => sum + g.width, 0)
  const scale = natural > 0 && (natural > target || fitted.length === 1) ? target / natural : 1
  const gap = fitted.length > 1 ? Math.max(0, target - natural) / (fitted.length - 1) : 0
  const start = x
  for (const g of fitted) {
    const font = scale === 1 ? g.font : { ...g.font, widthScale: g.font.widthScale * scale }
    const width = g.width * scale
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
