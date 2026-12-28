import { bearingSide, dashRun, hangable, hangingMark, middleDot, trailingMark } from './japanese.js'
import { latinToken, westernWord } from './wordBreaks.js'
import type { Item } from './model.js'
import type { paragraphStyle } from './paragraphStyle.js'
import type { Font } from './styles.js'
import { east } from './typography.js'

// Classic Korean can hang a Western closing mark. Japanese letter
// wrapping keeps the same set off the beginning of the next line.
export const westernClosing = /^[.,!?;:)\]}%’”]$/u
const closing = /^[，。！？、：；）】》”’…」』〉〕々・゛゜ゝゞヽヾ］｝,.!?:;)]$/u
export const quotedDash = /^[”’]—+$/u
const closingBracket = /^[）」』】〕〉》］｝]$/u
const opening = /^[（【《“‘「『〈〔［｛(]$/u
const strictClosing = /^[ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶー]$/u
// MS-DOC §2.7.16. Chinese permits the Japanese iteration marks and
// middle dot at line start. An English LID uses Western break rules.
export function closingMark(text: string, font: Font) {
  const lid = font.legacyLid
  if (font.markScript && font.chinese) {
    if (text === '·' || text === '．') return true
    if (text === '・') return false
  }
  if (!closing.test(text)) return false
  if (!lid) return true
  const primary = lid & 0x3ff
  if (primary === 0x09 && east.test(text)) return false
  return primary !== 0x04 || !/^[々・゛゜ゝゞヽヾ]$/u.test(text)
}

// Western hanging punctuation follows the run's East Asian
// language even when all of the visible text uses the Latin slot.
export function westernHangingMark(text: string, font: Font) {
  if (font.japaneseLanguage) return /[.,]$/.test(text)
  if (!font.chineseLanguage && !font.koreanLanguage) return false
  return /[.,!?;:)\]]$/.test(text) || (font.chineseLanguage !== 'Hant' && text.endsWith('%'))
}

const ordinaryEnd = { closing: false, canHang: false, canOverflow: false, deferShrink: false }

