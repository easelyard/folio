import {
  applyFont,
  fallbackCalibration,
  layoutAdvance,
  measureAdvance,
} from '../render/advances.js'
import type { TextItem } from './characters.js'
import type { Item } from './model.js'
import type { PaperPage } from './pagination.js'
import type { Inline } from './runs.js'
import { value, twips, type Font } from './styles.js'

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
export const east = /[\u2e80-\u9fff\uac00-\ud7ff\uf900-\ufaff\uff00-\uffef]/u
export const tokens = /[^\s\u2e80-\u9fff\uac00-\ud7ff\uf900-\ufaff\uff00-\uffef\-/]+[-/]?|./gu
const fullEm = { fullEm: true }

// One canvas, font cache and work budget per document layout.
export class WordMeasure {
  private budget = 1_000_000
  private activeFont?: Font
  private fontScale = 1
  private kana?: boolean

  constructor(private readonly c: CanvasRenderingContext2D) {}

  private activate(font: Font) {
    if (font !== this.activeFont) {
      this.fontScale = applyFont(this.c, font)
      this.activeFont = font
      this.kana = undefined
    }
  }

  // Premeasured word parts may be replayed after another font was active.
  fullKana(font: Font) {
    this.activate(font)
    return (this.kana ??= !!fallbackCalibration(this.c, font, 'kana', this.fontScale))
  }

  readonly measure = (text: string, font: Font) => this.advance(text, font, east.test(text))

  advance(text: string, font: Font, normalize = false) {
    if (--this.budget < 0) throw Error('Document layout too large')
    this.activate(font)
    return measureAdvance(this.c, text, font, normalize ? fullEm : undefined, this.fontScale)
      .advance
  }

  // Resolve page-dependent ink only after pagination. Keep the line's
  // existing positions, including tab stops aligned on cached field text.
  finishText(item: TextItem, page: PaperPage, total: number) {
    const { field, font } = item
    if (field) {
      item.text = String(
        field === 'PAGE' ? page.number : field === 'SECTIONPAGES' ? page.section.count : total,
      )
      item.width = this.advance(item.text, font)
      item.field = undefined
      if (font.underline === 'words') item.underlineSpans = [[0, item.width]]
      return
    }
    if (item.leader && item.leaderCount === undefined) {
      const step = Math.max(1, this.advance(item.leader, font))
      const length = font.vertical ? item.height : item.width
      item.leaderCount = Math.max(0, Math.min(1024, Math.floor(length / step)))
    }
    if (font.underline !== 'words' || item.underlineSpans) return
    // Each word and intervening gap is measured once, even on a long line.
    const spans: [number, number][] = []
    let end = 0,
      x = 0
    for (const word of item.text.matchAll(/\S+/gu)) {
      if (word.index > end) x += this.advance(item.text.slice(end, word.index), font)
      const width = this.advance(word[0], font)
      spans.push([x, width])
      x += width
      end = word.index + word[0].length
    }
    item.underlineSpans = spans
  }
}

export function balancedAdvance(text: string, font: Font, length: number) {
  if (!font.shift && (font.fixedJapanese || (font.pgothic && !font.vertical))) {
    const { advance, inkScale } = layoutAdvance(text, font, length, {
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
