import type { Cell } from '../api.js'
import { documentCells } from '../fonts/fallback.js'
import { embeddedFaces, japaneseFamily, substitute } from '../fonts/family.js'
import { gridCuts, gridDeltas } from '../fonts/gridDeltas.js'
import { gridWidths, probes } from '../fonts/gridWidthData.js'
import { deviceLatinWidths } from '../fonts/latinWidths.js'
import type { FontIdentity, MeasuredFont } from '../fonts/metrics.js'
import { romanMetrics } from '../fonts/romanAdvances.js'
import { deviceAsianWidths } from '../fonts/wordAsianWidths.js'
import { fontAvailable } from '../render/advances.js'
import {
  cellFont,
  displayText,
  wrapRules,
  italicClearance,
  localSheetStyles,
  richCells,
  wrapScale,
  wrapTrack,
  type CellRun,
} from './typography.js'

// With a local face, require matching advances and ink at 2048 ppem.
// Only omit the probe for confirmed missing fonts.
function gridAdvances(
  c: CanvasRenderingContext2D | undefined,
  { identity }: MeasuredFont,
  em: number,
  aliases?: ReadonlyMap<string, string>,
) {
  const { name, family, bold, alias, embedded, italic } = identity
  const key = name.toLowerCase()
  if (alias || embedded || italic || family?.toLowerCase() !== key || aliases?.has(key)) return
  if (c && family === 'Verdana' && (!aliases || !documentCells(aliases).localFamily(name))) return
  const data = gridWidths.get((bold ? 'bold ' : '') + key)
  if (!data) return
  if (aliases) for (const face of aliases.values()) if (face.toLowerCase() === key) return
  if (c) {
    for (let i = 0; i < probes.length; i++) {
      const m = c.measureText(probes[i])
      if (
        m.width !== data.check[2 * i] ||
        !(Math.abs(m.actualBoundingBoxRight - data.check[2 * i + 1]) <= 32)
      )
        return
    }
  }

  // The profile starts at 18 ppem. Decode only as far as the selected
  // size, one pair of base-nine deltas at a time. NBSP shares space's width.
  const widths = data.profiles.map((profile) => {
    let value = profile.charCodeAt(0) - 42
    for (let i = 0; i < em - 18; i++) {
      const pair = profile.charCodeAt(1 + (i >> 1)) - 42
      value += (i & 1 ? pair % 9 : Math.floor(pair / 9)) - 2
    }
    return value
  })
  return (ch: string) =>
    widths[data.index.charCodeAt(ch === '\u00a0' ? 0 : ch.charCodeAt(0) - 32) - 42]
}

// Cell styles already contain the resolved CSS family. A document face
// takes precedence even if it lacks advances for the selected weight.
function deviceGrid(
  c: CanvasRenderingContext2D,
  font: MeasuredFont,
  em: number,
  aliases?: ReadonlyMap<string, string>,
) {
  const faces = aliases && embeddedFaces.get(aliases)
  let supplied: ((ch: string) => number | undefined) | undefined
  if (faces)
    for (const [key, variants] of faces) {
      if (aliases.get(key) !== font.identity.name) continue
      const read = variants.get(font.identity.bold ? 'embedBold' : 'embedRegular')?.deviceAdvance
      if (!read) return
      supplied = (ch) => read(em, ch)
      break
    }
  const advance = supplied ?? gridAdvances(c, font, em, aliases)
  if (!advance) return
  const digits = Array.from('0123456789', (ch) => advance(ch) ?? 0)
  if (digits.some((width) => !width)) return
  const margin = Math.ceil(Math.max(...digits) / 4)
  return { margin, offset: gridOffset(c, font, advance) }
}

