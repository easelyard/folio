import { bidiScript } from '../render/bidi.js'
import { joinText, scriptWidth } from './bidi.js'
import { attr, children, num, px, yes, type NodeRef } from '../container/package.js'
import { fallbackCalibration } from '../render/advances.js'
import { bundledFamilies, calibriStack } from '../fonts/family.js'
import { documentCells } from '../fonts/fallback.js'
import type { Formula } from './math.js'
import {
  explicitPairs,
  kanaKerning,
  notoGlyphs,
  keepStop,
  measureToken,
  meiryoWidths,
  prepareEastAsianWidths,
  prepareWorksheetWidths,
  recoverTracking,
  splitWidth,
  tokenKerning,
  tokenWidth,
} from './tokenMetrics.js'
import {
  child,
  east,
  isDiagramText,
  isWorksheetText,
  number,
  prop,
  type GlyphWidths,
  type Row,
  type Run,
  type TextFrame,
  type listLayout,
} from './typography.js'

function numericBoundary(ch?: string) {
  return !ch || /\s/.test(ch) || east.test(ch)
}

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
const asciiWord = /^[!-~]+$/
const opening = /^[「『【〔（〈《［｛]$/u
const westernClosing = /^[.,:;!?)\]}]/
const eastClosing = /^[、。，．！？：；）〕］｝〉》」』】]/u
const westernFragment = /^[!-~°§※\p{Script=Latin}\p{Script=Greek}\p{M}]+$/u
const joiningSpace = /^[ \u00a0\u3000]$/u
const continuation = /^[\p{Grapheme_Extend}\p{M}]/u
const numericPath = /^\d+(?:\/\d+)+[.,;:!?)]*$/
const numericField = /^\d+(?:[.:/]\d+)*$/
const latinPath = /[\p{Script=Latin}\d]\/[\p{Script=Latin}\d]/u
const closing = /^[、。，．！？：；）〕］｝〉》」』】々ーぁぃぅぇぉゃゅょっァィゥェォャュョッ]$/u

// PowerPoint selects the rule for each mark from the run that owns it.
// Chinese permits small kana and percent at the start of a line.
function prohibitedStart(text: string, script: Run['lineScript']) {
  if (!script) return false
  if (westernClosing.test(text)) return true
  if (script === 'Jpan') return closing.test(text[0]) || text[0] === '・' || text[0] === '%'
  return eastClosing.test(text) || (script === 'Hans' && text[0] === '々')
}

// A nonbreaking space binds the text on both sides, including any
// adjacent spaces. Ordinary spaces only move with a closing mark.
function spaceStart(runs: Run[], end: number, closer = false) {
  let start = end,
    joined = closer
  while (start && joiningSpace.test(runs[start - 1].text)) {
    start--
    joined ||= runs[start].text === '\u00a0'
  }
  return joined ? start : end
}

// Keep the usual Latin spans, but attach combining marks and variation
// selectors to their Japanese base before measuring or breaking a line.
function tokens(content: string, japanese: boolean) {
  if (japanese && /[\p{Grapheme_Extend}\p{M}\u200d]/u.test(content)) {
    const parts: string[] = []
    let start = 0
    for (const { index, segment } of graphemes.segment(content)) {
      if (!east.test(segment) && !/^[\s\p{Grapheme_Extend}\p{M}]/u.test(segment)) continue
      if (index > start) parts.push(content.slice(start, index))
      parts.push(segment)
      start = index + segment.length
    }
    if (start < content.length) parts.push(content.slice(start))
    return parts
  }
  return content.match(/\n|[^\s\u2e80-\u9fff\uac00-\ud7ff\uf900-\ufaff\uff00-\uffef]+|./gu) ?? []
}

type SymbolSlots = { raw: string; symbols: Map<string, Run> }

// Each mapped slot occupies one UTF-16 code unit in both strings.
function* separateSymbols(parts: string[], { raw, symbols }: SymbolSlots) {
  let offset = 0
  for (const token of parts) {
    let start = 0
    for (let i = 0; i < token.length; i++) {
      if (!symbols.has(raw[offset + i])) continue
      if (start < i) yield token.slice(start, i)
      yield token[i]
      start = i + 1
    }
    if (start < token.length) yield token.slice(start)
    offset += token.length
  }
}

