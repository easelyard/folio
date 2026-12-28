import { get, type NodeRef } from '../container/package.js'
import { legacyWordLayout } from './legacy/breaks.js'
import { east, snapWordLength } from './typography.js'
import { descendant, indentSize } from './runs.js'
import {
  enabled,
  number,
  property,
  setting,
  twips,
  value,
  type Font,
  type WordStyles,
} from './styles.js'

const ideograph = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u

function paragraphIndents(
  styles: WordStyles,
  p: Element,
  props: NodeRef[],
  runs: NodeRef[],
  base: Font,
  legacyIndents?: NodeRef[],
) {
  let layers = props.map((p) => get(p, 'ind'))
  // MS-OI29500 §2.1.44: resolve character and physical values separately.
  // Zero cancels inherited character units, leaving the twip value in force.
  function resolve(primary: string, alternate: string) {
    let physical: number | undefined
    let chars: number | undefined
    for (const layer of layers) {
      if (!layer) continue
      for (const key of [primary, alternate]) {
        // firstLine and hanging describe one signed offset (§17.3.1.12).
        const sign = key === 'hanging' ? -1 : 1
        const count = value(layer, key + 'Chars')
        if (chars === undefined && count !== undefined) chars = sign * number(count)
        const amount = value(layer, key)
        if (physical === undefined && amount !== undefined) physical = sign * twips(amount)
      }
      if (chars || (chars === 0 && physical !== undefined)) break
    }
    return { chars: chars ?? 0, physical: physical ?? 0 }
  }
  const end = resolve('end', 'right')
  const right = end.chars ? (end.chars * styles.normalSize) / 100 : end.physical
  if (legacyIndents) layers = legacyIndents.map((p) => get(p, 'ind'))
  const start = resolve('start', 'left')
  const offset = resolve('hanging', 'firstLine')
  // Both paragraph edges use the default paragraph style. First-line and
  // hanging offsets use the horizontal scale of the first run's
  // nominal em. A leading page break carries its own formatting.
  let first = offset.physical
  if (offset.chars) {
    const size = indentSize(p, styles, runs) ?? base.size
    first = (offset.chars * size) / 100
  }
  // A physical left already includes the hanging distance. A character
  // hanging indent establishes its own origin even without startChars.
  const left =
    start.chars || offset.chars < 0
      ? (start.chars * styles.normalSize) / 100 + Math.max(0, -first)
      : start.physical
  return { left, right, first }
}

