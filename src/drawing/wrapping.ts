import { attr, children, num, px, yes, type NodeRef } from '../container/package.js'
import type { Formula } from './math.js'
import {
  apply,
  child,
  east,
  number,
  numericAdvance,
  prop,
  type Row,
  type Run,
  type TextFrame,
  type listLayout,
} from './typography.js'

// A full-width substitute loses Meiryo UI's proportional kana. Measure
// the actual CSS stack without tracking before using script averages.
function fullWidthKana(c: TextFrame['c'], font: string) {
  c.save()
  c.font = font.replace(/[\d.]+px/, '256px')
  c.letterSpacing = '0px'
  const full = Array.from('かなカナ').every(
    (ch) => Math.abs(c.measureText(ch).width - 256) < 1 / 64,
  )
  c.restore()
  return full
}

// Changing the generic tail must change the primary-only measurement.
// Only Noto Sans CJK JP has a measured Roman deficit. Verify the resolved
// stack matches that actual face independently of the generic tail.
function narrowFallback(c: TextFrame['c'], font: string, digits: boolean) {
  const probe = font.replace(/[\d.]+px/, '256px')
  const primary = probe.split(',', 1)[0]
  const sample = digits ? '0123456789' : 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
  c.save()
  c.letterSpacing = '0px'
  function measure(face: string) {
    c.font = face
    return c.measureText(sample).width
  }
  const width = measure(probe)
  const missing = measure(primary + ', monospace') !== measure(primary + ', sans-serif')
  const noto = primary.replace(/"[^"]+"$/, '"Noto Sans CJK JP"')
  const narrow =
    missing &&
    (digits
      ? width < 10 * 256 * 0.621
      : width === measure(noto + ', monospace') && width === measure(noto + ', sans-serif'))
  c.restore()
  return narrow
}

function numericBoundary(ch?: string) {
  return !ch || /\s/.test(ch) || east.test(ch)
}

function kanaAdvance(ch: string) {
  if (/[ぁ-ゖゝ-ゟ]/u.test(ch)) return 0.782
  if (ch === 'ー') return 0.813
  if (/[ァ-ヺヽ-ヿ]/u.test(ch)) return 0.743
  if (ch === '、' || ch === '。') return 0.672
  if (ch === '「' || ch === '」' || ch === '・') return 0.5
  return 1
}

// Use the conservative end of the measured Roman deficit. Added
// tracking is optional: never spend space needed by the fitted text.
const romanText = (text: string) => /^[!-~]+$/.test(text) && /[a-z]/.test(text)
function romanDeficit(text: string, width: number, tracking: number) {
  if (!romanText(text)) return 0
  return Math.max(0, width - tracking * text.length) * 0.04
}

function recoverTracking(c: TextFrame['c'], row: Row, available: number) {
  let spare = available - row.left - row.width
  if (spare <= 0) return
  let wanted = 0
  for (const run of row.runs) {
    if (run.text === '\t') return // Preserve tab stops and aligned fields.
    if (run.meiryoLatin)
      wanted += romanDeficit(run.displayText ?? run.text, run.width, run.tracking)
  }
  if (!wanted) return
  const share = Math.min(1, spare / wanted)
  for (const run of row.runs) {
    if (!run.meiryoLatin) continue
    const text = run.displayText ?? run.text
    const extra = romanDeficit(text, run.width, run.tracking) * share
    if (!extra) continue
    const tracking = run.tracking + extra / text.length
    const scale = apply(c, { ...run, tracking })
    const width = c.measureText(text).width / scale
    const delta = width - run.width
    if (delta > 0 && delta <= spare + 1e-9) {
      run.tracking = tracking
      run.width = width
      row.width += delta
      spare -= delta
    }
  }
}

// Canvas can truncate a fractional em to 1/64 px before measuring.
// For untracked slide Latin, normalize both isolated and shaped widths
// from the same large em before rounding. Keep painting at the run size.
function measurementRatio(c: TextFrame['c'], style: Run, widths?: Map<string, number>) {
  if (!widths || Number.isInteger(style.size * 64)) return 1 / apply(c, style)
  c.font = style.font.replace(/[\d.]+px/, '2048px')
  c.letterSpacing = '0px'
  return style.size / 2048
}