// Convert worksheet units to CSS spacing once per font and glyph.
function gridOffset(
  c: CanvasRenderingContext2D,
  font: MeasuredFont,
  advance: (ch: string) => number | undefined,
  mode?: 'estimate' | 'substitute' | 'japanese',
  room?: Map<string, number>,
) {
  const offsets = new Map<string, number>()
  const scale = Math.round(2 * font.size) / font.size
  return (ch: string) => {
    const saved = offsets.get(ch)
    if (saved !== undefined) return saved
    const width = advance(ch)
    if (!width || !Number.isFinite(width)) return
    c.font = font.face
    // In Japanese context the substitute may select proportional digits.
    const natural =
      mode === 'japanese' && ch >= '0' && ch <= '9'
        ? c.measureText('一' + ch + '一').width - c.measureText('一一').width
        : c.measureText(ch).width
    if (!(natural > 0 && Number.isFinite(natural))) return
    // Split the difference between a rounded display advance and the
    // design estimate. Supplied device advances need no approximation.
    const units = mode === 'estimate' ? (width + Math.round(natural * scale)) / 2 : width
    // Letter spacing moves the next origin without shrinking the ink.
    // Limit each negative adjustment to a quarter of the natural advance.
    const requested = units / 2 - natural
    const minimum = -natural / 4
    room?.set(ch, requested - minimum)
    const delta = mode === 'substitute' ? Math.max(minimum, requested) : requested
    offsets.set(ch, delta)
    return delta
  }
}

// Keep the spacing uniform until it would move a prefix past the midpoint
// between two grid positions. Narrow columns can split inside a word.
function gridRuns(
  text: string,
  offset: (ch: string) => number | undefined,
  budget: number,
  precision?: number,
  options?: {
    room?: Map<string, number>
    japanese?: 'words' | 'cells'
    hyphen?: { advance: number; blank: number; correction: number }
  },
) {
  const runs: CellRun[] = []
  const { room, hyphen } = options ?? {}
  // In a space-separated Japanese phrase, punctuation can still create
  // a normal break in a keep-all word. Isolate only those marks.
  const labels = hyphen
    ? / +|\n|-|[^ \n-]+/g
    : options?.japanese
      ? / +|\n|[0-9ぁ-ゖァ-ヺー\u3400-\u9fff０-９]+|(\u3000+|.)/g
      : / +|\n|[^ \n]+/g
  for (const match of text.matchAll(labels)) {
    const label = match[0]
    // Only trailing ideographic spaces hang. Keep interior spaces
    // separate for emergency breaks inside a long word.
    const internal = match[1] && /[^ \n]/.test(text[match.index + label.length] ?? '')
    const blank = internal && label.startsWith('\u3000')

    // A substitute may reach the negative spacing limit on a narrow
    // glyph. Share the excess across the same word in proportion to
    // each glyph's remaining room, preserving the original ink limit.
    let share = 0
    if (room && label.length > 1 && runs.length < budget) {
      let extra = 0,
        spare = 0
      for (const ch of label) {
        if (offset(ch) === undefined) return
        const remaining = room.get(ch) ?? 0
        if (remaining > 0) spare += remaining
        else extra -= remaining
      }
      if (spare) share = Math.min(1, extra / spare)
    }
    let start = 0
    while (start < label.length) {
      if (runs.length >= budget) return
      let sum = 0,
        min = -Infinity,
        max = Infinity
      let end = start
      for (; end < label.length; end++) {
        if (blank && end > start) break
        let d = label === '\n' ? 0 : offset(label[end])
        if (d === undefined) return
        if (share && room) d -= share * Math.max(0, room.get(label[end]) ?? 0)
        const count = end - start + 1
        const mean = (sum + d) / count
        if (mean < min || mean > max) break
        sum += d
        // Each prefix constrains the range of spacing available to the run.
        // Intersect the ranges as it grows, keeping this scan linear.
        if (precision) {
          min = Math.max(min, (sum - precision) / count)
          max = Math.min(max, (sum + precision) / count)
        }
      }
      const spacing = label === '\n' ? 0 : sum / (end - start) + (hyphen?.correction ?? 0)
      const run: CellRun = {
        text: label.slice(start, end),
        style: { letterSpacing: spacing + 'px' },
      }
      // A hyphen may hang after a space or a prior hyphen. Keep a leading
      // sign at full width, including immediately after a hard break.
      if (
        hyphen &&
        label === '-' &&
        match.index > 0 &&
        /[ A-Za-z0-9-]/.test(text[match.index - 1])
      ) {
        run.hyphen = { advance: hyphen.advance, spacing: hyphen.advance - hyphen.blank + spacing }
      }
      if (internal && options?.japanese === 'words') run.join = true
      if (blank) run.style.whiteSpace = 'pre'
      runs.push(run)
      start = end
    }
  }
  return runs
}

