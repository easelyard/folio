import type { Cell } from '../api.js'
import { kanaFamily, kanaKerning } from '../fonts/japaneseKerning.js'
import type { FontIdentity, MeasuredFont } from '../fonts/metrics.js'
import { fullWidthOffsets, gridMetrics } from './gridMetrics.js'
import { halfWidthSpacing, japaneseKind, japaneseLabels } from './japaneseGrid.js'
import {
  cellFont,
  cellPadding,
  cellIndents,
  displayText,
  wrapRules,
  wrapScale,
  localSheetStyles,
  richCells,
  wrappedFill,
  wrapTrack,
  type CellRun,
} from './typography.js'

// A hanging hyphen borrows its advance from a generated blank. A
// half-width cut supplies the same physical advance for both glyphs.
function hyphenMetrics(c: CanvasRenderingContext2D, font: MeasuredFont, half?: number) {
  c.font = font.face
  const advance = half ?? c.measureText('-').width
  const blank = half ?? c.measureText(' ').width
  if (advance > 0 && blank > 0 && Number.isFinite(advance + blank))
    return { advance, blank, correction: 0 }
}

// Keep the spacing uniform until it would move a prefix past the midpoint
// between two grid positions. Narrow columns can split inside a word.
function gridRuns(
  text: string,
  offset: (ch: string) => number | undefined,
  budget: number,
  precision?: number,
  options?: {
    pair?: (left: string, right: string) => number
    room?: Map<string, number>
    japanese?: 'words' | 'cells'
    half?: number
    hyphen?: ReturnType<typeof hyphenMetrics>
  },
) {
  const runs: CellRun[] = []
  const { room, hyphen, pair } = options ?? {}
  const labels = options?.japanese
    ? japaneseLabels(options.half)
    : hyphen
      ? / +|\n|-|[^ \n-]+/g
      : / +|\n|[^ \n]+/g
  for (const match of text.matchAll(labels)) {
    const label = match[0]
    // Ideographic spaces hang at the end of the value, but count
    // before an explicit line break. Keep them individually breakable.
    const next = text[match.index + label.length]
    const internal = match[1] && /[^ \n]/.test(next ?? '')
    const blank = (internal || next === '\n') && label.startsWith('\u3000')
    const half = label[0] >= ' ' && label[0] <= '~' ? options?.half : undefined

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
      let end = start,
        count = 0
      for (; end < label.length; end++) {
        if (blank && end > start) break
        let d = label === '\n' || label[end] === '\t' ? 0 : (half ?? offset(label[end]))
        if (d === undefined) return
        if (pair) d += pair(label[end], text[match.index + end + 1] ?? '')
        if (share && room) d -= share * Math.max(0, room.get(label[end]) ?? 0)
        // A half-width voicing mark takes another worksheet advance
        // but shares a single CSS spacing with the base kana.
        let last = end
        while (label[last + 1] === '\uff9e' || label[last + 1] === '\uff9f') {
          const mark = offset(label[++last])
          if (mark === undefined) return
          d += mark
        }
        const mean = (sum + d) / (count + 1)
        if (mean < min || mean > max) break
        sum += d
        count++
        end = last
        // Each prefix constrains the range of spacing available to the run.
        // Intersect the ranges as it grows, keeping this scan linear.
        if (precision) {
          min = Math.max(min, (sum - precision) / count)
          max = Math.min(max, (sum + precision) / count)
        }
      }
      const spacing = label === '\n' ? 0 : sum / count + (hyphen?.correction ?? 0)
      const run: CellRun = {
        text: label.slice(start, end),
        style: { letterSpacing: spacing + 'px' },
      }
      if (half !== undefined) run.style.fontFeatureSettings = '"hwid"'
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
      if (internal && options?.japanese === 'words' && label !== '-') run.join = true
      if (blank) run.style.whiteSpace = 'pre'
      runs.push(run)
      start = end
    }
  }
  return runs
}