// PowerPoint advances simple Latin glyphs in eighths of a point (six
// steps per CSS pixel). Round isolated advances, then restore the shaping
// difference of the intact token. Never split ligatures for painting.
function advance(c: TextFrame['c'], text: string, ratio: number, widths?: Map<string, number>) {
  if (!widths) return c.measureText(text).width * ratio
  const toEighths = ratio * 6
  let units = 0,
    natural = 0
  for (const ch of text) {
    let width = widths.get(ch)
    if (width === undefined) {
      width = c.measureText(ch).width
      if (widths.size < 256) widths.set(ch, width)
    }
    units += Math.round(width * toEighths)
    natural += width
  }
  const shaping = text.length === 1 ? 0 : c.measureText(text).width - natural
  return units / 6 + shaping * ratio
}

// Measure the same parts we paint, including punctuation boundaries.
function tokenWidth(
  c: TextFrame['c'],
  token: string,
  parts: string[],
  style: Run,
  recover: boolean,
  widths?: Map<string, number>,
) {
  if (!recover && !address(token)) return
  const ratio = measurementRatio(c, style, widths)
  let width = 0
  for (const part of parts) {
    const glyphs = style.caps === 'all' ? part.toUpperCase() : part
    const length = advance(c, glyphs, ratio, widths)
    width += length
    if (recover) width += romanDeficit(glyphs, length, style.tracking)
  }
  return width
}