// A reference mark, digits and letters can occupy separate runs.
function western(text: string) {
  return !east.test(text) && westernFragment.test(text)
}

function joinsWord(run: Run | undefined, mixed: boolean) {
  return (
    run &&
    !run.box &&
    !run.text.endsWith('-') &&
    (mixed ? western(run.text) : asciiWord.test(run.text))
  )
}

// Walk back to the first legal boundary. Commit the move only if the
// complete suffix fits beside the incoming token and leaves a line behind.
function carryRuns(
  frame: TextFrame,
  row: Row,
  token: string,
  len: number,
  room: number,
  {
    slide,
    slideLtrText,
    splitLatin,
  }: { slide: boolean; slideLtrText: boolean; splitLatin: boolean },
  rules?: Run['lineScript'],
) {
  const runs = row.runs
  let start = runs.length,
    width = 0
  let bracket: Run | undefined
  while (start) {
    const closer = slideLtrText
      ? prohibitedStart(token, rules)
      : closing.test(slide ? token[0] : token) || (slide && token[0] === '・')
    const boundary = slideLtrText ? spaceStart(runs, start, closer) : start
    const joined = boundary < start
    if (!boundary) return
    let base = boundary - 1
    if (slideLtrText && (joined || closer) && !splitLatin && western(runs[base].text))
      while (base && joinsWord(runs[base - 1], true)) base--
    // A mark or variation selector can have its own run properties.
    while (slide && base && continuation.test(runs[base].text)) base--
    const last = runs[base]
    if (last.box || last.text === '\t') break
    const paren = slide && last.text.endsWith('(') && (east.test(token) || token === '(')
    // The Latin tokenizer can leave opening parentheses attached to a word.
    if (paren && base === start - 1 && last.text.length > 1) {
      // A Latin ligature has one slot in the displayed run. Keep the
      // suffix positions aligned when a bracket moves to the next line.
      const text = last.nominal ? last.displayText! : last.text
      let cut = text.length - 1
      while (cut && text[cut - 1] === '(') cut--
      if (cut) {
        const suffix = last.nominal ? { ...last, nominal: last.nominal.subarray(cut) } : last
        bracket = measureToken(frame.c, text.slice(cut), suffix, false, false)
        if (width + bracket.width + len > room + 1e-9) return
        const word = measureToken(frame.c, text.slice(0, cut), last, false, false)
        runs[start - 1] = word
        row.width += word.width - last.width
        break
      }
    }
    // A closing mark can carry a complete number, time or path with it.
    const connected =
      joined ||
      paren ||
      ((!slideLtrText || last.lineScript) && opening.test(slide ? last.text[0] : last.text)) ||
      (closer &&
        (east.test(last.text) ||
          (rules && western(last.text)) ||
          (slide && (numericField.test(last.text) || latinPath.test(last.text))))) ||
      (slide && continuation.test(token))
    if (!connected) break
    if (!base) return
    while (start > base) {
      start--
      width += runs[start].width
    }
    if (width + len > room + 1e-9) return
    if (!slide) break
    if (slideLtrText) rules = last.lineScript
    token = last.text
  }
  if (start === runs.length && !bracket) return
  if (slide && !bracket && !runs.some((r, i) => i < start && (r.box || r.text.trim()))) return
  const tail = runs.splice(start)
  row.width -= width
  if (bracket) {
    tail.unshift(bracket)
    width += bracket.width
  }
  // Interior pairs retain their original widths. Only the pair across
  // the chosen break loses its adjustment.
  const before = runs[start - 1]
  const delta = explicitPairs(tail[0])
    ? tokenKerning(frame, before, tail[0])
    : kanaKerning(frame, before, tail[0])
  before.width -= delta
  row.width -= delta
  const height = tail.reduce((m, r) => Math.max(m, r.size), 0)
  if (row.height === height) row.height = runs.reduce((m, r) => Math.max(m, r.size), 0)
  return { runs: tail, width, height }
}

