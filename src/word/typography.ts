import {
  applyFont,
  fallbackCalibration,
  layoutAdvance,
  measureAdvance,
} from '../render/advances.js'
import type { TextItem } from './characters.js'
import type { CaseSpan, Item } from './model.js'
import type { Inline } from './runs.js'
import { value, twips, type Font } from './styles.js'

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
export const east = /[\u2e80-\u9fff\uac00-\ud7ff\uf900-\ufaff\uff00-\uffef]/u
export const tokens = /[^\s\u2e80-\u9fff\uac00-\ud7ff\uf900-\ufaff\uff00-\uffef\-/]+[-/]?|./gu
const fullEm = { fullEm: true }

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

function plainLatin(font: Font) {
  return (
    !font.spacing &&
    font.widthScale === 1 &&
    !font.shift &&
    !font.vertical &&
    !font.fixedJapanese &&
    !font.pgothic &&
    !font.japanese &&
    !font.eastAsianCell
  )
}

// One canvas, font cache and work budget per document layout.
export class WordMeasure {
  private budget = 1_000_000
  private activeFont?: Font
  private fontScale = 1
  private precise = false
  private kana?: boolean
  private readonly kernPairs = new Map<string, number>()
  private readonly smallFonts = new WeakMap<Font, Font>()
  private readonly boldFonts = new WeakMap<Font, Font>()
  private readonly originalFonts = new WeakMap<Font, Font>()

  constructor(private readonly c: CanvasRenderingContext2D) {}

  private activate(font: Font, precise = false) {
    if (font !== this.activeFont || precise !== this.precise) {
      this.fontScale = applyFont(this.c, font, precise)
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
    if (font.caps === 'small' && reduced.test(text)) return this.smallCaps(text, font)
    return this.glyphWidth(text, font, normalize)
  }

  private glyphWidth(text: string, font: Font, normalize: boolean) {
    if (--this.budget < 0) throw Error('Document layout too large')
    text = displayText(text, font)
    // Fractional ems can truncate to 1/64 px, and bitmap strikes can
    // round individual glyphs even at whole sizes. Use design precision
    // for simple Latin only when kerning is independent of display size.
    const precise =
      (font.kerning === 'normal' || font.kerning === 'none') &&
      !font.identity.alias &&
      plainLatin(font) &&
      /^[\x20-\x7e\p{Script=Latin}]+$/u.test(text)
    this.activate(font, precise)
    return measureAdvance(this.c, text, font, normalize ? fullEm : undefined, this.fontScale)
      .advance
  }

  // Spaces and punctuation may be measured separately for wrapping.
  // Preserve the pair advance across a boundary between shaped pieces.
  pairKerning(left: string, right: string, font: Font) {
    if (font.kerning !== 'normal') return 0
    const source = (left.at(-1) ?? '') + (right[0] ?? '')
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
    } else if (!plainLatin(font)) return 0
    if (font.caps === 'small') {
      if (!/\p{Ll}/u.test(source)) return 0
      font = this.smallFont(font)
    }
    const pair = displayText(source, font)
    const letters = /^[a-z]{2}$/i.test(pair)
    if (!letters && !punctuation && !/^(?: \p{Script=Latin}|\p{Script=Latin} )$/u.test(pair))
      return 0
    // Only normal, untracked pairs enter this document-local cache.
    const key = pair + font.face
    const prior = this.kernPairs.get(key)
    if (prior !== undefined) return prior
    const first = this.advance(pair[0], font)
    const second = this.advance(pair[1], font)
    // Across differently painted runs, preserve kerning but do not
    // borrow the width of a ligature which cannot be painted together.
    const unkerned = letters ? this.advance(pair, { ...font, kerning: 'none' }) : first + second
    const delta = this.advance(pair, font) - unkerned
    const adjustment = Math.abs(delta) < Math.min(first, second) ? delta : 0
    if (this.kernPairs.size < 1024) this.kernPairs.set(key, adjustment)
    return adjustment
  }

  // Repeated decorations already have their final field advances.
  finishText(item: TextItem, values: Readonly<Record<string, string>>, aligned = false) {
    const { field, font } = item
    if (field) {
      item.text = values[field]
      if (!aligned) item.width = this.advance(item.text, font)
      item.field = undefined
      if (font.underline === 'words') item.underlineSpans = [[0, item.width]]
      return
    }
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
  measure: (text: string, font: Font) => number,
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
          const font = east.test(segment) ? run.asian : run.latin
          fitted.push({ text: segment, font, width: measure(segment, font) })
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
