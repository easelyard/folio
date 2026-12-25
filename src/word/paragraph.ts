import { legacyTokens } from './legacy/breaks.js'
import { east, fitRuns, placeFit, tokens, WordMeasure } from './typography.js'
import { inlineDrawing } from './drawings.js'
import { layoutTextBox } from './textBox.js'
import { paragraphRuns, descendant } from './runs.js'
import type { Item, Paragraph, Note } from './model.js'
import { gridTail } from './lines.js'
import { cellHeight } from './characters.js'
import { paragraphBox } from './borders.js'
import { formula } from '../drawing/math.js'
import { get, type NodeRef } from '../container/package.js'
import { value, type WordStyles } from './styles.js'
import { paragraphStyle } from './paragraphStyle.js'
import { lineBuilder } from './wrapping.js'

export class Layout {
  private readonly c: CanvasRenderingContext2D
  private readonly measurement: WordMeasure

  constructor(
    readonly styles: WordStyles,
    private notes = new WeakMap<Element, Note>(),
    private splitMark = false,
  ) {
    const c = document.createElement('canvas').getContext('2d')
    if (!c) throw Error('Canvas unavailable')
    this.c = c
    this.measurement = new WordMeasure(c)
  }

  paragraph(p: Element, width: number, grid = 0, table: NodeRef[] = []): Paragraph {
    const style = paragraphStyle(this.styles, p, width, grid, table)
    const { props, runs, left, right, metrics, scriptGap, legacyWords } = style
    const { base, end, align } = metrics
    const { cursor, lines, add, finish, hint, tab } = lineBuilder(style, this.measurement)
    const floats: Item[] = []
    const { measure } = this.measurement
    const prefix = this.notes.get(p)
    if (prefix) add(prefix.label + ' ', base)

    // Fixed Japanese note text uses the visible runs' cell extents. A
    // larger paragraph mark still supplies the height of an empty line.
    const noteCells =
      !this.styles.legacy && !metrics.grid && metrics.rule === 'auto' && p.closest('*|footnote')
    let trailingBreak: 'page' | 'line' | undefined
    const inline = paragraphRuns(p, runs, this.styles, this.notes, style.bidi)
    const fitted = fitRuns(inline, measure)
    for (const run of legacyWords ? legacyTokens(fitted) : fitted) {
      if (run.kind === 'content' && !run.text) continue
      if (run.kind !== 'hint') trailingBreak = undefined
      switch (run.kind) {
        case 'word': {
          let width = 0
          for (const [i, part] of run.parts.entries()) {
            const prev = run.parts[i - 1]
            if (prev) width += scriptGap(prev.text.at(-1)!, part.text[0], prev.font, part.font)
            part.width = measure(part.text, part.font)
            width += part.width
            if (width > end - left + 0.01) break
          }
          if (
            cursor.x + width > end + 0.01 &&
            width <= end - left + 0.01 &&
            cursor.items.some((item) => item.kind === 'text' && item.text.trim())
          )
            finish()
          for (const part of run.parts)
            add(part.text, part.font, undefined, true, undefined, part.width)
          break
        }
        case 'fit': {
          if (cursor.x + run.target > end + 0.01 && cursor.items.length) finish()
          cursor.x = placeFit(cursor.items, cursor.x, run)
          break
        }
        case 'math': {
          const r = run.node
          const box = formula(this.c, r, base.size, base.ink, {
            mathProperties: this.styles.mathProperties,
            fonts: this.styles.fonts,
          })
          if (!box.width) continue
          const scale = Math.min(1, Math.max(1, end - left) / box.width)
          if (cursor.items.length && cursor.x + box.width * scale > end) finish()
          if (r.localName === 'oMathPara' && !align && !cursor.items.length) {
            const jc =
              value(get(r, 'oMathParaPr', 'jc')) ?? value(get(this.styles.mathProperties, 'defJc'))
            const room = end - left - box.width * scale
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
          const asian =
            noteCells && run.asian.fixedJapanese ? { ...run.asian, eastAsianCell: true } : run.asian
          if (run.latin.vertical) {
            add(run.text, east.test(run.text) ? asian : run.latin)
            break
          }
          for (const token of run.text.matchAll(tokens))
            add(token[0], east.test(token[0]) ? asian : run.latin)
          break
        }
        case 'text':
          add(run.text, run.font, run.field, run.split, run.note)
          break
        case 'hint':
          hint()
          break
        case 'tab':
          tab(run.font, false, run.pageRef)
          break
        case 'break':
          if (!run.column) trailingBreak = run.page ? 'page' : 'line'
          if (run.page) {
            if (cursor.items.length) finish(true)
            lines.push({ items: [], height: 0, pageBreak: true })
          } else finish(true)
          break
        case 'drawing': {
          const { node: n, font: asian } = run
          const drawing = inlineDrawing(n, width, cursor.x, cursor.top)
          if (!drawing) {
            const box = descendant(n, 'txbxContent')
            if (box)
              for (const t of box.getElementsByTagNameNS('*', 't')) add(t.textContent ?? '', asian)
            break
          }
          const { image, placement } = drawing
          if (placement === 'float') {
            if (drawing.textBox) layoutTextBox(this, image, drawing.textBox, grid)
            floats.push(image)
          } else if (placement === 'block') {
            if (cursor.items.length) finish()
            cursor.items.push(image)
            finish()
          } else {
            if (cursor.x + image.width > end && cursor.items.length) finish()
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
      !lines.length ||
      trailingBreak === 'line' ||
      (this.splitMark && trailingBreak === 'page' && !get(p, 'pPr', 'sectPr'))
    )
      finish(true)
    paragraphBox(this.styles, props, lines, width, left, right)
    if (style.gridFit && !floats.length) {
      // An empty paragraph still advances a full pitch. At the page edge
      // only its invisible mark's natural cell needs to fit.
      for (const line of lines)
        line.gridTail =
          lines.length === 1 && !line.items.length && !line.pageBreak
            ? Math.max(0, line.height - cellHeight(base))
            : gridTail(line)
    }
    return { lines, floats, ...style.pagination }
  }
}
