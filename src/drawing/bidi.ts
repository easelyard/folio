import { measureToken } from './tokenMetrics.js'
import { arialBidiUnits } from '../fonts/bidiMetrics.js'
import { documentCells } from '../fonts/fallback.js'
import { measureAdvance } from '../render/advances.js'
import { bidiScript, browserOrder, joinedForms } from '../render/bidi.js'
import type { Row, Run, TextFrame } from './typography.js'

// A terminal joining control must be shaped under the same base
// direction as the paint call, even in a left-to-right paragraph.
function shape(frame: TextFrame, run: Run, text: string) {
  const {
    c,
    theme: { fonts },
  } = frame
  const { font } = run
  c.save()
  try {
    c.fontKerning = 'auto'
    c.textRendering = 'auto'
    c.direction = 'rtl'
    const measured = measureAdvance(c, text, font)
    if (
      fonts &&
      !font.identity.italic &&
      !font.spacing &&
      !run.shift &&
      !run.caps &&
      !fonts.has('liberation sans') &&
      /^Arial$/i.test(font.identity.name.trim()) &&
      documentCells(fonts).missingArialBidi(font.identity)
    ) {
      const units = arialBidiUnits(text, font.identity.bold)
      if (units && measured.advance > 0) {
        const width = (units * font.size) / 2048
        return {
          ...measured,
          advance: width,
          end: width,
          inkScale: width / measured.advance,
          inkAdvance: width,
        }
      }
    }
    return measured
  } finally {
    c.restore()
  }
}

export function scriptWidth(frame: TextFrame, run: Run) {
  if (run.displayText || run.reduced || run.upright) return
  if (run.font.kerning) run.font = { ...run.font, kerning: undefined }
  run.rtlInk = true
  run.measured = shape(frame, run, run.text)
  run.width = run.measured.advance
}

// Test a join while fitting, then commit only if both pieces share a line.
export function joinText(frame: TextFrame, left: Run, right: Run) {
  if (!left.rtlInk || !right.rtlInk || left.font.spacing || right.font.spacing) return
  const forms = joinedForms(
    left.text,
    right.text,
    left.font.face === right.font.face,
    left.displayText,
  )
  if (!forms) return
  const first = shape(frame, left, forms.left)
  const second = shape(frame, right, forms.right)
  const before = first.advance - left.width
  return {
    delta: before + second.advance - right.width,
    apply() {
      left.measured = first
      left.displayText = forms.left
      left.width = first.advance
      right.measured = second
      right.displayText = forms.right
      right.width = second.advance
      return before
    },
  }
}

type Kind = 'l' | 'r' | 'number' | 'gap'
type Part = { run: Run; kind: Kind }
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
function classify(text: string): Kind {
  if (/^\p{Nd}/u.test(text)) return 'number'
  if (bidiScript.test(text) && /[\p{L}\p{M}\p{Bidi_Control}]/u.test(text)) return 'r'
  return /\p{L}/u.test(text) ? 'l' : 'gap'
}

// Keep graphemes and calibrated glyph sequences intact. A single token can
// contain a decimal, a Latin identifier and punctuation with different levels.
function pieces(frame: TextFrame, run: Run, parts: Part[]) {
  const { text } = run
  const spans: { kind: Kind; end: number }[] = []
  if (
    (run.rtlLanguage || run.rtlInk) &&
    text.length > 1 &&
    text.length <= 4096 &&
    run.displayText === undefined &&
    !run.reduced &&
    !run.meiryoWidths &&
    !run.digits &&
    !run.nominal
  ) {
    for (const { segment, index } of graphemes.segment(text)) {
      const kind = classify(segment)
      const previous = spans.at(-1)
      const end = index + segment.length
      if (previous?.kind === kind && kind !== 'gap') previous.end = end
      else spans.push({ kind, end })
      if (spans.length > 256) break
    }
  }
  if (spans.length < 2 || spans.length > 256) {
    parts.push({ run, kind: classify(text) })
    return
  }
  const start = parts.length
  let width = 0,
    offset = 0
  for (const { kind, end } of spans) {
    const fragment = measureToken(frame.c, text.slice(offset, end), run, false, false)
    if (kind === 'r') scriptWidth(frame, fragment)
    offset = end
    width += fragment.width
    parts.push({ run: fragment, kind })
  }
  // Do not change line length or take extra room from justification.
  if (width > 0) {
    for (let i = start; i < parts.length; i++) parts[i].run.width *= run.width / width
  }
}