// The same rules govern a trial fit and a later forced break.
// Resolve paragraph settings once, without carrying any line state.
export function lineBreakRules({ wrapping: rules, metrics }: ReturnType<typeof paragraphStyle>) {
  const { classicJapanese, legacy, kinsoku, strictBreaks, betweenLetters } = rules
  const { punctuationSpacing, hangJapanese } = rules
  const { hangClosing } = metrics
  const classicXml = classicJapanese && !legacy
  const classicUncompressed = !punctuationSpacing && rules.classicSpaces
  const compressJapanese = metrics.compress && punctuationSpacing
  const allowHang = hangJapanese || hangClosing
  const latinOverflow = classicJapanese ? hangJapanese && !punctuationSpacing : allowHang
  const overflow = !rules.compress && rules.overflow

  // A ragged Chinese line can still hang a final Western mark.
  const hangLatin = (font: Font) =>
    hangClosing || (hangJapanese && compressJapanese && font.chineseLanguage)

  // With overflow disabled a centered stop can help fit the paragraph
  // end. On a continuing line it has only the interior bearings to use.
  const fixedStops =
    classicXml &&
    compressJapanese &&
    rules.overflowOff &&
    !metrics.vertical &&
    (!metrics.align || metrics.align === 'left' || metrics.align === 'both')
  const fixedStop = (text: string, font: Font) =>
    fixedStops &&
    ((font.japanese && middleDot.test(text)) ||
      (font.chinese && hangable.test(text) && bearingSide(text, font) === 'center'))

  // Resolve the mark's contribution to a trial line. Its bearings
  // remain available for spacing after the break has been chosen.
  function lineEnd(text: string, font: Font, next: string, shrink: number) {
    if (text.length !== 1) return ordinaryEnd
    const asian = !!(font.japanese || font.chinese)
    const closing = asian && hangingMark(text, font, !next && !punctuationSpacing)
    const stop = hangable.test(text)
    const dot = classicJapanese && !closing && middleDot.test(text)
    if (!closing && !stop && !dot) return ordinaryEnd
    // A paragraph-final centered stop in classic Chinese must fit
    // using only the interior bearings. A non-closing middle dot
    // can tighten only once another character follows it on the line.
    const finalChinese = classicXml && compressJapanese && font.chinese && !next
    const centered = finalChinese && allowHang && stop && bearingSide(text, font) === 'center'
    const deferShrink = fixedStop(text, font) ? !!next : centered || dot
    const keepInside = finalChinese && (!shrink || centered)
    // Binary Word only hangs commas and periods.
    const canHang = allowHang && closing && !keepInside && (!legacy || stop)
    const canOverflow =
      (font.latinOnly ? !next && latinOverflow : overflow) &&
      (!legacy || font.legacyLid === 0x0411) &&
      (!legacy && asian ? hangJapanese && canHang : stop)
    return { closing, canHang, canOverflow, deferShrink }
  }

  const noBreak = (
    before: string,
    after: string,
    japaneseClosing: boolean,
    font: Font,
    byLetter = false,
  ) =>
    kinsoku &&
    (opening.test(before) ||
      (classicUncompressed && quotedDash.test(after)) ||
      (classicXml && after === '}') ||
      (byLetter ? westernClosing.test(after) : closingMark(after, font)) ||
      japaneseClosing ||
      (strictBreaks && strictClosing.test(after)))

  // A Western word can span runs and include slashes or an en dash.
  // Classic Word keeps apostrophes and internal symbols with the word.
  function westernToken(text: string, font: Font) {
    return (
      !font.japanese &&
      (/^(?:[a-z0-9.:/‑]+[–,;!?-]?|[–,;!?-])$/i.test(text) ||
        (classicXml &&
          (latinToken.test(text) ||
            text === '}' ||
            (!font.chinese && dashRun.test(text)) ||
            (text.length > 1 && westernWord.test(text)))))
    )
  }
  // Superscript digits suppress the script gap but still form a single
  // number. A straight apostrophe can start a quote in an earlier run.
  function continuesWord(text: string, prior: string, previous: string) {
    return (
      /^[a-z0-9.:/]$/i.test(legacy ? prior : previous) ||
      (classicXml && prior === "'" && /^[a-z0-9]/i.test(text))
    )
  }
  // In Simplified Chinese a full-width tilde follows its preceding
  // character. Traditional Chinese applies this rule to vertical leaders.
  function attachedMark(text: string, font: Font) {
    return (
      (classicJapanese && font.markScript === 'Hans' && text === '～') ||
      (font.markScript === 'Hant' && /^(?:[︰‥︱︳﹕…﹏]|—+)$/u.test(text))
    )
  }
  function afterBracket(prior: string, font: Font) {
    return classicXml && font.chineseLanguage && closingBracket.test(prior)
  }
  // A Western word can use Chinese punctuation's spare space after
  // the first glyph fits. Check the start of the whole group, even
  // if the word spans several runs.
  function beforeWesternWord(items: readonly Item[], index: number, text: string) {
    const before = items[index - 1]
    if (before?.kind !== 'text' || !before.font.chinese) return
    const wordBoundary =
      /[\p{Script=Han}～]$/u.test(before.text) ||
      (before.font.markScript === 'Hant' && !betweenLetters && trailingMark.test(before.text))
    if (!wordBoundary) return
    const initial = items[index]
    const first = !initial ? text : initial.kind === 'text' ? initial.text : ''
    return /^[a-z0-9─━—]/i.test(first) ? before : undefined
  }
  function firstIdeograph(text: string, font: Font, prior: string, previous?: Item) {
    return (
      (/^[a-z0-9]$/i.test(prior) ||
        (classicXml &&
          font.chinese &&
          previous?.kind === 'text' &&
          !previous.font.chinese &&
          /^[”’]$/u.test(prior))) &&
      (/^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]$/u.test(text) ||
        (font.markScript === 'Hant' && text === '～'))
    )
  }
  // Only the first dash of a sequence must fit in full.
  function startsDashRun(text: string, font: Font, prior: string, next: string) {
    return (
      classicXml && font.chinese && dashRun.test(text) && dashRun.test(next) && !dashRun.test(prior)
    )
  }
  return {
    classicXml,
    compressJapanese,
    hangLatin,
    lineEnd,
    fixedStop,
    startsDashRun,
    classicUncompressed,
    noBreak,
    westernToken,
    continuesWord,
    attachedMark,
    afterBracket,
    beforeWesternWord,
    firstIdeograph,
  }
}

// A single Western glyph can overrun by half of the preceding ideograph.
export function singleGlyph(text: string, next: string) {
  return text.length === 1 && !/^[a-z0-9~─—–-]$/i.test(next) && !westernClosing.test(next)
}

// A proportional Western dash only yields half its own advance for the next ideograph.
export function westernDashLimit(text: string, font: Font, prev: Item | undefined) {
  return font.chinese &&
    /^[\p{Script=Han}]$/u.test(text) &&
    prev?.kind === 'text' &&
    !prev.font.chinese &&
    dashRun.test(prev.text)
    ? prev.width / prev.text.length / 2
    : Infinity
}