function address(token: string) {
  if (!/^https?:\/\//i.test(token)) return false
  try {
    new URL(token)
    return true
  } catch {
    return false
  }
}

function measureToken(
  c: TextFrame['c'],
  token: string,
  style: Run,
  asian: boolean,
  approximate: boolean,
  widths?: Map<string, number>,
): Run {
  if (style.numericAdvance) {
    let width = 0
    for (const ch of token) width += numericAdvance(style, ch)
    return { ...style, text: token, width }
  }
  // DrawingML capitalization changes glyphs and advances only. Keep
  // original text for search, including one-to-many case mappings.
  const displayText = style.caps === 'all' ? token.toUpperCase() : undefined
  const factor = measurementRatio(c, style, widths)
  const measured = style.upright
    ? style.size + style.tracking
    : advance(c, displayText ?? token, factor, widths)
  // Canvas can quantize font sizes to 1/64 px. Restore full-em advances
  // before accumulating widths, without widening proportional glyphs.
  const em = style.size + style.tracking
  const full = asian && Math.abs(measured - em) < 1 / 64
  const ratio = approximate && full ? kanaAdvance(token) : 1
  const glyphLimit = ratio < 1 ? Math.max(0, style.size * ratio + style.tracking) : undefined
  const len = glyphLimit ?? (full ? em : measured)
  return { ...style, text: token, displayText, width: len, glyphLimit }
}

const opening = /^[「『【〔（〈《［｛]$/u
function carryGlyph(row: Row, token: string, len: number, room: number) {
  // Move the preceding glyph with a Japanese closing mark, or
  // carry an opening bracket to the start of the following line.
  const last = row.runs.at(-1)!
  const carry =
    row.runs.length > 1 &&
    !last.box &&
    (opening.test(last.text) ||
      (/^[、。，．！？：；）〕］｝〉》」』】々ーぁぃぅぇぉゃゅょっァィゥェォャュョッ]$/u.test(
        token,
      ) &&
        east.test(last.text))) &&
    last.width + len <= room + 1e-9
  if (!carry) return

  row.runs.pop()
  row.width -= last.width
  if (row.height === last.size) row.height = row.runs.reduce((m, r) => Math.max(m, r.size), 0)
  return last
}

function paragraphTabs(ps: NodeRef[]) {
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
    const stop = tab ? px(num(tab, 'pos')) : (Math.floor(current / defaultTab) + 1) * defaultTab
    const align = attr(tab, 'algn') ?? 'l'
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
) {
  const { c, width, wrap, vertical, styles } = frame
  const pp = ps[0]
  const { marker, margin, right, firstLeft } = list
  // Outside Japanese line endings, only body placeholders inherit hanging
  // punctuation from the master body style.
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
  const slideHorizontal = (presentation || !!frame.cell) && (!vertical || vertical === 'horz')
  const japaneseLineRules = slideHorizontal
  const japaneseHang = japaneseLineRules
    ? (prop(
        ps.filter((n) => n?.localName !== 'defPPr'),
        'hangingPunct',
      ) ?? '1')
    : undefined
  const eastBreaks = yes(prop(ps, 'eaLnBrk') ?? '1')
  const room = width - right - margin
  const splitLatin = yes(prop(ps, 'latinLnBrk'))
  const makeRow = (x: number): Row => ({ runs: [], left: x, width: 0, height: 0, top: 0 })
  let row = makeRow(firstLeft)
  const lines = [row]
  const tabs = paragraphTabs(ps)
  const newline = () => {
    tabs.finish(row)
    row = makeRow(margin)
    lines.push(row)
  }
  function breakBefore(token: string, len: number, kinsoku: boolean) {
    const last = kinsoku ? carryGlyph(row, token, len, room) : undefined
    newline()
    if (last) {
      row.runs.push(last)
      row.width = last.width
      row.height = last.size
    }
  }
  // A formatting change is not a word boundary. Only revisit the tail
  // on overflow, retaining its exact advances, ink and search text.
  function carryWord(token: string, len: number) {
    if (!/^[\p{Script=Latin}\p{M}\p{Nd}]/u.test(token)) return false
    let start = row.runs.length
    let advance = 0
    while (start) {
      const prev = row.runs[start - 1]
      if (prev.box || !/[\p{Script=Latin}\p{M}\p{Nd}]$/u.test(prev.text)) break
      advance += prev.width
      if (advance + len > room + 1e-9) return false
      start--
      if (!/^[\p{Script=Latin}\p{M}\p{Nd}]/u.test(prev.text)) break
    }
    if (!start || start === row.runs.length) return false
    const tail = row.runs.splice(start)
    row.width -= advance
    row.height = row.runs.reduce((max, run) => Math.max(max, run.size), 0)
    newline()
    row.runs = tail
    row.width = advance
    row.height = tail.reduce((max, run) => Math.max(max, run.size), 0)
    return true
  }
  function addEquation(style: Run, box: Formula) {
    const length = Math.min(box.width, Math.max(1, width - margin - right))
    if (wrap && row.runs.length && row.left + row.width + length > width - right) newline()
    row.runs.push({ ...style, box, width: length })
    row.width += length
    row.height = Math.max(row.height, style.size)
  }
  let inAddress = false
  let elastic = false
  function addText(
    content: string,
    latin: Run,
    asian: Run,
    terminal: boolean,
    nextChar?: string,
    widths?: Map<string, number>,
  ) {
    if (!row.runs.length) inAddress = false
    const japanese = asian.eastScript === 'Jpan' || /[ぁ-ヿ]/u.test(content)
    if (japanese) asian.eastScript = 'Jpan'
    if (marker && !lines[0].bullet && content.trim())
      list.attach(lines[0], east.test(content[0]) ? asian : latin, asian.eastScript)
    if (latin.meiryoLatin) {
      latin.meiryoLatin =
        slideHorizontal &&
        latin.caps !== 'all' &&
        /[a-z]/.test(content) &&
        narrowFallback(c, latin.font, false)
      elastic ||= latin.meiryoLatin
    }
    const approximate =
      japaneseLineRules &&
      asian.meiryoUI &&
      !asian.shift &&
      japanese &&
      fullWidthKana(c, asian.font)
    const kinsoku =
      (japanese || (frame.cell && row.runs.at(-1)?.eastScript === 'Jpan')) && eastBreaks
    const end = terminal ? content.trimEnd().length : -1
    let numeric: Run | undefined
    let offset = 0
    const add = (token: string, style: Run, split = true) => {
      const measured = measureToken(
        c,
        token,
        style,
        style === asian,
        !!approximate,
        style === latin ? widths : undefined,
      )
      const len = measured.width
      const next = row.left + row.width + len
      if (wrap && next > width - right + 1e-9 && !/^\s+$/.test(token)) {
        if (split && token.length > 1 && (splitLatin || len > room)) {
          for (const letter of token) add(letter, style, false)
          return
        }
        // Let one Japanese stop or comma finish an otherwise fitting line.
        // Keep its full advance for painting and selection.
        const canHang =
          japaneseHang !== undefined &&
          (token === '。' || token === '、') &&
          (japanese || row.runs.at(-1)?.eastScript === 'Jpan')
            ? yes(japaneseHang) &&
              row.left + row.width <= width - right + 1e-9 &&
              (!frame.cell || (offset === end && next <= width + frame.rightInset + 1e-9))
            : hang && /^[，。！？、：；）】》」』,.!?]$/.test(token)
        if (row.runs.length && !canHang) {
          const join =
            slideHorizontal && !splitLatin && split && (style === latin || style === numeric)
          if (!join || !carryWord(token, len)) breakBefore(token, len, !!kinsoku)
        }
      }
      row.runs.push(measured)
      row.width += len
      row.height = Math.max(row.height, style.size)
    }
    for (const token of content.match(
      /\n|[^\s\u2e80-\u9fff\uac00-\ud7ff\uf900-\ufaff\uff00-\uffef]+|./gu,
    ) ?? []) {
      offset += token.length
      // An internationalized URL may span East Asian tokens and styled runs.
      if (inAddress) inAddress = !/^\s/.test(token)
      else if (token.includes('://')) inAddress = true
      if (token === '\n') newline()
      else if (token === '\t') tabs.insert(row, latin)
      else if (vertical === 'wordArtVert') {
        for (const glyph of token) add(glyph, asian)
      } else if (east.test(token)) add(token, asian)
      else {
        // Break after separators, keeping decimal and thousands marks in numbers.
        const parts = token.split(/(?<=[-/;!?])|(?<=[.,:])(?=\p{L})/u)
        if (presentation && wrap && row.runs.length) {
          const last = row.runs.at(-1)!
          // In cells and proportional UI text use only leftover space.
          // In regular text allow the conservative advance at a word break
          // only when the complete token fits on a fresh line.
          const recover =
            latin.meiryoLatin &&
            !latin.meiryoUI &&
            !splitLatin &&
            /^[^\S\t]$/u.test(last.text) &&
            romanText(token)
          const span = tokenWidth(c, token, parts, latin, !!recover, widths)
          if (span !== undefined && row.left + row.width + span > width - right + 1e-9) {
            // The opener may be in a preceding Japanese run. If the pair
            // cannot fit, allow ordinary URL segment breaks instead.
            const carry =
              eastBreaks && (japanese || last.eastScript === 'Jpan') && opening.test(last.text)
            if (span + (carry ? last.width : 0) <= room + 1e-9) breakBefore(token, span, carry)
          }
        }
        // Classify before splitting on slash so address paths never qualify.
        let style = latin
        if (
          slideHorizontal &&
          latin.meiryoDigits &&
          /^\d+(?:[.:/]\d+)*$/.test(token) &&
          !inAddress &&
          numericBoundary(row.runs.at(-1)?.text.at(-1)) &&
          numericBoundary(content[offset] ?? nextChar)
        ) {
          numeric ??= narrowFallback(c, latin.font, true)
            ? { ...latin, numericAdvance: true }
            : latin
          style = numeric
        }
        for (const part of parts) add(part, style)
      }
    }
  }
  function finish() {
    tabs.finish(row)
    if (elastic) for (const line of lines) recoverTracking(c, line, width - right)
    return row
  }
  return { lines, japaneseLineRules, addText, addEquation, newline, finish }
}