function isolate(frame: TextFrame, parts: Part[], rtl: boolean) {
  if (typeof document === 'undefined' || !document.body?.isConnected || parts.length > 256) return
  // Bound synchronous layout probes per frame. Detached canvases and
  // longer explicit embeddings retain the same script-based fallback.
  const cost = 128 + parts.length * 8 + parts.reduce((sum, p) => sum + p.run.text.length, 0)
  frame.bidiBudget ??= 32768
  if (cost > frame.bidiBudget) return
  frame.bidiBudget -= cost
  const host = document.createElement('div')
  try {
    host.inert = true
    host.style.cssText =
      'all:initial!important;position:fixed!important;visibility:hidden!important;contain:strict!important;pointer-events:none!important;opacity:0!important;overflow:hidden!important;width:0!important;height:0!important'
    const root = host.attachShadow({ mode: 'closed' })
    document.body.appendChild(host)
    return browserOrder(
      parts.map((p) => p.run.text),
      rtl,
      root,
    )?.map((i) => parts[i].run)
  } catch {
    return
  } finally {
    host.remove()
  }
}

// In a right-to-left language, a bracketed span that starts in
// right-to-left context can carry an override into following Latin text.
// A decimal retains its internal order even in that override.
function bracketSpans(parts: Part[]) {
  const pairs: Record<string, string> = { '(': ')', '[': ']', '{': '}' }
  const latin = /^[\p{Script=Latin}\p{M}]+$/u
  const separator = /^[\s.\p{Pd}]$/u
  let open = -1,
    prior: Kind = 'r',
    before: Kind = 'r',
    interior: Kind = 'gap'
  for (let i = 0; i < parts.length; i++) {
    const { run, kind } = parts[i]
    if (!run.rtlLanguage) {
      open = -1
      prior = kind
      continue
    }
    if (/^\p{Ps}$/u.test(run.text)) {
      open = i
      before = prior
      interior = 'gap'
    } else if (/^\p{Pe}$/u.test(run.text) && open >= 0) {
      let end = i + 1
      while (parts[end]?.run.rtlLanguage && separator.test(parts[end].run.text)) end++
      // A Latin label inside a right-to-left stretch and a number
      // inside a Latin stretch switch direction at the closing bracket.
      // A numeric suffix does not change the direction of the label.
      if (
        pairs[parts[open].run.text] === run.text &&
        (before === 'l' ? interior === 'number' : interior === 'l') &&
        parts[end]?.kind === 'l' &&
        latin.test(parts[end].run.text) &&
        parts[end].run.rtlLanguage
      ) {
        while (
          end < parts.length &&
          parts[end].run.rtlLanguage &&
          (separator.test(parts[end].run.text) || latin.test(parts[end].run.text))
        )
          end++
        for (let j = open + 1; j < end; j++) {
          const part = parts[j]
          if (
            part.kind !== 'l' ||
            part.run.displayText !== undefined ||
            part.run.reduced ||
            part.run.nominal ||
            !latin.test(part.run.text)
          )
            continue
          part.kind = 'r'
          part.run.displayText = Array.from(graphemes.segment(part.run.text), (g) => g.segment)
            .reverse()
            .join('')
        }
        i = end - 1
      }
      open = -1
    } else if (kind !== 'gap') {
      if (open >= 0 && (interior === 'gap' || interior === 'number')) interior = kind
      prior = kind
    }
  }
}