// Cell styles may already contain the target of a user or embedded alias.
function unmodifiedFace(font: MeasuredFont, aliases?: ReadonlyMap<string, string>) {
  const { name, alias, embedded } = font.identity
  if (!aliases || alias || embedded || substitute(aliases, name)) return
  const key = name.toLowerCase()
  for (const face of aliases.values()) if (face.trim().toLowerCase() === key) return
  return aliases
}

// Hinting can move individual letters off the rounded design grid.
// Each occurrence adds one unit, or subtracts one after a tab.
function deviceDeltas({ name, bold, italic }: FontIdentity, em: number) {
  const cuts = gridCuts.get(name.trim().toLowerCase())
  if (!cuts) return
  const row = gridDeltas[cuts[Number(bold) * 2 + Number(italic)]][em - 18]
  if (!row) return
  const offsets = new Int16Array(95)
  let step = 1
  for (const ch of row) {
    if (ch === '\t') step = -1
    else offsets[ch.charCodeAt(0) - 32] += step
  }
  return offsets
}

// Excel applies the same device grid to available and missing faces.
// Leave aliases, CSS subsets and unverified local styles to the browser.
function designGrid(
  c: CanvasRenderingContext2D,
  font: MeasuredFont,
  asian: boolean,
  aliases: ReadonlyMap<string, string>,
) {
  const em = Math.round(2 * font.size)
  if (em < 18 || em > 255 || !unmodifiedFace(font, aliases)) return
  const cells = documentCells(aliases)
  const local = cells.localFamily(font.identity.name)
  const verified = local ? 'grid' : false
  const profile = asian
    ? deviceAsianWidths(font.identity, aliases, verified)
    : deviceLatinWidths(font.identity, aliases, false, verified)
  if (!profile) return
  // CSS can register another spelling of the same Japanese face.
  if (
    asian &&
    japaneseFamily(font.identity.name)?.some(
      (name) =>
        !(local && cells.localFamily(name)) && !cells.missingCjk({ ...font.identity, name }),
    )
  )
    return
  const deltas = asian ? undefined : deviceDeltas(font.identity, em)
  const overhang = Number(profile.simulatedBold)
  // A contracted simulation loses one design pixel above 50 ppem.
  const design = profile.compressed && overhang && em > 50 ? em - 1 : em
  const advance = (ch: string) => {
    const units = profile.units(ch)
    const delta = deltas?.[ch === '\u00a0' ? 0 : ch.charCodeAt(0) - 32] ?? 0
    return units > 0 ? Math.round((units * design) / profile.em) + overhang + delta : 0
  }
  const digits = Array.from('0123456789', advance)
  if (digits.some((n) => !n)) return
  const margin = Math.ceil(Math.max(...digits) / 4)
  let size = font.size
  if (!asian && !local) {
    c.font = font.face
    // Fit wide substitutes as a single face before distributing the
    // remaining difference. Limit shrinking and keep the row pitch.
    const alphabet = 'abcdefghijklmnopqrstuvwxyz'
    const widths = Array.from(alphabet, advance)
    if (widths.some((n) => !n)) return
    const target = widths.reduce((a, b) => a + b) / 2
    const natural = c.measureText(alphabet).width
    if (!(natural > 0 && Number.isFinite(natural))) return
    const fit = Math.floor((font.size * target) / natural)
    size = Math.min(size, Math.max(size * 0.6, fit))
  }
  const display =
    size === font.size ? font : { ...font, size, face: font.face.replace(/[\d.]+px/, size + 'px') }
  const room = local || asian ? undefined : new Map<string, number>()
  const offset = gridOffset(c, display, advance, room ? 'substitute' : undefined, room)
  return {
    margin,
    offset,
    room,
    local,
    slant: asian ? 0 : italicClearance(font.identity, em),
    size: display !== font ? size : undefined,
  }
}

