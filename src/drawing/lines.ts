import { bidiScript } from '../render/bidi.js'
import { orderLine } from './bidi.js'
import { readyFont } from '../fonts/ready.js'
import { yaheiMarks } from '../fonts/romanAdvances.js'
import {
  measureToken,
  tokenKerning,
  prepareRomanWidths,
  romanMark,
  tableCjkCell,
} from './tokenMetrics.js'
import { lineBuilder } from './wrapping.js'
import { measureBounds } from '../render/advances.js'
import {
  asianMetrics,
  eastAsianCell,
  fontIdentity,
  metricFace,
  sourceCell,
  textCell,
  windowsCell,
  type DesignCell,
  type FontIdentity,
} from '../fonts/metrics.js'
import { substitute } from '../fonts/family.js'
import { documentCells, fallbackCell, fontWarnings } from '../fonts/fallback.js'
import { symbolSlot, symbolText } from '../fonts/symbols.js'
import { formula, supportedMath } from './math.js'
import { attr, children, get, num, type NodeRef } from '../container/package.js'
import {
  type GlyphWidths,
  type Run,
  type Row,
  type TextFrame,
  isDiagramText,
  isWorksheetText,
  prop,
  number,
  child,
  percentage,
  spacing,
  runFormat,
  verticalOrigin,
  listLayout,
  paragraphProperties,
} from './typography.js'

const romanText = new RegExp(
  '^(?:[ -~°\\p{Script=Latin}\\u2010-\\u201f…\\n]|' + romanMark.source + ')*$',
  'u',
)
const yaheiText = new RegExp(
  '^[ -~' + yaheiMarks + '\\u3000-\\u301f\\u3400-\\u9fff\\uf900-\\ufaff\\uff01-\\uff60]*$',
  'u',
)
const japaneseScript = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u

// Keep selectors and combining sequences on the shaping path,
// even when they cross a formatting boundary.
const japaneseText =
  /^[ -~※×–—\u3000-\u301fぁ-ゖゝゞァ-ヾ\u3400-\u9fff\uf900-\ufaff\uff01-\uff60]*$/u

function slideLevel(p: NodeRef, skip: NodeRef) {
  return p?.localName !== 'defPPr' && p?.parentElement !== skip
}

// Keep the searchable equivalent of a:sym. Only verified private-use
// slots change face, leaving adjacent text and the list marker alone.
function symbolSlots(
  fonts: ReadonlyMap<string, string>,
  typeface: string,
  raw: string,
  latin: Run,
) {
  const { alias, embedded, name, bold, italic } = latin.font.identity
  if (alias || embedded || /[\p{Grapheme_Extend}\p{M}\u200d]/u.test(raw)) return
  const cells = documentCells(fonts)
  if (cells.declaredCss(name)) return
  const style = (italic ? 'italic ' : '') + (bold ? 'bold ' : '')
  let symbols: Map<string, Run> | undefined
  for (const glyph of new Set(raw.match(/[\uf000-\uf0ff]/g))) {
    const slot = symbolSlot(glyph.charCodeAt(0), typeface)
    if (!slot || substitute(fonts, slot.name) || !cells.hasSymbol(slot.name, glyph, bold, italic))
      continue
    const font = {
      ...latin.font,
      identity: fontIdentity(slot.name, fonts, bold, italic),
      face: `${style}${latin.font.size}px "${slot.name}", sans-serif`,
      forceLargeEm: true,
    }
    symbols ??= new Map()
    symbols.set(glyph, {
      ...latin,
      font,
      cellFont: latin.font,
      displayText: glyph,
      caps: undefined,
      reduced: undefined,
      substituteWidths: undefined,
      meiryoLatin: false,
    })
  }
  return symbols && { raw, symbols }
}

