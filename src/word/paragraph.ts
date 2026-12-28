import type { FeatureHost } from './features.js'
import { legacyTokens } from './legacy/breaks.js'
import { east, fitRuns, placeFit, tokens, WordMeasure, wordUnits } from './typography.js'
import type { DrawingBands } from './drawingWrap.js'
import { inlineDrawing } from './drawings.js'
import { layoutTextBox } from './textBox.js'
import { vmlTextBoxes } from './vml.js'
import type { Sheet } from './pagination.js'
import { paragraphRuns, descendant, type Inline } from './runs.js'
import type { FieldValues, Item, Line, Paragraph, Note } from './model.js'
import { rubyItem } from './ruby.js'
import { gridTail } from './lines.js'
import { latinToken } from './wordBreaks.js'
import { wordSymbolCandidate } from '../fonts/wordSymbols.js'
import { directScriptFont, fontParts, spaceFollower } from './fontSlots.js'
import { ascent, cellHeight } from './characters.js'
import { projectSymbols } from './slotProjection.js'
import { paragraphBox } from './borders.js'
import { formula } from '../drawing/math.js'
import { documentCells } from '../fonts/fallback.js'
import { averageWidthEm } from '../fonts/metrics.js'
import { get, type NodeRef } from '../container/package.js'
import { runSize, value, type Font, type WordStyles } from './styles.js'
import { paragraphStyle } from './paragraphStyle.js'
import { lineBuilder } from './wrapping.js'

// Keep supplementary ideographs in separate cells, including their
// combining marks and ideographic variation selectors.
const columnTokens =
  /[^\s\u2e80-\u9fff\uac00-\ud7ff\uf900-\ufaff\ufe10-\ufe6f\uff00-\uffef\p{Script=Han}\-/‐]+[-/‐]?|.\p{Mark}*/gu
// Isolated CJK tokens can carry combining marks or variation selectors.
const slotTokens = new RegExp('(?:' + tokens.source + ')\\p{Mark}*', tokens.flags)

type WordPart = { text: string; font: Font; width?: number }

// With w:wordWrap off a literal U+2011 wraps like any letter.
// w:noBreakHyphen still binds its two neighbours. Measure the
// three glyphs as one styled word before placing them.
function* linkHyphens(runs: ReturnType<typeof fitRuns>) {
  const next = () => {
    const run = runs.next()
    return run.done ? undefined : run.value
  }
  let pending = next()
  while (pending) {
    const before = pending
    pending = next()
    if (
      pending?.kind !== 'content' ||
      !pending.noBreakHyphen ||
      before.kind !== 'content' ||
      before.latin.vertical ||
      before.latin.koreanLanguage ||
      !/[a-z0-9]$/i.test(before.text)
    ) {
      yield before
      continue
    }
    const mark = pending
    pending = next()
    if (
      pending?.kind !== 'content' ||
      pending.latin.vertical ||
      pending.latin.koreanLanguage ||
      !/^[a-z0-9](?!\p{M})/iu.test(pending.text)
    ) {
      yield before
      yield mark
      continue
    }
    if (before.text.length > 1) yield { ...before, text: before.text.slice(0, -1) }
    const parts: WordPart[] = [
      { text: before.text.at(-1)!, font: before.latin },
      { text: mark.text, font: mark.latin },
      { text: pending.text[0], font: pending.latin },
    ]
    yield { kind: 'word' as const, parts }
    pending = pending.text.length > 1 ? { ...pending, text: pending.text.slice(1) } : next()
  }
}

function space(text?: string) {
  return text === ' ' || text === '\u00a0'
}

function kernedScriptFace(font: Font) {
  if (font.kerning === 'normal' && !font.spacing && directScriptFont(font)) return font.identity
}