// Excel gives a full cell to Japanese punctuation and snaps digits
// separately. Verify both spellings before assuming an unmodified face.
function japaneseGrid(
  c: CanvasRenderingContext2D,
  font: MeasuredFont,
  mdw: number,
  installed: boolean,
  aliases?: ReadonlyMap<string, string>,
) {
  const { name, family, bold } = font.identity
  const fonts = unmodifiedFace(font, aliases)
  const cells = fonts && documentCells(fonts)
  let digit, blank, full, spaceCell, fullCells
  const noto = family === 'Noto Sans JP'
  if (noto) {
    // A regional release and collection can supply the same design.
    const alternate = 'Noto Sans CJK JP'
    const em = Math.round(2 * font.size)
    if (!cells || !fonts || em < 18 || em > 60 || substitute(fonts, alternate)) return
    if (!cells.localFamily(name) && !cells.localFamily(alternate)) return
    for (const target of fonts.values())
      if (target.trim().toLowerCase() === alternate.toLowerCase()) return
    for (const variant of [name, alternate]) {
      if (!cells.localFamily(variant) && !cells.missingLatin({ ...font.identity, name: variant }))
        return
    }
    c.font = font.face.replace(/[\d.]+px/, '1000px')
    const units = (ch: string) => Math.round(c.measureText(ch).width)
    const zero = bold ? 590 : 555,
      space = bold ? 227 : 224
    if (units('0') !== zero || units(' ') !== space || units('一') !== 1000) return
    digit = Math.round((zero * em) / 1000)
    blank = Math.round((space * em) / 1000)
    full = spaceCell = em
    fullCells = true
  } else {
    fullCells =
      cells &&
      (japaneseFamily(name) ?? [name]).every((variant) =>
        installed
          ? cells.localFamily(variant)
          : cells.missingCjk({ ...font.identity, name: variant }),
      )
    if (!installed && !fullCells) return
    // Undo wrapCell's scale before rounding. Fixed faces double a
    // rounded half-em, then add one unit to both widths for bold.
    const em = Math.round((2 * font.size) / wrapScale(mdw))
    const half = Math.round(em / 2)
    digit = blank = half + Number(bold)
    full = 2 * half + Number(bold)
    spaceCell = em + Number(bold)
  }
  // Keep punctuation at a full cell even when canvas trims adjacent marks.
  const advance = (ch: string) =>
    ch === ' ' ? blank : ch <= '9' ? digit : ch === '\u3000' ? spaceCell : full
  const measure = gridOffset(c, font, advance, 'japanese')
  const offset = (ch: string) => measure(ch <= '9' || ch === '\u3000' ? ch : '一')
  return { margin: Math.ceil(digit / 4), fullCells, full, offset }
}