function wrapParagraph(
  frame: TextFrame,
  para: Element,
  { ps, key }: ReturnType<typeof paragraphProperties>,
  scale: number,
  list: ReturnType<typeof listLayout>,
  presentation: boolean,
  slideMetrics: boolean,
  advances?: Map<string, GlyphWidths>,
  caption = false,
) {
  const { c } = frame
  const defs = ps.map((n) => get(n, 'defRPr'))
  const { marker, right } = list
  const { lines, slideLtr, addText, addEquation, newline, finish } = lineBuilder(
    frame,
    ps,
    list,
    presentation,
    !!advances,
  )
  // Table kana can inherit kerning from the matching otherStyle level.
  // Keep the master's paragraph and font defaults out of the cell cascade.
  const cellKern = frame.cellStyle ? num(get(frame.cellStyle, key, 'defRPr'), 'kern') : 0
  const runStyle = runFormat(frame, defs, scale, presentation, slideMetrics, cellKern)

  // In a slide shape or cell an unshifted break or end mark has its own
  // face, but uses the closing run's em before superscript reduction.
  // Table runs keep their authored em even when the glyphs are reduced.
  function closeLine(row: Row, mark: Run) {
    const last = row.runs.at(-1)
    if (isWorksheetText(frame)) {
      row.worksheetMark = mark.font.identity
      return
    }
    if (
      !slideMetrics ||
      !last ||
      mark.shift ||
      (frame.vertical && frame.vertical !== 'horz') ||
      last.font.identity.alias ||
      last.font.identity.embedded ||
      row.runs.some((run) => run.box)
    )
      return
    // An unshifted mark keeps the line at full size even if its
    // face has no known metrics or the closing run is smaller.
    if (frame.cell && last.shift) row.fullSizeMark = true
    const size = presentation && last.shift ? (last.size * 3) / 2 : last.size
    if (size < row.height) return
    row.height = size
    row.endCell = textCell(metricFace(mark.font.identity))
  }

  const runs = children(para).flatMap((r) => {
    if (r.localName !== 'AlternateContent') return [r]
    const choice = get(r, 'Choice')
    return children(supportedMath(choice) ? choice : (get(r, 'Fallback') ?? choice))
  })
  const diagram =
    isDiagramText(frame) &&
    (!frame.vertical || ['horz', 'vert', 'vert270'].includes(frame.vertical))
  let mathOnly = !marker
  let plain = !!advances || diagram
  let ascii = true
  let hyphenated = false
  let degree = false
  let marks = false
  let japanese = false
  let han = false
  let simpleJapanese = !!advances && slideLtr
  let simpleHan = !!advances && slideLtr && presentation
  // Resolve fields once for this slide without modifying shared master
  // text. A mark in a separate run still depends on the full paragraph.
  const texts = runs.map((run) => {
    const tag = run.localName
    if (tag !== 'r' && tag !== 'fld') {
      if (!['pPr', 'br', 'endParaRPr'].includes(tag)) plain = simpleHan = simpleJapanese = false
      return ''
    }
    const text =
      tag === 'fld' && frame.slide !== undefined && attr(run, 'type')?.toLowerCase() === 'slidenum'
        ? String(frame.slide.number)
        : (get(run, 't')?.textContent ?? '')
    if (text.length > 100000) throw Error('Text run too large')
    if (mathOnly && text.trim()) mathOnly = false
    if (!plain && (!advances || !slideLtr)) return text
    if (/^[ -~]*$/.test(text)) {
      hyphenated ||= ascii && text.includes('-')
      return text
    }
    ascii = false
    if (plain) {
      marks ||= romanMark.test(text)
      degree ||= text.includes('°')
      plain = (!marks || (!!advances && slideLtr)) && romanText.test(text)
    }
    // Meiryo pairs require an ordinary Japanese or Han run, even
    // after unsupported text. YaHei also counts Han inside fields.
    japanese ||= tag === 'r' && japaneseScript.test(text)
    simpleJapanese &&= japaneseText.test(text)
    simpleHan &&= yaheiText.test(text)
    han ||= simpleHan && /\p{Script=Han}/u.test(text)
    return text
  })
  const bidi = !!advances && texts.some((t) => bidiScript.test(t))
  // A missing threshold leaves diagram shaping to the browser.
  // Distinguish it from an explicit zero, which disables kerning.
  let inheritedKern = diagram ? number(defs, 'kern', -1) : 0
  if (advances) {
    // MS-OI29500 §2.1.1399. Ordinary shapes use presentation defaults.
    // Placeholders use the master. Only matching list levels contribute
    // kerning, never defPPr. A present style without a threshold leaves
    // kerning off. A missing XML style implies a 12 pt threshold.
    const [master, defaults] = frame.styles
    const ordinary = frame.slide?.textStyle === 'defaultTextStyle'
    const style = ordinary ? defaults : master
    const sources = defs.filter((_, i) => slideLevel(ps[i], ordinary ? undefined : defaults))
    inheritedKern = number(sources, 'kern', para.namespaceURI && !style ? 1200 : 0)
  }
  let equationAlign: string | undefined
  let breakSize = 0
  let lastLatin: Run | undefined
  for (const [index, r] of runs.entries()) {
    if (['m', 'oMath', 'oMathPara'].includes(r.localName)) {
      const style = runStyle(get(r, 'rPr'), false)
      const expression = get(r, 'oMathPara') ?? get(r, 'oMath') ?? r
      const display = expression.localName === 'oMathPara' || mathOnly
      if (mathOnly) {
        const jc = get(expression, 'oMathParaPr', 'jc')
        const value = Array.from(jc?.attributes ?? []).find((a) => a.localName === 'val')?.value
        equationAlign = value === 'left' ? 'l' : value === 'right' ? 'r' : 'ctr'
      }
      const box = formula(c, expression, style.size, style.ink, {
        fontScale: scale,
        mode: display ? 'display' : 'inline',
        presentation,
        fonts: frame.theme.fonts,
      })
      if (!box.width) continue
      if (box.displaySize) style.size = box.displaySize
      addEquation(style, box)
      continue
    }
    if (r.localName === 'br') {
      // The break also supplies the size of an empty following line
      // when no paragraph-end formatting was saved.
      const row = lines.at(-1)!
      const mark = runStyle(get(r, 'rPr'), false)
      breakSize = mark.size
      if (!row.runs.length) row.height = breakSize
      // The binary reader synthesizes a size-only break without mark formatting.
      if (r.namespaceURI) closeLine(row, mark)
      if (list.reverse || frame.cell) row.manualBreak = true
      newline()
      continue
    }
    if (r.localName !== 'r' && r.localName !== 'fld') continue
    const rp = get(r, 'rPr'),
      latin = runStyle(rp, false),
      asian = runStyle(rp, true)
    // Form captions use their authored font's line metrics even
    // when another face supplies an East Asian glyph.
    if (caption && get(rp, 'latin') && !get(rp, 'ea')) asian.cellFont = latin.font
    const raw = texts[index]
    const typeface = /[\uf000-\uf0ff]/.test(raw)
      ? attr(child([rp, ...defs], 'sym'), 'typeface')
      : undefined
    const content = typeface ? symbolText(raw, typeface) : raw
    // Only the final token needs a lookahead across formatting boundaries.
    let nextChar: string | undefined
    if ((latin.meiryoDigits && /\d$/.test(content)) || (bidi && content.endsWith(' '))) {
      for (let j = index + 1; j < runs.length; j++) {
        if (!['r', 'fld'].includes(runs[j].localName)) break
        nextChar = texts[j][0]
        if (nextChar) break
      }
    }
    // The RTL language and paragraph together suppress Latin pair spacing.
    // An explicit zero also switches off inherited kerning.
    const threshold = num(rp, 'kern', inheritedKern)
    const eligible = threshold > 0 && Math.round(latin.size * 75) >= threshold
    const kern = eligible && !(advances && list.rtl && latin.rtlLanguage)
    // Custom faces in tables retain their own shaping. Keep complex
    // paragraphs on the cell layout path as well.
    const { alias, embedded, family, name } = latin.font.identity
    const regular = !latin.shift && latin.caps !== 'small'
    const plainFace = regular && !alias && !embedded && !latin.font.spacing
    // A Japanese glyph elsewhere in a table paragraph leaves its
    // Latin advances on the same master-unit grid, even across breaks.
    const mixedCell = !!frame.cell && simpleJapanese && /[ -~]/.test(content)
    const simple = (plain || mixedCell) && (!marks || plainFace)
    const device =
      presentation ||
      (simple &&
        !alias &&
        !embedded &&
        frame.theme.fonts &&
        !documentCells(frame.theme.fonts).declaredCss(name))
    if (advances && device) {
      const roman = /[\x20-\x7e\p{Script=Latin}\u00a0°¥·–—‘’“”•…]/u.test(content)
      let marked: boolean | 'mixed' = simple && marks && romanMark.test(content)
      if (
        !plain &&
        simpleHan &&
        family === 'Microsoft YaHei' &&
        plainFace &&
        (roman || content.includes('▪'))
      )
        marked = han ? 'mixed' : /[·▪]/u.test(content)
      if (marked || family === 'Cambria Math' || roman)
        prepareRomanWidths(frame, latin, kern, marked)
    }
    // Tracking follows nominal glyph rounding. Preserve the original
    // shaping path for aliases, embedded faces and complex text.
    const plainLatin =
      (simple ||
        (bidi &&
          plainFace &&
          frame.theme.fonts &&
          !documentCells(frame.theme.fonts).declaredCss(name))) &&
      device &&
      regular
    let widths: GlyphWidths | undefined
    if (
      advances &&
      plainLatin &&
      ((!degree && !marks) ||
        latin.substituteWidths ||
        (!alias &&
          !embedded &&
          frame.theme.fonts &&
          documentCells(frame.theme.fonts).localLatin(latin.font.identity))) &&
      (!latin.font.spacing ||
        latin.substituteWidths ||
        latin.meiryoLatin ||
        (!alias && !embedded && (family === 'MS PGothic' || /^[\x20-\x7e]+$/.test(content))))
    ) {
      widths = advances.get(latin.font.face)
      if (!widths && advances.size < 64) {
        widths = new Map()
        advances.set(latin.font.face, widths)
      }
    }
    // Only mixed Japanese text and all-ASCII paragraphs with a hard
    // hyphen need explicit Meiryo pairs across punctuation and run breaks.
    if (advances && slideLtr && latin.meiryoLatin && plainFace && !typeface) {
      if (plain) latin.kernAscii = kern && !!widths && ascii && hyphenated
      else if (japanese) {
        const fonts = frame.theme.fonts
        if (/[※×–—]/u.test(content) && fonts && !documentCells(fonts).declaredCss(name))
          latin.meiryoMarks = simpleJapanese
        latin.kernAscii =
          kern &&
          /[ -~]/.test(content) &&
          (latin.meiryoMarks || /^[ -~\u2e80-\u9fff\uff00-\uffef]+$/u.test(content))
      }
    }
    // Regular horizontal diagram labels use finer positions than ordinary
    // shapes. Keep vertical text and unstyled labels on the shaping path.
    const label = diagram && threshold >= 0 && (!frame.vertical || frame.vertical === 'horz')
    if (
      (label || (presentation && widths && kern)) &&
      ascii &&
      plainLatin &&
      plainFace &&
      !latin.font.identity.bold &&
      !latin.font.identity.italic &&
      /^(Calibri|Arial)$/i.test(name.trim()) &&
      (!presentation || (frame.theme.fonts && !documentCells(frame.theme.fonts).declaredCss(name)))
    ) {
      latin.latinLayout = label ? 'diagram' : 'shape'
      if (label) widths = new Map()
    }
    const setKerning = widths || (diagram && plainLatin && threshold >= 0)
    if (setKerning) {
      latin.font = { ...latin.font, kerning: kern ? 'normal' : 'none' }
      if (eligible && !kern && plainFace && !latin.meiryoDigits) latin.numericKern = true
      // Suppress optional Latin ligatures independently of pair kerning.
      c.save()
      c.textRendering = 'optimizeSpeed'
    }
    const fonts = frame.theme.fonts
    const slots =
      typeface && advances && fonts ? symbolSlots(fonts, typeface, raw, latin) : undefined
    if (content) lastLatin = latin
    addText(content, latin, asian, nextChar, widths, slots)
    if (setKerning) c.restore()
  }
  const row = finish()
  const endMark = get(para, 'endParaRPr')
  const endStyle = runStyle(endMark, false)
  // Only an empty line takes its size from the paragraph mark.
  // After a manual break a populated line still uses its own runs,
  // even if the mark inherits a larger size from the slide master.
  if (!row.runs.length)
    row.height = !endMark && breakSize && (presentation || frame.cell) ? breakSize : endStyle.size
  else if (endMark) closeLine(row, endStyle)
  // When Japanese text closes a paragraph, an omitted mark keeps the
  // last run's Latin slot, even if only the East Asian slot drew glyphs.
  else if (
    presentation &&
    para.namespaceURI &&
    row.runs.at(-1)?.eastScript === 'Jpan' &&
    lastLatin &&
    !lastLatin.font.identity.alias &&
    !lastLatin.font.identity.embedded
  )
    closeLine(row, lastLatin)
  // As in slide shapes, a line of raised or lowered text uses two
  // thirds of the authored em. Preserve cell shaping and advances.
  if (slideMetrics && frame.cell)
    for (const line of lines) {
      if (!line.runs[0]?.shift || line.fullSizeMark) continue
      if (
        line.runs.every(
          (r) => r.shift && !r.box && !r.font.identity.alias && !r.font.identity.embedded,
        )
      )
        line.height = (line.height * 2) / 3
    }
  const base = lines[0].runs[0] ?? endStyle
  return { lines, base, right, equationAlign }
}

