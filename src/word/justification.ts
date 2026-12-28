import type { TextItem } from './characters.js'
import { gbCell } from './fontSlots.js'
import { adjustJapaneseLine, hangable, hangingMark, leadingMark } from './japanese.js'
import { placeAtBaseline, type LineBox, type LineMetrics } from './lineMetrics.js'
import type { Item } from './model.js'
import type { Font } from './styles.js'
import { east, type WordMeasure } from './typography.js'
import { afterSpaces, plainText, startsWithNote, westernWord } from './wordBreaks.js'

const joinedAscii = (left: string, right: string) =>
  /[a-z0-9]$/i.test(left) && /^[a-z0-9]/i.test(right)

// An ASCII decimal point can be part of either fragment or a run
// of its own. Keep other punctuation and script boundaries separate.
function joinedWestern(items: Item[], i: number, left: string, right: string) {
  if (joinedAscii(left, right)) return true
  const extendsNumber = (item: Item | undefined, digit: RegExp) =>
    item && plainText(item) && item.font.japaneseLatin && digit.test(item.text)
  return (
    (/\d$/.test(left) &&
      (/^\.\d/.test(right) || (right === '.' && extendsNumber(items[i + 2], /^\d/)))) ||
    (/^\d/.test(right) &&
      (/\d\.$/.test(left) || (left === '.' && extendsNumber(items[i - 1], /\d$/))))
  )
}

// A fallback Han cell shares its Western word even on a line
// with an explicit Asian face. The font slot determines the boundary.
function wordFragment(item: TextItem, latinWords?: boolean) {
  return (
    westernWord.test(item.text) ||
    (latinWords && item.font.latinOnly && /^\p{Script=Han}$/u.test(item.text))
  )
}

// A Western prefix can continue into the Latin-only slot. A genuine
// Asian cell instead switches the line to Asian justification.
function fallbackField(items: Item[], first: number) {
  let found = false
  for (let i = first; i < items.length; i++) {
    const item = items[i]
    if (item.kind !== 'text') return false
    if (item.font.latinOnly) found ||= east.test(item.text)
    else if (!westernWord.test(item.text)) return false
  }
  return found
}

function distributable(item: Item): item is TextItem {
  return (
    plainText(item) &&
    !item.field &&
    !item.font.noteMark &&
    (item.text === ' ' || westernWord.test(item.text))
  )
}

// Locate the adjustable field after tabs and indentation, excluding trailing spaces.
function lineField(
  items: Item[],
  x: number,
  last: boolean,
  metrics: LineMetrics,
  box: LineBox,
  alignedTab: boolean,
  marker?: Font,
) {
  const { end, align } = metrics
  const { hasPicture } = box
  let start = box.start
  let used = x,
    visible = items.length
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]
    if (item.kind !== 'text' || item.fitted || !/^\s+$/.test(item.text)) break
    // A trailing tab still advances the paragraph's alignment point.
    if (!metrics.legacy && item.text === '\t') break
    // A balanced nonbreaking space, like one beside a picture,
    // remains in the measure of the aligned line.
    if ((hasPicture || (!metrics.legacy && metrics.balanceWidths)) && item.text === '\u00a0') break
    used -= item.width
    visible--
  }
  const terminalWord = items[visible - 1]
  if (terminalWord?.kind === 'text' && terminalWord.overhang) used -= terminalWord.overhang
  // Use the same hanging set as the line fitter. In binary Word
  // a bracket gives up its own bearing before other marks tighten.
  const mark =
    terminalWord?.kind === 'text' && terminalWord.font.japanese ? terminalWord : undefined
  const hang = metrics.hangClosing && (!metrics.legacy || !mark || hangable.test(mark.text))
  // A closing mark can free half a cell on an overfull final line.
  // Distribute that room as on a wrapped line.
  const compressedEnd =
    hang && used > end + 0.01 && !!mark?.shrink && hangingMark(mark.text, mark.font)
  // Ignore the list label and indentation in a Latin-only field.
  // Wrapped fallback ideographs justify at interior word spaces.
  // With wordWrap off, letters also share the extra room.
  const first = marker ? 1 : 0
  const fallback =
    !start &&
    !last &&
    align === 'both' &&
    !metrics.vertical &&
    metrics.latinWords !== undefined &&
    fallbackField(items, first)
  if (fallback) start = afterSpaces(items, first)
  // Stretching a field after it was aligned would move its tab anchor.
  const justify =
    !alignedTab &&
    (align === 'distribute' ||
      ((!last || compressedEnd) &&
        align === 'both' &&
        (fallback ||
          !items.every(
            (item) => item.kind === 'text' && item.font.latinOnly && item.text !== ' ',
          )))) &&
    !items.some((item) => item.kind === 'text' && item.fitted)
  // Leading balanced spaces are indentation. A space following a
  // reference, like an interword space, stays in the justified field.
  if (justify && metrics.balanceWidths && align === 'both' && !start) start = afterSpaces(items)
  // Classic justification treats a full-width space as an ordinary
  // ideographic cell. Hinted alphabetic cells and quotes also share
  // each interval. Initial Western spaces are indentation.
  const classic =
    metrics.classicWords &&
    justify &&
    used < end &&
    !start &&
    items.some(
      (item, i) =>
        i < visible &&
        plainText(item) &&
        (item.font.chinese || item.font.japanese) &&
        (/\p{Script=Han}/u.test(item.text) || gbCell(item.text, item.font)),
    )
  if (classic) start = afterSpaces(items)
  const japanese =
    classic ||
    (metrics.compress &&
      visible > start &&
      items.some(
        (item, i) =>
          i >= start &&
          i < visible &&
          item.kind === 'text' &&
          (item.font.japanese || item.font.chinese),
      ))
  return { start, visible, used, hang, fallback, justify, classic, japanese }
}