// Use design advances at a large em, independent of the display size.
// Windows snaps each unkerned advance to the half-pixel worksheet grid.
function gridFont(
  c: CanvasRenderingContext2D,
  font: MeasuredFont,
  primary: string,
  japanese: boolean,
  mdw: number,
  aliases?: ReadonlyMap<string, string>,
) {
  const { name, family, bold } = font.identity
  // A face can provide reliable advances without a Windows height profile.
  // Probe the selected CSS face, including weight, without its fallback stack.
  const large = primary.replace(/[\d.]+px/, '2048px')
  const installed = fontAvailable(c, large + ', ')
  if (japanese) {
    const grid = japaneseGrid(c, font, mdw, installed, aliases)
    if (!grid) return
    const { full, margin, offset, fullCells } = grid
    return {
      margin,
      advance: () => full,
      fullCells,
      substitute: !installed,
      japanese: { margin, offset },
    }
  }

  const em = Math.round(2 * font.size)
  if (em < 18 || em > 60) return
  if (!installed) {
    const fonts = unmodifiedFace(font, aliases)
    if (!fonts || !documentCells(fonts).missingLatin(font.identity)) return
    // Round nominal advances before wrapping and reuse measured grid
    // data for the Windows faces that have device profiles.
    const roman = family === 'Aptos' ? romanMetrics(fonts, font.identity, false) : undefined
    const advance = roman
      ? (ch: string) => Math.round((roman.units(ch) * em) / roman.em)
      : gridAdvances(undefined, font, em, fonts)
    if (!advance) return
    const margin = Math.ceil(advance('0') / 4)
    const offset = gridOffset(c, font, advance, 'substitute')
    return { offset, device: { margin, offset } }
  }
  c.font = large
  const read = (ch: string) => c.measureText(ch).width
  let simulated = false
  if (bold) {
    // Simulated bold preserves proportional advances or adds a uniform
    // overhang. A genuine change of weight supplies its own advances.
    const narrow = read('i'),
      wide = read('W'),
      digit = read('0')
    c.font = large.replace(/^bold /, '')
    const delta = narrow - read('i')
    simulated =
      narrow !== wide && delta >= 0 && wide - read('W') === delta && digit - read('0') === delta
    if (!simulated) c.font = large
  }
  const source = c.font
  const widths = new Map<string, number>()
  // In this range Windows adds one unit for simulated bold, reducing
  // the design em by one above 50 ppem.
  const design = simulated && em > 50 ? em - 1 : em
  // Across 18–60 ppem, GDI rounds regular Times lowercase down most
  // strongly. Its capitals and regular Arial lowercase fall between
  // floor and nearest on average.
  const times = !bold && /^Times New Roman$/i.test(name)
  const arial = !bold && /^Arial$/i.test(name)
  function advance(ch: string) {
    const prior = widths.get(ch)
    if (prior !== undefined) return prior
    c.font = source
    const raw = (read(ch) * design) / 2048
    const lower = ch >= 'a' && ch <= 'z'
    let value = Math.round(raw) + Number(simulated)
    if (times && lower) value = Math.floor(raw)
    else if ((arial && lower) || (times && ch >= 'A' && ch <= 'Z'))
      value = (Math.floor(raw) + value) / 2
    widths.set(ch, value)
    return value
  }
  const margin = Math.ceil(Math.max(...Array.from('0123456789', advance)) / 4)
  return {
    margin,
    advance,
    offset: gridOffset(c, font, advance, 'estimate'),
    device: deviceGrid(c, font, em, aliases),
  }
}

// Choose one policy for the whole cell, including hard lines. Preserve
// native shaping if any script needs the original mixed-text fallback.
function wrapKind(cell: Cell, text: string, { family, italic }: FontIdentity) {
  if (!text.trim()) return
  const fixed = family === 'MS Gothic' || family === 'MS Mincho'
  if (fixed) {
    if (italic) return
    if (/^[\u3000-\u3096\u30a0-\u30ff\u3400-\u9fff\uff01-\uff60…※‐]+$/.test(text))
      return text.includes('\u3000') ? 'cells' : 'wide'
    if (
      cell.text.length <= 4096 &&
      /[a-z\u00c0-\u00ff]/i.test(text) &&
      /^[ -~\u00a0-\u00ff\u3000-\u30ff\u3400-\u9fff\uff01-\uff60…※‐]+$/.test(text)
    )
      return 'mixed'
  } else if (/^[ -~\u00a0]+$/.test(text)) return 'latin'
  if (fixed || family === 'Noto Sans JP') {
    if (
      italic ||
      !/[ぁ-ゖァ-ヺ\u3400-\u9fff]/.test(text) ||
      !/^[ 0-9０-９ぁ-ゖァ-ヺー・「」、。？：…\u3000\u3400-\u9fff]+$/.test(text)
    )
      return
    if (text.includes(' ')) return 'words'
    return /[0-9\u3000]/.test(text) ? 'cells' : 'wide'
  }
  if (/[ぁ-ゖァ-ヺ]/.test(text) && /^[ぁ-ゖァ-ヺー・「」、。\u3400-\u9fff]+$/.test(text))
    return 'asian'
}