// PowerPoint uses the font cell's ascent fraction. Canvas can report
// different typographic bounds for the same face on different systems.
function baselineRatio(
  frame: TextFrame,
  line: Row,
  cache: Map<string, number>,
  presentation: boolean,
) {
  let primary: Run | undefined
  let shifted: Run | undefined
  let japanese = false
  for (const run of line.runs) {
    if (run.upright || !run.text.trim()) continue
    if (run.shift) {
      const { alias, embedded } = run.font.identity
      if (presentation && !alias && !embedded && (!shifted || run.size > shifted.size))
        shifted = run
    } else {
      if (!primary || run.size > primary.size) primary = run
      japanese ||= run.eastScript === 'Jpan'
    }
  }
  primary ??= shifted
  if (!primary) return
  const basis = primary.cellFont ?? primary.font
  const { identity } = basis
  const selected = metricFace(identity)
  const known = presentation ? textCell(selected) : sourceCell(selected)
  // The font cell sets the baseline fraction, never PowerPoint's pitch.
  const face = known
    ? presentation
      ? known
      : undefined
    : fallbackCell(frame.theme.fonts, identity, basis.face)
  if (face) {
    const ratio = face.ascent / face.leading
    const mark = line.endCell && line.endCell.ascent / line.endCell.leading
    let high = ratio,
      low = ratio
    // On Japanese slides all active slots at the largest em contribute,
    // including spaces. Normalize ascent and descent only once.
    if (
      japanese &&
      presentation &&
      !frame.cell &&
      frame.bodies[0]?.namespaceURI &&
      known &&
      !identity.alias &&
      !identity.embedded
    ) {
      let previous = basis
      for (const run of line.runs) {
        const font = run.cellFont ?? run.font
        if (previous === font || run.shift || run.upright || run.size !== primary.size) continue
        if (!run.text || run.text === '\t' || font.identity.alias || font.identity.embedded)
          continue
        previous = font
        const cell = textCell(font.identity)
        if (!cell) continue
        high = Math.max(high, cell.ascent / cell.leading)
        low = Math.min(low, cell.ascent / cell.leading)
      }
    }
    if (high === low && (mark === undefined || mark === ratio)) return ratio
    const above = Math.max(high * primary.size, (mark ?? 0) * line.height)
    const below = Math.max((1 - low) * primary.size, (1 - (mark ?? 1)) * line.height)
    return above / (above + below)
  }

  // Unnamed or unavailable families retain the rendered stack's bounds.
  const { c } = frame
  const font = basis.face.replace(/[\d.]+px/, '1024px')
  const cached = cache.get(font)
  if (cached !== undefined) return cached
  c.save()
  c.font = readyFont(font, c.canvas)
  const { fontAscent: a, fontDescent: d } = measureBounds(c, 'Hg')
  c.restore()
  if (a === undefined || d === undefined || a <= 0 || d < 0) return
  const ratio = a / (a + d)
  if (cache.size < 128) cache.set(font, ratio)
  return ratio
}