// PowerPoint separates Latin and numeric spans even when both read
// left-to-right. Keep numeric separators together across color changes.
function resolve(parts: Part[], rtl: boolean, arabic: boolean) {
  const base = rtl ? 'r' : 'l'
  // Leading punctuation follows the run's writing system. The paragraph
  // direction determines how the resulting spans are ordered.
  let prev: Kind = parts[0]?.run.rtlLanguage ? 'r' : base,
    strong: Kind = base,
    pending = 0
  for (let i = 0; i <= parts.length; i++) {
    const part = parts[i]
    // With a Western language tag, a numeral or punctuation mark
    // starts a Latin span. A blank stays with the word it follows.
    if (part && !part.run.rtlLanguage && part.kind !== 'r')
      part.kind = /^\s+$/u.test(part.run.text) && i && parts[i - 1].kind === 'r' ? 'r' : 'l'
    let kind = part?.kind ?? base
    if (kind === 'gap') {
      const prior = parts[i - 1]?.kind === 'number',
        next = parts[i + 1]?.kind === 'number'
      // UAX #9 W2/W4. European signs can join European digits only.
      if (
        (prior &&
          next &&
          (/^[.,:/\u066b\u066c]$/u.test(part.run.text) ||
            (!arabic && /^[+-]$/u.test(part.run.text)))) ||
        (!arabic && (prior || next) && /^[%‰‱\p{Sc}]$/u.test(part.run.text))
      )
        kind = part.kind = 'number'
      else continue
    }
    // A field following a Latin label carries its trailing separator.
    if (
      prev === 'number' &&
      strong === 'l' &&
      pending < i &&
      parts[pending].run.text === ' ' &&
      ((kind === 'l' && pending + 1 === i) ||
        kind === 'number' ||
        (kind === 'r' && parts[pending + 1] && /^\p{Ps}$/u.test(parts[pending + 1].run.text)))
    )
      parts[pending++].kind = 'number'
    const gap = prev === 'l' && kind !== 'r' ? 'l' : 'r'
    while (pending < i) parts[pending++].kind = gap
    if (kind === 'l' || kind === 'r') {
      strong = kind
      arabic = kind === 'r' && !!part && /\p{Script=Arabic}/u.test(part.run.text)
    }
    prev = kind
    pending = i + 1
  }
}

// Visit each right-to-left stretch from its end, keeping embedded
// Latin words and each complete decimal in reading order.
function visual(frame: TextFrame, parts: Part[], text: string, rtl: boolean) {
  if (text.length <= 4096 && /\p{Pe}/u.test(text) && !/\p{Bidi_Control}/u.test(text))
    bracketSpans(parts)
  resolve(parts, rtl, parts[0]?.run.rtlLanguage === 'arabic' || /\p{Script=Arabic}/u.test(text))
  // A bracket can move with a right-to-left span in either paragraph
  // direction. Only an RTL paragraph also mirrors its glyph.
  for (const { run, kind } of parts)
    run.rtlInk = kind === 'r' && (rtl || !/^[\p{Ps}\p{Pe}]$/u.test(run.text))
  if (text.length <= 4096 && /\p{Bidi_Control}/u.test(text)) {
    const order = isolate(frame, parts, rtl)
    if (order) return order
  }
  const result: Run[] = []
  for (let i = 0; i < parts.length; ) {
    if (!rtl && parts[i].kind === 'l') {
      result.push(parts[i++].run)
      continue
    }
    const first = i
    while (i < parts.length && (rtl || parts[i].kind !== 'l')) i++
    for (let end = i; end > first; ) {
      let start = end - 1
      const { kind } = parts[start]
      if (kind !== 'r') while (start > first && parts[start - 1].kind === kind) start--
      for (let j = start; j < end; j++) result.push(parts[j].run)
      end = start
    }
  }
  return result
}

// A tab or an equation fixes a physical boundary. Keep original
// fragment text for selection while laying out the corresponding ink.
export function orderLine(frame: TextFrame, row: Row, rtl: boolean) {
  const runs = row.runs
  if (
    !runs.some(
      (run) =>
        bidiScript.test(run.text) ||
        (run.rtlLanguage && (/\p{Pe}/u.test(run.text) || (rtl && /\p{Nd}/u.test(run.text)))),
    )
  )
    return
  const result: Run[] = []
  for (let i = 0; i < runs.length; ) {
    if (runs[i].box || runs[i].text === '\t') {
      result.push(runs[i++])
      continue
    }
    const parts: Part[] = []
    let text = ''
    while (i < runs.length && !runs[i].box && runs[i].text !== '\t') {
      const run = runs[i++]
      text += run.text
      pieces(frame, run, parts)
    }
    const sorted = visual(frame, parts, text, rtl)
    if (!sorted.length) continue
    for (const run of sorted) run.logical = ''
    sorted[0].logical = text
    for (const run of sorted) result.push(run)
  }
  if (row.highlightRuns) row.highlightRuns = [...result, ...row.highlightRuns.slice(runs.length)]
  row.runs = result
}
