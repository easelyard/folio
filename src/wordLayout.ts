import { paragraphBox, type Borders } from './wordBorders'
import { formula, supportedMath, type Formula } from './math'
import { children, get, num, px, type NodeRef } from './package'
import { WordStyles, enabled, number, property, setting, twips, value, type Font } from './wordStyles'

export type Box = {
  x: number
  y: number
  width: number
  height: number
}

export interface Note {
  label: string
  body?: Element
  end: boolean
}

export type Item = Box &
  (
    | { kind: 'formula'; box: Formula; scale: number }
    | { kind: 'text'; text: string; font: Font; field?: string; note?: Note; leader?: string }
    | { kind: 'image'; fill: Element; behind: boolean }
    | { kind: 'rect'; fill?: string; borders?: Borders; omitTop?: boolean; omitBottom?: boolean }
  )

export interface Line {
  items: Item[]
  height: number
  pageBreak?: boolean
  breakHint?: boolean
}

export interface Paragraph {
  lines: Line[]
  before: number
  after: number
  together: boolean
  keepNext: boolean
  widow: boolean
  breakBefore: boolean
  floats: Item[]
}

export function* blocks(parent: NodeRef, depth = 0): Generator<Element> {
  if (depth > 40) throw Error('Excessive document nesting')
  for (const n of children(parent)) {
    if (['p', 'tbl', 'sectPr'].includes(n.localName)) yield n
    else if (['sdt', 'sdtContent', 'customXml', 'ins', 'moveTo'].includes(n.localName))
      yield* blocks(n, depth + 1)
  }
}

function* inline(parent: NodeRef, depth = 0): Generator<Element> {
  if (depth > 40) throw Error('Excessive inline nesting')
  for (const n of children(parent)) {
    if (['r', 'oMath', 'oMathPara'].includes(n.localName)) yield n
    else if (n.localName === 'AlternateContent') {
      const choice = get(n, 'Choice'),
        fallback = get(n, 'Fallback')
      const useFallback = choice?.getElementsByTagNameNS('*', 'oMath').length && !supportedMath(choice)
      yield* inline(useFallback && fallback ? fallback : (choice ?? fallback), depth + 1)
    } else if (
      [
        'hyperlink',
        'sdt',
        'sdtContent',
        'smartTag',
        'ins',
        'moveTo',
        'customXml',
        'fldSimple',
        'dir',
        'bdo',
      ].includes(n.localName)
    )
      yield* inline(n, depth + 1)
  }
}

function descendant(n: Element, tag: string) {
  return n.getElementsByTagNameNS('*', tag)[0]
}