// An LTR base can separate a trailing space from Arabic text
// during shaping. Preserve its pair adjustment only for the same
// direct cut. A linked script slot leaves spaces in the original face.
function arabicSpace(
  previous: Item | undefined,
  font: Font,
  styles: WordStyles,
  measurement: WordMeasure,
) {
  if (previous?.kind !== 'text' || previous.fitted || !/\p{Script=Arabic}$/u.test(previous.text))
    return
  const left = previous.font
  // Ink and decoration can change across runs. Compare the requested
  // cuts, including a synthesized italic's original style.
  const a = kernedScriptFace(left),
    b = kernedScriptFace(font)
  if (
    styles.legacy ||
    !styles.fonts ||
    !a ||
    !b ||
    left.size !== font.size ||
    left.widthScale !== font.widthScale ||
    a.bold !== b.bold ||
    a.italic !== b.italic ||
    a.name.toLowerCase() !== b.name.toLowerCase() ||
    left.bidiUnits !== font.bidiUnits ||
    (!left.bidiUnits && !documentCells(styles.fonts).localFamily(b.name))
  )
    return
  const word = previous.joinedText ?? previous.text
  const width = measurement.joinedAdvance(word + ' ', left) - previous.width
  const natural = measurement.measure(' ', font)
  const delta = Math.abs(width - natural)
  if (delta > 0.001 && delta < natural / 2) return width
}

const spaceSlot = (font?: Font) => font?.pictographSlot ?? font

// balanceSingleByteDoubleByteWidth uses a half cell between ideographs.
// Japanese also balances a space beside any East Asian cell or another
// space. A single space between Western words keeps its shaped width.
function balancedSpace(
  measurement: WordMeasure,
  run: Extract<Inline, { kind: 'content' }>,
  base: Font,
  text: string,
  doc: Document,
  styles: WordStyles,
  leading: boolean | 'raisedNote',
  classic: boolean,
  previous?: Item,
  next?: string,
  nextRun?: Extract<Inline, { kind: 'content' }>,
) {
  const { latin, asian, latinOnly } = run
  if (latin.shift || latin.identity.alias) return
  // Nonbreaking spaces in small capitals keep their full-size glyph.
  if (latin.spaceAverage && (text === ' ' || latin.caps !== 'small')) {
    const prior = previous?.kind === 'text' ? previous : undefined
    const repeated = space(next) || space(prior?.text)
    // A terminal nonbreaking space or a pair containing one uses
    // the Japanese half cell. A Latin-only slot keeps its average.
    const nonbreaking =
      text === '\u00a0' ? !next || repeated : next === '\u00a0' || prior?.text === '\u00a0'
    const western = prior && !prior.fitted && !prior.note && /[\x20-\x7e\u00a0]$/.test(prior.text)
    if (nonbreaking && latin.caps !== 'small' && (latinOnly || (asian.japanese && western)))
      return measurement.repeatedSpace(latin, asian, latinOnly ? latin.spaceAverage : 0.5)
    if (repeated)
      return measurement.repeatedSpace(
        latin,
        asian,
        styles.spaceAverage(doc, asian, latin.spaceAverage),
      )
  }
  if (text !== ' ' || latin.caps === 'small') return
  const custom = latin.spacing || latin.widthScale !== 1
  if (leading) {
    if (custom) return
    // After a raised note mark, a Chinese run can use a half cell
    // even when the East Asian slot names a Western font.
    if (
      !latinOnly &&
      (asian.eastAsianCell ||
        base.eastAsianCell ||
        (leading === 'raisedNote' && latin.chineseLanguage))
    )
      return latin.size / 2
    const em = averageWidthEm(latin.identity)
    return em && latin.size * em
  }
  if (latinOnly || previous?.kind !== 'text' || previous.fitted || !next) return
  const before = previous.font.pictographSlot ?? previous.font
  if (
    asian.japanese &&
    (before.japanese ||
      east.test(next) ||
      previous.text === ' ' ||
      next === ' ' ||
      // A hint on the following run can select the Japanese slot (MS-OI29500 §2.1.88).
      spaceSlot(nextRun?.slot?.(next))?.japanese)
  )
    return measurement.balancedSpace(asian)
  if (custom) return
  const ideograph = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]$/u
  if (ideograph.test(previous.text) && ideograph.test(next)) {
    if (latin.koreanLanguage && previous.font.regional) {
      const average = measurement.scriptAverage(latin, true)
      if (average) return latin.size * average
    }
    return latin.size / 2
  }
  // The balanced space next to a double-byte cell keeps its full
  // half em. In Chinese, the symbol's own hint selects its slot
  // even when the space belongs to the preceding run.
  const owner = asian.chinese && nextRun?.asian.chinese ? nextRun : run
  // A hinted pictograph keeps the half-cell space in modern Word too.
  if (
    !classic &&
    asian.chinese &&
    (previous.font.pictographSlot?.chinese ||
      (/^\p{Extended_Pictographic}$/u.test(next) && owner.slot?.(next).pictographSlot?.chinese))
  )
    return latin.size / 2
  if (
    classic &&
    asian.eastAsianCell &&
    (before.chinese ||
      east.test(previous.text) ||
      (owner.slot ? spaceSlot(owner.slot(next)) === owner.asian : east.test(next)))
  )
    return latin.size / 2
}

