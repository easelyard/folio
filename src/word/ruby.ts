import { verticalKanaWidths } from '../fonts/japaneseWidths.js'
import { documentCells } from '../fonts/fallback.js'
import { children, get, type NodeRef } from '../container/package.js'
import { ascent, cellHeight, selectionBaseline, type TextItem } from './characters.js'
import { fontParts, pinyinVowels } from './fontSlots.js'
import { inline, type Inline } from './runs.js'
import { enabled, number, property, value, type WordStyles } from './styles.js'
import type { paragraphStyle } from './paragraphStyle.js'
import { columnCell, verticalPitch } from './vertical.js'
import { fixedClusters, type WordMeasure } from './typography.js'

type ColumnStyle = ReturnType<typeof paragraphStyle>
type Ruby = Extract<Inline, { kind: 'ruby' }>
type Layer = { items: TextItem[]; width: number }

// Resolve the two stories independently. w:hps, when present, overrides
// the individual phonetic runs without changing the base characters.
function layer(
  parent: NodeRef,
  run: Ruby,
  styles: WordStyles,
  measure: WordMeasure,
  vertical: ColumnStyle | undefined,
  size?: Element,
) {
  const items: TextItem[] = []
  let width = 0
  let sideways = false
  const reading = parent?.localName === 'rt'
  for (const child of inline(parent)) {
    if (child.localName !== 'r') continue
    const props = styles.run(get(child, 'rPr'), run.runs)
    if (enabled(property(props, 'vanish'))) continue
    if (size) props.unshift(size)
    const { latin, slot } = styles.runFonts(props, run.link, false, undefined, reading)
    for (const node of children(child, 't')) {
      const text = node.textContent ?? ''
      if (!text) continue
      // Use the reading's resolved language, independent of the base and w:lid.
      if (vertical && reading && !items.length) sideways = !!latin.chineseLanguage
      for (const part of slot ? fontParts(text, slot) : [{ text, font: latin }]) {
        const font = measure.latinFont(part.text, part.font)
        const { family, name, alias, embedded, bold, italic } = font.identity
        const kana =
          vertical &&
          !sideways &&
          family &&
          !alias &&
          !embedded &&
          !bold &&
          !italic &&
          styles.fonts &&
          !documentCells(styles.fonts).declaredCss(name)
            ? verticalKanaWidths.get(family)
            : undefined
        // A substitute can lack metrics for a marked vowel. Preserve the
        // whole syllable's Latin widths and paint each original grapheme.
        const pinyin =
          reading &&
          pinyinVowels.test(part.text) &&
          (family === 'SimSun' || family === 'MS Mincho' || family === 'Microsoft YaHei') &&
          measure.cellProfile(font)?.substitute &&
          styles.fonts &&
          !documentCells(styles.fonts).declaredCss(font.identity.name)
        // Keep sideways words shaped. A vertical East Asian cell
        // needs its own origin for the counter-rotation at paint time.
        const split = pinyin || (vertical && columnCell.test(part.text))
        for (const segment of split ? fixedClusters(part.text) : [part.text]) {
          const tone = pinyin && segment.length === 1 && pinyinVowels.test(segment)
          let advance = tone ? measure.pinyinAdvance(segment, font) : measure.measure(segment, font)
          const units = segment.length === 1 && kana?.[segment.charCodeAt(0) - 0x3040]
          if (units)
            advance = Math.max(0, ((units / 256) * font.size + font.spacing) * font.widthScale)
          // Each layer gets its own DE/DN spacing, including gaps across runs.
          const previous = items.at(-1)
          const autoGap =
            vertical && previous
              ? measure.automaticGap(
                  vertical,
                  previous.text.at(-1)!,
                  segment[0],
                  previous.font,
                  font,
                )
              : 0
          width += autoGap
          const item: TextItem = {
            kind: 'text',
            text: segment,
            font,
            x: width,
            autoGap,
            y: 0,
            width: advance,
            height: font.size,
          }
          if (tone) item.caseSpans = [{ start: 0, end: segment.length, x: 0, font }]
          items.push(item)
          width += advance
        }
      }
    }
  }
  return { items, width, sideways }
}

