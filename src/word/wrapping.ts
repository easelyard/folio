import { joinRuns } from './bidi.js'
import { gbCell } from './fontSlots.js'
import { kanaKerning } from '../fonts/japaneseKerning.js'
import { classicSymbolWidth } from '../fonts/wordAsianWidths.js'
import { cellHeight, sideInset, sameBorder, printerSpacing, type TextItem } from './characters.js'
import {
  hangable,
  japaneseHang,
  splitDashRun,
  leadingMark,
  kanaMark,
  middleDot,
  pairReduction,
  japaneseCell,
  openingAllowance,
  bearingSide,
  hangingMark,
  fitsGroup,
  interwordSpace,
  trailingMark,
  trimMark,
  balanceCenteredStop,
} from './japanese.js'
import { finishLine } from './lines.js'
import {
  bidiWord,
  fitInterwordSpaces,
  latinToken,
  interwordToken,
  greekWord,
  westernWord,
  plainText,
  afterSpaces,
  wholeWordStart,
  wordStart,
} from './wordBreaks.js'
import {
  westernClosing,
  quotedDash,
  closingMark,
  westernHangingMark,
  lineBreakRules,
  singleGlyph,
  westernDashLimit,
} from './lineBreaks.js'
import type { DrawingBands } from './drawingWrap.js'
import type { Item, Line, Note, Paragraph, PageField } from './model.js'
import type { paragraphStyle } from './paragraphStyle.js'
import type { Font } from './styles.js'
import { positionTab, splitRightTab, tabStops } from './tabs.js'
import {
  balancedAdvance,
  east,
  fixedClusters,
  wordUnits,
  type FittedRun,
  type WordMeasure,
} from './typography.js'
import { fitSubstitutes } from './slotProjection.js'

function kanaBefore(item: Item | undefined) {
  return !item || (item.kind === 'text' && /[ぁ-ゖゝゞァ-ヺー]$/u.test(item.text))
}