// In balanced East Asian text the paragraph mark gives a single final
// Western space a half cell. Check the fitted line so a space carried
// onto another line and spaces in tab stops or fields retain their width.
function terminalSpace(p: Element, run: Extract<Inline, { kind: 'content' }>, items: Item[]) {
  if (!run.text.endsWith(' ')) return 0
  const { latin, asian, latinOnly } = run
  if (latinOnly || !asian.eastAsianCell || latin.eastAsianCell) return 0
  if (latin.spacing || latin.widthScale !== 1 || latin.shift || latin.border) return 0
  if (latin.caps === 'small' || latin.identity.alias || latin.identity.embedded) return 0
  const prior = items.at(-2)
  const tail = items.at(-1)
  if (tail?.kind !== 'text' || tail.text !== ' ') return 0
  if (prior?.kind !== 'text' || prior.fitted || prior.note || !/[\x21-\x7e]$/.test(prior.text))
    return 0
  if (descendant(p, 'tab') || descendant(p, 'fldSimple') || descendant(p, 'fldChar')) return 0
  return latin.size / 2 - tail.width
}

// A high ANSI closing quote can hang after Chinese text.
function closingQuote(font: Font, asian: Font, previous: Item | undefined, compressed: boolean) {
  if (font.chinese || !asian.chinese || previous?.kind !== 'text' || !previous.font.chinese)
    return font
  const shared = asian.eastAsianCell && asian.identity.family === font.identity.family
  // In modern compressed text a shared face retains its full quote
  // cell and Western ink. It cannot yield a punctuation bearing.
  if (compressed)
    return shared && asian.markScript && font.chineseLanguage ? { ...font, chinese: true } : font
  // A high ANSI quote does not kern against an East Asian mark.
  const chosen = shared ? asian : font
  return { ...chosen, chinese: true, markScript: asian.markScript, kerning: 'none' as const }
}

export class Layout {
  sheet?: Sheet
  fields?: Readonly<WeakMap<Element, string>>
  private readonly c: CanvasRenderingContext2D
  readonly measurement: WordMeasure
  // Keep resolved styles when laying out a repeated story again. Resolving
  // a list paragraph a second time would advance its numbering.
  decoration?: {
    sheet?: Sheet
    styles: WeakMap<Element, ReturnType<typeof paragraphStyle>>
    values?: FieldValues
  }

  get sectionPitch() {
    return (this.decoration?.sheet ?? this.sheet)?.pitch
  }

  constructor(
    readonly styles: WordStyles,
    private notes = new WeakMap<Element, Note>(),
    private splitMark = false,
    host?: FeatureHost,
  ) {
    const c = document.createElement('canvas').getContext('2d')
    if (!c) throw Error('Canvas unavailable')
    this.c = c
    this.measurement = new WordMeasure(c, host)
  }

  // Preserve list numbers when rewrapping in a new column or around a drawing.
  columnStyles?: WeakMap<Element, ReturnType<typeof paragraphStyle>>
  sectionSpacing?: (block: Element) => Paragraph['markSpacing']