function align(layer: Layer, width: number, mode: string | undefined, measure: WordMeasure) {
  const extra = width - layer.width
  let left = mode === 'left' ? 0 : mode === 'right' ? extra : extra / 2
  if (extra > 0 && (mode === 'distributeLetter' || mode === 'distributeSpace')) {
    const parts: TextItem[] = []
    let x = 0
    for (const item of layer.items) {
      // Preserve automatic gaps when distributing the remaining space.
      x += item.autoGap ?? 0
      for (const text of fixedClusters(item.text)) {
        const advance = text === item.text ? item.width : measure.measure(text, item.font)
        parts.push({ ...item, text, width: advance, x })
        x += advance
      }
    }
    if (parts.length > 1) {
      const inset = mode === 'distributeSpace'
      const step = (width - x) / (parts.length - (inset ? 0 : 1))
      left = inset ? step / 2 : 0
      for (const [i, part] of parts.entries()) part.x += step * i
      layer.items = parts
      layer.width = width - left * 2
    }
  }
  for (const item of layer.items) item.x += left
  return left
}

// Keep a single layout item for the complete ruby. Only the base story
// contributes searchable text. Both layers keep their original paint faces.
export function rubyItem(
  run: Ruby,
  styles: WordStyles,
  measure: WordMeasure,
  vertical?: ColumnStyle,
): TextItem | undefined {
  const props = get(run.node, 'rubyPr')
  const base = layer(get(run.node, 'rubyBase'), run, styles, measure, vertical)
  if (!base.items.length) return
  const hps = value(get(props, 'hps'))
  let override: Element | undefined
  if (hps) {
    const doc = run.node.ownerDocument
    override = doc.createElement('rPr')
    const sz = doc.createElement('sz')
    sz.setAttribute('val', hps)
    override.append(sz)
  }
  const reading = layer(get(run.node, 'rt'), run, styles, measure, vertical, override)
  // Word truncates the rise to whole points. Without a rise it uses
  // the nominal base size less one point, independent of the reading.
  const nominal = number(value(get(props, 'hpsBaseText')), base.items[0].font.size * 1.5)
  const halfPoints = number(value(get(props, 'hpsRaise')), nominal - 2)
  let raise = (Math.max(0, Math.min(450, Math.floor(halfPoints / 2))) * 4) / 3
  // The Chinese reading stays sideways, with its alphabetic baseline
  // directly on the raised edge. Other cells center on that edge.
  const { sideways } = reading
  if (sideways) {
    const face = reading.items[0].font
    raise += ascent(face) - cellHeight(face) / 2
  }
  const mode = value(get(props, 'rubyAlign'))
  const width = Math.max(base.width, reading.width)
  const left = align(base, width, mode, measure)
  align(reading, width, mode, measure)
  const font = { ...base.items[0].font, shift: 0 }
  let top = 0
  for (const { font: face } of reading.items) {
    const above = vertical ? verticalPitch(face) / 2 : ascent(face)
    top = Math.max(top, raise + above + face.shift)
  }
  const column = vertical ? { baseCount: base.items.length, above: top, sideways } : undefined
  if (!vertical) {
    let bottom = 0
    for (const part of base.items) {
      const above = ascent(part.font) + part.font.shift
      top = Math.max(top, above)
      bottom = Math.max(bottom, cellHeight(part.font) - above)
    }
    font.ascent = top / font.size
    font.leading = (top + bottom) / font.size
  }
  for (const row of [base, reading]) {
    for (const item of row.items) {
      item.y =
        selectionBaseline(font.size) -
        selectionBaseline(item.font.size) -
        item.font.shift -
        (row === reading ? raise : 0)
      // Center the two layers on their own columns, independently
      // of each font's offset from its alphabetic baseline.
      if (vertical)
        item.y +=
          ascent(item.font) - cellHeight(item.font) / 2 - ascent(font) + cellHeight(font) / 2
      measure.finishText(item, () => '')
    }
  }
  return {
    kind: 'text',
    text: base.items.map((item) => item.text).join(''),
    font,
    x: 0,
    y: 0,
    width,
    height: font.size,
    fitted: true,
    ruby: { column, left, width: base.width, parts: [...base.items, ...reading.items] },
  }
}