// Latin interword spacing and non-Japanese punctuation.
function tightenSpaces(
  items: Item[],
  start: number,
  visible: number,
  used: number,
  metrics: LineMetrics,
) {
  const { end } = metrics
  const tail = items[visible - 1]
  const terminal = tail.kind === 'text' ? (tail.shrink ?? 0) : 0
  let capacity = 0
  for (let i = start; i < visible - 1; i++) {
    const item = items[i]
    if (item.kind === 'text') capacity += item.shrink ?? 0
  }
  const excess = used - end - terminal
  const hang = metrics.hangClosing && visible > 1 && excess > capacity + 0.01 ? terminal : 0
  const fraction = capacity ? Math.min(1, Math.max(0, excess - hang) / capacity) : 0
  let shift = 0
  for (let i = start; i < items.length; i++) {
    const item = items[i]
    item.x -= shift
    if (item.kind !== 'text' || !item.shrink) continue
    const removed = item.shrink * (item === tail ? 1 : fraction)
    item.width -= removed
    shift += removed
  }
  return Math.max(0, end - used + shift)
}

export function positionLine(
  items: Item[],
  x: number,
  last: boolean,
  metrics: LineMetrics,
  box: LineBox,
  alignedTab: boolean,
  distribute: boolean,
  marker?: Font,
  measurement?: WordMeasure,
) {
  const { end, align } = metrics
  const field = lineField(items, x, last, metrics, box, alignedTab, marker)
  const { used, hang, fallback, justify, classic, japanese } = field
  let { start, visible } = field
  const letters = fallback && !metrics.latinWords
  const gap = (text: string) => (fallback ? text === ' ' || text === '\u00a0' : /^\s+$/.test(text))
  let extra = Math.max(0, end - used)
  // Balanced distribution expands spaces before letters. Allow this
  // even on a Western line, after the breaker has chosen whole words.
  const mode =
    distribute &&
    justify &&
    metrics.compress &&
    metrics.balanceWidths &&
    !start &&
    extra > 0.001 &&
    metrics.wordSpacing
  const western =
    mode &&
    !japanese &&
    visible > 0 &&
    items.every((item) => distributable(item) && !item.font.spacing)
  // Without width balancing, modern distribution uses word
  // boundaries even on the last line. Keep initial spaces as indentation.
  const spaced =
    distribute &&
    metrics.mixedWords &&
    justify &&
    !start &&
    visible > 0 &&
    items.every(
      (item) =>
        plainText(item) &&
        !item.field &&
        !item.font.noteMark &&
        (item.font.chinese || item.font.japanese || distributable(item)),
    )
  const balanced = spaced && metrics.balanceWidths
  const words = spaced && !balanced
  const mixed = japanese && metrics.mixedWords && (!distribute || spaced)
  if (spaced) start = afterSpaces(items)
  if (classic || (mode && (western || japanese))) {
    for (let i = start; i < visible; i++) {
      const item = items[i]
      if (item.kind === 'text' && item.text === ' ' && distributable(item) && !item.font.spacing) {
        // Classic proportional spaces expand to the face's average
        // advance. Fixed Asian and balanced spaces use half a cell.
        const average =
          classic && !item.font.eastAsianCell
            ? (measurement?.scriptAverage(item.font, true) ?? 0)
            : 0.5
        item.spaceStretch ??=
          mode === 'modern' && item.width < item.font.size / 2
            ? item.width / 2
            : Math.max(0, item.font.size * average - item.width)
      }
    }
  }
  // A Western prefix can tighten once the line includes Asian text.
  const balancedPrefix =
    japanese &&
    metrics.balanceWidths &&
    metrics.wordSpacing === 'modern' &&
    (align === 'both' || align === 'distribute')
  if ((mixed || balancedPrefix) && used > end) {
    for (let i = start; i < visible; i++) {
      const item = items[i]
      if (item.kind === 'text' && item.text === ' ' && item.spaceStretch)
        item.shrink ??= item.spaceStretch / 2
    }
  }
  if ((japanese || western) && (used > end || (extra && justify))) {
    extra = adjustJapaneseLine(items, start, visible, used - end, hang, justify)
  } else if (
    used > end &&
    visible > start &&
    (align === 'both' ||
      align === 'distribute' ||
      items.some((item) => item.kind === 'text' && item.text === ' ' && item.shrink))
  ) {
    extra = tightenSpaces(items, start, visible, used, metrics)
  }
  let offset = align === 'center' ? extra / 2 : align === 'right' || align === 'end' ? extra : 0
  let gaps = 0,
    preferred = 0
  // Interword spaces stretch first. Relative to an ordinary 1/64-em
  // gap, their preferred extra room is half a space less that allowance.
  // Any remaining surplus is shared with the space after the note mark.
  const noteStart =
    metrics.footnote && !start && align === 'both' && startsWithNote(items)
      ? afterSpaces(items, 1)
      : 0
  const stretch = (i: number, item: TextItem) => {
    // With wordWrap off, expand the word spaces to the face's
    // average advance before sharing the rest between letters.
    if (letters && gap(item.text))
      return Math.max(
        0,
        item.font.size * (measurement?.scriptAverage(item.font, true) ?? 0) - item.width,
      )
    if (balanced || mixed) {
      const next = items[i + 1]
      // A balanced letter boundary has the same initial allowance
      // as adjacent Asian cells, except at an already expanded gap.
      if (balanced)
        return !item.spaceStretch && plainText(next) && !next.autoGap ? next.font.size / 64 : 0
      return (item.font.japanese || item.font.chinese) &&
        plainText(next) &&
        (next.font.japanese || next.font.chinese) &&
        !next.autoGap
        ? next.font.size / 64
        : 0
    }
    return noteStart > 1 && i > noteStart && item.text === ' ' && !item.font.spacing
      ? Math.max(0, item.width / 2 - item.font.size / 64)
      : 0
  }
  let hanSpaces = false
  if (justify && !japanese && !western) {
    let asian = false,
      han = false,
      spaces = 0
    for (let i = start; i < visible; i++) {
      const item = items[i]
      if (item.kind !== 'text') continue
      if (gap(item.text)) {
        if (!letters) gaps++
        if (i && item.text === ' ' && plainText(item) && plainText(items[i - 1])) spaces++
        preferred += stretch(i, item)
      } else if (metrics.westernLayout && (item.font.chinese || item.font.japanese)) asian = true
      else if (
        !han &&
        (metrics.legacy
          ? item.font.chinese && item.font.markScript
          : item.font.chinese || item.font.japanese) &&
        /\p{Script=Han}/u.test(item.text)
      )
        han = true
    }
    // On an uncompressed line with Han text an interior word space shares
    // one interval with its preceding word. Keep indentation, trailing
    // spaces, notes and list labels on their own spacing rules.
    hanSpaces =
      han &&
      spaces > 0 &&
      spaces === gaps &&
      !start &&
      !marker &&
      !noteStart &&
      !metrics.vertical &&
      visible === items.length
    // Western justification stretches spaces. Unspaced ideographs
    // keep their natural advances unless distribution was requested.
    if ((asian || (fallback && !letters)) && !gaps && align === 'both') extra = 0
  }
  // Split Latin fragments into clusters only for interletter spacing.
  if (justify && (distribute || letters) && !words && measurement && !gaps && extra > 0.001) {
    let single = (western || spaced) && visible - start === 1
    const expanded: Item[] = []
    for (let i = 0; i < items.length; i++) {
      const item = items[i]
      if (
        i >= start &&
        i < visible &&
        (i || !marker) &&
        distributable(item) &&
        item.text.length > 1
      ) {
        const index = expanded.length
        const count = measurement.splitWord(item, expanded)
        // Only the first cluster inherits a preceding DE/DN gap.
        const first = expanded[index]
        if (balanced && item.autoGap && first?.kind === 'text') first.autoGap = item.autoGap
        single &&= count === 1
      } else expanded.push(item)
    }
    // A lone grapheme or ligature has no interval to stretch.
    if (single) offset = extra / 2
    visible += expanded.length - items.length
    items = expanded
  }
  // Formatting does not add justification opportunities inside
  // Western words, or after a Chinese opening quote.
  const latinWords = !distribute && metrics.latinWords
  let joined: Set<number> | undefined
  if (letters) {
    // A zero-width break creates no additional interval.
    for (let i = start; i + 1 < visible; i++) {
      const item = items[i]
      if (item.kind === 'text' && item.text === '\u200b') (joined ??= new Set()).add(i)
    }
  }
  if (justify && extra && (spaced || ((japanese || hanSpaces) && align === 'both'))) {
    if (hanSpaces) gaps = 0
    for (let i = start; i + 1 < visible; i++) {
      const word = items[i + 1]
      const prior = items[i]
      if (!plainText(prior) || !plainText(word)) continue
      if (classic) {
        // The first separator shares one interval with its Western
        // word. Subsequent spaces participate independently.
        if (
          wordFragment(prior, latinWords) &&
          !gbCell(prior.text, prior.font) &&
          (word.text === ' ' || (wordFragment(word, latinWords) && !gbCell(word.text, word.font)))
        )
          (joined ??= new Set()).add(i)
        continue
      }
      if (mixed || spaced) {
        // Automatic script gaps and spaces are already expanded.
        // Give adjacent Asian cells their 1/64-em allowance before
        // sharing any remaining surplus across all open intervals.
        if (
          !balanced &&
          !word.autoGap &&
          prior.text !== ' ' &&
          (word.text === ' ' || wordFragment(prior, latinWords) || wordFragment(word, latinWords))
        )
          (joined ??= new Set()).add(i)
        else preferred += stretch(i, prior)
        continue
      }
      if (
        hanSpaces
          ? word.text === ' ' || joinedAscii(prior.text, word.text)
          : (prior.font.chineseLanguage &&
              word.font.chineseLanguage &&
              /^[“‘]$/u.test(prior.text) &&
              /^[a-z0-9]/i.test(word.text)) ||
            (metrics.wordSpacing === 'modern' &&
              prior.font.japaneseLatin &&
              word.font.japaneseLatin &&
              // Punctuation inside a Western word and its first
              // following space share the same interval across runs.
              ((metrics.balanceWidths && /[!-~]$/.test(prior.text) && /^[ -~]/.test(word.text)) ||
                joinedWestern(items, i, prior.text, word.text)))
      )
        (joined ??= new Set()).add(i)
    }
  }
  const intervals = visible - start - 1 - (joined?.size ?? 0)
  // A word can span runs. Center it only after joining all its parts.
  if (words && !gaps && !intervals) offset = extra / 2
  const fraction = preferred ? Math.min(1, extra / preferred) : 0
  const share = Math.max(0, extra - preferred) / Math.max(1, gaps || intervals)
  for (let i = 0; i < items.length; i++) {
    const item = items[i]
    item.x += offset
    // Classic Japanese placement shortens the preceding advance. Do this
    // only after pair kerning and justification have shared the bearings,
    // keeping both marks selectable even under full compression.
    const prior = items[i - 1],
      next = items[i + 1]
    if (
      item.kind === 'text' &&
      item.inkOffset &&
      !item.font.openTypePairs &&
      leadingMark.test(item.text) &&
      i > start &&
      prior?.kind === 'text' &&
      prior.font.japanese &&
      prior.text !== '\t' &&
      !prior.fitted &&
      (leadingMark.test(prior.text) || (next?.kind === 'text' && leadingMark.test(next.text))) &&
      prior.width > -item.inkOffset
    ) {
      prior.naturalWidth ??= prior.width
      prior.width += item.inkOffset
      item.x += item.inkOffset
      item.width -= item.inkOffset
      item.inkOffset = undefined
    }
    placeAtBaseline(item, box, metrics)
    if (justify && i >= start && ((!japanese && !distribute) || i + 1 < visible)) {
      if (gaps === 0 && intervals > 0 && !joined?.has(i))
        offset +=
          share +
          ((mixed || balanced || letters) && fraction && plainText(item)
            ? fraction * stretch(i, item)
            : 0)
      else if (gaps && item.kind === 'text' && gap(item.text))
        offset += share + fraction * stretch(i, item)
    }
  }
  return { items, visible, japanese }
}