function wrapKind(cell: Cell, text: string, fixed: boolean, font: FontIdentity, scaled: boolean) {
  if (!text.trim()) return
  if (!fixed && /^[ -~\u00a0]+$/.test(text)) return 'latin'
  if (fixed || font.family === 'Noto Sans JP') return japaneseKind(cell, text, font)
  // A verified Japanese profile also supplies advances for common
  // marks. Unsupported symbols still leave the label to the browser.
  const label = scaled ? text.replace(/[々〇※…〜□■○●★☆⇒\uff61-\uff9f]/g, '') : text
  if (
    (scaled || font.family === 'Calibri' || font.family === 'Cambria') &&
    /[ぁ-ゖァ-ヺ\u3000\u3400-\u9fff０-９]/.test(text) &&
    /^[ -~ぁ-ゖァ-ヺー・「」、。【】①-⑳\u3000\u3400-\u9fff\uff01-\uff60]+$/.test(label)
  )
    return 'proportional'
  if (
    /^[ -~\u2010-\u2027、。\u3400-\u9fff\uff01-\uff60]+$/.test(text) &&
    /[\u3400-\u9fff]/.test(text) &&
    (/[ -~]/.test(text) || /^[\u3400-\u9fff]+$/.test(text))
  )
    return 'proportional'
  if (/[ぁ-ゖァ-ヺ]/.test(text) && /^[ぁ-ゖァ-ヺー・「」、。\u3400-\u9fff]+$/.test(text))
    return 'asian'
}

// Try the Latin theme for Western text and circled numbers. Keep the
// original Japanese face and wrap allowance unless the grid succeeds.
export const wrapThemes = new WeakMap<Cell, Cell['style']>()