// Called within the workbook's bounded plain-text row fitting pass.
// Preserve the original strings and let CSS choose the line breaks.
export function wrapSpacing(
  mdw: number,
  aliases: ReadonlyMap<string, string> | undefined,
  budget: number,
) {
  // Hyphens must not consume the device-width runs of later cells.
  let breaks = budget
  // Probe once per workbook. A blocked shadow or stylesheet leaves the
  // original word spacing intact in both measurement and rendering.
  let rules: boolean | undefined
  const track = wrapTrack(mdw)
  const cache = new Map<string, ReturnType<typeof gridFont>>()
  // These verified families vary by size and need no Latin estimates.
  const japaneseFonts = new Map<string, ReturnType<typeof gridFont>>()
  // A separate cache keeps design profiles out of the browser probe budget.
  const measured = new Map<string, ReturnType<typeof designGrid>>()
  let canvas: CanvasRenderingContext2D | null | undefined
  const space = (cell: Cell) => {
    const { style } = cell
    if (
      !track ||
      !style?.fontSize ||
      !style.fontFamily ||
      style.paddingLeft ||
      style.paddingRight ||
      style.borderLeft ||
      style.borderRight ||
      style.letterSpacing ||
      cell.numberKind
    )
      return
    const font = cellFont(style)
    const fixed = font.identity.family === 'MS Gothic' || font.identity.family === 'MS Mincho'
    if (fixed !== (style.fontKerning === 'none')) return
    const text = cell.text.replace(/[\r\n]/g, '')
    const kind = wrapKind(cell, text, font.identity)
    if (!kind) return
    const asian = kind === 'asian'
    const japanese = !asian && kind !== 'latin'
    const cells = kind === 'words' || kind === 'cells' ? kind : undefined
    let margin, spacing, fullCells, slant
    try {
      if (canvas === undefined) canvas = document.createElement('canvas').getContext('2d')
      if (!canvas || !('letterSpacing' in canvas)) return
      canvas.fontKerning = 'none'
      const primary = font.face.split(',', 1)[0]
      const upright = !asian && !font.identity.italic
      const profiles = japanese ? japaneseFonts : cache
      if (upright && !profiles.has(primary) && profiles.size < (japanese ? 512 : 128))
        profiles.set(primary, gridFont(canvas, font, primary, japanese, mdw, aliases))
      const metrics = upright ? profiles.get(primary) : undefined
      let design: ReturnType<typeof designGrid>
      if (!metrics?.device && !japanese && aliases) {
        const key = (asian ? 'ea:' : 'latin:') + font.face
        if (!measured.has(key)) {
          // The row fitter already bounds the work. Keep only a window
          // of profiles without dropping later styles in large workbooks.
          if (measured.size === 512) measured.clear()
          measured.set(key, designGrid(canvas, font, asian, aliases))
        }
        design = measured.get(key)
      }
      if (!metrics && !design) return
      slant = design?.slant
      // Keep browser shaping. Return only a confirmed substitute to
      // let the row fitter qualify its label for an ink check at paint.
      if (kind === 'mixed') return metrics?.substitute ? cell : undefined
      // An ordinary space takes priority over an emergency break,
      // even when a whole Japanese word cannot fit on one line.
      fullCells = metrics?.fullCells
      if (cells && !fullCells) return
      if (fixed && !fullCells && /[\uff01-\uff60…※‐]/.test(text)) return
      const label = displayText(cell.text)
      let average = 0
      const device = cells ? metrics?.japanese : (metrics?.device ?? design)
      const hyphen = /[ A-Za-z0-9-]-/.test(label)
      const hangingOffset = design?.local ? design.offset : metrics?.offset
      // Keep plain device-width text within a quarter pixel of the grid.
      // Hyphens get their own finer pass and independent run allowance.
      const runs =
        device &&
        gridRuns(
          label,
          device.offset,
          Math.min(4096, budget),
          cells ? 0.125 : hyphen && hangingOffset ? undefined : 0.25,
          { room: design?.room, japanese: cells },
        )
      if (
        kind === 'words' &&
        runs?.some((r) => r.join) &&
        !(rules ??= wrapRules(document.createElement('span')))
      )
        return
      if (device && runs) {
        margin = device.margin
        if (design?.size) for (const run of runs) run.style.fontSize = design.size + 'px'
        const first = runs[0].style.letterSpacing
        if (
          !design?.size &&
          runs.every(
            (run) => !run.join && !run.style.whiteSpace && run.style.letterSpacing === first,
          )
        )
          spacing = first
        else {
          budget -= runs.length
          richCells.set(cell, runs)
          spacing = '0px'
        }
      } else {
        // Without per-glyph offsets the substitute's average can distort
        // narrow letters. Retain the browser layout when out of runs.
        if (cells || !metrics?.advance) return
        margin = metrics.margin
        let target = 0
        for (const ch of text) {
          const units = metrics.advance(ch)
          if (!(units > 0 && Number.isFinite(units))) return
          target += units
        }
        canvas.font = font.face
        // Measure one ideograph independently of punctuation compression.
        const natural = fullCells
          ? canvas.measureText('一').width * text.length
          : canvas.measureText(text).width
        if (!(natural > 0 && Number.isFinite(natural))) return
        average = (target / 2 - natural) / text.length
        spacing = average + 'px'
      }
      if (
        breaks &&
        hangingOffset &&
        hyphen &&
        (rules ??= wrapRules(document.createElement('span')))
      ) {
        canvas.font = font.face
        const advance = canvas.measureText('-').width
        const blank = canvas.measureText(' ').width
        // A single letter spacing can make part of a word fit too soon.
        // Keep the original total width when estimating individual parts.
        const exact = device && runs
        const offset = exact ? device.offset : hangingOffset
        let correction = 0
        if (!exact) {
          for (const ch of text) correction += offset(ch) ?? 0
          correction = average - correction / text.length
        }
        // A line may begin and end inside runs. Split the quarter-pixel
        // rounding allowance between both ends for exact device advances.
        // Estimates already have grid uncertainty, so use a wider range.
        const precision = exact ? 0.125 : 0.25
        const parts =
          advance > 0 &&
          blank > 0 &&
          gridRuns(label, offset, Math.min(4096, breaks), precision, {
            hyphen: { advance, blank, correction },
          })
        if (parts) {
          breaks -= parts.length
          richCells.set(cell, parts)
        }
      }
    } catch {
      // Some browser policies permit DOM layout but block text metrics.
      canvas = null
      return
    }

    // Only the quarter-digit margins are fixed. The single grid track
    // follows the available width even after a column resize or reset.
    const align = style.textAlign
    cell.style = {
      ...style,
      ...(kind === 'words'
        ? { wordBreak: 'keep-all' }
        : fullCells || asian
          ? { lineBreak: 'anywhere' }
          : {}),
      gridTemplateColumns: track(cell, slant),
      justifyContent: align === 'right' ? 'end' : align === 'center' ? 'center' : 'start',
      fontKerning: 'none',
      letterSpacing: spacing,
      paddingLeft: margin / 2 + 'px',
      paddingRight: margin / 2 + 'px',
    }
  }
  // Local device pitches may leave accents above the CSS line box.
  // Defer actual ink measurement to visible labels only.
  return (cell: Cell) => {
    const substitute = space(cell)
    if (substitute || !cell.style?.fontFamily || cell.text.length > 4096 || cell.numberKind)
      return substitute
    const { identity, size } = cellFont(cell.style)
    const em = Math.round(size * 2)
    if (
      em >= 8 &&
      em <= 255 &&
      localSheetStyles(identity.name, aliases) &&
      /^[ -~\u00a0-\u00ff\r\n]+$/.test(cell.text)
    )
      return cell
  }
}
