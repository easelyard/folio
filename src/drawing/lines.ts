import { formula, supportedMath } from './math.js'
import { attr, children, get, num, px, yes, type NodeRef } from '../container/package.js'
import {
  type Run,
  type Row,
  type TextFrame,
  prop,
  number,
  child,
  east,
  percentage,
  spacing,
  apply,
  runFormat,
  setBullet,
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

function kanaAdvance(ch: string) {
  if (/[ぁ-ゖゝ-ゟ]/u.test(ch)) return 0.782
  if (/[ァ-ヺー-ヿ]/u.test(ch)) return 0.743
  if (ch === '、' || ch === '。') return 0.672
  if (ch === '「' || ch === '」') return 0.5
  return 1
}

function wrapParagraph(
  frame: TextFrame,
  para: Element,
  ps: NodeRef[],
  scale: number,
  marker: boolean,
  presentation: boolean,
) {
  const { c, width, wrap, vertical, styles } = frame
  const pp = ps[0]
  const defs = ps.map((n) => get(n, 'defRPr'))
  const margin = px(number(ps, 'marL')),
    right = px(number(ps, 'marR'))
  const indent = px(number(ps, 'indent'))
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
  const japaneseHang =
    presentation && (!vertical || vertical === 'horz')
      ? (prop(
          ps.filter((n) => n?.localName !== 'defPPr'),
          'hangingPunct',
        ) ?? '1')
      : undefined
  const splitLatin = yes(prop(ps, 'latinLnBrk'))
  const firstLeft = margin + (marker ? 0 : indent)
  const makeRow = (x: number): Row => ({ runs: [], left: x, width: 0, height: 0, top: 0, indent })
  let row = makeRow(firstLeft)
  const lines = [row]
  let tabField: { index: number; align: string; target: number } | undefined
  const alignTab = () => {
    if (!tabField) return
    const { index, align, target } = tabField
    const length = row.runs.slice(index + 1).reduce((total, run) => total + run.width, 0)
    const offset = Math.max(0, target - row.left - row.width + length * (align === 'ctr' ? 0.5 : 0))
    row.runs[index].width = offset
    row.width += offset
    tabField = undefined
  }
  const newline = () => {
    alignTab()
    row = makeRow(margin)
    lines.push(row)
  }
  const tabs = children(child(ps, 'tabLst'), 'tab')
  const defaultTab = Math.max(1, px(number(ps, 'defTabSz', 914400)))

  const runStyle = runFormat(frame, defs, scale)
  const runs = children(para).flatMap((r) => {
    if (r.localName !== 'AlternateContent') return [r]
    const choice = get(r, 'Choice')
    return children(supportedMath(choice) ? choice : (get(r, 'Fallback') ?? choice))
  })
  // Layout and master XML is shared by many slides. Resolve fields for
  // this render before measuring, without replacing their cached text.
  const runText = (r: Element) =>
    r.localName === 'fld' &&
    frame.slideNumber !== undefined &&
    attr(r, 'type')?.toLowerCase() === 'slidenum'
      ? String(frame.slideNumber)
      : (get(r, 't')?.textContent ?? '')
  const mathOnly =
    !marker &&
    !runs.some(
      (item) => (item.localName === 'r' || item.localName === 'fld') && runText(item).trim(),
    )
  let equationAlign: string | undefined
  for (const r of runs) {
    if (['m', 'oMath', 'oMathPara'].includes(r.localName)) {
      const style = runStyle(get(r, 'rPr'), false)
      const expression = get(r, 'oMathPara') ?? get(r, 'oMath') ?? r
      const display = expression.localName === 'oMathPara' || mathOnly
      if (mathOnly) {
        const jc = get(expression, 'oMathParaPr', 'jc')
        const value = Array.from(jc?.attributes ?? []).find((a) => a.localName === 'val')?.value
        equationAlign = value === 'left' ? 'l' : value === 'right' ? 'r' : 'ctr'
      }
      const box = formula(c, expression, style.size, style.ink, scale, display)
      if (!box.width) continue
      const length = Math.min(box.width, Math.max(1, width - margin - right))
      if (wrap && row.runs.length && row.left + row.width + length > width - right) newline()
      row.runs.push({ ...style, box, width: length })
      row.width += length
      row.height = Math.max(row.height, style.size)
      continue
    }
    if (r.localName === 'br') {
      // A break can carry its own run size for an otherwise empty line.
      if (!row.runs.length) row.height = runStyle(get(r, 'rPr'), false).size
      newline()
      continue
    }
    if (r.localName !== 'r' && r.localName !== 'fld') continue
    const rp = get(r, 'rPr'),
      latin = runStyle(rp, false),
      asian = runStyle(rp, true)
    const content = runText(r)
    const japanese = asian.eastScript === 'Jpan' || /[ぁ-ヿ]/u.test(content)
    if (japanese) asian.eastScript = 'Jpan'
    const approximate =
      presentation &&
      asian.meiryoUI &&
      !asian.shift &&
      (!vertical || vertical === 'horz') &&
      japanese &&
      fullWidthKana(c, asian.font)
    const kinsoku = japanese && yes(prop(ps, 'eaLnBrk') ?? '1')
    if (content.length > 100000) throw Error('Text run too large')
    const add = (token: string, style: Run, split = true) => {
      // DrawingML capitalization changes glyphs and advances only. Keep
      // original text for search, including one-to-many case mappings.
      const displayText = style.caps === 'all' ? token.toUpperCase() : undefined
      const factor = apply(c, style)
      const measured = style.upright
        ? style.size + style.tracking
        : c.measureText(displayText ?? token).width / factor
      // Canvas can quantize font sizes to 1/64 px. Restore full-em advances
      // before accumulating widths, without widening proportional glyphs.
      const em = style.size + style.tracking
      const full = style === asian && Math.abs(measured - em) < 1 / 64
      const ratio = approximate && full ? kanaAdvance(token) : 1
      const glyphLimit = ratio < 1 ? Math.max(0, style.size * ratio + style.tracking) : undefined
      const len = glyphLimit ?? (full ? em : measured)
      if (wrap && row.left + row.width + len > width - right + 1e-9 && !/^\s+$/.test(token)) {
        if (split && token.length > 1 && (splitLatin || len > width - right - margin)) {
          for (const letter of token) add(letter, style, false)
          return
        }
        // Let one Japanese stop or comma finish an otherwise fitting line.
        // Keep its full advance for painting and selection.
        const canHang =
          japaneseHang !== undefined &&
          (token === '。' || token === '、') &&
          (japanese || row.runs.at(-1)?.eastScript === 'Jpan')
            ? yes(japaneseHang) && row.left + row.width <= width - right + 1e-9
            : hang && /^[，。！？、：；）】》」』,.!?]$/.test(token)
        if (row.runs.length && !canHang) {
          // Move the preceding glyph with a Japanese closing mark, or
          // carry an opening bracket to the start of the following line.
          const last = row.runs.at(-1)!
          const carry =
            kinsoku &&
            row.runs.length > 1 &&
            !last.box &&
            (/^[「『【〔（〈《［｛]$/u.test(last.text) ||
              (/^[、。，．！？：；）〕］｝〉》」』】々ーぁぃぅぇぉゃゅょっァィゥェォャュョッ]$/u.test(
                token,
              ) &&
                east.test(last.text))) &&
            last.width + len <= width - right - margin + 1e-9
          if (carry) {
            row.runs.pop()
            row.width -= last.width
            if (row.height === last.size)
              row.height = row.runs.reduce((m, r) => Math.max(m, r.size), 0)
          }
          newline()
          if (carry) {
            row.runs.push(last)
            row.width = last.width
            row.height = last.size
          }
        }
      }
      row.runs.push({ ...style, text: token, displayText, width: len, glyphLimit })
      row.width += len
      row.height = Math.max(row.height, style.size)
    }
    for (const token of content.match(
      /\n|[^\s\u2e80-\u9fff\uac00-\ud7ff\uf900-\ufaff\uff00-\uffef]+|./gu,
    ) ?? []) {
      if (token === '\n') newline()
      else if (token === '\t') {
        alignTab()
        const current = row.left + row.width
        const tab = tabs.find((n) => px(num(n, 'pos')) > current + 0.01)
        const stop = tab ? px(num(tab, 'pos')) : (Math.floor(current / defaultTab) + 1) * defaultTab
        const align = attr(tab, 'algn') ?? 'l'
        if (align !== 'l') tabField = { index: row.runs.length, align, target: stop }
        const length = tabField ? 0 : stop - current
        row.runs.push({ ...latin, text: token, width: length })
        row.width += length
      } else if (vertical === 'wordArtVert') {
        for (const glyph of token) add(glyph, asian)
      } else if (east.test(token)) add(token, asian)
      else {
        // Break after separators, keeping decimal and thousands marks in numbers.
        for (const part of token.split(/(?<=[-/;!?])|(?<=[.,:])(?=\p{L})/u)) add(part, latin)
      }
    }
  }
  alignTab()
  const endMark = get(para, 'endParaRPr')
  const endStyle = runStyle(endMark, false)
  if (!row.runs.length) row.height = endStyle.size
  const base = lines[0].runs[0] ?? endStyle

  // A formatted paragraph mark contributes to the last line after a manual
  // break. Never promote a populated line using the renderer's fallback size.
  const endSize =
    endMark && prop([endMark, ...defs], 'sz') && runs.some((r) => r.localName === 'br')
      ? endStyle.size
      : 0
  const japanese =
    presentation &&
    (lines.some((line) => line.runs.some((run) => run.eastScript === 'Jpan')) ||
      (lines.length === 1 && !row.runs.length && runStyle(endMark, true).eastScript === 'Jpan'))
  return { lines, base, right, endSize, equationAlign, japanese }
}

// Measure the resolved CSS font at a large nominal size to reduce pixel
// rounding. Use font bounds, independent of the ink of individual glyphs.
function baselineRatio(c: TextFrame['c'], line: Row, cache: Map<string, number>) {
  let primary: Run | undefined
  for (const run of line.runs) {
    if (run.shift || run.upright || !run.text.trim()) continue
    if (!primary || run.size > primary.size) primary = run
  }
  if (!primary) return
  const font = primary.font.replace(/[\d.]+px/, '1024px')
  const cached = cache.get(font)
  if (cached !== undefined) return cached
  c.save()
  c.font = font
  const { fontBoundingBoxAscent: a, fontBoundingBoxDescent: d } = c.measureText(
    primary.text.slice(0, 2),
  )
  c.restore()
  if (!(a > 0 && d >= 0 && Number.isFinite(a + d))) return
  const ratio = a / (a + d)
  if (cache.size < 128) cache.set(font, ratio)
  return ratio
}

export function layoutText(frame: TextFrame, scale: number) {
  const { bodies, styles, c, width, fit } = frame
  const body = bodies[0]
  const rows: Row[] = []
  const presentation = !frame.cell && !!body?.namespaceURI?.includes('/presentationml/')
  const pptFit = fit && presentation
  const reduction = percentage(fit, 'lnSpcReduction', 0)
  let contentStart = Infinity,
    contentEnd = 0
  let y = 0,
    after = 0
  const counters = new Map<number, number>()
  const metrics = new Map<string, number>()
  c.textAlign = 'left'
  c.textBaseline = 'alphabetic'
  c.direction = 'ltr'
  for (const [paragraph, para] of children(body, 'p').entries()) {
    const pp = get(para, 'pPr'),
      level = num(pp, 'lvl')
    const key = 'lvl' + (level + 1) + 'pPr'
    const lists = [...bodies.map((b) => get(b, 'lstStyle')), ...styles]
    const ps = [pp, ...lists.flatMap((l) => [get(l, key), get(l, 'defPPr')])]
    const bullet = ps
      .flatMap((n) => children(n))
      .find((n) => ['buNone', 'buChar', 'buAutoNum', 'buBlip'].includes(n.localName))
    for (const k of counters.keys()) if (k > level) counters.delete(k)
    const marker = !!bullet && bullet.localName !== 'buNone'

    const { lines, base, right, endSize, equationAlign, japanese } = wrapParagraph(
      frame,
      para,
      ps,
      scale,
      marker,
      presentation,
    )
    const align =
      prop([pp, get(bodies[0], 'lstStyle', key), get(bodies[0], 'lstStyle', 'defPPr')], 'algn') ??
      equationAlign ??
      prop(ps, 'algn') ??
      'l'
    setBullet(frame, lines, bullet, ps, level, counters, base)
    // Japanese PowerPoint paragraphs use the natural single-line height
    // for percentage gaps, including an empty paragraph's end mark.
    const gapBase = (line: Row) => (line.height || base.size) * (japanese ? 1.2 : 1)
    if (rows.length) y += after + spacing(child(ps, 'spcBef'), gapBase(lines[0]))
    const lineSpacing = child(ps, 'lnSpc')
    // PowerPoint treats omitted line spacing as 100% for normAutofit.
    // Subtract percentage points from relative spacing only (ISO 29500
    // §21.1.2.1.3). Point spacing and paragraph gaps remain independent.
    const relative =
      pptFit && reduction && !get(lineSpacing, 'spcPts')
        ? Math.max(0, percentage(get(lineSpacing, 'spcPct'), 'val', 1) - reduction)
        : undefined
    const hasBreaks = pptFit && lines.length > 1 && get(para, 'br')
    for (const line of lines) {
      const size = line.height || base.size
      // The mark has no ink. It can increase the advance without resizing
      // the visible glyphs, their descent or their selection rectangles.
      const em = line === lines.at(-1) ? Math.max(size, endSize) : size
      const natural = em * 1.2
      const advance =
        relative === undefined
          ? spacing(lineSpacing, natural, natural) * (pptFit ? 1 : 1 - reduction)
          : natural * relative
      let below = size * 0.24
      let above = advance - below
      if (line.runs.some((r) => r.box)) {
        // Formula boxes have explicit ascent/descent; keep their own baseline.
        for (const r of line.runs)
          if (r.box) {
            const factor = r.width / r.box.width
            above = Math.max(above, r.box.above * factor)
            below = Math.max(below, r.box.below * factor)
          }
      } else if (!frame.vertical || frame.vertical === 'horz') {
        const ratio = baselineRatio(c, line, metrics)
        if (ratio !== undefined) {
          // Keep the visible font's natural descent under compression.
          // An enlarged paragraph mark still contributes only to advance.
          line.inkCenter = size * 1.2 * (ratio - 0.5)
          const extra = get(lineSpacing, 'spcPts') ? 0 : Math.max(0, advance - natural) / 2
          below = Math.min(advance / 2, size * 1.2 * (1 - ratio) + extra)
          above = advance - below
        }
      }
      // Empty soft-break rows still position the paragraph at its anchor.
      // Only omit them at the outer edges of the autofit bounds.
      if (pptFit && (!hasBreaks || line.runs.length || line.bullet)) {
        contentStart = Math.min(contentStart, y)
        contentEnd = y + (above + below)
      }
      line.top = y + above
      y += above + below
      // Exclude trailing whitespace from alignment, retain it in search text.
      let end = line.runs.length
      while (end && /^\s+$/.test(line.runs[end - 1].text)) end--
      if (end < line.runs.length) {
        const tail = line.runs.splice(end)
        line.trailing = tail.map((r) => r.text).join('')
        line.width -= tail.reduce((sum, r) => sum + r.width, 0)
      }
      const extra = width - right - line.left - line.width
      if (align === 'ctr') line.left += extra / 2
      if (align === 'r') line.left += extra
      if (extra > 0 && (align === 'dist' || (align === 'just' && line !== lines.at(-1)))) {
        const spaces = line.runs.filter((r) => /^\s+$/.test(r.text))
        const gaps = spaces.length && align !== 'dist' ? spaces : line.runs.slice(0, -1)
        for (const r of gaps) r.width += extra / gaps.length
        if (gaps.length) line.width += extra
      }
      line.paragraph = paragraph
      rows.push(line)
    }
    after = spacing(child(ps, 'spcAft'), gapBase(lines.at(-1)!))
  }
  const bounds =
    pptFit && (contentStart > 0 || contentEnd < y)
      ? { start: contentStart, end: contentEnd }
      : undefined
  return { rows, y, bounds }
}