function trimLine(line: Row, keepHighlight: boolean) {
  // Keep the full text for copying. Only the background needs the
  // measured runs through the last highlighted blank.
  let end = line.runs.length
  let trailing = 0
  while (end && /^\s+$/.test(line.runs[end - 1].text)) end--
  if (end < line.runs.length) {
    let text = ''
    let painted = end
    for (let i = end; i < line.runs.length; i++) {
      const run = line.runs[i]
      text += run.text
      trailing += run.width
      if (keepHighlight && run.highlight && run.text !== '\t') {
        painted = i + 1
        line.highlightExtra = trailing
      }
    }
    line.trailing = text
    line.runs.length = painted
    if (painted > end) {
      // Both arrays share the visible runs so justification moves the background too.
      line.highlightRuns = line.runs
      line.runs = line.runs.slice(0, end)
    }
    line.width -= trailing
  }
  return trailing
}

// PowerPoint distributes every character. Justified lines also open
// gaps on either side of East Asian language runs, even in Latin text.
function justifyCell(
  frame: TextFrame,
  line: Row,
  advances: Map<string, GlyphWidths>,
  extra: number,
  dist: boolean,
) {
  const spaceStretch = (r: Run) => (r.text === ' ' ? Math.max(0, r.font.size / 2 - r.width) : 0)
  const runs: Run[] = []
  const gaps: Run[] = []
  let spaceAdjustment = 0
  // Keep each word intact until after wrapping. Retain the advance of
  // its last pair, including kerning across formatting boundaries.
  for (const run of line.runs) {
    // Nominal glyphs already combine ligatures and retain their
    // expanded search text when measured one at a time.
    const text = (run.nominal && run.displayText) ?? run.text
    if ((!dist && !run.characterGaps) || text.length < 2 || !romanText.test(text)) {
      runs.push(run)
      continue
    }
    const widths = run.font.kerning ? advances.get(run.font.face) : undefined
    let remaining = run.width
    let previous: Run | undefined
    let offset = 0
    for (const ch of text) {
      const style = run.nominal ? { ...run, nominal: run.nominal.subarray(offset++) } : run
      const glyph = measureToken(frame.c, ch, style, false, false, widths)
      if (previous) {
        previous.width += tokenKerning(frame, previous, glyph, widths)
        remaining -= previous.width
      }
      runs.push(glyph)
      previous = glyph
    }
    previous!.width = remaining
  }
  if (line.highlightRuns)
    line.highlightRuns = [...runs, ...line.highlightRuns.slice(line.runs.length)]
  line.runs = runs
  for (let i = 0; i < runs.length - 1; i++) {
    const run = runs[i]
    if (dist || run.characterGaps || runs[i + 1].characterGaps || /^\s+$/.test(run.text))
      gaps.push(run)
    spaceAdjustment += spaceStretch(run)
  }
  if (!gaps.length) {
    if ((dist || line.manualBreak) && runs.length) line.left += extra / 2
    return
  }
  // Internal spaces take half an em before distributing the surplus.
  const fraction = spaceAdjustment > extra ? extra / spaceAdjustment : 1
  const gap = Math.max(0, extra - spaceAdjustment) / gaps.length
  for (const run of gaps) run.width += spaceStretch(run) * fraction + gap
  line.width += extra
}

