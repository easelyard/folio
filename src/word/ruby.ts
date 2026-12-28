import { documentCells } from '../fonts/fallback.js'
import { children, get, type NodeRef } from '../container/package.js'
import { ascent, cellHeight, selectionBaseline, type TextItem } from './characters.js'
import { fontParts, pinyinVowels } from './fontSlots.js'
import { inline, type Inline } from './runs.js'
import { enabled, number, property, value, type WordStyles } from './styles.js'
import { fixedClusters, type WordMeasure } from './typography.js'

type Ruby = Extract<Inline, { kind: 'ruby' }>
type Layer = { items: TextItem[]; width: number }

// Resolve the two stories independently. w:hps, when present, overrides
// the individual phonetic runs without changing the base characters.
function layer(
  parent: NodeRef,
  run: Ruby,
  styles: WordStyles,
  measure: WordMeasure,
  size?: Element,
) {
  const items: TextItem[] = []
  let width = 0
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
      for (const part of slot ? fontParts(text, slot) : [{ text, font: latin }]) {
        const font = measure.latinFont(part.text, part.font)
        const family = font.identity.family
        // A substitute can lack metrics for a marked vowel. Preserve the
        // whole syllable's Latin widths and paint each original grapheme.
        const pinyin =
          reading &&
          pinyinVowels.test(part.text) &&
          (family === 'SimSun' || family === 'MS Mincho' || family === 'Microsoft YaHei') &&
          measure.cellProfile(font)?.substitute &&
          styles.fonts &&
          !documentCells(styles.fonts).declaredCss(font.identity.name)
        for (const segment of pinyin ? fixedClusters(part.text) : [part.text]) {
          const tone = pinyin && segment.length === 1 && pinyinVowels.test(segment)
          const advance = tone
            ? measure.pinyinAdvance(segment, font)
            : measure.measure(segment, font)
          const item: TextItem = {
            kind: 'text',
            text: segment,
            font,
            x: width,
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
  return { items, width }
}

function align(layer: Layer, width: number, mode: string | undefined, measure: WordMeasure) {
  const extra = width - layer.width
  let left = mode === 'left' ? 0 : mode === 'right' ? extra : extra / 2
  if (extra > 0 && (mode === 'distributeLetter' || mode === 'distributeSpace')) {
    const parts: TextItem[] = []
    let x = 0
    for (const item of layer.items) {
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
): TextItem | undefined {
  const props = get(run.node, 'rubyPr')
  const base = layer(get(run.node, 'rubyBase'), run, styles, measure)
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
  const reading = layer(get(run.node, 'rt'), run, styles, measure, override)
  // Word truncates the rise to whole points. Without a rise it uses
  // the nominal base size less one point, independent of the reading.
  const nominal = number(value(get(props, 'hpsBaseText')), base.items[0].font.size * 1.5)
  const halfPoints = number(value(get(props, 'hpsRaise')), nominal - 2)
  const raise = (Math.max(0, Math.min(450, Math.floor(halfPoints / 2))) * 4) / 3
  const mode = value(get(props, 'rubyAlign'))
  const width = Math.max(base.width, reading.width)
  const left = align(base, width, mode, measure)
  align(reading, width, mode, measure)
  const main = base.items[0].font
  let top = 0,
    bottom = 0
  for (const part of reading.items) top = Math.max(top, raise + ascent(part.font) + part.font.shift)
  for (const part of base.items) {
    const above = ascent(part.font)
    top = Math.max(top, above + part.font.shift)
    bottom = Math.max(bottom, cellHeight(part.font) - above - part.font.shift)
  }
  const font = { ...main, shift: 0, ascent: top / main.size, leading: (top + bottom) / main.size }
  for (const row of [base, reading]) {
    for (const item of row.items) {
      item.y =
        selectionBaseline(font.size) -
        selectionBaseline(item.font.size) -
        item.font.shift -
        (row === reading ? raise : 0)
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
    ruby: { left, width: base.width, parts: [...base.items, ...reading.items] },
  }
}