function paragraphTabs(ps: NodeRef[], hanging?: number) {
  const tabs = children(child(ps, 'tabLst'), 'tab')
  const defaultTab = Math.max(1, px(number(ps, 'defTabSz', 914400)))

  let tabField: { index: number; align: string; target: number } | undefined
  const finish = (row: Row) => {
    if (!tabField) return
    const { index, align, target } = tabField
    const length = row.runs.slice(index + 1).reduce((total, run) => total + run.width, 0)
    const offset = Math.max(0, target - row.left - row.width + length * (align === 'ctr' ? 0.5 : 0))
    row.runs[index].width = offset
    row.width += offset
    tabField = undefined
  }
  function insert(row: Row, latin: Run) {
    finish(row)
    const current = row.left + row.width
    const tab = tabs.find((n) => px(num(n, 'pos')) > current + 0.01)
    // The hanging margin competes with authored stops before PowerPoint
    // uses the default grid. A coincident authored stop keeps its alignment.
    const explicit = tab && px(num(tab, 'pos'))
    const atMargin =
      hanging !== undefined &&
      row.left < hanging &&
      current + 1e-9 < hanging &&
      (explicit === undefined || hanging < explicit)
    const stop = atMargin
      ? hanging
      : (explicit ?? (Math.floor(current / defaultTab) + 1) * defaultTab)
    const align = atMargin ? 'l' : (attr(tab, 'algn') ?? 'l')
    if (align !== 'l') tabField = { index: row.runs.length, align, target: stop }
    const length = tabField ? 0 : stop - current
    row.runs.push({ ...latin, text: '\t', width: length })
    row.width += length
  }
  return { finish, insert }
}