export function paragraphStyle(
  styles: WordStyles,
  p: Element,
  width: number,
  grid: number,
  table: NodeRef[],
  vertical: boolean | 'sideways' = false,
  sectionPitch = grid,
) {
  const {
    props,
    runs,
    marker,
    markerSlot,
    markerLevel,
    legacyIndents,
    suffix,
    justification,
    compactBefore,
    compactAfter,
  } = styles.paragraph(p, table)
  const mark = get(p, 'pPr', 'rPr')
  const base = styles.font(styles.legacy && p.childElementCount > 1 ? runs : [mark, ...runs], false)
  const align = setting(props, 'jc')
  const defaultOn = (key: string) => !property(props, key) || enabled(property(props, key))
  const bidi = enabled(property(props, 'bidi'))
  // Modern Word can keep closing punctuation off a new line even
  // when the document default leaves the ideographs uncompressed.
  const { westernLayout } = styles
  const kinsoku =
    (!westernLayout || (styles.compatibilityMode >= 15 && styles.useFELayout)) &&
    defaultOn('kinsoku')
  const letters = defaultOn('autoSpaceDE'),
    digits = defaultOn('autoSpaceDN')
  const autoSpace = (ch: string) => (letters && /[a-z]/i.test(ch)) || (digits && /[0-9]/.test(ch))
  const scriptBoundary = (prior: string, next: string) =>
    styles.scriptSpacing &&
    ((ideograph.test(prior) && autoSpace(next)) || (ideograph.test(next) && autoSpace(prior)))
  const { left, right, first } = paragraphIndents(styles, p, props, runs, base, legacyIndents)
  const spacing = setting(props, 'spacing', 'line')
  const rule = setting(props, 'spacing', 'lineRule') ?? 'auto'
  const gridEnabled = grid && defaultOn('snapToGrid')
  // A zero minimum takes the natural pitch, even inside a gridded
  // table. A positive minimum still rounds the cell to whole bands.
  const zeroMinimum = !styles.legacy && rule === 'atLeast' && number(spacing, -1) === 0
  const compression = styles.compressPunctuation && !(gridEnabled && styles.noGridCompression)
  const punctuationSpacing = compression && !westernLayout
  const justified = align === 'both' || align === 'distribute'
  const compress = punctuationSpacing && justified
  // Word 97–2010 can tighten Japanese text even on ragged lines.
  // Word 2013+ justifies automatic DE/DN spaces independently of
  // whether punctuation compression is enabled.
  // With useFELayout and no explicit compatibility mode, compressed
  // punctuation follows the classic rules even on ragged lines.
  const classicJapanese =
    styles.legacy ||
    (!westernLayout && styles.compatibilityMode >= 11 && styles.compatibilityMode < 15) ||
    (!styles.compatibilityMode && styles.useFELayout && punctuationSpacing)
  const adjustJapanese = classicJapanese
    ? punctuationSpacing
    : !westernLayout && justified && (punctuationSpacing || styles.compatibilityMode >= 15)
  // A table cell keeps punctuation inside its text area even when the
  // paragraph requests hanging punctuation (w:overflowPunct).
  const allowHang = !(gridEnabled && styles.noGridHanging) && !p.closest('*|tc')
  // MS-DOC §2.6.2 defaults sprmPFOverflowPunct to one hanging mark
  // even when character spacing compression is disabled.
  const punct = property(props, 'overflowPunct')
  const overflow = allowHang && (punct ? enabled(punct) : styles.legacy)
  const legacyWords =
    styles.legacy && !grid && !marker && !bidi && legacyWordLayout(p, props, runs, styles)
  const footnote = !styles.legacy && p.parentElement?.localName === 'footnote'
  const body = !p.parentElement || p.parentElement.localName === 'body'
  const simple = !styles.legacy && !marker && !bidi
  const wordWrap = defaultOn('wordWrap')
  const automatic = simple && wordWrap
  const bodyText = simple && body && styles.compatibilityMode >= 12
  const wordContainer = body || p.parentElement?.localName === 'tc'
  // Fallback ideographs in a Latin-only font slot follow the Western
  // wrapping setting even in classic or numbered paragraphs.
  const latinWords = !styles.legacy && !bidi && wordContainer ? wordWrap : undefined
  const wordParagraph = simple && wordContainer
  const wrapWords =
    automatic && styles.compatibilityMode >= 15 && (body || (footnote && align === 'both'))
  const compressSpaces =
    automatic &&
    body &&
    styles.compatibilityMode >= 11 &&
    styles.compatibilityMode < 15 &&
    compression &&
    (!align || align === 'left' || align === 'start' || align === 'both')
  const overflowOff = !!punct && !enabled(punct)
  const canHang = allowHang && !overflowOff
  const hangClosing = compress && canHang
  // Before Word 2013 a Japanese mark can hang on a ragged line even
  // without compression. Newer Word requires justification.
  const classicHanging =
    classicJapanese || (!styles.compatibilityMode && styles.useFELayout && !westernLayout)
  const hangJapanese = !styles.legacy && !compress && (classicHanging || adjustJapanese) && canHang

  const end = width - right
  // A lone binary picture still has a character run. Use its font for
  // the automatic line cell, leaving paragraph indents and tabs alone.
  const single =
    styles.legacy && rule === 'auto' && !gridEnabled && !marker && p.childElementCount === 2
      ? get(p, 'r')
      : undefined
  const pictureFont =
    single?.childElementCount === 2 && get(single, 'drawing', 'inline')
      ? get(single, 'rPr')
      : undefined
  const wordSpacing: 'classic' | 'modern' = classicJapanese ? 'classic' : 'modern'
  const classicSpaces = !styles.legacy && (classicJapanese || !styles.compatibilityMode)
  const metrics = {
    vertical: !!vertical,
    // Exact-spacing columns share the ruby baseline even on the
    // wrapped lines of this paragraph containing only plain text.
    exactRuby: vertical === true && rule === 'exact' && !!descendant(p, 'ruby'),
    sideways: vertical === 'sideways' && !styles.legacy,
    base: pictureFont ? styles.font(styles.run(pictureFont, runs), false) : base,
    footnote,
    westernLayout,
    latinWords,
    legacy: styles.legacy,
    balanceWidths: styles.balanceWidths && !bidi,
    rule,
    grid: gridEnabled && !zeroMinimum ? grid : 0,
    spacing,
    end,
    align,
    hangClosing,
    compress: adjustJapanese,
    classicWords:
      simple &&
      body &&
      !vertical &&
      !styles.balanceWidths &&
      !westernLayout &&
      classicSpaces &&
      !punctuationSpacing &&
      (justified || hangJapanese),
    // In modern justified text, word spaces and automatic script gaps
    // can change independently of punctuation compression.
    mixedWords:
      wrapWords &&
      body &&
      adjustJapanese &&
      !vertical &&
      !punctuationSpacing &&
      (align === 'both' ||
        (align === 'distribute' && !p.getElementsByTagNameNS('*', 'tab').length)),
    // A table cell has its own wrapping rules, but a Western word
    // still occupies one interval on a modern Japanese line.
    wordSpacing: wordParagraph && !vertical ? wordSpacing : undefined,
  }
  // The level overrides the paragraph mark property by property.
  // Keep the marker's character style separate from the body runs.
  const inherited = marker && mark ? styles.run(mark, runs) : runs
  const label = marker
    ? {
        text: marker,
        suffix,
        justification,
        numberingIndent: styles.numberingIndent,
        font: styles.legacy
          ? styles.font([get(markerLevel, 'rPr'), ...inherited], east.test(marker))
          : styles.markerFont(markerLevel, inherited, marker),
      }
    : undefined
  if (label && markerSlot) label.font = styles.symbolFont(label.font, markerSlot)
  const space = (key: 'before' | 'after') => {
    const auto = setting(props, 'spacing', key + 'Autospacing')
    if (auto && ['1', 'true', 'on'].includes(auto) && !(body && styles.additiveSpacing)) {
      const neighbor = key === 'before' ? p.previousElementSibling : p.nextElementSibling
      if (!neighbor || (marker && get(neighbor, 'pPr', 'numPr'))) return 0
      // Word uses a fixed 14 pt HTML paragraph gap regardless of font size.
      // The cell properties preceding the first paragraph add no gap.
      if (!styles.legacy && (body || p.parentElement?.localName === 'tc'))
        return neighbor.localName === 'tcPr' ? 0 : (14 * 4) / 3
      return base.size
    }
    // Line-relative spacing uses the section pitch even when a table
    // or paragraph opts out of grid snapping. Without a grid Word uses
    // 12 pt. Zero restores the physical distance in twips.
    const units = setting(props, 'spacing', key + 'Lines')
    if (units && styles.legacy) return number(units) * base.size * 0.012
    const count = number(units)
    if (!count) return snapWordLength(twips(setting(props, 'spacing', key)), styles.legacy)
    const pitch = sectionPitch > 0 ? Math.round(sectionPitch * 15) : 240
    return snapWordLength(Math.trunc((count * pitch) / 100) / 15)
  }
  return {
    props,
    runs,
    label,
    left,
    right,
    first,
    metrics,
    scriptBoundary,
    legacyWords,
    defaultTabTwips: styles.defaultTabTwips,
    hangingTab: styles.hangingTab,
    classicTabs: !styles.legacy && styles.compatibilityMode >= 11 && styles.compatibilityMode < 15,
    bidi,
    gridFit: gridEnabled && rule === 'auto' && number(spacing, 240) === 240,
    wrapping: {
      compress,
      classicWestern: westernLayout && styles.compatibilityMode < 15,
      punctuationSpacing,
      noPunctuationKerning: styles.noPunctuationKerning || westernLayout,
      compressKana: !styles.legacy && styles.compressKana,
      classicJapanese,
      classicSpaces,
      legacy: styles.legacy,
      kinsoku,
      overflow,
      overflowOff: allowHang && overflowOff,
      hangJapanese,
      hangWestern: bodyText && (wordWrap || classicJapanese) && canHang,
      latinWords,
      wholeWords: wordParagraph && wordWrap && styles.compatibilityMode >= 12,
      // A slash stays inside the word. Only Word 2013 and later
      // also break after the Unicode hyphen (U+2010).
      wordEnd: styles.compatibilityMode >= 15 ? /[-‐–—]$/u : /[-–—]$/u,
      betweenLetters:
        wordParagraph &&
        (styles.compatibilityMode >= 12 || (classicJapanese && styles.useFELayout)) &&
        !wordWrap,
      wrapWords,
      bidiWords: !styles.legacy && !marker && body && wordWrap && styles.compatibilityMode >= 15,
      compressSpaces,
      strictBreaks: styles.strictBreaks,
      balanceWidths: styles.balanceWidths,
    },
    pagination: {
      before: compactBefore ? 0 : space('before'),
      after: compactAfter ? 0 : space('after'),
      together: enabled(property(props, 'keepLines')),
      keepNext: enabled(property(props, 'keepNext')),
      widow: defaultOn('widowControl'),
      breakBefore: enabled(property(props, 'pageBreakBefore')),
    },
  }
}