// Called within the workbook's bounded row fitting pass.
// Preserve the original strings and let CSS choose the line breaks.
export function wrapSpacing(
  mdw: number,
  aliases: ReadonlyMap<string, string> | undefined,
  budget: number,
) {
  // Keep device profiles and design estimates on separate allowances.
  // Charge only the final runs, even when replacing them for hyphens.
  let deviceBudget = budget
  const perCell = 4096
  // Probe once per workbook. A blocked shadow or stylesheet leaves the
  // original word spacing intact in both measurement and rendering.
  let rules: boolean | undefined
  const track = wrapTrack(mdw)
  const measure = gridMetrics(mdw, aliases)
  const halfWidths = new Map<string, boolean>()
  let canvas: CanvasRenderingContext2D | null | undefined
  // The cell wrap allowance scales inherited text. An explicit run
  // keeps its authored em. Only combine verified cuts at the same size.
  function styledRuns(
    c: CanvasRenderingContext2D,
    cell: CellRun['style'],
    label: string,
    authored: readonly CellRun[],
    japanese: 'words' | 'cells',
  ) {
    const parts: CellRun[] = []
    let start = 0
    for (const { text, style } of authored) {
      if (
        !label.startsWith(text, start) ||
        style.verticalAlign ||
        style.letterSpacing ||
        (style.fontFamily && style.fontFamily !== cell.fontFamily) ||
        (style.fontSize && parseFloat(style.fontSize) * wrapScale(mdw) + 'pt' !== cell.fontSize)
      )
        return
      const font = cellFont({ ...cell, ...style })
      const { design } = measure(c, font, true, false, !style.fontSize)
      if (!design) return
      const runs = gridRuns(text, design.offset, Math.min(budget, perCell) - parts.length, 0.125, {
        japanese,
      })
      if (!runs) return
      for (const run of runs) {
        run.style = { ...style, ...run.style }
        parts.push(run)
      }
      start += text.length
    }
    if (start === label.length && parts.length) return parts
  }
  const space = (cell: Cell, authored?: readonly CellRun[]) => {
    const theme = wrapThemes.get(cell)
    const style = theme && /[ -~①-⑳]/.test(cell.text) ? { ...cell.style, ...theme } : cell.style
    if (
      !track ||
      !style?.fontSize ||
      !style.fontFamily ||
      (((style.paddingLeft && !style.borderLeft) || (style.paddingRight && !style.borderRight)) &&
        !cellIndents.has(cell)) ||
      parseFloat(style.borderLeft ?? '0') > 2 ||
      parseFloat(style.borderRight ?? '0') > 2 ||
      style.letterSpacing ||
      cell.numberKind
    )
      return
    const font = cellFont(style)
    const { family } = font.identity
    const fixed = family === 'MS Gothic' || family === 'MS Mincho'
    const meiryo = family === 'Meiryo'
    const scaled =
      family === 'MS PGothic' ||
      family === 'Meiryo UI' ||
      family === 'Yu Gothic' ||
      family === 'Yu Gothic Bold' ||
      family === 'Yu Gothic UI'
    if ((fixed || meiryo || scaled) !== (style.fontKerning === 'none')) return
    const text = cell.text.replace(/[\r\n]/g, '')
    // A tab in a Japanese Yu Gothic label has no advance.
    // Keep the original characters for search and copy.
    const tabs =
      !authored && !theme && text.includes('\t') && kanaFamily(font.identity) === 'Yu Gothic'
    const plain = tabs ? text.replaceAll('\t', '') : text
    const kind = wrapKind(cell, plain, fixed, font.identity, scaled)
    if (!kind || (tabs && kind !== 'proportional')) return
    const asian = kind === 'asian'
    if (meiryo && asian) return
    const mixed = kind === 'proportional'
    if (authored && (!mixed || !scaled || text.includes('-'))) return
    const japanese = !mixed && !asian && kind !== 'latin'
    const cells = mixed
      ? /[ -]/.test(text)
        ? 'words'
        : 'cells'
      : kind === 'words' || kind === 'cells'
        ? kind
        : undefined
    let margin, spacing, fullCells, slant, substitute, advance
    try {
      if (canvas === undefined) canvas = document.createElement('canvas').getContext('2d')
      if (!canvas || !('letterSpacing' in canvas)) return
      canvas.fontKerning = 'none'
      const { metrics, design } = measure(canvas, font, asian || scaled, japanese, scaled)
      if (scaled && !design) return
      if ((!metrics && !design) || (meiryo && !metrics?.device)) return
      slant = design?.slant
      // Keep browser shaping. Return only a confirmed substitute to
      // let the row fitter qualify its label for an ink check at paint.
      if (kind === 'mixed') return metrics?.substitute ? cell : undefined
      // An ordinary space takes priority over an emergency break,
      // even when a whole Japanese word cannot fit on one line.
      fullCells = metrics?.fullCells
      if (cells && !fullCells && !mixed) return
      if (fixed && !fullCells && /[\uff01-\uff60…※‐]/.test(text)) return
      if (fixed && cells && metrics?.substitute && /[a-z]/i.test(text)) substitute = cell
      const half =
        substitute && aliases && metrics?.japanese
          ? halfWidthSpacing(canvas, font, metrics.japanese.digit, aliases, halfWidths)
          : undefined
      if (substitute && !half) return substitute
      const label = displayText(cell.text)
      let average = 0
      const latin = metrics?.device ?? design
      if (kind === 'latin' && wrappedFill(cell)) advance = latin?.advance
      // Mixed Han and Latin labels use the same word and punctuation
      // breaks as Japanese. Round the full cells to the half-pixel grid
      // and use the Latin offsets at the original size. A substitute
      // fitted to Latin alone would also shrink the adjacent Han.
      const wide = Math.round((font.size * 2) / (meiryo ? wrapScale(mdw) : 1)) / 2 - font.size
      const full =
        mixed && latin && (family === 'Calibri' || family === 'Cambria')
          ? fullWidthOffsets(canvas, font)
          : undefined
      if (mixed) canvas.font = font.face
      const punctuation =
        mixed && !full ? Math.round(font.size * 2) / 2 - canvas.measureText('、').width : 0
      const device =
        mixed && !scaled
          ? {
              margin: latin?.margin ?? metrics?.margin ?? Math.ceil(mdw / 2),
              offset: (ch: string) => {
                if (full && (ch >= '\u3000' || (ch >= '①' && ch <= '⑳'))) return full(ch)
                if (ch === '、' || ch === '。') return punctuation
                if (ch >= '\u3000') return wide
                return ch <= '~' ? (latin?.original(ch) ?? 0) : 0
              },
            }
          : cells && !scaled
            ? metrics?.japanese
            : latin
      const hyphen = /[ A-Za-z0-9-]-/.test(label)
      const dash = cells && hyphen ? hyphenMetrics(canvas, font, half?.width) : undefined
      const hangingOffset = mixed ? undefined : design?.local ? design.offset : metrics?.offset
      // Hyphens get a finer pass below.
      const precision = metrics?.device?.precision ?? 0.25
      const fitted = mixed ? undefined : (design?.fitted ?? metrics?.fitted)
      const limit = Math.min(perCell, label.length)
      const kernEm = tabs && design ? design.advance('一') : 0
      // A device label can borrow idle capacity. Leave room for a
      // full cell of hyphens and estimates in the other allowance.
      let useDevice = !!metrics?.device && (deviceBudget >= limit || budget < perCell)
      let generated: CellRun[] | undefined
      const runs =
        authored && cells
          ? styledRuns(canvas, style, label, authored, cells)
          : device &&
            gridRuns(
              label,
              device.offset,
              Math.min(limit, useDevice ? deviceBudget : budget),
              cells ? 0.125 : hyphen && hangingOffset ? undefined : precision,
              {
                room: mixed ? undefined : (design?.room ?? metrics?.room),
                // A tab turns on kana kerning throughout the cell, including
                // before hard breaks. Snap each pair on the same device grid.
                pair: kernEm
                  ? (left, right) =>
                      Math.round(kanaKerning(left, right, font.identity) * kernEm) / 2
                  : undefined,
                japanese: cells,
                half: half?.spacing,
                hyphen: dash,
              },
            )
      if (
        cells === 'words' &&
        runs?.some((r) => r.join || r.hyphen) &&
        !(rules ??= wrapRules(document.createElement('span')))
      )
        return substitute
      if (device && runs) {
        margin = device.margin
        const first = runs[0].style.letterSpacing
        if (
          !authored &&
          half === undefined &&
          !fitted &&
          runs.every(
            (run) =>
              !run.hyphen &&
              !run.join &&
              !run.style.whiteSpace &&
              run.style.letterSpacing === first,
          )
        )
          spacing = first
        else {
          generated = runs
          spacing = '0px'
        }
      } else {
        // Without per-glyph offsets the substitute's average can distort
        // narrow letters. Retain the browser layout when out of runs.
        if (cells || !metrics?.advance) return substitute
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
      // Prefer the independent allowance for hyphens. A device label
      // can still use its own runs if the finer pass no longer fits.
      const chargeBreak = !!metrics?.device && budget < limit && deviceBudget > budget
      const breaks = chargeBreak ? deviceBudget : budget
      if (
        breaks &&
        hangingOffset &&
        hyphen &&
        (rules ??= wrapRules(document.createElement('span')))
      ) {
        const dash = hyphenMetrics(canvas, fitted ?? font)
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
        const split = exact ? 0.125 : 0.25
        const parts =
          dash &&
          gridRuns(label, offset, Math.min(limit, breaks), split, {
            room: metrics?.room,
            hyphen: { ...dash, correction },
          })
        if (parts) {
          useDevice = chargeBreak
          generated = parts
        }
      }
      if (generated) {
        // An opening bracket is drawn against the far edge of a full-width
        // glyph. Move its ink along with the reduced fallback advance.
        if (scaled && !design?.local)
          for (const run of generated) {
            const shift = parseFloat(run.style.letterSpacing ?? '')
            if (shift < 0 && /^[（「『〔［｛【〈《]$/.test(run.text)) {
              run.style.position = 'relative'
              run.style.left = shift + 'px'
            }
          }
        if (fitted) for (const run of generated) run.style.fontSize = fitted.size + 'px'
        if (useDevice) deviceBudget -= generated.length
        else budget -= generated.length
        richCells.set(cell, generated)
      }
    } catch {
      // Some browser policies permit DOM layout but block text metrics.
      canvas = null
      return
    }

    // Only the quarter-digit margins are fixed. The single grid track
    // follows the available width even after a column resize or reset.
    // wrapCell places thin and medium rules one pixel beyond the
    // normal inset. Count that pixel within the measured wrap margin.
    const padding = (side: 'Left' | 'Right') => {
      const inset = style[`border${side}`] ? 3 : 2
      return Math.max(0, margin / 2 + cellPadding(style, `padding${side}`) - inset) + 'px'
    }
    const align = style.textAlign
    cell.style = {
      ...style,
      ...(cells === 'words'
        ? { wordBreak: 'keep-all' }
        : fullCells || mixed || asian
          ? { lineBreak: 'anywhere' }
          : {}),
      gridTemplateColumns: track(cell, slant, advance),
      ...(tabs ? { tabSize: '0' } : {}),
      justifyContent: align === 'right' || align === 'center' || align === 'left' ? align : 'start',
      fontKerning: mixed ? style.fontKerning : 'none',
      letterSpacing: spacing,
      paddingLeft: padding('Left'),
      paddingRight: padding('Right'),
    }
    return substitute
  }
  // Local device pitches may leave accents above the CSS line box.
  // Defer actual ink measurement to visible labels only.
  return (cell: Cell) => {
    const authored = richCells.get(cell)
    const substitute = space(cell, authored)
    if (authored) return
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
