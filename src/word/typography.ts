import { setTextFont } from '../render/advances.js'
import type { Item } from './model.js'
import type { Inline } from './runs.js'
import { value, twips, type Font } from './styles.js'

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
export const east = /[\u2e80-\u9fff\uac00-\ud7ff\uf900-\ufaff\uff00-\uffef]/u
export const tokens = /[^\s\u2e80-\u9fff\uac00-\ud7ff\uf900-\ufaff\uff00-\uffef\-/]+[-/]?|./gu
export function fontContext(c: CanvasRenderingContext2D, font: Font) {
  // MS PGothic bitmap strikes can round advances even on fractional backends.
  return setTextFont(c, font.face, font.spacing, font.pgothic)
}

// One canvas, font cache and work budget per document layout.
export class WordMeasure {
  private budget = 1_000_000
  private activeFont?: Font
  private fontScale = 1
  fullKana = false

  constructor(private readonly c: CanvasRenderingContext2D) {}

  readonly measure = (text: string, font: Font) => {
    if (--this.budget < 0) throw Error('Document layout too large')
    const em = font.size + font.spacing
    if (font !== this.activeFont) {
      this.fontScale = fontContext(this.c, font)
      this.activeFont = font
      this.fullKana =
        !!font.pgothic &&
        Math.abs(this.c.measureText('かなカナ').width / this.fontScale / 4 - em) < 1 / 64
    }
    const measured = this.c.measureText(text).width / this.fontScale
    return (east.test(text) && Math.abs(measured - em) < 1 / 64 ? em : measured) * font.widthScale
  }

  markerWidth(marker: string, font: Font) {
    this.fontScale = fontContext(this.c, font)
    this.activeFont = font
    return (this.c.measureText(marker).width / this.fontScale) * font.widthScale
  }

  decimalOffset(text: string, font: Font) {
    return (this.c.measureText(text).width / this.fontScale) * font.widthScale
  }
}

// Approximate MS PGothic class advances only for a full-em substitute.
// Leave kanji and unmeasured character classes at their natural advances.
function pgothicCells(text: string) {
  if (/^[ぁ-ゖ]$/u.test(text)) return 0.911
  if (/^[ァ-ヺ]$/u.test(text)) return 0.87
  if (/^[０-９]$/u.test(text)) return 0.688
  if (/^[、。　]$/u.test(text)) return 0.672
  if (/^[（）「」]$/u.test(text)) return 0.5
  if (text === 'ー') return 0.969
  return 0
}

export function balancedAdvance(text: string, font: Font, length: number) {
  let cells = 0
  if (
    !font.shift &&
    !font.vertical &&
    font.pgothic &&
    length === (font.size + font.spacing) * font.widthScale
  )
    cells = pgothicCells(text)
  // Fixed Japanese faces use a two-to-one grid. Substitution with
  // a proportional browser face must not change these advances.
  if (font.fixedJapanese && !font.shift)
    cells = /^[ -~]+$/.test(text)
      ? text.length / 2
      : /^[\u3000-\u30ff\u3400-\u9fff\uff01-\uff60]$/u.test(text)
        ? 1
        : 0
  if (cells && length > 0) {
    const advance = (cells * font.size + font.spacing * text.length) * font.widthScale
    if (advance > 0 && Math.abs(length - advance) > 1 / 64) {
      font = { ...font, widthScale: (font.widthScale * advance) / length }
      length = advance
    }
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