export function lineBuilder(
  style: ReturnType<typeof paragraphStyle>,
  measurement: WordMeasure,
  nextWidth?: (line: Line) => number,
  bands?: DrawingBands,
  cellMode = 0,
) {
  const { first, label, metrics, scriptBoundary } = style
  let left = style.left
  const { align, hangClosing, compress: adjustJapanese, mixedWords } = metrics
  let end = metrics.end
  function push(line: Line) {
    lines.push(line)
    // Exclusions live on the anchor page only.
    if (line.pageBreak && bands) {
      bands = undefined
      band = undefined
      left = style.left
      cursor.x = left
      end = metrics.end = margin
    }
    if (nextWidth) end = metrics.end = nextWidth(line) - style.right
  }
  const { compress, overflow, wrapWords, kinsoku, balanceWidths, legacy } = style.wrapping
  const { classicJapanese, punctuationSpacing, hangJapanese } = style.wrapping
  // In classic uncompressed text automatic DE/DN spaces cannot
  // shrink. A justified line can still double their width.
  const rules = lineBreakRules(style)
  const { classicUncompressed, noBreak, classicXml, compressJapanese, hangLatin } = rules
  // Apply the Western closing set at the start of the word, then
  // the Japanese rules between any preceding punctuation marks.
  const joinsJapaneseWord = (item: TextItem, next: string) =>
    noBreak(item.text, next, false, item.font, !east.test(next))
  const distributeWords =
    compressJapanese && !classicJapanese && balanceWidths && align === 'distribute'
  const balancedPrefix = !classicJapanese && balanceWidths && (align === 'both' || distributeWords)
  const expandGaps = classicUncompressed && align === 'both'
  const classicGap = (font: Font) => !!(font.chinese && font.markScript)
  const adjustsGap = (font: Font) =>
    adjustJapanese
      ? font.japanese ||
        (classicJapanese && font.markScript) ||
        ((balanceWidths || mixedWords) && font.chinese)
      : (expandGaps && classicGap(font)) ||
        (metrics.classicWords &&
          (align === 'both' || align === 'distribute') &&
          (font.chinese || font.japanese))
  // In a classic East Asian face, Western words still use the
  // half-cell space even before the first ideograph on the line.
  const cellWords = (font: Font) =>
    punctuationSpacing && style.wrapping.classicSpaces && font.eastAsianCell
  // A balanced Western space can shrink to one quarter em.
  // Otherwise use half of the actual face's average advance.
  const spaceAverage = balanceWidths ? () => 0.5 : measurement.averageWidth
  const nextTab = tabStops(style)
  const lines: Line[] = []
  const cursor = { items: [] as Item[], x: left + (label ? 0 : first), top: 0, provisional: 0 }

  const rtl = style.bidi && !metrics.vertical
  const margin = end
  let band: ReturnType<DrawingBands>
  let span = 0
  let fragment: ReturnType<typeof finishLine> | undefined

  function range(indent = 0) {
    const next = band?.spans[span]
    left = next?.left ?? style.left
    end = metrics.end = next?.right ?? margin
    cursor.x = left + indent
  }
  function startBand(minimum = 0) {
    const indent = lines.length || label ? 0 : first
    // A hanging first line can start before the paragraph margin.
    // Include that space when looking for obstructions in a cell.
    const hang = cellMode ? Math.min(0, indent) : 0
    const start = style.left + hang
    const width = margin + style.right
    band = bands?.(
      lines.length,
      cursor.top,
      rtl ? style.right : start,
      rtl ? width - start : margin,
      minimum ? minimum + indent - hang : 0,
      cellMode ? { rtl, start } : undefined,
    )
    // Drawing exclusions are physical. Visit the rightmost span first
    // and keep the line fitter in logical coordinates throughout.
    if (rtl && band) {
      band.spans.reverse()
      for (const span of band.spans) {
        const left = width - span.right
        span.right = width - span.left
        span.left = left
      }
    }
    span = 0
    // A full-width drawing can exhaust the remaining page before
    // the next text line. Keep the anchor on the current page.
    if (band && !band.spans.length) push({ items: [], height: 0, pageBreak: true })
    range(band ? indent - hang : indent)
    // Earlier versions repeat the full first-line indent after a
    // blocked edge. Word 2013 and later start flush with the edge.
    if (band && hang && cellMode < 15 && left > start + 0.001) cursor.x += start
  }
  function commit(line: Line) {
    if (band?.clearance) {
      for (const item of line.items) item.y += band.clearance
      line.height += band.clearance
    }
    push(line)
    cursor.top += line.height
    fragment = undefined
  }
  // Move an intact word to the following range or below the drawing.
  function fitRange(width: number) {
    if (!band || cursor.items.length || cursor.x + width <= end + 0.001) return
    if (fragment) {
      while (++span < band.spans.length) {
        range()
        if (cursor.x + width <= end + 0.001) return
      }
      commit(fragment)
    }
    startBand(width)
  }
  if (bands) startBand()
  let savedAt = -1
  let numberStart = -1
  let breakHint = false
  let letterStretch = 0,
    prefixShrink = 0,
    capacity = 0,
    middleSpace = 0,
    scripts = 0,
    stretch = 0
  let japanese = false
  let trailing: { x: number; stretch: number } | undefined
  let group:
    | {
        index: number
        room: number
        stretch: number
        tracking?: boolean
        wordBoundary?: boolean
        afterDash?: boolean
        trimClosing?: boolean
      }
    | undefined

  function resetSpacing() {
    scripts = stretch = middleSpace = capacity = prefixShrink = letterStretch = 0
    japanese = false
    trailing = undefined
    group = undefined
    numberStart = -1
  }
  function reserve(item: Item, previous?: Item) {
    if (item.kind !== 'text') return
    if (item.text === '\t') return resetSpacing()
    if ((punctuationSpacing || adjustJapanese) && (item.font.japanese || item.font.chinese))
      japanese = true
    // A break after spaces leaves them on the line, but their advances
    // and stretch disappear from the measure of the shorter alternative.
    if (
      (item.text === ' ' || item.text === '\u3000') &&
      ((compressJapanese && japanese) ||
        cellWords(item.font) ||
        (mixedWords && item.spaceStretch !== undefined)) &&
      !item.fitted &&
      !item.field &&
      !item.font.vertical &&
      !item.font.border
    ) {
      if (
        !trailing ||
        previous?.kind !== 'text' ||
        (previous.text !== ' ' && previous.text !== '\u3000')
      )
        trailing = { x: item.x, stretch }
    } else trailing = undefined
    // Preserve the leading bearing at the start of a line or tab field.
    // A centered mark still has its trailing quarter-em available.
    if (item.shrink && (!previous || (previous.kind === 'text' && previous.text === '\t'))) {
      if (bearingSide(item.text, item.font) === 'left') item.shrink = 0
      else if (middleDot.test(item.text)) item.shrink = Math.min(item.shrink, item.width / 4)
    }
    // Carrying a group can place its opening character at the line start.
    // A closing mark added next must stay with the carried text.
    if (!previous && japanese) group = { index: 0, room: end - item.x, stretch: 0 }
    if (
      adjustJapanese &&
      previous?.kind === 'text' &&
      previous.text !== '\t' &&
      (item.font.japanese ||
        previous.font.japanese ||
        (mixedWords && (item.font.chinese || previous.font.chinese)) ||
        item.font.markScript ||
        previous.font.markScript ||
        item.autoGap)
    ) {
      // Computed in CSS pixels. One ordinary gap contributes 1/64 em
      // of stretch, and automatic DE/DN gaps can double or halve.
      scripts += item.autoGap ?? 0
      // A word space owns the following gap. A shaped space also
      // replaces the preceding gap, while a balanced cell keeps it.
      if (previous.spaceStretch === undefined && !(item.text === ' ' && item.shrink))
        stretch +=
          item.autoGap ||
          (item.font.japanese && !legacy
            ? Math.max(0, (item.font.size + item.font.spacing) * item.font.widthScale)
            : item.font.size) / 64
    }
    // Distribution can open ordinary letter gaps on the shorter line.
    if (distributeWords && item.text !== ' ' && !item.font.japanese && !item.font.chinese) {
      // Combining marks and surrogate pairs share the base's interval.
      let count = item.text.length
      if (count > 1 && /[^\x20-\x7e]/.test(item.text))
        for (const cluster of fixedClusters(item.text)) count -= cluster.length - 1
      letterStretch += (item.font.size / 64) * count
    }
    // Account for a Western prefix only when testing an Asian cell.
    // Pure Western lines use the ordinary interword fit calculation.
    if (japanese || mixedWords || cellWords(item.font)) stretch += item.spaceStretch ?? 0
    if ((mixedWords || (compressJapanese && balancedPrefix)) && !japanese && item.spaceStretch) {
      if (item.shrink === 0) stretch += item.spaceStretch
      else prefixShrink += item.spaceStretch / 2
    }
    if (!item.shrink) return
    if (!compressJapanese && (item.text !== ' ' || (!cellWords(item.font) && !mixedWords))) return
    if (middleDot.test(item.text)) middleSpace += item.shrink
    else capacity += item.shrink
  }
  // A typed tab travels with its first word. Positional tabs and
  // generated list suffixes have their own placement rules.
  let typedTab: { item: Item; pageRef: boolean } | undefined
  // Right and centre tab stops align the following field, not the cursor.
  // Delay the move until the whole field has been measured.
  let tabField:
    | {
        index: number
        start: number
        target: number
        align: string
        decimal?: number
        numeric?: boolean
        unclipped?: boolean
      }
    | undefined
  function alignTab() {
    if (!tabField) return
    const { index, start, target, align } = tabField
    const tab = cursor.items[index]
    // Keep trailing spaces selectable, outside the aligned part of
    // the field. A nonbreaking space still contributes its advance.
    let visible = cursor.x
    if (typedTab?.item === tab) {
      for (let i = cursor.items.length - 1; i > index; i--) {
        const item = cursor.items[i]
        if (item.kind !== 'text' || (item.text !== ' ' && item.text !== '\u3000') || item.fitted)
          break
        visible = item.x
      }
    }
    const anchor =
      tabField.decimal ?? (align === 'center' ? start + (visible - start) / 2 : visible)
    // Spaces after a trailing tab begin at the stop itself.
    const empty = typedTab?.item === tab && visible === start
    const offset = empty
      ? Math.max(0, target - start)
      : Math.max(0, tabField.unclipped ? target - anchor : Math.min(target - anchor, end - visible))
    if (tab.kind === 'text' && tab.text === '\t') {
      tab.width = offset
      if (tab.leader && (align === 'right' || align === 'end')) tab.leaderField = visible - start
    }
    for (let i = index + 1; i < cursor.items.length; i++) cursor.items[i].x += offset
    cursor.x += offset
    tabField = undefined
  }

  let markerFont: Font | undefined
  const finish = (
    last = false,
    breakFont?: Font,
    closing?: Paragraph['markSpacing'],
    continues = false,
  ) => {
    const anchored = !!tabField
    alignTab()
    typedTab = undefined
    end = metrics.end

    const tail = cursor.items.at(-1)
    // A carried group may separate a previously measured pair.
    if (
      tail?.kind === 'text' &&
      tail.naturalWidth !== undefined &&
      tail.width !== tail.naturalWidth &&
      !tail.inkOffset
    ) {
      if (trailingMark.test(tail.text))
        tail.shrink = punctuationSpacing ? tail.naturalWidth - tail.width : undefined
      tail.width = tail.naturalWidth
      tail.naturalWidth = undefined
      cursor.x = tail.x + tail.width
    }
    // A balanced space after a Western word takes the Latin average
    // once it trails a wrapped line. Keep the space separate from
    // the preceding ink, outside the measure used for alignment.
    if (
      !last &&
      balanceWidths &&
      !anchored &&
      tail?.kind === 'text' &&
      tail.text === ' ' &&
      !tail.fitted &&
      !tail.field
    ) {
      const prior = cursor.items.at(-2)
      const { font } = tail
      if (
        prior?.kind === 'text' &&
        /[\x21-\x7e]$/.test(prior.text) &&
        !font.spacing &&
        font.widthScale === 1 &&
        !font.vertical &&
        !font.border &&
        !font.shift &&
        !font.identity.alias &&
        !font.identity.embedded &&
        cursor.items.some(
          (item) =>
            item.kind === 'text' &&
            (item.font.regional || item.font.latinOnly) &&
            east.test(item.text),
        )
      ) {
        const average = font.eastAsianCell ? 0.5 : measurement.scriptAverage(font, true)
        if (average) {
          tail.naturalWidth = tail.width
          tail.width = font.size * average
          cursor.x = tail.x + tail.width
        }
      }
    }
    // A hanging Japanese mark in binary Word starts at the margin,
    // even on a left-aligned line. Distribute the remaining space.
    let layout = metrics
    if (
      legacy &&
      !compress &&
      overflow &&
      cursor.x > end + 0.01 &&
      tail?.kind === 'text' &&
      tail.font.legacyLid === 0x0411 &&
      tail.x <= end + 0.01 &&
      hangable.test(tail.text)
    ) {
      tail.overhang = tail.width
      layout = { ...metrics, align: 'distribute' }
    }
    // A classic closing quote retains its reduced advance if the
    // paired opening quote is carried to the following line.
    if (
      classicUncompressed &&
      group?.trimClosing &&
      group.index === cursor.items.length &&
      tail?.kind === 'text' &&
      tail.naturalWidth &&
      /^[”’]$/u.test(tail.text)
    ) {
      if (tail.width === tail.naturalWidth) {
        cursor.x -= tail.width / 2
        trimMark(tail, tail.width / 2)
      }
      if (cursor.x <= end + 0.01) tail.overhang = undefined
    }
    // A hanging mark starts at the margin, even on the last line.
    if (
      hangJapanese &&
      cursor.items.length > 1 &&
      tail?.kind === 'text' &&
      (tail.font.japanese || tail.font.chinese) &&
      hangingMark(tail.text, tail.font, last && !punctuationSpacing) &&
      cursor.x - end > capacity + middleSpace + scripts / 2 + 0.01
    ) {
      // Without a Japanese spacing pass, reserve the hanging cell
      // here so that line alignment distributes only the interior.
      if (!adjustJapanese) tail.overhang = tail.width
      layout = { ...metrics, hangClosing: true, align: 'distribute' }
    } else if (hangJapanese && !punctuationSpacing && japanese)
      layout = { ...metrics, hangClosing: true }
    // Resolve a centered stop's trailing and leading bearings before
    // distributing the rest of the compression across the line.
    if (
      compressJapanese &&
      !metrics.vertical &&
      !scripts &&
      cursor.x > end + 0.01 &&
      tail?.kind === 'text' &&
      tail.shrink &&
      (classicJapanese
        ? (tail.font.japanese && middleDot.test(tail.text) && align === 'both') ||
          rules.fixedStop(tail.text, tail.font)
        : tail.font.chinese &&
          tail.font.markScript === 'Hant' &&
          bearingSide(tail.text, tail.font) === 'center')
    )
      cursor.x -= balanceCenteredStop(
        cursor.items,
        tail,
        cursor.x - end,
        capacity + middleSpace,
        classicJapanese ? undefined : hangClosing,
      )
    // Classic Chinese text can fill even a ragged line by shortening a
    // closing mark. A centered stop has only a quarter em on the right.
    if (
      classicXml &&
      (hangClosing || (hangJapanese && !layout.hangClosing)) &&
      compressJapanese &&
      !metrics.vertical &&
      cursor.x > end + 0.01 &&
      tail?.kind === 'text' &&
      tail.font.chinese &&
      tail.shrink &&
      hangingMark(tail.text, tail.font) &&
      (!align ||
        align === 'left' ||
        (align === 'both' &&
          !last &&
          !scripts &&
          !middleSpace &&
          bearingSide(tail.text, tail.font) === 'center')) &&
      cursor.items.length > 1 &&
      !cursor.items.some((item) => item.kind === 'text' && (item.fitted || item.text === '\t'))
    ) {
      const excess = cursor.x - end
      const total = capacity + middleSpace + scripts / 2
      const right = bearingSide(tail.text, tail.font) === 'center' ? tail.shrink / 2 : tail.shrink
      if (group?.trimClosing && group.index === cursor.items.length) {
        // A closing mark paired with a carried opening still loses its
        // trailing bearing. The shorter line stays ragged.
        cursor.x -= tail.shrink
        trimMark(tail, tail.shrink)
      } else if (excess > right + 0.01 && excess <= total - right + 0.01) {
        tail.shrink = 0
        if (hangClosing) layout = { ...layout, hangClosing: false }
      } else if (
        excess > right + 0.01 &&
        right < tail.shrink &&
        !scripts &&
        !middleSpace &&
        excess <= total + 0.01
      ) {
        // When the stop also needs its left bearing, share the excess
        // across all marks and use the right bearing first.
        const cut = Math.min(tail.shrink, (excess * tail.shrink) / total)
        trimMark(tail, cut, true)
        tail.inkOffset = right - cut
        cursor.x -= cut
      } else if (excess <= tail.shrink + 0.01) {
        const anchored = excess <= right + 0.01
        const trim = anchored ? right : tail.shrink
        trimMark(tail, trim, anchored)
        const extra = Math.max(0, trim - excess)
        const spread = printerSpacing(extra, cursor.items.length - 1)
        for (let i = 1; i < cursor.items.length; i++) cursor.items[i].x += spread(i)
        cursor.x -= trim - extra
      }
    }
    // Justified Chinese distributes even a final compressed line.
    // Modern Latin-only text can hang a final full cell without
    // enabling East Asian compression inside the word.
    if (
      last &&
      cursor.x > end + 0.01 &&
      tail?.kind === 'text' &&
      align === 'both' &&
      (hangClosing || hangJapanese)
    ) {
      if (tail.font.latinOnly && !classicJapanese && hangable.test(tail.text)) {
        tail.overhang = tail.width
        layout = { ...metrics, align: 'distribute' }
      } else if (
        tail.font.chinese &&
        // Modern Word also distributes the line before a full
        // hanging mark with no compressible bearing.
        (tail.shrink || (!classicJapanese && compress)) &&
        hangingMark(tail.text, tail.font)
      )
        layout = { ...metrics, align: 'distribute' }
    }
    // Even a ragged or final classic line distributes the spaces
    // before a hanging Western mark. Exclude the trailing word space.
    if (style.wrapping.classicSpaces && tail?.kind === 'text') {
      const mark = tail.text === ' ' ? cursor.items.at(-2) : tail
      if (japanese && mark?.kind === 'text' && hangLatin(mark.font) && /^[.,]$/.test(mark.text))
        layout = { ...layout, hangClosing: true }
      if (mark?.kind === 'text' && mark.overhang) {
        if (mark !== tail) tail.shrink = undefined
        layout = { ...layout, align: 'distribute' }
      }
    }
    if (cursor.provisional < 0 && cursor.x > end)
      cursor.x -= fitSubstitutes(cursor.items, cursor.x - end)
    cursor.provisional = 0
    // Preserve the separate Chinese punctuation rules. A script gap
    // in a classic Han line alone does not enable compression.
    if (
      expandGaps &&
      cursor.items.some((item, i) => {
        if (item.kind !== 'text' || !item.autoGap) return false
        const prior = cursor.items[i - 1]
        return classicGap(item.font) || (prior?.kind === 'text' && classicGap(prior.font))
      })
    )
      layout = { ...layout, compress: true }
    const line = finishLine(
      cursor.items,
      cursor.x,
      last,
      breakHint,
      closing ? { ...layout, ...closing } : layout,
      markerFont,
      anchored,
      breakFont,
      measurement,
      align === 'distribute' && !style.bidi && !metrics.vertical,
      rtl ? (band ? margin : end) + style.right : undefined,
    )
    markerFont = undefined
    // Finish alignment in each range separately, then merge their
    // contents onto one physical baseline before paginating.
    if (fragment) {
      const offset = line.baseline - fragment.baseline
      if (offset) {
        for (const item of offset > 0 ? fragment.items : line.items) item.y += Math.abs(offset)
        fragment.baseline = Math.max(fragment.baseline, line.baseline)
      }
      fragment.height = Math.max(
        fragment.height + Math.max(0, offset),
        line.height - Math.min(0, offset),
      )
      for (const item of line.items) fragment.items.push(item)
    }
    if (!last && band && ++span < band.spans.length) {
      fragment ??= line
      range()
    } else {
      commit(fragment ?? line)
      if (bands && (!last || continues)) startBand()
      else cursor.x = left
    }
    breakHint = false
    savedAt = -1
    resetSpacing()
    cursor.items = []
  }

  // A nonterminal right field has to reach its full margin. When
  // indented, carry the stop and then wrap its overhanging suffix.
  function wrapRight(index: number, room: number) {
    tabField = undefined
    if (index) carryFrom(index)
    const anchor = cursor.items[0]
    anchor.width = 0
    const boundary = splitRightTab(cursor.items, room, measurement)
    tabField = { index: 0, start: anchor.x, target: end, align: 'right' }
    carryFrom(boundary)
  }

  function tab(font: Font, numbering = false, pageRef = false, position?: Element): void {
    if (position && tabField?.align === 'right' && tabField.target > end)
      wrapRight(tabField.index, cursor.x - tabField.start - (tabField.target - end))
    else alignTab()
    const { next, alignment, leader, explicit } = position
      ? positionTab(position, left, metrics.end + style.right)
      : nextTab(cursor.x, left, numbering, pageRef)
    // Resolve the target against the original margin before starting a new line.
    if (position && cursor.items.length && cursor.x > Math.max(left, next) + 0.01) finish()
    const target = position ? Math.max(cursor.x, next) : next
    if (!numbering) {
      const typed = !legacy && !position
      // An explicit stop in the right indent opens the rest of the text
      // area to this field. Keep the paragraph edge for final alignment.
      const margin = metrics.end + style.right
      if (typed && !band && explicit && target >= metrics.end - 0.01 && target <= margin + 0.01)
        end = margin
      if (target > end + 0.5 && cursor.items.length && !alignment && (!typed || !explicit)) {
        finish()
        if (typed) return tab(font, false, pageRef)
        return
      }
      // Shrinking punctuation before a tab cannot free space after it.
      resetSpacing()
      const item: Item = {
        kind: 'text',
        text: '\t',
        leader,
        font,
        x: cursor.x,
        y: 0,
        width: target - cursor.x,
        height: font.size,
      }
      cursor.items.push(item)
      if (typed) typedTab = { item, pageRef }
    }
    if (alignment) {
      // Word 2010 keeps a typed aligned stop beyond the margin.
      const unclipped = style.classicTabs && !band && !position && !pageRef && !numbering
      tabField = {
        index: cursor.items.length - 1,
        start: cursor.x,
        target: position || unclipped ? target : Math.min(end, target),
        unclipped,
        align: alignment,
      }
    } else cursor.x = target
  }

  function hint() {
    // The generated list marker precedes the first authored run. Its
    // suffix advances the cursor without adding another item.
    const prefix = label && !lines.length ? 1 : 0
    if (cursor.items.length > prefix) savedAt = cursor.items.length
    else breakHint = true
  }

  // The opening mark at a new line no longer shares its leading
  // bearing with the previous mark. Keep the rest of the group aligned.
  function restoreOpening(item: Item) {
    if (item.kind !== 'text' || !item.inkOffset || !leadingMark.test(item.text)) return 0
    const amount = -item.inkOffset
    item.width += amount
    item.inkOffset = undefined
    return amount
  }

  function carryFrom(boundary: number) {
    // A saved boundary is a candidate only when this line actually
    // wraps. A stale marker inside a short line adds no whitespace.
    const tail = cursor.items.splice(boundary)
    const last = cursor.items.at(-1)!
    cursor.x = last.x + last.width
    const fromHint = savedAt > 0
    finish()
    breakHint = fromHint
    if (tail.length) {
      const delta = cursor.x - tail[0].x
      const restored = restoreOpening(tail[0])
      let previous: Item | undefined
      for (const item of tail) {
        item.x += delta + (previous ? restored : 0)
        if (!previous && item.kind === 'text') item.autoGap = undefined
        reserve(item, previous)
        previous = item
      }
      cursor.items = tail
      cursor.x = tail.at(-1)!.x + tail.at(-1)!.width
    }
  }

  // A fitted Japanese phrase joins the preceding Western word. A slash
  // stays inside that word, while a hyphen provides a break after it.
  function wrapFit(run: FittedRun) {
    const { items } = cursor
    const { wholeWords, betweenLetters, wordEnd } = style.wrapping
    const initial = run.fitted[0]
    if (
      (wholeWords || betweenLetters) &&
      !metrics.vertical &&
      !tabField &&
      !typedTab &&
      savedAt < 0 &&
      initial.font.japanese
    ) {
      let start = items.length
      let next = initial.text
      while (start) {
        const item = items[start - 1]
        if (!plainText(item) || item.field) break
        const word = wholeWords && westernWord.test(item.text) && !wordEnd.test(item.text)
        // Even with letter wrapping, opening brackets cannot end a line.
        if (
          !word &&
          !noBreak(item.text, next, false, initial.font, true) &&
          !(kinsoku && (item.text === '[' || item.text === '{'))
        )
          break
        next = item.text[0]
        start--
      }
      if (start < items.length && start > afterSpaces(items)) {
        carryFrom(start)
        // The suffix itself may leave too little room for the whole fit.
        if (cursor.x + run.target <= metrics.end + 0.01) return
      }
    }
    finish()
  }

  type TextOptions = {
    provisional?: number
    field?: PageField
    split?: boolean
    note?: Note
    length?: number
    next?: string
    naturalSpace?: number
    spaceFont?: Font
    japaneseRun?: boolean
    breakAnywhere?: boolean
  }
  const add = (text: string, font: Font, options: TextOptions = {}): void => {
    const { field, split = true, note, next = '', naturalSpace, japaneseRun } = options
    font = measurement.latinFont(text, font)
    let length = options.length ?? measurement.measure(text, font)
    const original = font
    const profile = measurement.cellProfile(font, text)
    if (balanceWidths && !naturalSpace && !field && !note && !profile)
      ({ font, length } = balancedAdvance(text, font, length))
    const vertical = font.vertical && !field && !note
    const itemHeight = vertical ? length : font.size
    if (vertical) length = cellHeight(font)
    const pad = font.border ? sideInset(font.border) : 0
    if (band && !cursor.items.length && text.trim()) fitRange(length + 2 * pad)
    const prev = cursor.items.at(-1)
    const joined =
      font.border &&
      prev?.kind === 'text' &&
      prev.text !== '\t' &&
      sameBorder(font.border, prev.font.border)
    const previous =
      prev?.kind === 'text' && !prev.note && !prev.fitted ? (prev.text.at(-1) ?? '') : ''
    const prior = prev?.kind === 'text' && prev.font.shift ? '' : previous
    // A fallback ideograph continues a Latin word across a run
    // boundary. Its preceding Latin letters do not add a script gap.
    const fallback = style.wrapping.latinWords && font.latinOnly && /^\p{Script=Han}/u.test(text)
    let gap =
      !fallback && previous && text && !note && prev?.kind === 'text' && prev.font !== label?.font
        ? measurement.automaticGap(style, previous, text[0], prev.font, font)
        : 0
    // Keep fields indivisible, but allow a page value to participate
    // in the same word boundaries and kerning as neighbouring runs.
    const simple = !note && !vertical && !pad
    const horizontal = simple && !font.shift
    const plainRun = simple && !font.spacing && !style.bidi
    const unspaced = plainRun && !font.shift
    if (
      unspaced &&
      font.widthScale === 1 &&
      (classicUncompressed || (classicXml && font.chinese))
    ) {
      const width = classicSymbolWidth(
        text,
        font.identity,
        punctuationSpacing,
        font.fullWidthSymbols,
      )
      if (width) length = width * font.size
    }
    // MS-OI29500 §2.1.531. Only full-width punctuation has the complete
    // bearings available. A proportional substitute already spent them.
    // Kerning between adjacent marks is independent of justification.
    const japaneseText =
      horizontal &&
      !style.bidi &&
      (font.japanese || font.chinese) &&
      (!legacy || (punctuationSpacing && unspaced))
    // A measured cell already includes any simulated bold unit.
    const cellWidth =
      font.japanese && profile?.extra
        ? measurement.fixedAdvance(font)
        : (font.size + font.spacing) * font.widthScale
    const fullMark =
      !font.latinOnly &&
      (compress || japaneseText) &&
      (!legacy || font.japanese) &&
      length > 0 &&
      !font.shift &&
      (japaneseText ? bearingSide(text, font) : trailingMark.test(text)) &&
      Math.abs(length - cellWidth) < 1 / 64
    if (
      japaneseText &&
      font.fixedJapanese &&
      !legacy &&
      !font.identity.embedded &&
      !font.identity.bold &&
      ((font.widthScale !== 1 && (fullMark || /^[\u3000０-９]$/u.test(text))) ||
        (!punctuationSpacing && font.markScript && /^[”’]$/u.test(text)))
    )
      length = measurement.fixedAdvance(font)
    // The simulated weight belongs to the Japanese cell before
    // dividing it between the ink and the compressible bearing.
    const boldAdvance =
      horizontal && length > 0 && !profile
        ? measurement.boldAdvance(text, original, !!japaneseRun)
        : 0
    const bearing = fullMark ? (length + (font.japanese ? boldAdvance : 0)) / 2 : 0
    let shrink = japaneseText ? bearing : Math.min(bearing, (font.size * font.widthScale) / 2)
    if (!punctuationSpacing) shrink = 0
    const edge = rules.lineEnd(text, font, next, shrink)
    const priorFont = prev?.kind === 'text' ? measurement.authoredFont(prev.font) : undefined
    // Both marks must meet their own w:kern threshold (§17.3.2.19).
    // A disabled pair can still tighten when justifying the line.
    const pair =
      japaneseText &&
      bearing &&
      !style.wrapping.noPunctuationKerning &&
      font.kerning !== 'none' &&
      priorFont &&
      priorFont.kerning !== 'none'
        ? pairReduction(prev, text, bearing, font)
        : 0
    length += boldAdvance * text.length
    const mandatory = Math.abs(pair)
    const western = japanese && rules.westernToken(text, font)
    const attachedMark = rules.attachedMark(text, font)
    // U+2011 (w:noBreakHyphen) joins both neighbours.
    const linked = prior === '‑' || text.startsWith('‑') || (attachedMark && kinsoku)
    // With letter wrapping, a new run does not rejoin a Western word.
    const japaneseLatin = !classicJapanese && font.japaneseLatin
    const continuation =
      western &&
      split &&
      !(style.wrapping.betweenLetters && japaneseLatin) &&
      rules.continuesWord(text, prior, previous)
    const afterBracket = rules.afterBracket(prior, font)
    const plainJapanese =
      (japaneseText || (western && (legacy ? unspaced : plainRun))) && !tabField && savedAt < 0
    // Run color and decoration do not change the metrics of a pair.
    const samePairs = font.classicPair && font.classicPair === priorFont?.classicPair
    // A balanced space keeps kerning on its left. Its new advance
    // replaces any adjustment between the space and the next letter.
    const spacePair =
      horizontal &&
      !style.bidi &&
      (prior === ' ' ||
        text === ' ' ||
        (font.capitalMetrics === 'classic' && (prior === '\u00a0' || text === '\u00a0'))) &&
      (!!font.identity.embedded?.spacePairs ||
        priorFont === font ||
        // Keep the left pair across a run boundary when Word
        // balances the space beside a Japanese cell.
        (text === ' ' &&
          naturalSpace &&
          font.japaneseLatin &&
          font.modernKerning &&
          !font.spacing &&
          !priorFont?.spacing))
    // Classic East Asian layout preserves kerning inside a Latin word
    // across run boundaries. Simulated bold can share the regular face.
    const latinPair =
      classicXml &&
      punctuationSpacing &&
      font.kerning === 'normal' &&
      unspaced &&
      split &&
      !tabField &&
      !metrics.vertical &&
      !font.caps &&
      priorFont?.identity.bold === font.identity.bold &&
      priorFont !== markerFont &&
      !priorFont?.noteMark &&
      /^[a-z]$/i.test(prior) &&
      /^[a-z]/i.test(text)
    // Align a right tab after shaping its content. The tab itself
    // interrupts kerning, but an interior run boundary need not.
    const pairPosition = !tabField || (wrapWords && tabField.align === 'right' && prior !== '\t')
    // A forced break measures each substitute glyph separately. Keep
    // the same pair adjustments that its finished line will paint.
    const kernPair = japanese
      ? spacePair || (continuation && plainJapanese && /^[.,]/.test(text))
      : (samePairs &&
          horizontal &&
          !style.bidi &&
          (split || (options.breakAnywhere && !!font.latinWidths)) &&
          pairPosition) ||
        spacePair ||
        (unspaced &&
          wrapWords &&
          split &&
          pairPosition &&
          !font.caps &&
          ((/^[a-z ]$/i.test(prior) && /^[a-z .,/-]/i.test(text)) ||
            (/^\d$/.test(prior) && /^\d/.test(text)) ||
            (/^[“‘]$/.test(prior) && /^[a-z]/i.test(text))))
    // Word 2013+ shapes kana even when line compression is disabled.
    // Kana kerning belongs to the first advance. A prolonged sound
    // mark takes the preceding script, or the following one at the start.
    const kana =
      font.japanese &&
      font.openTypePairs &&
      horizontal &&
      !style.bidi &&
      !classicJapanese &&
      !tabField &&
      kanaMark.test(prior) &&
      (prior !== 'ー' || kanaBefore(cursor.items.at(-2))) &&
      priorFont?.japanese &&
      priorFont.openTypePairs
    const canKern =
      (kernPair || latinPair || kana) &&
      prev?.kind === 'text' &&
      (!priorFont?.spacing || spacePair || samePairs || kana) &&
      priorFont?.classicPair === font.classicPair &&
      !prev.font.border &&
      !prev.font.vertical &&
      prev.font.face === font.face &&
      prev.font.widthScale === font.widthScale &&
      (kana || prev.font.kerning === font.kerning) &&
      prev.font.caps === font.caps
    // Even a zero pair may change when a field resolves to different
    // glyphs. Isolated fields can still reuse equal-width results.
    if (canKern && prior.trim() && text.trim()) {
      if (field) field.paired = true
      if (prev.field) prev.field.paired = true
    }
    const joining =
      horizontal &&
      !legacy &&
      !metrics.vertical &&
      !gap &&
      !font.spacing &&
      !field &&
      !tabField &&
      text[0] >= '\u0622' &&
      text[0] <= '\u064a' &&
      prev?.kind === 'text' &&
      prev.font !== markerFont
        ? joinRuns(prev, text, font, length, measurement)
        : undefined
    const kern =
      joining?.adjustment ??
      (canKern
        ? kana
          ? kanaKerning(prior, text, font.identity) * font.widthScale * font.size
          : measurement.pairKerning(prior, text, font)
        : 0)
    const space = compressJapanese && plainJapanese && western ? interwordSpace(cursor.items) : 0
    // After the first Japanese cell, earlier Western spaces still
    // stretch on a shorter line and tighten on the longer one.
    const afterPrefix =
      compressJapanese &&
      balancedPrefix &&
      (western || (japanese && font.japanese)) &&
      prefixShrink > 0
    // Classic Word fits unbalanced spaces between half and all of
    // the Latin average. A balanced space uses a half-em average.
    // Modern Word permits 75–150% of the shaped space.
    let spaceStretch: number | undefined
    // With a fixed Japanese face, a balanced space can expand by
    // half its width but retains at least its half-cell advance.
    const fixedSpace =
      naturalSpace && font.fixedJapanese && balancedPrefix && compressJapanese && align === 'both'
    const prefixSpace = !japanese && balancedPrefix && (japaneseRun || fixedSpace)
    if (
      text === ' ' &&
      ((compressJapanese && (japanese || prefixSpace)) || cellWords(font) || mixedWords) &&
      unspaced &&
      !tabField &&
      savedAt < 0 &&
      prior &&
      prior !== '\t' &&
      // A second leading space has no preceding word to tighten.
      (align !== 'distribute' ||
        !mixedWords ||
        prior !== ' ' ||
        (prev?.kind === 'text' && prev.spaceStretch !== undefined)) &&
      next
    ) {
      // In balanced distribution only a space inside a Western phrase
      // tightens. Two Asian neighbours leave a normal half-cell advance.
      if (
        mixedWords &&
        align === 'distribute' &&
        balanceWidths &&
        (prior === ' ' || next === ' ' || east.test(prior) || east.test(next))
      ) {
        spaceStretch =
          east.test(prior) && east.test(next)
            ? 0
            : Math.max(0, 1.5 * (naturalSpace || length) - length)
      } else if (prefixSpace || (mixedWords && !japanese && !naturalSpace))
        spaceStretch = length / 2
      else if (!naturalSpace) {
        const classic = classicJapanese || style.wrapping.classicSpaces
        const average =
          classic && !legacy && !balanceWidths && !font.eastAsianCell
            ? (measurement.scriptAverage(font, true) ?? 0.5)
            : 0.5
        shrink = classic ? Math.max(0, length - (font.size * average) / 2) : length / 4
        spaceStretch = classic ? Math.max(0, font.size * average - length) : length / 2
      } else if (
        !classicJapanese &&
        prev?.kind === 'text' &&
        !(prev.font.japanese && east.test(next))
      )
        spaceStretch = Math.max(0, 1.5 * naturalSpace - length)
    }
    // In the kana compression mode each kana can yield up to 1/16 cell.
    if (style.wrapping.compressKana && japaneseText && compressJapanese && kanaMark.test(text))
      shrink = length / 16
    // Without width balancing, U+3000 can tighten to a quarter em.
    if (text === '\u3000' && japaneseText && compressJapanese && !balanceWidths && !classicJapanese)
      shrink = Math.max(0, length - (font.size * font.widthScale) / 4)
    // Modern Word rechecks a closing mark before an opening mark.
    // Without hanging, a paired mark cannot use its trailing bearing
    // both for the pair and to make the shorter line fit.
    const breakBeforeClosingGroup =
      plainJapanese &&
      !classicJapanese &&
      (hangClosing || (compressJapanese && kinsoku && font.japanese)) &&
      pair > 0 &&
      leadingMark.test(text) &&
      japaneseHang.test(prior) &&
      !fitsGroup(
        group,
        cursor.x - end,
        capacity + middleSpace + scripts / 2 - (hangClosing ? 0 : pair),
      )
    // Save the last legal boundary. If a punctuation group later crosses
    // the margin, evaluate the entire group against the same shorter line.
    // A Western word can also win the space-delimited break.
    // Its closing mark then uses the remaining punctuation budget.
    const spaces =
      (japaneseText || (classicXml && western)) && (prior === ' ' || prior === '\u3000')
        ? trailing
        : undefined
    if (!plainJapanese) {
      // A space before a Simplified Chinese range sign cannot
      // separate the sign from its preceding word or opening mark.
      if (!(classicXml && text === ' ' && font.chineseLanguage === 'Hans' && next === '～'))
        group = undefined
    } else if (
      !group ||
      (!continuation &&
        // Before Word 2013, a run of ideographs after an em dash
        // moves as a word when the document uses Western breaks.
        !(group.afterDash && /^\p{Script=Han}$/u.test(text)) &&
        !linked &&
        !noBreak(prior, text, edge.closing, font) &&
        !breakBeforeClosingGroup)
    )
      group = {
        index: cursor.items.length,
        wordBoundary: !!spaces || !!afterBracket,
        trimClosing:
          pair > 0 && (leadingMark.test(text) || (classicUncompressed && /^[“‘]$/u.test(text))),
        afterDash: style.wrapping.classicWestern && prior === '—' && /^\p{Script=Han}$/u.test(text),
        room:
          end -
          (spaces?.x ?? cursor.x - space) +
          (classicJapanese ? openingAllowance(text, font, pair) : 0),
        // The shorter line drops its trailing word space.
        stretch:
          spaces?.stretch ??
          stretch +
            (afterPrefix ? 2 * prefixShrink + letterStretch : 0) -
            (space && prev?.kind === 'text' ? (prev.spaceStretch ?? 0) : 0),
        tracking:
          western &&
          (!!gap || !!space || middleDot.test(prior) || trailingMark.test(prior) || prior === '-'),
      }

    // A number following a Japanese middle dot uses the Latin font slot.
    // Keep its starting position across runs with the same advance metrics.
    if (
      middleSpace &&
      split &&
      !tabField &&
      horizontal &&
      !font.spacing &&
      prev?.kind === 'text' &&
      !prev.fitted &&
      /^\d+$/.test(text)
    ) {
      if (prev.shrink && middleDot.test(prev.text))
        numberStart = cursor.x < end + capacity ? cursor.items.length : -1
      else if (prev.font.face !== font.face || prev.font.widthScale !== font.widthScale)
        numberStart = -1
    } else numberStart = -1
    // An implicit right-to-left word in an opposing run keeps its
    // following separator in the fit until the line breaks.
    const bidiSpace =
      rtl &&
      !font.rtl &&
      !tabField &&
      !field &&
      !note &&
      next === ' ' &&
      style.wrapping.bidiWords &&
      bidiWord.test(text)
        ? measurement.advance(' ', font)
        : 0
    // A trailing space can affect the last letter or punctuation
    // advance even when the space itself falls outside the measure.
    const trailingPair =
      next === ' ' &&
      horizontal &&
      !style.bidi &&
      !japanese &&
      !tabField &&
      ((font.classicPair &&
        (font.latinWidths ?? font.localLatin)?.office &&
        /[.,:;]$/.test(text)) ||
        (style.wrapping.classicSpaces && unspaced && !font.eastAsianCell && /[a-z]$/i.test(text)))
        ? measurement.pairKerning(text, ' ', font)
        : 0
    // A script gap and a kern pair disappear together when their
    // neighbours move to different lines.
    const precedingAdvance = () => ((gap || kern) && cursor.items.at(-1) === prev ? gap + kern : 0)
    const exceedsWidth = () => {
      const position =
        cursor.x + precedingAdvance() + length + trailingPair + bidiSpace + (joined ? 0 : 2 * pad)
      const projected = position + cursor.provisional + (options.provisional ?? 0)
      const need = projected - end
      if (need <= 0) return false
      // In classic East Asian cells a Western word can tighten the
      // line if the shorter text still fits without its trailing space.
      if (
        prior === ' ' &&
        trailing &&
        unspaced &&
        !tabField &&
        savedAt < 0 &&
        cellWords(font) &&
        latinToken.test(text)
      )
        return (
          (!edge.closing && trailing.x > end + 0.01) ||
          need > capacity + middleSpace + scripts / 2 + 0.01
        )
      // Use Word's layout units when no bearings or gaps can compress.
      // A fixed pixel tolerance can admit the next cell past the margin.
      if (
        horizontal &&
        !mandatory &&
        !japanese &&
        !(edge.closing && hangJapanese) &&
        !capacity &&
        !middleSpace &&
        ((!font.japanese && !gap && latinToken.test(text)) ||
          (wrapWords && !adjustJapanese && !punctuationSpacing && east.test(text)))
      )
        return wordUnits(projected) > wordUnits(end)
      if (need <= 0.01) return false
      if (plainJapanese) {
        const canHang =
          edge.canHang || ((continuation || afterBracket) && hangLatin(font) && /^[.,]$/.test(text))
        const hang = canHang && cursor.items.length ? length - shrink : 0
        if (rules.startsDashRun(text, font, prior, next)) return true
        const automatic = scripts + gap
        // At a script boundary, the last eighth em is available for
        // tracking after script spaces and punctuation are exhausted.
        const canTrack = western
          ? group?.tracking && !(afterPrefix && prior === ' ') && /[a-z0-9]$/i.test(text)
          : (gap || (balancedPrefix && !japanese && prior === ' ')) && scriptBoundary(text, next)
        const tracking = !classicJapanese && canTrack ? font.size / 8 : 0
        const optional = edge.deferShrink ? 0 : shrink
        const allowance = compressJapanese
          ? capacity +
            (!japanese || afterPrefix ? prefixShrink : 0) +
            middleSpace +
            optional +
            automatic / 2 +
            tracking
          : mandatory +
            (adjustJapanese ? automatic / 2 : 0) +
            (mixedWords ? capacity + prefixShrink : 0)
        // Once the preceding character has won its place, Word fits
        // attached closing marks against the remaining space. Repeating
        // the midpoint test would move the whole group back one line.
        const attached =
          classicJapanese &&
          kinsoku &&
          group &&
          group.index < cursor.items.length &&
          (edge.closing || attachedMark || middleDot.test(text) || group.wordBoundary)
        // Older Word keeps a character after an opening mark once
        // half the cell fits. An uncompressed hanging mark needs no room.
        const followsOpening =
          classicXml && kinsoku && group && leadingMark.test(prior) && group.room >= length / 2
        const shorter =
          attached || followsOpening || (!punctuationSpacing && hang) ? undefined : group
        // In Word 97–2010 a break at an ideographic space uses the
        // midpoint of one cell. The whole group still has to fit.
        const afterQuote =
          western &&
          prev?.kind === 'text' &&
          prev.font.markScript === 'Hant' &&
          /^[’”]$/u.test(prior)
        if (classicJapanese && (spaces || afterQuote) && shorter && prev?.kind === 'text') {
          const minimum = prior === '\u3000' ? prev.width / 2 : 0
          return shorter.room + 0.01 < minimum || need > allowance + hang + 0.01
        }
        if (classicXml && compressJapanese && western && split && !gap && shorter?.index) {
          const before = rules.beforeWesternWord(cursor.items, shorter.index, text)
          if (before) {
            if (need > allowance + hang + 0.01) return true
            if (shorter.index < cursor.items.length) return false
            const first = text.length === 1 ? length : measurement.advance(text[0], font)
            const minimum = singleGlyph(text, next) ? Math.max(0, first - before.width / 2) : first
            return shorter.room + 0.01 < minimum
          }
        }
        if (classicXml && need > westernDashLimit(text, font, prev) + 0.01) return true
        // At a Western-to-Japanese boundary, older Word can tighten the first
        // ideograph by a quarter cell plus half its automatic script gap.
        if (
          classicJapanese &&
          japaneseText &&
          shorter &&
          rules.firstIdeograph(text, font, prior, prev) &&
          need > length / 4 + gap / 2 + 0.01
        )
          return true
        return !fitsGroup(shorter, need - mandatory, allowance + hang - mandatory, classicJapanese)
      }
      // Complete a character straddling the margin. A long run of dots
      // must not keep pulling ordinary characters from beyond that edge.
      const hang =
        hangClosing && cursor.items.length && (!font.japanese || edge.closing) ? shrink : 0
      const adjust =
        numberStart >= 0 || (font.japanese && (cursor.x + gap < end || hang)) ? middleSpace : 0
      return need > capacity + adjust + (compress ? shrink : 0) + hang + 0.01
    }
    const hanging = edge.canOverflow && cursor.items.length > 0 && cursor.x <= end + 0.01
    // Outside a Korean language run, disabling whole-word wrapping
    // also allows Latin fragments and spaces to start the next line.
    const byLetter =
      horizontal &&
      !tabField &&
      savedAt < 0 &&
      style.wrapping.betweenLetters &&
      !font.koreanLanguage &&
      (text === ' ' || westernWord.test(text))
    const exceeds =
      (breakBeforeClosingGroup || exceedsWidth()) &&
      !hanging &&
      ((byLetter && text === ' ') || !/^\s+$/.test(text))
    const plain = exceeds && split && horizontal && !tabField && savedAt < 0
    const ordinary = plain && wrapWords
    // On legacy grid lines, fit only a detached closing mark after a
    // Latin word. Keep whole-word wrapping on its existing path.
    const punctuation =
      plain &&
      legacy &&
      metrics.grid > 0 &&
      !style.bidi &&
      !label &&
      !font.spacing &&
      /^[,.;:!?]$/.test(text) &&
      /\p{Script=Latin}/u.test(prior)
    const compressSpace =
      plain &&
      style.wrapping.compressSpaces &&
      !cellWords(font) &&
      unspaced &&
      !japanese &&
      font.widthScale === 1 &&
      prior === ' '
    const bidi = plain && style.wrapping.bidiWords && align === 'both' && bidiWord.test(text)
    const latin = ordinary && !japanese && interwordToken(text)
    // A mixed line already compared both breaks. A second plain
    // Latin fit would ignore the cost of expanding the shorter line.
    const justifySpace =
      !afterPrefix &&
      (align === 'both' || distributeWords) &&
      (punctuation ||
        bidi ||
        latin ||
        (ordinary && japanese && (prior === ' ' || /\p{Script=Latin}/u.test(prior))))
    const excess = cursor.x + length + kern + bidiSpace - end
    let overhang: number | undefined
    // Classic Korean and Japanese runs allow Western punctuation
    // to hang even with tracking or explicit letter wrapping.
    const korean = classicJapanese && font.koreanLanguage
    const westernHang =
      plain &&
      !japanese &&
      style.wrapping.hangWestern &&
      (font.japaneseLanguage || korean) &&
      (latinToken.test(text) || (korean && westernWord.test(text)))
    if (compressSpace || justifySpace || (westernHang && classicJapanese)) {
      // MS-OI29500 §2.1.52. The closing mark can help a word fit even
      // when formatting separates it from the preceding letters.
      const terminal = !next || next === ' '
      const hangs = korean
        ? (terminal || (text.length === 1 && east.test(next) && /[\uac00-\ud7a3]/u.test(prior))) &&
          westernClosing.test(text.at(-1)!)
        : (unspaced || (westernHang && classicJapanese)) && terminal && /[.,’”]$/u.test(text)
      // A high ANSI closing quote in an East Asian language can
      // overhang a justified line even with compression disabled.
      const quote =
        latin && align === 'both' && hangJapanese && font.eastAsianLanguage && /[”’]$/u.test(text)
      const hanging =
        ((latin && hangClosing) || westernHang || quote) && hangs
          ? measurement.advance(text.at(-1)!, font)
          : 0
      if (compressSpace || justifySpace)
        overhang = fitInterwordSpaces(
          cursor.items,
          text,
          excess,
          compressSpace ? spaceAverage : undefined,
          kern,
          // A quoted word can already have failed the shorter-line
          // comparison above. Retain that comparison on the space-only retry.
          bidi || latin || (ordinary && japanese && mixedWords && prior === ' ')
            ? end - bidiSpace
            : undefined,
          hanging,
          bidi,
        )
      // A detached Western stop that crosses a justified grid line
      // can hang before the interword spaces have to contract.
      if (overhang === 0 && punctuation && /^[.,]$/.test(text) && hangClosing && next === ' ')
        overhang = length
      if (
        overhang === undefined &&
        classicJapanese &&
        westernHang &&
        hanging &&
        wordUnits(excess) <= wordUnits(hanging)
      ) {
        // A single Hangul word has no interword gap to stretch. Only
        // letter wrapping can distribute the remaining space within it.
        const singleWord =
          !byLetter &&
          /[\uac00-\ud7a3]/u.test(prior) &&
          !cursor.items.some((item) => item.kind === 'text' && item.text === ' ')
        overhang = singleWord ? 0 : hanging
      }
    }
    // Without punctuation compression, a final Western mark may
    // also hang at paragraph end. A wrapped space stays outside it.
    if (
      overhang === undefined &&
      plain &&
      unspaced &&
      !japanese &&
      (hangJapanese || hangClosing) &&
      style.wrapping.classicSpaces &&
      (next === ' ' || (!next && !punctuationSpacing)) &&
      (!trailing || trailing.x <= end + 0.01) &&
      (westernHangingMark(text, font) ||
        (!punctuationSpacing && align === 'both' && font.eastAsianLanguage && /[”’]$/u.test(text)))
    ) {
      const mark = measurement.advance(text.at(-1)!, font)
      if (wordUnits(excess) <= wordUnits(mark + capacity)) overhang = mark
    }
    if (
      overhang &&
      !field &&
      byLetter &&
      !prev &&
      text.length > 1 &&
      unspaced &&
      !font.caps &&
      font.noLigatures &&
      font.kerning === 'none'
    ) {
      // With no space to stretch, distribute the Western letters before
      // the hanging mark. Each added cell is already indivisible.
      for (const ch of text.slice(0, -1)) add(ch, original, { split: false, japaneseRun })
      return add(text.at(-1)!, original, { next, japaneseRun })
    }
    if (exceeds && overhang === undefined) {
      const afterTab = typedTab?.item === prev ? typedTab : undefined
      if (afterTab && cursor.items.length > 1 && prev?.kind === 'text') {
        // Retry the whole tab and word at the new indent. If the tab
        // already starts a line, split the word in the remaining space.
        tabField = undefined
        cursor.items.pop()
        cursor.x = prev.x
        finish()
        tab(prev.font, false, afterTab.pageRef)
        return add(text, original, options)
      }
      // Classic Word keeps a negative pair adjustment on a trailing
      // word space. Commit only at the actual break, after any retry
      // splitting an oversized token into individual letters.
      const wrapAt = (boundary?: number) => {
        if (
          samePairs &&
          kern < 0 &&
          !font.modernKerning &&
          !font.identity.embedded &&
          !tabField &&
          prev?.kind === 'text' &&
          prev.text === ' ' &&
          (boundary === undefined || boundary === cursor.items.length)
        ) {
          prev.width += kern
          cursor.x += kern
        }
        if (boundary === undefined) finish()
        else carryFrom(boundary)
        if (band) fitRange(length + 2 * pad)
      }
      // w:wordWrap off splits Hangul cells. Korean runs still keep
      // a Latin word intact unless it exceeds a full line.
      const { wholeWords, betweenLetters, latinWords } = style.wrapping
      // Japanese layout keeps Western words intact across slashes and runs,
      // even when punctuation or inter-script spaces can compress.
      const japaneseWord =
        wholeWords && japaneseLatin && /^[!-~]+$/.test(text) ? joinsJapaneseWord : undefined
      const fallbackWord = latinWords && font.latinOnly && (east.test(text) || east.test(prior))
      const start =
        plain &&
        // A closing quote attached to a Han cell uses the East Asian
        // break group. A Latin word can still carry its quote with it.
        !(kinsoku && edge.closing && gbCell(text, font) && /\p{Script=Han}/u.test(prior)) &&
        (fallbackWord ||
          japaneseWord ||
          !japanese ||
          (!classicJapanese &&
            !punctuationSpacing &&
            font.chineseLanguage &&
            /^\p{Script=Latin}/u.test(text))) &&
        (wholeWords || fallbackWord || (font.koreanLanguage && betweenLetters))
          ? wholeWordStart(cursor.items, text, end - left, style.wrapping, font, japaneseWord)
          : -1
      if (start > 0) {
        wrapAt(start)
        // A fresh line can hold the letters even when the final
        // mark still overflows. On an empty line wholeWordStart cannot
        // return a positive index, so the retry cannot repeat.
        if (classicJapanese && westernHang && !cursor.items.length && exceedsWidth())
          return add(text, original, options)
      }
      if (
        split &&
        !vertical &&
        // A token at an AutoFit minimum can differ from its available
        // width by a floating-point subtraction of the cell margins.
        (start >= 0 || byLetter || afterTab
          ? exceedsWidth()
          : wordUnits(length + 2 * pad) > wordUnits(end - left)) &&
        text.length > 1 &&
        !field &&
        !note
      ) {
        // A long Western word following Asian text starts on
        // its own line. Recheck its fit if the column changed.
        if (plain && classicXml && western && !byLetter && group?.index) {
          wrapAt(group.index)
          if (!cursor.items.length) return add(text, original, options)
        }
        // Explicit letter wrapping still respects Japanese kinsoku.
        const breakAnywhere =
          start >= 0 ||
          !!afterTab ||
          (byLetter && !font.japaneseLanguage) ||
          (classicXml && font.eastAsianCell && westernWord.test(text)) ||
          // Shape each prefix of an oversized Greek word together.
          // Measuring isolated letters drops pairs such as ΓΔ.
          (!font.eastAsianCell && greekWord.test(text) && !/[\u{10000}-\u{10ffff}]/u.test(text))
        const part = { split: false, japaneseRun, breakAnywhere }
        // A forced fragment on an empty classic East Asian line
        // retains its own width. Justification cannot add letter gaps.
        if (
          breakAnywhere &&
          !profile?.bases &&
          unspaced &&
          !font.caps &&
          !boldAdvance &&
          (font.eastAsianCell
            ? classicXml &&
              !cursor.items.length &&
              !byLetter &&
              !font.identity.embedded &&
              !font.identity.alias
            : !profile && !font.classicPair && (font.features || font.kerning === 'normal'))
        ) {
          let offset = 0
          while (offset < text.length) {
            const count = measurement.wordPrefix(
              text,
              offset,
              original,
              end - cursor.x - (offset ? 0 : precedingAdvance()),
            )
            if (count || !cursor.items.length) {
              const stop = offset + Math.max(1, count)
              add(text.slice(offset, stop), original, part)
              offset = stop
            }
            if (offset < text.length) finish()
          }
        } else {
          const parts = profile?.bases ? fixedClusters(text) : text
          for (const ch of parts) add(ch, original, part)
        }
        return
      }
      let boundary = savedAt
      const rtlWord = style.wrapping.bidiWords && bidiWord.test(text)
      if (
        start < 0 &&
        plain &&
        !byLetter &&
        !group &&
        (linked ||
          rtlWord ||
          latinToken.test(text) ||
          (ordinary && /^\p{Script=Latin}/u.test(text)))
      )
        boundary = wordStart(
          cursor.items,
          end - left - length - (joining?.adjustment ?? 0),
          text,
          ordinary || rtlWord,
        )
      // If the whole number needs a fresh line, move its earlier runs too.
      if (
        numberStart > 0 &&
        numberStart < cursor.items.length &&
        cursor.x + length - cursor.items[numberStart].x <= end - left + 0.01
      )
        boundary = numberStart
      if (boundary < 0 && group) boundary = group.index
      // Keep a sequence of closing marks with its preceding character
      // when only the first mark could have hung outside the line.
      if (
        boundary < 0 &&
        plain &&
        !compress &&
        kinsoku &&
        font.legacyLid &&
        closingMark(text, font)
      ) {
        let i = cursor.items.length
        while (i > 0) {
          const item = cursor.items[i - 1]
          if (item.kind !== 'text' || !closingMark(item.text, item.font)) break
          i--
        }
        if (i < cursor.items.length && i > 1) boundary = i - 1
      }
      if (boundary > 0 && boundary <= cursor.items.length && !tabField) wrapAt(boundary)
      if (cursor.items.length && exceedsWidth()) {
        const last = cursor.items.at(-1)!
        // The Japanese path has already tried the whole unbreakable
        // group. If it alone exceeds the column, break between cells.
        if (
          !plainJapanese &&
          cursor.items.length > 1 &&
          last.kind === 'text' &&
          !options.breakAnywhere &&
          (!byLetter || font.japaneseLanguage) &&
          start < 0 &&
          (note || noBreak(last.text, text, edge.closing, font, byLetter)) &&
          // A wide Western token can fill a narrow column on its own.
          // Moving an opening mark with it must not overflow the new line.
          (!last.font.japanese || last.width + length <= end - left + 0.01)
        ) {
          cursor.items.pop()
          cursor.x = last.x
          finish()
          restoreOpening(last)
          last.x = cursor.x
          cursor.items.push(last)
          reserve(last)
          cursor.x += last.width
        } else wrapAt()
      }
    }
    const retained = cursor.items.at(-1) === prev
    // The second fit test still needs the script gap when both
    // neighbours remain together. Only a break separates them.
    if (!retained) gap = 0
    // Commit contextual advances only if the two neighbours stayed
    // on this line. A break leaves each fragment shaped on its own.
    if (retained && joining && prev?.kind === 'text') {
      prev.joinedText = joining.left
      prev.width += joining.before
      cursor.x += joining.before
      if (joining.ligature) {
        prev.text += text[0]
        text = joining.right
        if (!text) return
      }
      length = joining.after
    } else if (retained && kern && prev?.kind === 'text') {
      // Keep each adjusted pair separate so painting a whole run
      // cannot kern its outlines a second time.
      if (kana) prev.naturalWidth = prev.width
      prev.width += kern
      cursor.x += kern
    }
    if (retained && pair > 0 && prev?.kind === 'text') {
      trimMark(prev, pair)
      if (compressJapanese) {
        if (middleDot.test(prev.text)) middleSpace -= pair
        else capacity -= pair
      }
      cursor.x -= pair
    }
    cursor.x += gap + (joined && retained ? -pad : pad)
    if (tabField?.align === 'decimal' && tabField.decimal === undefined) {
      // A decimal tab aligns the first number, even when a unit
      // follows it. Commas can separate groups within the integer.
      for (let i = 0; i < text.length; i++) {
        const ch = text[i]
        if (ch >= '0' && ch <= '9') tabField.numeric = true
        else if (ch === '.' || (tabField.numeric && ch !== ',')) {
          tabField.decimal = cursor.x + (i ? measurement.advance(text.slice(0, i), font) : 0)
          break
        }
      }
    }
    // A measured mark in an otherwise local face has a distinct
    // ink font. Keep its following space searchable with the mark.
    const markedSpace =
      text === ' ' &&
      retained &&
      prev?.kind === 'text' &&
      (priorFont?.markSource === font ||
        (font.partialLatin &&
          priorFont === font &&
          prev.font !== font &&
          measurement.cellProfile(font, prev.text)?.ink === prev.font))
        ? prev.font
        : undefined
    const item: Item = {
      kind: 'text',
      text,
      font:
        options.spaceFont ??
        markedSpace ??
        (boldAdvance ? measurement.withBoldSpacing(font, boldAdvance) : (profile?.ink ?? font)),
      field,
      note,
      autoGap:
        gap && (adjustsGap(font) || (prev?.kind === 'text' && adjustsGap(prev.font)))
          ? gap
          : undefined,
      shrink: fixedSpace && spaceStretch ? 0 : shrink || undefined,
      naturalWidth: japaneseText && fullMark ? length : undefined,
      spaceStretch,
      x: cursor.x,
      y: 0,
      width: length,
      height: itemHeight,
    }
    if (retained && joining && !joining.ligature) item.joinedText = joining.right
    if (retained && pair < 0) trimMark(item, -pair)
    if (overhang) item.overhang = overhang
    // Keep a hanging full cell out of the justification width
    // even when Western spaces follow it on the same line.
    else if (
      hangJapanese &&
      metrics.classicWords &&
      cursor.x <= end + 0.01 &&
      cursor.x + length > end + 0.01 &&
      /^[”’]$/u.test(text) &&
      gbCell(text, font)
    )
      item.overhang = length
    cursor.items.push(item)
    reserve(item, retained ? prev : undefined)
    cursor.x += item.width + pad
  }

  if (label) {
    const { text: marker, font } = label
    markerFont = font
    const markerWidth = measurement.advance(marker, font)
    const { justification, suffix } = label
    // Word aligns the suffix space with the marker. Across marker faces
    // its advance matches an Arial space (569/2048 em) at the marker size.
    const width = markerWidth + (suffix === 'space' ? (font.size * 569) / 2048 : 0)
    const shift =
      justification === 'center'
        ? width / 2
        : justification === 'right' || justification === 'end'
          ? width
          : 0
    // Hanging indents can place the label in the page margin.
    const start = left + first - shift
    cursor.items.push({
      kind: 'text',
      text: marker,
      font,
      x: start,
      y: 0,
      width: markerWidth,
      height: font.size,
    })
    // Suffix advances affect the cursor only, never the searchable text.
    cursor.x = start + width
    if (suffix !== 'space' && suffix !== 'nothing') tab(font, true)
  }

  // Keep Western words shaped together. Isolate a terminal period or
  // comma so it can hang by its own advance on a Japanese line.
  function addToken(text: string, font: Font, next = '', japaneseRun = false) {
    // Hinted alphabetic cells and adjacent quotes break individually.
    // Keep proportional words and combining sequences intact.
    if (
      (classicXml && splitDashRun(text, font)) ||
      (text.length > 1 && (gbCell(text, font) || japaneseCell(text, font)))
    ) {
      for (let i = 0; i < text.length; i++)
        add(text[i], font, { next: text[i + 1] ?? next, japaneseRun })
      return
    }
    // Simplified Chinese can leave the quote at the margin before
    // the dashes move together to the next line.
    if (
      classicUncompressed &&
      font.chinese &&
      font.markScript === 'Hans' &&
      quotedDash.test(text)
    ) {
      add(text[0], font, { next: text[1], japaneseRun })
      add(text.slice(1), font, { next, japaneseRun })
      return
    }
    if (
      japanese &&
      hangLatin(font) &&
      !font.japanese &&
      !font.spacing &&
      !font.shift &&
      !font.border &&
      !style.bidi &&
      /[a-z0-9][.,]$/i.test(text) &&
      !/[a-z0-9]/i.test(next)
    ) {
      add(text.slice(0, -1), font, { japaneseRun, next: text.at(-1) })
      add(text.at(-1)!, font, { japaneseRun })
    } else add(text, font, { next, japaneseRun })
  }
  return {
    cursor,
    lines,
    add,
    addToken,
    finish,
    tab,
    hint,
    push,
    fitRange,
    wrapFit,
    pending: () => !!fragment,
  }
}