function alignLine(
  frame: TextFrame,
  line: Row,
  align: string,
  width: number,
  last: boolean,
  trailing: number,
  cellAdvances: Map<string, GlyphWidths> | undefined,
  rtlMargin?: number,
  keepBlanks = false,
  space?: { left: number; right: number },
) {
  let extra = width - line.left - line.width
  if (rtlMargin !== undefined) {
    line.left = rtlMargin
    // Authored blanks before a break or paragraph end occupy the
    // RTL start edge. A wrapped separator can also precede a marker.
    const gap = last || line.manualBreak || line.bullet ? Math.min(trailing, Math.max(0, extra)) : 0
    extra -= gap
    if (line.bullet) line.bullet.offset += gap
  } else if (keepBlanks) extra -= trailing
  const shift = align === 'ctr' ? extra / 2 : align === 'r' ? extra : 0
  line.left += shift
  if (extra > 0 && (align === 'dist' || (align === 'just' && !last))) {
    if (
      cellAdvances &&
      !line.runs.some((r) => r.text === '\t' || r.rtlLanguage || bidiScript.test(r.text))
    )
      return justifyCell(frame, line, cellAdvances, extra, align === 'dist')
    const spaces = line.runs.filter((r) => /^\s+$/.test(r.text))
    const gaps = spaces.length && align !== 'dist' ? spaces : line.runs.slice(0, -1)
    for (const r of gaps) r.width += extra / gaps.length
    if (gaps.length) {
      line.width += extra
      extra = 0
    }
  }
  // §21.1.2.1.1 anchorCtr includes the paragraph margins, even when
  // the marker starts inside them. Track the space outside those margins.
  if (space && (line.runs.length || line.bullet)) {
    space.left = Math.min(space.left, shift)
    space.right = Math.min(space.right, extra - shift)
  }
}

