import { get, type NodeRef } from '../container/package.js'
import { legacyWordLayout } from './legacy/breaks.js'
import { east } from './typography.js'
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
  props: NodeRef[],
  em: number,
  numbered: boolean,
  legacyIndents?: NodeRef[],
) {
  let layers = props.map((p) => get(p, 'ind'))
  // MS-OI29500 §2.1.44: resolve character and physical values separately.
  // Zero cancels inherited character units, leaving the twip value in force.
  function resolve(primary: string, alternate: string, characterOffset = 0) {
    let physical: number | undefined
    let reset = false
    for (const layer of layers) {
      if (!layer) continue
      for (const key of [primary, alternate]) {
        // firstLine and hanging describe one signed offset (§17.3.1.12).
        const sign = key === 'hanging' ? -1 : 1
        const chars = value(layer, key + 'Chars')
        if (!reset && chars !== undefined) {
          if (number(chars)) return (sign * number(chars) * em) / 100 + characterOffset
          reset = true
        }
        const amount = value(layer, key)
        if (physical === undefined && amount !== undefined) physical = sign * twips(amount)
      }
      if (reset && physical !== undefined) break
    }
    return physical ?? 0
  }
  const right = resolve('end', 'right')
  if (legacyIndents) layers = legacyIndents.map((p) => get(p, 'ind'))
  const direct = layers[0]
  // Some Word exports cache the first visual start in character units
  // and the continuation start in twips. Use the cached coordinates only
  // when both offsets corroborate that distinct origin at stored precision.
  if (!numbered && direct && value(direct, 'hanging') !== undefined) {
    const key = value(direct, 'startChars') !== undefined ? 'start' : 'left'
    const chars = number(value(direct, key + 'Chars'))
    const hangingChars = value(direct, 'hangingChars')
    const start = number(value(direct, key), NaN)
    const hanging = number(value(direct, 'hanging'), NaN)
    const units = (tw: number) => Math.round((tw * 100) / (15 * em))
    if (
      chars &&
      hanging > 0 &&
      units(start - hanging) === chars &&
      units(start) !== chars &&
      (hangingChars === undefined
        ? !layers.some(
            (p) =>
              value(p, 'hangingChars') !== undefined || value(p, 'firstLineChars') !== undefined,
          )
        : number(hangingChars) > 0 && units(hanging) === number(hangingChars))
    )
      return { left: start / 15, right, first: -hanging / 15 }
  }
  // A list's character indent locates the marker. A physical indent
  // already locates the continuation, including after a character reset.
  const first = resolve('hanging', 'firstLine')
  const left = resolve('start', 'left', numbered ? Math.max(0, -first) : 0)
  return { left, right, first }
}

export function paragraphStyle(
  styles: WordStyles,
  p: Element,
  width: number,
  grid: number,
  table: NodeRef[],
) {
  const {
    props,
    runs,
    marker,
    markerStyle,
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
  const kinsoku = defaultOn('kinsoku')
  const letters = defaultOn('autoSpaceDE'),
    digits = defaultOn('autoSpaceDN')
  const autoSpace = (ch: string) => (letters && /[a-z]/i.test(ch)) || (digits && /[0-9]/.test(ch))
  const scriptGap = (prior: string, next: string, from: Font, to: Font) => {
    if (ideograph.test(prior) && autoSpace(next)) return from.size / 4
    if (ideograph.test(next) && autoSpace(prior)) return to.size / 4
    return 0
  }
  const { left, right, first } = paragraphIndents(
    props,
    base.size,
    !!marker && !styles.legacy,
    legacyIndents,
  )
  const spacing = setting(props, 'spacing', 'line')
  const rule = setting(props, 'spacing', 'lineRule') ?? 'auto'
  const gridEnabled = grid && defaultOn('snapToGrid')
  const punctuationSpacing =
    styles.compressPunctuation && !(gridEnabled && styles.noGridCompression)
  const compress = punctuationSpacing && (align === 'both' || align === 'distribute')
  // A table cell keeps punctuation inside its text area even when the
  // paragraph requests hanging punctuation (w:overflowPunct).
  const allowHang = !(gridEnabled && styles.noGridHanging) && !p.closest('*|tc')
  const overflow = allowHang && enabled(property(props, 'overflowPunct'))
  const legacyWords =
    styles.legacy && !grid && !marker && !bidi && legacyWordLayout(p, props, runs, styles)
  const footnote = !styles.legacy && p.parentElement?.localName === 'footnote'
  const body = !p.parentElement || p.parentElement.localName === 'body'
  const automatic = !styles.legacy && defaultOn('wordWrap') && !marker && !bidi
  const wrapWords =
    automatic && styles.compatibilityMode >= 15 && (body || (footnote && align === 'both'))
  const compressSpaces =
    automatic &&
    body &&
    styles.compatibilityMode === 14 &&
    punctuationSpacing &&
    (!align || align === 'left' || align === 'start' || align === 'both')
  const hangClosing = compress && allowHang && defaultOn('overflowPunct')

  const end = width - right
  const metrics = {
    base,
    footnote,
    balanceWidths: styles.balanceWidths && !bidi,
    rule,
    grid: gridEnabled ? grid : 0,
    spacing,
    end,
    align,
    hangClosing,
    compress,
  }
  // List-level CHPX overrides the mark one property at a time
  // (MS-DOC §2.4.6.3). Keep the body run cascade separate.
  const inherited = marker && styles.legacy && mark ? styles.run(mark, runs) : runs
  const label = marker
    ? {
        text: marker,
        suffix,
        justification,
        numberingIndent: styles.numberingIndent,
        font: styles.font([markerStyle, ...inherited], east.test(marker)),
      }
    : undefined
  const space = (key: 'before' | 'after') => {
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
    props,
    runs,
    label,
    left,
    right,
    first,
    metrics,
    scriptGap,
    legacyWords,
    defaultTabTwips: styles.defaultTabTwips,
    bidi,
    gridFit: gridEnabled && rule === 'auto' && number(spacing, 240) === 240,
    wrapping: {
      compress,
      punctuationSpacing,
      legacy: styles.legacy,
      kinsoku,
      overflow,
      wrapWords,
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
