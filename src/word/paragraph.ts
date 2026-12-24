import { cellHeight, sideInset, sameBorder } from './characters.js'
import { balancedAdvance, east, fitRuns, placeFit, fontContext, tokens } from './typography.js'
import { inlineDrawing } from './drawings.js'
import { paragraphRuns, descendant } from './runs.js'
import type { Item, Line, Paragraph, Note } from './model.js'
import { finishLine } from './lines.js'
import { paragraphBox } from './borders.js'
import { formula } from '../drawing/math.js'
import { children, get, type NodeRef } from '../container/package.js'
import {
  WordStyles,
  enabled,
  number,
  property,
  setting,
  twips,
  value,
  type Font,
} from './styles.js'

const closing = /^[，。！？、：；）】》”’…」』〉〕々・゛゜ゝゞヽヾ］｝,.!?:;)]$/u
const opening = /^[（【《“‘「『〈〔［｛(]$/u
const strictClosing = /^[ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶー]$/u
const hangable = /^[、。，．]$/u
const ideograph = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u

function tabStops(props: NodeRef[]) {
  const stops = new Map<number, Element>()
  for (let i = props.length - 1; i >= 0; i--) {
    for (const tab of children(get(props[i], 'tabs'), 'tab')) {
      const pos = number(value(tab, 'pos'))
      const kind = value(tab)
      if (kind === 'clear') {
        const radius = number(value(tab, 'radius'))
        for (const existing of stops.keys())
          if (Math.abs(existing - pos) <= radius) stops.delete(existing)
      } else if (kind === 'bar') stops.delete(pos)
      else if (stops.size < 64 || stops.has(pos)) stops.set(pos, tab)
    }
  }
  return [...stops].sort(([a], [b]) => a - b).map(([, tab]) => tab)
}

export class Layout {
  private c: CanvasRenderingContext2D
  private budget = 1_000_000
  private activeFont?: Font
  private fontScale = 1

  constructor(
    readonly styles: WordStyles,
    private notes = new WeakMap<Element, Note>(),
    private splitMark = false,
  ) {
    const c = document.createElement('canvas').getContext('2d')
    if (!c) throw Error('Canvas unavailable')
    this.c = c
  }

  paragraph(p: Element, width: number, grid = 0, table: NodeRef[] = []): Paragraph {
    const { props, runs, marker, markerStyle, compactBefore, compactAfter } = this.styles.paragraph(
      p,
      table,
    )
    const mark = get(p, 'pPr', 'rPr')
    const base = this.styles.font(
      this.styles.legacy && p.childElementCount > 1 ? runs : [mark, ...runs],
      false,
    )
    const align = setting(props, 'jc')
    const defaultOn = (key: string) => !property(props, key) || enabled(property(props, key))
    const kinsoku = defaultOn('kinsoku')
    const overflow = enabled(property(props, 'overflowPunct'))
    const letters = defaultOn('autoSpaceDE'),
      digits = defaultOn('autoSpaceDN')
    const autoSpace = (ch: string) => (letters && /[a-z]/i.test(ch)) || (digits && /[0-9]/.test(ch))
    const indent = (name: string) => {
      for (const layer of props) {
        const ind = get(layer, 'ind')
        const chars = value(ind, name + 'Chars')
        if (chars !== undefined) return (number(chars) * base.size) / 100
        const explicit = value(ind, name)
        if (explicit !== undefined) return twips(explicit)
      }
    }
    const left = indent('start') ?? indent('left') ?? 0
    const right = indent('end') ?? indent('right') ?? 0
    const first = (indent('firstLine') ?? 0) - (indent('hanging') ?? 0)
    const spacing = setting(props, 'spacing', 'line')
    const rule = setting(props, 'spacing', 'lineRule') ?? 'auto'
    const gridEnabled =
      grid && (!property(props, 'snapToGrid') || enabled(property(props, 'snapToGrid')))
    const lines: Line[] = [],
      floats: Item[] = []
    const tabs = tabStops(props)
    let items: Item[] = []
    let lineTop = 0
    let breakHint = false
    let savedAt = -1
    const compress = this.styles.compressPunctuation && (align === 'both' || align === 'distribute')
    const hangClosing = compress && defaultOn('overflowPunct')
    let capacity = 0
    let x = left + (marker ? 0 : first)
    const end = width - right
    // Right and centre tab stops align the following field, not the cursor.
    // Delay the move until the whole field has been measured.
    let tabField: { index: number; target: number; align: string; decimal?: number } | undefined
    function alignTab() {
      if (!tabField) return
      const { index, target, align } = tabField
      const tab = items[index]
      const length = x - tab.x
      const anchor = tabField.decimal ?? (align === 'center' ? tab.x + length / 2 : x)
      const offset = Math.max(0, Math.min(target - anchor, end - x))
      tab.width = offset
      for (let i = index + 1; i < items.length; i++) items[i].x += offset
      x += offset
      tabField = undefined
    }

    const metrics = { base, rule, grid: gridEnabled ? grid : 0, spacing, end, align, hangClosing }
    const finish = (last = false) => {
      alignTab()

      const line = finishLine(items, x, last, breakHint, metrics)
      lines.push(line)
      lineTop += line.height
      breakHint = false
      savedAt = -1
      capacity = 0
      items = []
      x = left
    }

    const measure = (text: string, font: Font) => {
      if (--this.budget < 0) throw Error('Document layout too large')
      if (font !== this.activeFont) {
        this.fontScale = fontContext(this.c, font)
        this.activeFont = font
      }
      const measured = this.c.measureText(text).width / this.fontScale
      const em = font.size + font.spacing
      return (east.test(text) && Math.abs(measured - em) < 1 / 64 ? em : measured) * font.widthScale
    }
    const add = (text: string, font: Font, field?: string, split = true, note?: Note) => {
      const original = font
      let length = measure(text, font)
      if (this.styles.balanceWidths && !field && !note)
        ({ font, length } = balancedAdvance(text, font, length))
      const vertical = font.vertical && !field && !note
      const itemHeight = vertical ? length : font.size
      if (vertical) length = cellHeight(font)
      const pad = font.border ? sideInset(font.border) : 0
      const prev = items.at(-1)
      const joined =
        font.border &&
        prev?.kind === 'text' &&
        prev.text !== '\t' &&
        sameBorder(font.border, prev.font.border)
      const prior =
        prev?.kind === 'text' && !prev.note && !prev.font.shift && !prev.fitted
          ? (prev.text.at(-1) ?? '')
          : ''
      let gap = 0
      if (prior && text && !note && !font.shift && prev?.kind === 'text') {
        if (ideograph.test(prior) && autoSpace(text[0])) gap = prev.font.size / 4
        else if (ideograph.test(text[0]) && autoSpace(prior)) gap = font.size / 4
      }
      // Closing punctuation has a trailing half-cell of whitespace in
      // full-width fonts. Reserve it for fitting, without scaling glyphs.
      const shrink =
        compress &&
        length > 0 &&
        !font.shift &&
        /^[、。，．）」』】〕〉》］｝]$/u.test(text) &&
        Math.abs(length - (font.size + font.spacing) * font.widthScale) < 1 / 64
          ? Math.min(length / 2, (font.size * font.widthScale) / 2)
          : 0
      // A terminal half-cell can hang, but cannot contribute extra
      // capacity to any subsequent character.
      const available = () =>
        end + capacity + shrink + (hangClosing && items.length ? shrink : 0) + 0.01
      const hanging = !compress && overflow && items.length > 0 && x <= end && hangable.test(text)
      if (
        x + gap + length + (joined ? 0 : 2 * pad) > available() &&
        !hanging &&
        !/^\s+$/.test(text)
      ) {
        gap = 0
        if (
          split &&
          !vertical &&
          length + 2 * pad > end - left &&
          text.length > 1 &&
          !field &&
          !note
        ) {
          for (const ch of text) add(ch, original, undefined, false)
          return
        }
        if (savedAt > 0 && savedAt <= items.length && !tabField) {
          // A saved boundary is a candidate only when this line actually
          // wraps. A stale marker inside a short line adds no whitespace.
          const tail = items.splice(savedAt)
          const last = items.at(-1)!
          x = last.x + last.width
          finish()
          breakHint = true
          if (tail.length) {
            const delta = x - tail[0].x
            for (const item of tail) {
              item.x += delta
              if (item.kind === 'text') capacity += item.shrink ?? 0
            }
            items = tail
            x = tail.at(-1)!.x + tail.at(-1)!.width
          }
        }
        if (items.length && x + length + (joined ? 0 : 2 * pad) > available()) {
          const last = items.at(-1)!
          if (
            items.length > 1 &&
            last.kind === 'text' &&
            (note ||
              (kinsoku &&
                (opening.test(last.text) ||
                  closing.test(text) ||
                  (this.styles.strictBreaks && strictClosing.test(text)))))
          ) {
            items.pop()
            x = last.x
            finish()
            last.x = x
            items.push(last)
            capacity = last.shrink ?? 0
            x += last.width
          } else finish()
        }
      }
      x += gap + (joined && items.at(-1) === prev ? -pad : pad)
      if (tabField?.align === 'decimal' && tabField.decimal === undefined) {
        const separator = text.indexOf('.')
        if (separator >= 0)
          tabField.decimal =
            x +
            (this.c.measureText(text.slice(0, separator)).width / this.fontScale) * font.widthScale
      }
      items.push({
        kind: 'text',
        text,
        font,
        field,
        note,
        shrink: shrink || undefined,
        x,
        y: 0,
        width: length,
        height: itemHeight,
      })
      capacity += shrink
      x += length + pad
    }

    if (marker) {
      // List-level CHPX overrides the mark one property at a time
      // (MS-DOC §2.4.6.3). Keep the body run cascade separate.
      const inherited = this.styles.legacy && mark ? this.styles.run(mark, runs) : runs
      const font = this.styles.font([markerStyle, ...inherited], east.test(marker))
      this.fontScale = fontContext(this.c, font)
      this.activeFont = font
      const markerWidth = (this.c.measureText(marker).width / this.fontScale) * font.widthScale
      const start = Math.max(0, left + first)
      items.push({
        kind: 'text',
        text: marker,
        font,
        x: start,
        y: 0,
        width: markerWidth,
        height: font.size,
      })
      x = Math.max(left, start + markerWidth + font.size * 0.35)
    }

    const prefix = this.notes.get(p)
    if (prefix) add(prefix.label + ' ', base)

    let trailingPageBreak = false
    const inline = paragraphRuns(p, runs, this.styles, this.notes, enabled(property(props, 'bidi')))
    for (const run of fitRuns(inline, measure)) {
      if (run.kind !== 'hint') trailingPageBreak = run.kind === 'break' && run.page && !run.column
      switch (run.kind) {
        case 'fit': {
          if (x + run.target > end + 0.01 && items.length) finish()
          x = placeFit(items, x, run)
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
          if (items.length && x + box.width * scale > end) finish()
          if (r.localName === 'oMathPara' && !align && !items.length) {
            const jc =
              value(get(r, 'oMathParaPr', 'jc')) ?? value(get(this.styles.mathProperties, 'defJc'))
            const room = end - left - box.width * scale
            if (jc !== 'left') x = left + (jc === 'right' ? room : room / 2)
          }
          items.push({
            kind: 'formula',
            box,
            scale,
            x,
            y: 0,
            width: box.width * scale,
            height: (box.above + box.below) * scale,
          })
          x += box.width * scale

          break
        }
        case 'content':
          if (run.latin.vertical && run.text) {
            add(run.text, east.test(run.text) ? run.asian : run.latin)
            break
          }
          for (const token of run.text.matchAll(tokens))
            add(token[0], east.test(token[0]) ? run.asian : run.latin)
          break
        case 'text':
          add(run.text, run.font, run.field, run.split, run.note)
          break
        case 'hint':
          if (items.length) savedAt = items.length
          else breakHint = true
          break
        case 'tab': {
          const latin = run.font
          alignTab()
          const stop = tabs.find((t) => twips(value(t, 'pos')) > x + 0.1)
          const next = stop ? twips(value(stop, 'pos')) : (Math.floor(x / 48) + 1) * 48
          const alignment = value(stop) ?? 'left'
          const alignField = ['center', 'end', 'right', 'decimal'].includes(alignment)
          if (next > end + 0.5 && items.length && !alignField) finish()
          else {
            items.push({
              kind: 'text',
              text: '\t',
              leader: value(stop, 'leader'),
              font: latin,
              x,
              y: 0,
              width: next - x,
              height: latin.size,
            })
            if (alignField)
              tabField = { index: items.length - 1, target: Math.min(end, next), align: alignment }
            else x = next
          }
          break
        }

        case 'break':
          if (run.page) {
            if (items.length) finish(true)
            lines.push({ items: [], height: 0, pageBreak: true })
          } else finish(true)
          break

        case 'drawing': {
          const { node: n, font: asian } = run
          const drawing = inlineDrawing(n, width, x, lineTop)
          if (!drawing) {
            const box = descendant(n, 'txbxContent')
            if (box)
              for (const t of box.getElementsByTagNameNS('*', 't')) add(t.textContent ?? '', asian)
            break
          }
          const { image, placement } = drawing
          if (placement === 'float') floats.push(image)
          else if (placement === 'block') {
            if (items.length) finish()
            items.push(image)
            finish()
          } else {
            if (x + image.width > end && items.length) finish()
            image.x = x
            items.push(image)
            x += image.width
          }
          break
        }
      }
    }
    // With splitPgBreakAndParaMark the final mark occupies a normal
    // line on the new page, including the paragraph's usual spacing.
    if (
      items.length ||
      !lines.length ||
      (this.splitMark && trailingPageBreak && !get(p, 'pPr', 'sectPr'))
    )
      finish(true)
    paragraphBox(this.styles, props, lines, width, left, right)
    const space = (key: string) => {
      const auto = setting(props, 'spacing', key + 'Autospacing')
      if (auto && ['1', 'true', 'on'].includes(auto)) {
        const neighbor = key === 'before' ? p.previousElementSibling : p.nextElementSibling
        if (!neighbor || (marker && get(neighbor, 'pPr', 'numPr'))) return 0
        return base.size
      }
      const count = setting(props, 'spacing', key + 'Lines')
      return count ? number(count) * base.size * 0.012 : twips(setting(props, 'spacing', key))
    }
    return {
      lines,
      floats,
      before: compactBefore ? 0 : space('before'),
      after: compactAfter ? 0 : space('after'),
      together: enabled(property(props, 'keepLines')),
      keepNext: enabled(property(props, 'keepNext')),
      widow: !property(props, 'widowControl') || enabled(property(props, 'widowControl')),
      breakBefore: enabled(property(props, 'pageBreakBefore')),
    }
  }
}