// PowerPoint aligns the resolved font cells inside the single-spaced
// line. Move only the ink, after wrapping and superscript reduction.
function alignFonts(frame: TextFrame, line: Row, align: 't' | 'ctr' | 'b', pitch: number) {
  const center = line.inkCenter
  if (center === undefined) return
  for (const run of line.runs) {
    const { identity, face, size } = run.cellFont ?? run.font
    const cell =
      (frame.cell ? tableCjkCell(run, frame.theme.fonts) : undefined) ??
      textCell(metricFace(identity)) ??
      fallbackCell(frame.theme.fonts, identity, face, null)
    if (!cell) continue
    const ascent = size * cell.ascent
    const descent = size * (cell.leading - cell.ascent)
    if (align === 't') run.shift += center + pitch / 2 - ascent
    else if (align === 'ctr') run.shift += center - (ascent - descent) / 2
    // For bottom alignment, center each descender in the line descent.
    else run.shift += (descent - (pitch / 2 - center)) / 2
  }
}

export function isSlideShape(frame: TextFrame) {
  const body = frame.bodies[0]
  if (!body || frame.cell) return false
  // The binary reader builds unnamespaced slide parts. Use the part
  // root so table measurement and painting resolve the same slide rules.
  return body.namespaceURI
    ? body.namespaceURI.includes('/presentationml/')
    : ['sld', 'sldMaster'].includes(body.ownerDocument.documentElement.localName)
}

// Excel rounds ascent, descent, external leading and each East Asian
// margin separately to 1/200 pt after scaling.
function worksheetCell(identity: FontIdentity, size: number) {
  if (identity.alias || identity.embedded) return
  // Bold on the base Mincho family retains its regular cell.
  const cell = identity.family === 'Yu Mincho Demibold' ? windowsCell(identity) : textCell(identity)
  if (!cell) return
  const unit = (n: number) => Math.round(n * size * 150 + 1e-9) / 150
  const asian = asianMetrics(identity)
  const pad = asian ? unit(0.15 * cell.leading) : 0
  const extra = asian ? 0 : unit(cell.externalLeading ?? 0)
  return { above: unit(cell.ascent) + extra + pad, below: unit(cell.leading - cell.ascent) + pad }
}

// Diagram and worksheet lines combine the largest resolved distances
// on either side of the baseline. External leading precedes the ink.
function fontLine(frame: TextFrame, line: Row, base: Run, worksheet: boolean) {
  // A worksheet mark uses its own face with the closing run's em.
  // It can extend the descent even when a larger run sets the ascent.
  const last = line.runs.at(-1)
  const mark = line.worksheetMark && worksheetCell(line.worksheetMark, last?.size ?? line.height)
  if (!last && mark) return { leading: mark.above + mark.below, descent: mark.below }
  let above = mark?.above ?? 0,
    below = mark?.below ?? 0
  let previous: Run | undefined
  for (const run of line.runs.length ? line.runs : [base]) {
    if (run.box) return
    if (previous?.font === run.font && previous.size === run.size) continue
    previous = run
    const { identity, face } = run.font
    const size = line.runs.length ? run.size : line.height || run.size
    if (worksheet) {
      const cell = worksheetCell(run.cellFont?.identity ?? identity, size)
      if (!cell) return
      above = Math.max(above, cell.above)
      below = Math.max(below, cell.below)
      continue
    }
    const selected = metricFace(identity)
    const asian = selected.embedded?.eastAsianUnits
      ? eastAsianCell(selected.embedded)
      : asianMetrics(selected)
    const cell: DesignCell | undefined =
      asian ?? textCell(selected) ?? fallbackCell(frame.theme.fonts, identity, face, null)
    if (!cell) return
    above = Math.max(above, size * (cell.ascent + (cell.externalLeading ?? 0)))
    below = Math.max(below, size * (cell.leading - cell.ascent))
  }
  return { leading: above + below, descent: below }
}