// Maintain a single horizontal cursor for glyphs, tabs, soft breaks and
// formula boxes. The caller handles run inheritance and vertical layout.
export function lineBuilder(
  frame: TextFrame,
  ps: NodeRef[],
  list: ReturnType<typeof listLayout>,
  presentation: boolean,
  slideBidi: boolean,
) {
  const { c, width, wrap, vertical, styles } = frame
  const pp = ps[0]
  const { marker, margin, right, firstLeft } = list
  // For other scripts only body placeholders inherit hanging punctuation
  // from the master body style.
  const hang = yes(
    styles[0]?.localName === 'bodyStyle'
      ? prop(
          ps.filter((n) => n?.parentElement?.localName !== 'defaultTextStyle'),
          'hangingPunct',
        )
      : attr(pp, 'hangingPunct'),
  )
  // MS-OI29500 §§2.1.1383, 2.1.1388, 2.1.1406: Office inherits
  // matching list levels, ignores defPPr and defaults hangingPunct on.
  // Slide table cells have DrawingML txBody elements. Use the same
  // horizontal line rules in both their measurement and paint passes.
  const horizontal = !vertical || vertical === 'horz'
  const slideHorizontal = (presentation || !!frame.cell) && horizontal
  const worksheet = isWorksheetText(frame)
  const japaneseLineRules = slideHorizontal || worksheet
  const eastHang = yes(
    prop(
      ps.filter((n) => n?.localName !== 'defPPr'),
      'hangingPunct',
    ) ?? '1',
  )
  const eastBreaks = yes(prop(ps, 'eaLnBrk') ?? '1')
  const room = width - right - margin
  // Diagram labels with design advances fit against the authored width.
  // Keep comparing other diagram text in PowerPoint master units.
  const diagram = horizontal && isDiagramText(frame)
  const fit = (span: number) => Math.ceil(span * 6 - 1e-9) / 6
  const exceeds = (length: number, limit: number, precise?: boolean) =>
    diagram && !precise ? Math.round(length * 6) > Math.round(limit * 6) : length > limit + 1e-9
  const align = slideBidi && prop(ps, 'algn')
  const justifyStops = align === 'just' || align === 'dist'
  const splitLatin = yes(prop(ps, 'latinLnBrk'))
  const makeRow = (x: number): Row => ({ runs: [], left: x, width: 0, height: 0, top: 0 })
  const slideLtr = slideHorizontal && !yes(prop(ps, 'rtl'))
  let row = makeRow((slideLtr || list.reverse) && !marker ? Math.max(0, firstLeft) : firstLeft)
  const lines = [row]
  const tableWords = !!frame.cell && slideLtr && wrap && !splitLatin
  const slideLtrText = slideLtr && slideBidi
  const lineRules = { slide: japaneseLineRules, slideLtrText, splitLatin }
  const hanging = slideLtr && row.left < margin
  const tabs = paragraphTabs(ps, hanging ? margin : undefined)
  let afterRtl = false
  const newline = () => {
    afterRtl = false
    tabs.finish(row)
    row = makeRow(margin)
    lines.push(row)
  }
  function breakBefore(token: string, len: number, kinsoku: boolean, rules?: Run['lineScript']) {
    const tail = kinsoku ? carryRuns(frame, row, token, len, room, lineRules, rules) : undefined
    newline()
    if (tail) {
      row.runs = tail.runs
      row.width = tail.width
      row.height = tail.height
    }
  }
  const wordStart = slideBidi
    ? /^[\p{Script=Latin}\p{Script=Hebrew}\p{Script=Arabic}\p{M}\p{Nd}]/u
    : /^[\p{Script=Latin}\p{M}\p{Nd}]/u
  const wordEnd = slideBidi
    ? /[\p{Script=Latin}\p{Script=Hebrew}\p{Script=Arabic}\p{M}\p{Nd}]$/u
    : /[\p{Script=Latin}\p{M}\p{Nd}]$/u
  // A formatting change is not a word boundary. Only revisit the tail
  // on overflow, retaining its exact advances, ink and search text.
  function carryWord(token: string, len: number) {
    if (!wordStart.test(token)) return false
    let start = row.runs.length
    let advance = 0
    while (start) {
      const prev = row.runs[start - 1]
      if (prev.box || !wordEnd.test(prev.text)) break
      advance += prev.width
      if (advance + len > room + 1e-9) return false
      start--
      if (!wordStart.test(prev.text)) break
    }
    if (!start || start === row.runs.length) return false
    moveWord(start, advance)
    return true
  }
  function moveWord(start: number, advance: number) {
    const tail = row.runs.splice(start)
    const before = row.runs[start - 1]
    const delta = explicitPairs(tail[0]) ? tokenKerning(frame, before, tail[0]) : 0
    before.width -= delta
    row.width -= advance + delta
    row.height = row.runs.reduce((max, run) => Math.max(max, run.size), 0)
    newline()
    row.runs = tail
    row.width = advance
    row.height = tail.reduce((max, run) => Math.max(max, run.size), 0)
  }
  // Keep printable ASCII in table cells and Western fragments in
  // East Asian text together across formatting changes, except after
  // a hyphen. Try the last legal break even for overlong words.
  function wrapWesternWord(token: string, len: number, rules?: Run['lineScript']) {
    let start = row.runs.length,
      advance = 0
    while (start && joinsWord(row.runs[start - 1], !!rules)) advance += row.runs[--start].width
    // The first mark of a styled word can itself prohibit a break.
    const first = row.runs[start]
    const initial = first?.text ?? token
    if (first) rules = first.lineScript
    if (start && prohibitedStart(initial, rules) && len + advance <= room + 1e-9)
      return breakBefore(initial, len, true, rules)
    while (
      eastBreaks &&
      start &&
      (!slideLtrText || row.runs[start - 1].lineScript) &&
      opening.test(row.runs[start - 1].text)
    )
      advance += row.runs[--start].width
    if (!start) return
    if (start === row.runs.length) newline()
    else moveWord(start, advance)
  }
  function addEquation(style: Run, box: Formula) {
    const length = Math.min(box.width, Math.max(1, width - margin - right))
    if (wrap && row.runs.length && row.left + row.width + length > width - right) newline()
    afterRtl = false
    row.runs.push({ ...style, box, width: length })
    row.width += length
    row.height = Math.max(row.height, style.size)
  }
  let inAddress = false
  let elastic = false
  function worksheetMarker(marker: Run) {
    prepareWorksheetWidths(frame, marker)
    return marker.slideWidths || marker.substituteWidths
      ? measureToken(c, marker.text, marker, false, false)
      : marker
  }
  function addText(
    content: string,
    latin: Run,
    asian: Run,
    nextChar?: string,
    widths?: GlyphWidths,
    slots?: SymbolSlots,
  ) {
    if (!row.runs.length) inAddress = false
    // A middle dot alone must not enable Japanese breaks in Chinese text.
    const japanese =
      asian.eastScript === 'Jpan' || (slideHorizontal ? /[ぁ-ヺー-ヿ]/u : /[ぁ-ヿ]/u).test(content)
    // Kana still select Japanese measurement, but PowerPoint chooses
    // line-start prohibitions from the resolved lang/altLang.
    const language = asian.eastScript
    const chinese =
      (slideLtrText || (presentation && horizontal && !japanese)) &&
      (language === 'Hans' || language === 'Hant')
    const rules =
      slideLtrText && eastBreaks && (language === 'Jpan' || chinese) ? language : undefined
    if (slideLtrText) latin.lineScript = asian.lineScript = rules
    if (japanese) asian.eastScript = 'Jpan'
    if (marker && !lines[0].bullet && content.trim())
      list.attach(lines[0], latin, asian, content[0], worksheet ? worksheetMarker : undefined)
    if (widths) content = notoGlyphs(frame, latin, content, widths)
    // A missing custom sans may also reach the private Calibri fallback.
    const fonts = frame.theme.fonts
    const { identity, face, kerning } = latin.font
    if (
      widths &&
      presentation &&
      !latin.substituteWidths &&
      kerning === 'normal' &&
      identity.bold &&
      !identity.italic &&
      !identity.alias &&
      !identity.embedded &&
      fonts &&
      bundledFamilies.get(fonts)?.bold &&
      face.includes(calibriStack(fonts))
    ) {
      const cells = documentCells(fonts)
      latin.carlitoBold = [identity.name, 'Calibri', 'Carlito'].every(
        (name) => !fonts.has(name.toLowerCase()) && cells.missingLatin({ ...identity, name }),
      )
    }
    if (slideHorizontal) {
      if (latin.meiryoMarks || /[ -~°\u00a0–—‘’“”•…]/u.test(content))
        prepareEastAsianWidths(frame, latin, true)
      // Share plain Latin measurements while the cache can still hold
      // every printable ASCII glyph for the per-glyph paint pass.
      if (widths && latin.meiryoPairs && latin.slideWidths && widths.size + 95 < 256)
        latin.slideWidths = widths
      if (east.test(content)) prepareEastAsianWidths(frame, asian, false)
    } else if (worksheet) {
      if (/[ -~]/.test(content)) prepareWorksheetWidths(frame, latin)
      if (east.test(content)) prepareWorksheetWidths(frame, asian, true)
    }
    if (latin.meiryoLatin) {
      if (horizontal) latin.meiryoWidths = meiryoWidths(frame, latin)
      latin.meiryoLatin =
        !latin.meiryoWidths &&
        horizontal &&
        latin.caps !== 'all' &&
        /[a-z]/.test(content) &&
        !!fallbackCalibration(c, latin.font, 'latin')
      elastic ||= latin.meiryoLatin
    }
    // Meiryo UI punctuation keeps its proportional advance even when
    // the run has no kana and uses another language's line rules.
    let approximate = false
    if (horizontal && asian.meiryoUI && east.test(content)) {
      const installed = meiryoWidths(frame, asian)
      if (japanese) asian.meiryoWidths = installed
      approximate = !installed && !asian.shift && !!fallbackCalibration(c, asian.font, 'kana')
    }
    if (!slideHorizontal || !japanese || approximate || asian.shift || asian.font.spacing)
      asian.kernFace = undefined
    const kinsoku =
      (chinese ||
        japanese ||
        ((slideHorizontal || frame.cell) && row.runs.at(-1)?.eastScript === 'Jpan')) &&
      eastBreaks
    let keepPunctuation: boolean | undefined
    let numeric: Run | undefined
    let offset = 0
    // Only expose Latin grapheme boundaries beside an unbreakable
    // space or a prohibited line start. Keep ordinary words shaped.
    function splitBeforeMark() {
      for (let i = offset; i <= content.length; i++) {
        const ch = content[i] ?? nextChar
        if (!ch) return false
        if (ch === '\u00a0') return true
        if (!joiningSpace.test(ch)) return prohibitedStart(ch, rules)
      }
      return false
    }
    const keepWord = (token: string, path: boolean) =>
      (tableWords && asciiWord.test(token)) ||
      (rules && !splitLatin && !path && joinsWord(row.runs.at(-1), true) && western(token))
    const add = (token: string, style: Run, split = true, path = false) => {
      const script = slideBidi && bidiScript.test(token)
      const measured = measureToken(
        c,
        style.displayText ?? token,
        style,
        style === asian,
        !!approximate,
        !script && (style === latin || style.numericKern) ? widths : undefined,
      )
      // Justified and distributed Noto paragraphs leave stops unkerned,
      // including on the final line. Preserve other kana pair adjustments.
      if (justifyStops && measured.stopFace && (token === '、' || token === '。'))
        measured.kernFace = undefined
      if (style.displayText) {
        measured.displayText = style.displayText
        measured.text = token
      }
      if (script) scriptWidth(frame, measured)
      // Spaces touching a right-to-left span travel with that span. They
      // are not part of a Latin kerning pair on either side.
      if (
        slideBidi &&
        token === ' ' &&
        measured.font.kerning &&
        (afterRtl || (style.rtlLanguage && bidiScript.test(content[offset] ?? nextChar ?? '')))
      )
        measured.font = { ...measured.font, kerning: undefined }
      const len = measured.width
      const previous = row.runs.at(-1)
      const joined = previous && measured.rtlInk ? joinText(frame, previous, measured) : undefined
      const delta =
        joined?.delta ?? (previous ? tokenKerning(frame, previous, measured, widths) : 0)
      // Fit the complete Latin span in whole PowerPoint master units.
      // Keep fractional pair spacing for layout and ink after the break.
      const span = row.width + len + delta
      const precise = style.latinLayout === 'diagram'
      const next = row.left + (widths && !precise ? fit(span) : span)
      if (wrap && exceeds(next, width - right, precise) && !/^\s+$/.test(token)) {
        const nonbreaking = slideLtrText && spaceStart(row.runs, row.runs.length) < row.runs.length
        if (!nonbreaking && style === latin && split && keepWord(token, path)) {
          wrapWesternWord(token, len, rules)
          if (token.length > 1 && row.left + row.width + len > width - right + 1e-9)
            splitWord(token, true)
          else add(token, style, false)
          return
        }
        const word = style.latinLayout === 'shape' ? fit(len) : len
        if (split && token.length > 1 && (splitLatin || exceeds(word, room, precise))) {
          if (path) splitWord(token)
          else if (script || (slideHorizontal && kinsoku)) {
            for (const { segment } of graphemes.segment(token)) add(segment, style, false)
          } else for (const letter of token) add(letter, style, false)
          return
        }
        // Only a mark whose preceding text still fits can hang. With
        // hanging disabled, carryRuns observes the line-start prohibition.
        const fits = row.left + row.width <= width - right + 1e-9
        let canHang = hang && /^[，。！？、：；）】》」』,.!?]$/.test(token)
        if (chinese && east.test(token))
          canHang =
            eastHang &&
            fits &&
            (!slideLtrText || token !== '．') &&
            /^[，。．、！？：；）】》」』〕〉］｝]$/u.test(token)
        else if (
          japaneseLineRules &&
          (slideLtrText ? language === 'Jpan' : japanese || previous?.eastScript === 'Jpan')
        ) {
          // Japanese shapes and cells also hang fullwidth commas and periods.
          canHang =
            eastHang &&
            (!worksheet || eastBreaks) &&
            fits &&
            (token === '。' ||
              token === '、' ||
              ((!!frame.cell || slideLtrText) && (token === '，' || token === '．'))) &&
            !(eastBreaks && (keepPunctuation ??= keepStop(c, measured)))
        }
        // Japanese line breaking lets a final Latin comma or period hang
        // after a word that fits. Keep the punctuation's full advance.
        if (eastHang && japanese && widths && fits && /[A-Za-z0-9][.,]$/.test(token)) {
          const { identity } = style.font
          const fonts = frame.theme.fonts
          if (
            !identity.alias &&
            !identity.embedded &&
            (measured.substituteWidths ||
              (fonts && documentCells(fonts).localFamily(identity.name)))
          ) {
            const word = splitWidth(c, token.slice(0, -1), style, widths)
            canHang = row.left + row.width + delta + word <= width - right + 1e-9
          }
        }
        if (row.runs.length && !canHang) {
          const join =
            slideHorizontal && !splitLatin && split && (style === latin || style === numeric)
          if (!join || !carryWord(token, joined || explicitPairs(measured) ? len + delta : len)) {
            // A styled piece may fit on its own when the complete word
            // cannot. Break it at the same graphemes as unstyled text.
            if (
              join &&
              script &&
              previous?.rtlInk &&
              token.length > 1 &&
              wordEnd.test(previous.text) &&
              wordStart.test(token)
            ) {
              for (const { segment } of graphemes.segment(token)) add(segment, style, false)
              return
            }
            breakBefore(
              token,
              len + delta,
              (slideLtrText
                ? !!rules ||
                  (!!previous?.lineScript && opening.test(previous.text)) ||
                  (eastBreaks && continuation.test(token))
                : !!kinsoku) || nonbreaking,
              rules,
            )
          }
        }
      }
      // Apply the delta only when the pair ended up on the same line.
      if (joined && previous === row.runs.at(-1)) row.width += joined.apply()
      else if (delta && previous && previous === row.runs.at(-1)) {
        previous.width += delta
        row.width += delta
      }
      if (style.nominal) style.nominal = style.nominal.subarray(token.length)
      if (slideBidi && token.trim()) {
        if (!style.rtlLanguage) afterRtl = script && bidiScript.test(token.at(-1)!)
        else if (/\p{L}/u.test(token)) afterRtl = script
      }
      row.runs.push(measured)
      row.width += measured.width
      row.height = Math.max(row.height, style.size)
    }
    // A table word may already have carried its first runs to this line.
    // Otherwise prefer a space, dash or East Asian boundary to a forced
    // split. Keep an existing internationalized URL continuous.
    function splitWord(text: string, continued = false) {
      const ends =
        !latin.nominal && /[^ -~]/.test(text)
          ? Array.from(graphemes.segment(text), (p) => p.index + p.segment.length)
          : undefined
      const count = ends?.length ?? text.length
      const end = (i: number) => (ends ? ends[i - 1] : i)
      const measure = (s: string) => splitWidth(c, s, latin, widths)
      const last = row.runs.at(-1)
      if (last) {
        const first = text.slice(0, end(1))
        const len = measure(first)
        if (
          (!continued && /[ \u3000–—-]$/u.test(last.text)) ||
          (!continued && !inAddress && east.test(last.text)) ||
          row.left + row.width + len > width - right + 1e-9
        )
          breakBefore(first, len, !!kinsoku)
      }
      // Grow each candidate geometrically, then bisect. Measuring only
      // prefixes of this line avoids rescanning a long remaining suffix.
      for (let i = 0; i < count; ) {
        const start = i ? end(i) : 0
        const available = width - right - row.left - row.width
        const fits = (n: number) => measure(text.slice(start, end(n))) <= available + 1e-9
        let lo = i + 1,
          hi = Math.min(count, i + 2)
        while (hi < count && fits(hi)) {
          lo = hi
          hi = Math.min(count, i + 2 * (hi - i))
        }
        while (lo < hi) {
          const mid = Math.ceil((lo + hi) / 2)
          if (fits(mid)) lo = mid
          else hi = mid - 1
        }
        add(text.slice(start, end(lo)), latin, false)
        i = lo
        if (i < count) newline()
      }
    }
    const japaneseBreaks = (japaneseLineRules || vertical === 'eaVert') && !!kinsoku
    const segments = tokens(content, japaneseBreaks || (slideLtrText && japanese))
    for (const token of slots ? separateSymbols(segments, slots) : segments) {
      offset += token.length
      // An internationalized URL may span East Asian tokens and styled runs.
      if (inAddress) inAddress = !/^\s/.test(token)
      else if (token.includes('://')) inAddress = true
      const symbol = slots && token.length === 1 && slots.symbols.get(slots.raw[offset - 1])
      if (symbol) add(token, symbol, false)
      else if (token === '\n') newline()
      else if (token === '\t') {
        afterRtl = false
        tabs.insert(row, latin)
        // PowerPoint uses the stop for width and the tab's run size
        // for line height, including percentage paragraph spacing.
        if (slideHorizontal) row.height = Math.max(row.height, latin.size)
      } else if (vertical === 'wordArtVert') {
        for (const glyph of token) add(glyph, asian)
      } else if (vertical === 'eaVert' && latin.upright && !east.test(token)) {
        // A raised reference can share a column with upright Japanese glyphs.
        for (const { segment } of graphemes.segment(token)) add(segment, latin, false)
      } else if (east.test(token)) add(token, asian)
      else {
        // PowerPoint keeps slash-separated paths, dates and fractions
        // together. An email address also retains its internal dots.
        const path =
          slideHorizontal &&
          wrap &&
          !splitLatin &&
          (inAddress ||
            (token.includes('/') && (/\p{Script=Latin}/u.test(token) || numericPath.test(token))) ||
            (token.indexOf('@') > 0 && token.lastIndexOf('.') > token.indexOf('@') + 1))
        // A range may break after its dash, including between numbers.
        const wholeWord = keepWord(token, path)
        const parts = token.split(
          path || wholeWord
            ? /(?<=[-–—])(?!\p{M})/u
            : slideHorizontal
              ? /(?<=[-/;!?–—])(?!\p{M})|(?<=[.,:])(?=\p{L})/u
              : /(?<=[-/;!?])|(?<=[.,:])(?=\p{L})/u,
        )
        if ((presentation || path) && wrap && row.runs.length && !wholeWord) {
          const last = row.runs.at(-1)!
          const afterSpace = /^[^\S\t]$/u.test(last.text)
          // A single part after a space already wraps as a unit in add().
          // Only preflight it if the fallback needs a wider advance.
          const canRecover =
            presentation && latin.meiryoLatin && !latin.meiryoUI && !splitLatin && afterSpace
          const span =
            path && parts.length === 1 && afterSpace && !canRecover
              ? undefined
              : tokenWidth(c, token, parts, latin, !!canRecover, widths)
          if (span !== undefined && row.left + row.width + span > width - right + 1e-9) {
            // The opener may be in a preceding Japanese run. If the pair
            // cannot fit, allow ordinary URL segment breaks instead.
            const carry =
              eastBreaks &&
              (slideLtrText ? !!last.lineScript : japanese || last.eastScript === 'Jpan') &&
              opening.test(last.text)
            if (span + (carry ? last.width : 0) <= room + 1e-9)
              breakBefore(token, span, carry || prohibitedStart(token, rules), rules)
          }
        }
        // Classify before splitting on slash so address paths never qualify.
        // Number fields keep their own digit pairs even when Latin words
        // use isolated advances in a right-to-left paragraph.
        let style = latin
        if (latin.numericKern && numericField.test(token)) {
          numeric ??= { ...latin, font: { ...latin.font, kerning: 'normal' } }
          style = numeric
        } else if (
          horizontal &&
          !latin.meiryoWidths &&
          latin.meiryoDigits &&
          /^\d+(?:[.:/]\d+)*$/.test(token) &&
          !inAddress &&
          numericBoundary(row.runs.at(-1)?.text.at(-1)) &&
          numericBoundary(content[offset] ?? nextChar)
        ) {
          numeric ??= fallbackCalibration(c, latin.font, 'digits')
            ? { ...latin, digits: new Map() }
            : latin
          style = numeric
        }
        if (
          wrap &&
          splitLatin &&
          slideLtrText &&
          token.length > 1 &&
          western(token) &&
          splitBeforeMark()
        ) {
          for (const { segment } of graphemes.segment(token)) add(segment, style, false)
        } else for (const part of parts) add(part, style, true, path)
      }
    }
  }
  function finish() {
    tabs.finish(row)
    if (elastic) for (const line of lines) recoverTracking(c, line, width - right)
    return row
  }
  return { lines, slideLtr, addText, addEquation, newline, finish }
}