  paragraph(
    p: Element,
    width: number,
    grid = 0,
    table: NodeRef[] = [],
    fit?: (items: Item[], end: number, align: number) => void,
    flow?: {
      nextWidth?: (line: Line, tail?: number) => number
      wrapBody?: boolean
      preservePictureSize?: boolean
      vertical?: boolean | 'sideways'
      bands?: DrawingBands
    },
  ): Paragraph {
    const nextWidth = flow?.nextWidth,
      bands = flow?.bands
    const cache = this.decoration?.styles ?? this.columnStyles
    const prior = cache?.get(p)
    const style =
      prior && (nextWidth || bands || prior.metrics.end !== width - prior.right)
        ? { ...prior, metrics: { ...prior.metrics, end: width - prior.right } }
        : (prior ??
          paragraphStyle(this.styles, p, width, grid, table, flow?.vertical, this.sectionPitch))
    if (!prior) cache?.set(p, style)
    const { props, runs, left, right, metrics, scriptBoundary, legacyWords } = style
    const { base, align } = metrics
    // At a page boundary Word can leave the extra leading of a
    // grid or multiple-spaced text line below the bottom margin.
    const allowTail =
      style.gridFit ||
      (!metrics.legacy &&
        ((metrics.rule === 'atLeast' && metrics.grid > 0) ||
          (metrics.rule === 'auto' && Number(metrics.spacing) > 240)))
    const marker = metrics.legacy || !metrics.grid ? undefined : style.label?.font
    const floats: Item[] = []
    // Unwrapped text boxes align their paragraphs after the longest
    // line has established a common width.
    const builder = lineBuilder(
      fit ? { ...style, metrics: { ...metrics, align: 'left' } } : style,
      this.measurement,
      nextWidth && allowTail
        ? (line) => nextWidth(line, floats.length ? 0 : gridTail(line, marker))
        : nextWidth,
      bands,
      bands && p.closest('*|tc') && !this.styles.legacy ? this.styles.compatibilityMode || 12 : 0,
    )
    const { cursor, lines, add, addToken, finish, hint, tab } = builder
    const { measure, scriptGap } = this.measurement
    let fallbackReserve = 0
    let finalSpaceAdjustment = 0
    function prepareWord(parts: WordPart[]) {
      let width = 0
      for (const [i, part] of parts.entries()) {
        const prev = parts[i - 1]
        if (prev && scriptBoundary(prev.text.at(-1)!, part.text[0]))
          width += scriptGap(prev.font, balance && !!part.font.japanese)
        part.width = measure(part.text, part.font)
        width += part.width
        if (width > metrics.end - left + 0.01) break
      }
      if (
        cursor.x + width > metrics.end + 0.01 &&
        width <= metrics.end - left + 0.01 &&
        cursor.items.some((item) => item.kind === 'text' && item.text.trim())
      )
        finish()
    }
    const prefix = this.notes.get(p)
    if (prefix) add(prefix.label + ' ', base)

    const balance = metrics.balanceWidths
    let leading: boolean | 'raisedNote' = !!balance && !prefix && !style.label
    let trailingBreak: 'page' | 'line' | undefined
    const inline = paragraphRuns(p, runs, this.styles, this.notes, style.bidi)
    const fitted = fitRuns(inline, this.measurement, style)
    // A script boundary can fall between adjacent runs of the same word.
    const stream = legacyWords
      ? legacyTokens(fitted)
      : style.wrapping.betweenLetters && descendant(p, 'noBreakHyphen')
        ? linkHyphens(fitted)
        : fitted
    for (let next = stream.next(); !next.done; ) {
      const run = next.value
      next = stream.next()
      if (run.kind === 'content' && !run.text) continue
      if (run.kind !== 'hint') trailingBreak = undefined
      // An automatic note label precedes the authored leading spaces.
      // Width balancing for this indent depends on East Asian layout.
      if (leading && run.kind !== 'hint' && run.kind !== 'content') {
        if (run.kind !== 'text' || !run.font.noteMark) leading = false
        else if (!metrics.vertical && !this.styles.legacy) {
          if (!this.styles.useFELayout) leading = false
          else if (run.font.shift > 0) leading = 'raisedNote'
        }
      }
      switch (run.kind) {
        case 'word': {
          prepareWord(run.parts)
          for (const part of run.parts) add(part.text, part.font, { length: part.width })
          break
        }
        case 'ruby': {
          const item = rubyItem(
            run,
            this.styles,
            this.measurement,
            metrics.vertical && !metrics.sideways ? style : undefined,
          )
          if (!item) break
          if (cursor.items.length && cursor.x + item.width > metrics.end + 0.01) finish()
          item.x = cursor.x
          cursor.items.push(item)
          cursor.x += item.width
          break
        }
        case 'fit': {
          if (cursor.x + run.target > metrics.end + 0.01 && cursor.items.length)
            builder.wrapFit(run)
          cursor.x = placeFit(
            cursor.items,
            cursor.x,
            run,
            balance && !metrics.legacy && !metrics.vertical && p.parentElement?.localName === 'tc'
              ? this.measurement
              : undefined,
          )
          break
        }
        case 'math': {
          const r = run.node
          // Equations inherit the paragraph style, independently of the paragraph mark.
          const size = runSize(runs).em
          const box = formula(this.c, r, size, base.ink, {
            mode: !lines.length && !cursor.items.length && next.done ? 'display' : undefined,
            controlSize: size,
            wordStyleSize: (rp) =>
              get(rp, 'rStyle') ? runSize(this.styles.run(rp, runs)).em : undefined,
            mathProperties: this.styles.mathProperties,
            fonts: this.styles.fonts,
          })
          if (!box.width) continue
          const scale = Math.min(1, Math.max(1, metrics.end - left) / box.width)
          if (cursor.items.length && cursor.x + box.width * scale > metrics.end) finish()
          if (r.localName === 'oMathPara' && !align && !cursor.items.length) {
            const jc =
              value(get(r, 'oMathParaPr', 'jc')) ?? value(get(this.styles.mathProperties, 'defJc'))
            const room = metrics.end - left - box.width * scale
            if (jc !== 'left') cursor.x = left + (jc === 'right' ? room : room / 2)
          }
          cursor.items.push({
            kind: 'formula',
            box,
            scale,
            x: cursor.x,
            y: 0,
            width: box.width * scale,
            height: (box.above + box.below) * scale,
          })
          cursor.x += box.width * scale
          break
        }
        case 'content': {
          const { asian } = run
          if (run.latin.vertical) {
            leading = false
            const font = east.test(run.text) ? asian : (run.slot?.(run.text) ?? run.latin)
            add(run.text, font.vertical ? font : { ...font, vertical: true })
            break
          }
          const following =
            !next.done && next.value.kind === 'content' && !next.value.latin.vertical
              ? next.value
              : undefined
          const project =
            next.done && !grid && !table.length && this.styles.compatibilityMode >= 15
              ? projectSymbols(run, style, builder, measure)
              : undefined
          let spaceFont: Font | undefined
          for (const token of run.text.matchAll(
            metrics.vertical ? columnTokens : run.slot ? slotTokens : tokens,
          )) {
            const text = token[0]
            const within = run.text[token.index + text.length]
            const after = within ?? following?.text[0]
            if (text !== ' ') leading = false
            if (balance && space(text)) {
              const width = balancedSpace(
                this.measurement,
                run,
                base,
                text,
                p.ownerDocument,
                this.styles,
                leading,
                metrics.vertical || style.wrapping.classicSpaces,
                cursor.items.at(-1),
                within
                  ? spaceFollower(run.text, token.index + text.length)
                  : following && spaceFollower(following.text),
                within ? run : following,
              )
              const natural = width ? measure(text, run.latin) : 0
              if (width && natural > 0) {
                // Keep the adjusted space separate from adjacent shaped words.
                spaceFont ??= { ...run.latin, kerning: 'none' }
                add(text, run.latin, {
                  length: width,
                  next: after,
                  naturalSpace: natural,
                  spaceFont,
                })
                continue
              }
            }
            if (!run.slot || (!project && text.length === 1) || !/[^\p{ASCII}]/u.test(text)) {
              let font = run.slot?.(text) ?? (east.test(text) ? asian : run.latin)
              if (
                /^[”’]$/u.test(text) &&
                (!style.wrapping.punctuationSpacing ||
                  (style.wrapping.compress && !style.wrapping.classicJapanese))
              )
                font = closingQuote(font, asian, cursor.items.at(-1), style.wrapping.compress)
              const length =
                text === ' ' &&
                !metrics.vertical &&
                arabicSpace(cursor.items.at(-1), font, this.styles, this.measurement)
              if (length) add(text, font, { length, next: after, japaneseRun: asian.japanese })
              else addToken(text, font, after, asian.japanese)
              continue
            }
            // Font substitution can split a word at a punctuation mark or
            // symbol that does not itself start a Latin word. Measure the
            // token before placing its fragments on different lines.
            let parts: Iterable<{ text: string; font: Font }> = fontParts(text, run.slot)
            const styled = !style.wrapping.wrapWords && latinToken.test(text)
            if (
              text.length <= 4096 &&
              (styled || (style.wrapping.wholeWords && wordSymbolCandidate(text)))
            ) {
              const word = Array.from(parts)
              const last = word.at(-1)
              if (
                word.length > 1 &&
                // The line builder fits a hanging East Asian quote after
                // its word. Charging its full width here moves both too soon.
                !(
                  style.wrapping.hangJapanese &&
                  (last?.font.chinese || last?.font.japanese) &&
                  /^[”’]$/u.test(last.text)
                ) &&
                // A Chinese closing quote belongs to its own cell,
                // even when its Latin neighbour shares this run.
                !(
                  style.wrapping.classicJapanese &&
                  word[0].font.markScript === 'Hant' &&
                  /^[’”]$/u.test(word[0].text)
                ) &&
                (styled || word.some(({ font }) => font.wordSymbol || font.markSource))
              )
                prepareWord(word)
              parts = word
            }
            let offset = 0
            for (const part of parts) {
              offset += part.text.length
              const estimate = part.text === text && project?.(token.index, text, part.font)
              if (estimate) {
                fallbackReserve += estimate.descent
                add(text, part.font, { next: after, provisional: estimate.delta })
                cursor.provisional += estimate.delta
              } else addToken(part.text, part.font, text[offset] ?? after, asian.japanese)
            }
          }
          if (next.done && balance && !fit && !metrics.legacy && !metrics.vertical)
            finalSpaceAdjustment = terminalSpace(p, run, cursor.items)
          break
        }
        case 'text': {
          const field = run.field
          const value =
            field &&
            (this.decoration ? this.decoration.values?.(field) : this.fields?.get(field.source))
          add(value ?? run.text, run.font, run)
          break
        }
        case 'hint':
          hint()
          break
        case 'tab':
          tab(run.font, false, run.pageRef, run.position)
          break
        case 'break': {
          let saved = false
          let closing: Paragraph['markSpacing']
          if (run.page && this.sectionSpacing && !table.length && !this.decoration) {
            // An immediately following soft break replaces a page break.
            // Saved boundaries and empty runs do not separate them.
            while (
              !next.done &&
              (next.value.kind === 'hint' || (next.value.kind === 'content' && !next.value.text))
            ) {
              saved ||= next.value.kind === 'hint'
              next = stream.next()
            }
            if (next.done) {
              // Before Word 2013 the section break replaces a page
              // break on its own paragraph, leaving the line intact.
              if (this.styles.compatibilityMode < 15 && get(p, 'pPr', 'sectPr')) {
                finish(true, run.font)
                break
              }
              if (cursor.items.length) closing = this.sectionSpacing(p)
            } else if (next.value.kind === 'break' && !next.value.page && !next.value.column) break
          }
          if (run.page || (run.column && !table.length && !this.decoration)) {
            // The paragraph mark following a column break belongs in
            // the new column. Legacy page markers already end the line.
            if (!run.page) trailingBreak = 'line'
            else if (!run.column) trailingBreak = 'page'
            if (cursor.items.length || builder.pending()) finish(true, run.font, closing)
            builder.push({ items: [], height: 0, pageBreak: run.page ? true : 'column' })
            if (saved) hint()
          } else {
            if (!run.column) trailingBreak = 'line'
            finish(true, run.font, undefined, true)
          }
          break
        }
        case 'drawing': {
          const { node: n, font: asian } = run
          const sheet = this.decoration?.sheet ?? this.sheet
          if (
            n.localName === 'pict' &&
            sheet &&
            vmlTextBoxes(this, n, sheet, grid, cursor, floats, cellHeight(base), width)
          )
            break
          const drawing = inlineDrawing(
            n,
            width,
            cursor.x,
            cursor.top,
            flow?.wrapBody,
            metrics.vertical,
            flow?.preservePictureSize,
          )
          if (!drawing) {
            const box = descendant(n, 'txbxContent')
            if (box)
              for (const t of box.getElementsByTagNameNS('*', 't')) add(t.textContent ?? '', asian)
            break
          }
          const { image, placement } = drawing
          if (placement === 'float') {
            if (!bands && drawing.textBox) layoutTextBox(this, image, drawing.textBox, grid)
            floats.push(image)
          } else if (placement === 'block') {
            if (cursor.items.length) finish()
            cursor.items.push(image)
            finish()
          } else {
            if (image.picture && !metrics.legacy) {
              const font = run.latin
              // Modern automatic spacing also uses the drawing run's text cell.
              if (this.styles.compatibilityMode >= 15 && metrics.rule === 'auto' && !metrics.grid)
                image.picture.cell = cellHeight(font)
              // Underlining belongs to the drawing run in every spacing mode.
              if (!metrics.vertical && font.underline)
                image.picture.underline = { font, descent: cellHeight(font) - ascent(font) }
            }
            const excess = cursor.x + image.width - metrics.end
            if (cursor.items.length && (image.picture ? wordUnits(excess) : excess) > 0) finish()
            if (bands) builder.fitRange(image.width)
            image.x = cursor.x
            cursor.items.push(image)
            cursor.x += image.width
          }
          break
        }
      }
    }
    // A trailing text break leaves the paragraph mark on its own line.
    if (
      cursor.items.length ||
      builder.pending() ||
      !lines.length ||
      trailingBreak === 'line' ||
      (this.splitMark && trailingBreak === 'page')
    )
      finish(true)
    // Keep the original fit and ink. Extend the selection and any
    // underline shared with preceding runs after line compaction.
    if (finalSpaceAdjustment) {
      const tail = lines.at(-1)?.items.at(-1)
      if (tail?.kind === 'text') {
        tail.naturalWidth = tail.width
        tail.width += finalSpaceAdjustment
        const span = tail.underlineSpans?.[0]
        if (span) tail.underlineSpans = [[span[0], span[1] + finalSpaceAdjustment]]
      }
    }
    if (fit) {
      const ratio = align === 'center' ? 0.5 : align === 'right' || align === 'end' ? 1 : 0
      for (const { items } of lines) {
        let used = 0
        for (const item of items) used = Math.max(used, item.x + item.width)
        fit(items, used + right, ratio)
      }
    }
    paragraphBox(this.styles, p, props, lines, {
      left: style.bidi ? right : left,
      right: width - (style.bidi ? left : right),
      first: style.first,
      gridFit: !!style.gridFit,
      ...style.pagination,
    })
    if (allowTail && !floats.length) {
      // An empty paragraph still advances a full pitch. At the page edge
      // only its invisible mark's natural cell needs to fit.
      for (const line of lines)
        line.gridTail =
          style.gridFit && lines.length === 1 && !line.items.length && !line.pageBreak
            ? Math.max(0, line.height - cellHeight(base))
            : gridTail(line, marker)
    }
    const markSpacing =
      lines.length === 1 && !lines[0].items.length && get(p, 'pPr', 'sectPr')
        ? { rule: metrics.rule, spacing: metrics.spacing, grid: metrics.grid }
        : undefined
    return { lines, floats, ...style.pagination, fallbackReserve, markSpacing }
  }
}