export const singleSpacing = 1.2

export function layoutText(
  frame: TextFrame,
  scale: number,
  anchorCtr = false,
  captionHeight?: number,
) {
  const { bodies, styles, c, width, fit } = frame
  const body = bodies[0]
  const rows: Row[] = []
  const presentation = isSlideShape(frame)
  const horizontal = !frame.vertical || frame.vertical === 'horz'
  const diagram = horizontal && isDiagramText(frame)
  const worksheet = isWorksheetText(frame)
  // PowerPoint tables share slide metrics and horizontal Latin advances.
  // Paragraph layout still uses the available width of each cell.
  const table =
    !!frame.cell?.ownerDocument?.documentElement.namespaceURI?.includes('/presentationml/')
  const slideMetrics = presentation || (horizontal && table)
  const verticalTable = table && frame.vertical === 'eaVert'
  const space = presentation && anchorCtr ? { left: Infinity, right: Infinity } : undefined
  const report = fontWarnings(
    frame.theme.fonts,
    slideMetrics || diagram || worksheet ? textCell : sourceCell,
  )
  // Keep measurements local to this layout and its resolved font aliases.
  const advances = slideMetrics && horizontal ? new Map<string, GlyphWidths>() : undefined
  const pptFit = fit && presentation
  const reduction = percentage(fit, 'lnSpcReduction', 0)
  let y = 0,
    endAdjustment = 0,
    after = 0
  const counters = new Map<number, number>()
  const metrics = new Map<string, number>()
  c.textAlign = 'left'
  c.textBaseline = 'alphabetic'
  c.direction = 'ltr'
  const lists = [...bodies.map((b) => get(b, 'lstStyle')), ...styles]
  for (const [paragraph, para] of children(body, 'p').entries()) {
    const properties = paragraphProperties(para, lists, presentation)
    const { pp, key, level, ps } = properties
    const list = listLayout(frame, properties, counters, presentation, worksheet)
    const { lines, base, right, equationAlign } = wrapParagraph(
      frame,
      para,
      properties,
      scale,
      list,
      presentation,
      slideMetrics,
      advances,
      captionHeight !== undefined,
    )
    // Standalone slide math owns its justification, even if the text
    // paragraph has an explicit alignment of its own.
    const paragraphAlign = prop(
      [pp, get(bodies[0], 'lstStyle', key), get(bodies[0], 'lstStyle', 'defPPr')],
      'algn',
    )
    const align =
      (presentation && equationAlign ? equationAlign : (paragraphAlign ?? equationAlign)) ??
      prop(ps, 'algn') ??
      'l'
    // When both are centered, PowerPoint includes a trailing blank
    // of about .224 em in the centering width, outside the formula.
    const centeredEquation = presentation && equationAlign === 'ctr' && paragraphAlign === 'ctr'
    // A centered, unbulleted RTL block includes the separator at its
    // first word wrap when centering all lines of the paragraph.
    const wrapEnd =
      list.reverse && !list.marker && align === 'ctr'
        ? lines.find((line, i) => !line.manualBreak && i + 1 < lines.length)?.runs.at(-1)
        : undefined
    const separator = wrapEnd?.text === ' ' ? wrapEnd.width : 0
    // PowerPoint measures percentage gaps from the adjacent line's scaled
    // single spacing, before line spacing overrides or autofit reduction.
    const cells =
      diagram || worksheet ? lines.map((line) => fontLine(frame, line, base, worksheet)) : undefined
    const gapBase = (index: number) =>
      cells?.at(index)?.leading ??
      (lines.at(index)!.height || base.size) * (slideMetrics ? singleSpacing : 1)
    // Title and body placeholders use master spacing. Ordinary shapes
    // and footers use presentation defaults. Only matching levels apply.
    const kind = para.namespaceURI && frame.slide?.textStyle
    const master = kind === 'titleStyle' || kind === 'bodyStyle'
    const levels = kind ? ps.filter((p) => slideLevel(p, master ? styles[1] : styles[0])) : ps
    const fontAlign =
      (slideMetrics && horizontal) || verticalTable
        ? prop(kind ? levels : levels.filter((p) => p?.localName !== 'defPPr'), 'fontAlgn')
        : undefined
    const missingMaster = master && !styles[0]
    if (rows.length) {
      // The implicit body style adds 10 pt before level one and 5 pt
      // before deeper levels, independent of the previous paragraph.
      const before = missingMaster && kind === 'bodyStyle' ? (level === 0 ? 10 : 5) / 0.75 : 0
      y += after + spacing(child(levels, 'spcBef'), gapBase(0), before)
    }
    // Missing styles start at 90% for body levels and first-level
    // titles. An explicit empty style retains normal single spacing.
    const lineSpacing = child(levels, 'lnSpc')
    const compact = missingMaster && !lineSpacing && (kind === 'bodyStyle' || level === 0)
    // Subtract percentage points from relative spacing only (ISO 29500
    // §21.1.2.1.3). Point spacing and paragraph gaps remain independent.
    const relative =
      (compact || (pptFit && reduction)) && !get(lineSpacing, 'spcPts')
        ? Math.max(0, percentage(get(lineSpacing, 'spcPct'), 'val', compact ? 0.9 : 1) - reduction)
        : undefined
    for (const [index, line] of lines.entries()) {
      const size = line.height || base.size
      const cell = cells?.[index]
      const natural = cell?.leading ?? size * singleSpacing
      const advance =
        relative === undefined
          ? spacing(lineSpacing, natural, natural) * (pptFit ? 1 : 1 - reduction)
          : natural * relative
      endAdjustment = 0
      const hasEquation = line.runs.some((r) => r.box)
      let below = size * (presentation && hasEquation ? 0.25 : 0.24)
      let above = advance - below
      if (hasEquation) {
        // Formula boxes have explicit ascent/descent; keep their own baseline.
        for (const r of line.runs)
          if (r.box) {
            const factor = r.width / r.box.width
            above = Math.max(above, r.box.above * factor)
            below = Math.max(below, r.box.below * factor)
          }
      } else if (verticalTable || (presentation && frame.vertical === 'eaVert')) {
        // Upright runs share the column axis. Expanded pitch precedes
        // the column. Compression removes one quarter at its far side.
        line.columnCenter = natural / 2 - below + Math.min(0, advance - natural) / 4
        if (verticalTable && frame.output) {
          const column = { pitch: natural, align: fontAlign }
          for (const r of line.runs)
            if (!r.shift) r.verticalOrigin = verticalOrigin(r.font.identity, r.size, column)
        }
      } else if (horizontal) {
        const ratio = cell
          ? 1 - cell.descent / natural
          : baselineRatio(frame, line, metrics, slideMetrics)
        if (ratio !== undefined) {
          const descent = natural * (1 - ratio)
          line.inkCenter = natural * (ratio - 0.5)
          if (slideMetrics || cell) {
            // In expanded lines Office reserves at least a quarter of the
            // pitch below the baseline. In compressed lines it reserves at
            // most that much. The terminal box retains the font descent,
            // capped at one quarter of the single-spaced cell.
            // The alignment reference is the top, center or midpoint of
            // the descent. Use the space below that reference to decide
            // how much of a custom line pitch belongs to the final line.
            const tail =
              fontAlign === 't'
                ? natural
                : fontAlign === 'ctr'
                  ? natural / 2
                  : fontAlign === 'b'
                    ? descent / 2
                    : descent
            const quarter = advance / 4
            if (
              (advance > natural + 1e-9 && quarter > tail) ||
              (advance < natural - 1e-9 && quarter < tail)
            )
              endAdjustment = Math.min(tail, natural / 4) - quarter
            below = Math.min(advance / 2, descent - endAdjustment)
          } else {
            const extra = get(lineSpacing, 'spcPts') ? 0 : Math.max(0, advance - natural) / 2
            below = Math.min(advance / 2, descent + extra)
          }
          above = advance - below
        }
      }
      // Form captions center only the lines that fit. Keep the first
      // line in a shallow box and let its canvas clip the ink.
      if (
        captionHeight !== undefined &&
        rows.length &&
        y + above + below + endAdjustment > captionHeight
      )
        return { rows, x: 0, y }
      line.top = y + above
      y += above + below
      // Remove logical trailing blanks before ordering the ink. Distribute
      // spacing between visual neighbors, never after the final glyph.
      const trailing = trimLine(line, horizontal && !!frame.output)
      if (slideMetrics && horizontal && frame.output) orderLine(frame, line, list.rtl)
      alignLine(
        frame,
        line,
        align,
        width - right - separator - (centeredEquation ? size * 0.224 : 0),
        line === lines.at(-1),
        trailing,
        frame.cell && !list.rtl && !hasEquation ? advances : undefined,
        list.reverse ? right : undefined,
        presentation && !frame.wrap && align === 'ctr',
        space,
      )
      if (fontAlign === 't' || fontAlign === 'ctr' || fontAlign === 'b')
        alignFonts(frame, line, fontAlign, natural)
      // Only the finished runs reveal which script slots were selected.
      // Include shifted and vertical text even without a baseline face.
      if (report) {
        if (line.bullet && !line.bullet.symbolHeight) report(line.bullet.font)
        for (const run of line.runs) if (run.text.trim()) report(run.font)
      }
      line.paragraph = paragraph
      rows.push(line)
    }
    after = spacing(child(levels, 'spcAft'), gapBase(-1))
  }
  // A single shift preserves relative positions across mixed alignments.
  const x = space && space.left < Infinity ? (space.right - space.left) / 2 : 0
  // Only the final line affects the block anchor. Intermediate lines
  // always consume their full authored pitch.
  return { rows, x, y: y + endAdjustment }
}