const east = /[\u2e80-\u9fff\uac00-\ud7ff\uf900-\ufaff\uff00-\uffef]/u
const tokens = /[^\s\u2e80-\u9fff\uac00-\ud7ff\uf900-\ufaff\uff00-\uffef\-\/]+[-\/]?|./gu
const closing = /^[，。！？、：；）】》”’…,.!?:;)]$/u
const opening = /^[（【《“‘(]$/u

export function fontContext(c: CanvasRenderingContext2D, font: Font) {
  c.font = font.face
  c.letterSpacing = font.spacing + 'px'
}

export class Layout {
  private c: CanvasRenderingContext2D
  private budget = 1_000_000
  private activeFont?: Font

  constructor(
    readonly styles: WordStyles,
    private notes = new WeakMap<Element, Note>(),
  ) {
    const c = document.createElement('canvas').getContext('2d')
    if (!c) throw Error('Canvas unavailable')
    this.c = c
  }

  paragraph(p: Element, width: number, grid = 0, table: NodeRef[] = []): Paragraph {
    const { props, runs, marker, markerStyle } = this.styles.paragraph(p, table)
    const base = this.styles.font([get(p, 'pPr', 'rPr'), ...runs], false)
    const align = setting(props, 'jc')
    const indent = (name: string) => {
      const chars = setting(props, 'ind', name + 'Chars')
      return chars == null ? twips(setting(props, 'ind', name)) : (number(chars) * base.size) / 100
    }
    const left = indent('start') || indent('left')
    const right = indent('end') || indent('right')
    const first = indent('firstLine') - indent('hanging')
    const spacing = setting(props, 'spacing', 'line')
    const rule = setting(props, 'spacing', 'lineRule') ?? 'auto'
    const gridEnabled = grid && (!property(props, 'snapToGrid') || enabled(property(props, 'snapToGrid')))
    const lines: Line[] = [],
      floats: Item[] = []
    const tabs = children(property(props, 'tabs'), 'tab').filter((n) => value(n) !== 'clear')
    let items: Item[] = []
    let breakHint = false
    let x = left + (marker ? 0 : first)
    const end = width - right
    // Right and centre tab stops align the following field, not the cursor.
    // Delay the move until the whole field has been measured.
    let tabField: { index: number; target: number; align: string } | undefined
    function alignTab() {
      if (!tabField) return
      const { index, target, align } = tabField
      const tab = items[index]
      const length = x - tab.x
      const offset = Math.max(0, target - tab.x - length * (align === 'center' ? 0.5 : 1))
      tab.width = offset
      for (let i = index + 1; i < items.length; i++) items[i].x += offset
      x += offset
      tabField = undefined
    }
    const finish = (last = false) => {
      alignTab()
      let size = base.size,
        imageHeight = 0,
        above = 0,
        below = 0
      for (const item of items) {
        if (item.kind === 'text') size = Math.max(size, item.font.size + Math.abs(item.font.shift))
        else if (item.kind === 'formula') {
          above = Math.max(above, item.box.above * item.scale)
          below = Math.max(below, item.box.below * item.scale)
        } else imageHeight = Math.max(imageHeight, item.height)
      }
      // Keep both descenders and a tall inline equation within the same
      // baseline box. Snap the resulting advance to the document line grid.
      if (above || below) {
        above = Math.max(above, size * 0.86)
        below = Math.max(below, size * 0.2)
      }
      let natural = Math.max(size * 1.2, above + below)
      if (gridEnabled && grid > 0) natural = Math.ceil((natural - 0.01) / grid) * grid
      const line =
        rule === 'exact'
          ? twips(spacing, natural)
          : rule === 'atLeast'
            ? Math.max(natural, twips(spacing))
            : (natural * number(spacing, 240)) / 240
      const height = Math.max(1, line, imageHeight, above + below)
      const baseline = Math.max(
        above,
        Math.min(height - below, imageHeight > line ? height - size * 0.14 : height / 2 + size * 0.36),
      )
      let used = x,
        visible = items.length
      for (let i = items.length - 1; i >= 0; i--) {
        const item = items[i]
        if (item.kind !== 'text' || !/^\s+$/.test(item.text)) break
        used -= item.width
        visible--
      }
      const extra = Math.max(0, end - used)
      let offset = align === 'center' ? extra / 2 : align === 'right' || align === 'end' ? extra : 0
      const justify = align === 'distribute' || (!last && align === 'both')
      let gaps = 0
      if (justify) {
        for (let i = 0; i < visible; i++) {
          const item = items[i]
          if (item.kind === 'text' && /^\s+$/.test(item.text)) gaps++
        }
      }
      for (const item of items) {
        item.x += offset
        item.y =
          item.kind === 'text'
            ? baseline - item.font.size * 0.86 - item.font.shift
            : item.kind === 'formula'
              ? baseline - item.box.above * item.scale
              : height - item.height
        if (justify) {
          if (gaps === 0 && visible > 1) offset += extra / (visible - 1)
          else if (gaps && item.kind === 'text' && /^\s+$/.test(item.text)) offset += extra / gaps
        }
      }
      // Coalesce contiguous fragments with identical typography. Preserve real
      // spaces; gaps introduced by justification or tabs remain positional.
      const compact: Item[] = []
      for (const item of items) {
        const prev = compact.at(-1)
        if (
          item.kind === 'text' &&
          prev?.kind === 'text' &&
          item.font === prev.font &&
          !item.note &&
          !prev.note &&
          !item.field &&
          !prev.field &&
          item.text !== '\t' &&
          prev.text !== '\t' &&
          Math.abs(prev.x + prev.width - item.x) < 0.001
        ) {
          prev.text += item.text
          prev.width += item.width
        } else compact.push(item)
      }
      lines.push({ items: compact, height, breakHint })
      breakHint = false
      items = []
      x = left
    }

    const add = (text: string, font: Font, field?: string, split = true, note?: Note) => {
      if (--this.budget < 0) throw Error('Document layout too large')
      if (font !== this.activeFont) {
        fontContext(this.c, font)
        this.activeFont = font
      }
      const measured = this.c.measureText(text).width
      const em = font.size + font.spacing
      const length = east.test(text) && Math.abs(measured - em) < 1 / 64 ? em : measured
      if (x + length > end + 0.01 && !/^\s+$/.test(text)) {
        if (split && length > end - left && text.length > 1 && !field && !note) {
          for (const ch of text) add(ch, font, undefined, false)
          return
        }
        if (items.length) {
          const last = items.at(-1)!
          if (
            items.length > 1 &&
            last.kind === 'text' &&
            (opening.test(last.text) || closing.test(text) || note)
          ) {
            items.pop()
            x -= last.width
            finish()
            last.x = x
            items.push(last)
            x += last.width
          } else finish()
        }
      }
      items.push({ kind: 'text', text, font, field, note, x, y: 0, width: length, height: font.size })
      x += length
    }

    if (marker) {
      const font = this.styles.font([markerStyle, ...runs], east.test(marker))
      fontContext(this.c, font)
      this.activeFont = font
      const markerWidth = this.c.measureText(marker).width
      const start = Math.max(0, left + first)
      items.push({ kind: 'text', text: marker, font, x: start, y: 0, width: markerWidth, height: font.size })
      x = Math.max(left, start + markerWidth + font.size * 0.35)
    }

    const prefix = this.notes.get(p)
    if (prefix) add(prefix.label + ' ', base)
    let instruction = '',
      reading = false,
      field: string | undefined
    const fieldName = (code: string) => /^\s*(PAGE|NUMPAGES|SECTIONPAGES)\b/i.exec(code)?.[1].toUpperCase()
    for (const r of inline(p)) {
      if (r.localName === 'oMath' || r.localName === 'oMathPara') {
        const box = formula(this.c, r, base.size, base.ink)
        if (!box.width) continue
        const scale = Math.min(1, Math.max(1, end - left) / box.width)
        if (items.length && x + box.width * scale > end) finish()
        const centered = r.localName === 'oMathPara' && !align
        items.push({
          kind: 'formula',
          box,
          scale,
          x: centered ? left + (end - left - box.width * scale) / 2 : x,
          y: 0,
          width: box.width * scale,
          height: (box.above + box.below) * scale,
        })
        x += box.width * scale
        continue
      }
      const rp = this.styles.run(get(r, 'rPr'), runs)
      if (enabled(property(rp, 'vanish'))) continue
      const link = r.parentElement?.localName === 'hyperlink'
      const latin = this.styles.font(rp, false, link)
      const asian = this.styles.font(rp, true, link)
      const simple = fieldName(value(r.parentElement, 'instr') ?? '')
      for (let n of children(r)) {
        if (n.localName === 'AlternateContent') {
          const choice = get(n, 'Choice') ?? get(n, 'Fallback')
          const drawing = get(choice, 'drawing')
          const fallback = get(n, 'Fallback')?.firstElementChild
          if (
            drawing &&
            ['blipFill', 'chart', 'relIds', 'txbxContent'].some((name) => descendant(drawing, name))
          )
            n = drawing
          else if (fallback) n = fallback
        }
        switch (n.localName) {
          case 'footnoteReference':
          case 'endnoteReference':
          case 'footnoteRef':
          case 'endnoteRef': {
            const note = this.notes.get(n)
            if (note) {
              const reference = n.localName.endsWith('Reference')
              const font = this.styles.font(rp, false, false, reference)
              add(note.label, font, undefined, false, reference ? note : undefined)
            }
            break
          }
          case 'lastRenderedPageBreak':
            if (items.length) finish(true)
            breakHint = true
            break
          case 'fldChar': {
            const kind = value(n, 'fldCharType')
            if (kind === 'begin') {
              instruction = ''
              reading = true
            } else if (kind === 'separate') {
              reading = false
              field = fieldName(instruction)
            } else if (kind === 'end') {
              if (field || (reading && fieldName(instruction)))
                add('1', latin, field ?? fieldName(instruction))
              reading = false
              field = undefined
            }
            break
          }
          case 'instrText':
            instruction += n.textContent ?? ''
            break
          case 't': {
            if (reading) break
            if (field || simple) {
              add(n.textContent || '1', latin, field ?? simple)
              field = undefined
              break
            }
            for (const token of (n.textContent ?? '').matchAll(tokens)) {
              add(token[0], east.test(token[0]) ? asian : latin)
            }
            break
          }
          case 'tab': {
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
          case 'noBreakHyphen':
            add('‑', latin)
            break
          case 'sym': {
            const symbol = parseInt(value(n, 'char') ?? '', 16)
            if (symbol >= 0 && symbol <= 0x10ffff) add(String.fromCodePoint(symbol), latin)
            break
          }
          case 'br':
          case 'cr':
            if (value(n, 'type') === 'page') {
              if (items.length) finish(true)
              lines.push({ items: [], height: 0, pageBreak: true })
            } else finish(true)
            break
          case 'object':
          case 'pict':
          case 'drawing': {
            const anchor = get(n, 'anchor')
            const container = anchor ?? get(n, 'inline')
            const extent = get(container, 'extent')
            const fill =
              descendant(n, 'chart') ??
              descendant(n, 'relIds') ??
              descendant(n, 'blipFill') ??
              descendant(n, 'imagedata')
            if (!fill) {
              const box = descendant(n, 'txbxContent')
              if (box) for (const t of box.getElementsByTagNameNS('*', 't')) add(t.textContent ?? '', asian)
              break
            }
            const style = descendant(n, 'shape')?.getAttribute('style') ?? ''
            const dimension = (key: string) => {
              const entry = style
                .split(';')
                .map((x) => x.trim())
                .find((x) => x.startsWith(key + ':'))
                ?.split(':')[1]
              if (!entry) return 0
              return (parseFloat(entry) || 0) * (entry.endsWith('pt') ? 4 / 3 : entry.endsWith('in') ? 96 : 1)
            }
            const w = px(num(extent, 'cx')) || dimension('width') || twips(value(n, 'dxaOrig')),
              h = px(num(extent, 'cy')) || dimension('height') || twips(value(n, 'dyaOrig'))
            if (!(w > 0 && h > 0)) break
            const scale = anchor ? 1 : Math.min(1, width / w)
            const image: Item = {
              kind: 'image',
              fill,
              x,
              y: 0,
              width: w * scale,
              height: h * scale,
              behind: false,
            }
            if (anchor) {
              const horizontal = get(anchor, 'positionH'),
                vertical = get(anchor, 'positionV')
              const position = get(horizontal, 'align')?.textContent
              image.x =
                position === 'center'
                  ? (width - w) / 2
                  : position === 'right'
                    ? width - w
                    : px(number(get(horizontal, 'posOffset')?.textContent ?? ''))
              image.y = px(number(get(vertical, 'posOffset')?.textContent ?? ''))
              image.behind = ['1', 'true'].includes(anchor.getAttribute('behindDoc') ?? '')
              if (get(anchor, 'wrapNone') || image.behind) {
                floats.push(image)
                break
              }
              if (items.length) finish()
              image.width = Math.min(width, w)
              image.height = (h * image.width) / w
              image.x = Math.max(0, Math.min(width - image.width, image.x))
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
    }
    if (items.length || !lines.length) finish(true)
    paragraphBox(this.styles, props, lines, width, left, right)
    const space = (key: string) => {
      const count = setting(props, 'spacing', key + 'Lines')
      return count ? number(count) * base.size * 0.012 : twips(setting(props, 'spacing', key))
    }
    return {
      lines,
      floats,
      before: space('before'),
      after: space('after'),
      together: enabled(property(props, 'keepLines')),
      keepNext: enabled(property(props, 'keepNext')),
      widow: !property(props, 'widowControl') || enabled(property(props, 'widowControl')),
      breakBefore: enabled(property(props, 'pageBreakBefore')),
    }
  }
}
