import type { rotationGrid } from './gridMetrics.js'
import type { AnchorMap } from './anchors.js'
import { readyFont } from '../fonts/ready.js'
import type { Cell, FontMetricWarning, Sheet } from '../api.js'
import { deviceMetrics } from '../fonts/device.js'
import deviceData from '../fonts/data/deviceData.json' with { type: 'json' }

const sheetStyles = new Map<string, number[]>(
  deviceData.sheetStyles as unknown as readonly [string, number[]][],
)
import { documentCells, fallbackCell, warningCells } from '../fonts/fallback.js'
import { japaneseFamily, substitute, uiSemilight } from '../fonts/family.js'
import { japaneseAdvance, japaneseWidths } from '../fonts/japaneseWidths.js'
import { missingLatinWidths } from '../fonts/latinWidths.js'
import { romanMetrics } from '../fonts/romanAdvances.js'
import { deviceAsianWidths, missingAsian } from '../fonts/wordAsianWidths.js'
import {
  fontIdentity,
  metricFace,
  windowsCell,
  type DesignCell,
  type FontIdentity,
  type MeasuredFont,
} from '../fonts/metrics.js'
import { officeCell, substitutePitch } from '../fonts/wordMetrics.js'
import { measureAdvance, setTextFont } from '../render/advances.js'
import { textFormats, textSection } from './textFormat.js'
import { numberSpacing } from '../render/numbers.js'

type Style = Partial<CSSStyleDeclaration>
const defaultFamily = 'Arial, "Microsoft YaHei", sans-serif'

// Workbooks often retain unused formats and strings. Resolve each entry
// only on first use so stale fonts need no measurements or diagnostics.
export function indexedLookup<T, R>(entries: T[], read: (entry: T, index: number) => R) {
  const cache: R[] = []
  return (index: number) => {
    const entry = entries[index]
    if (entry !== undefined) return (cache[index] ??= read(entry, index))
  }
}

// Excel lays out the grid in half pixels. The em is rounded before the
// advances and the vertical font metrics are converted to grid units.
export const gridEm = (points: number) => Math.round((points * 8) / 3)

// One grid unit of allowance per four Normal digits.
export const wrapScale = (mdw: number) => 1 + 1 / (8 * mdw)

// A wrapped grid reserves one half-pixel per four Normal digits of text.
// Solve for the text track from the live inner width. The quarter-pixel
// midpoint rounds fractional line advances to the nearest grid position.
type GridAdvance = (ch: string) => number | undefined
const wrapPeriods = new WeakMap<Cell, { period: number; slant: number; advance?: GridAdvance }>()
export function wrapTrack(mdw: number) {
  const period = 8 * mdw
  const track = `calc(100% - max(1.5px, round(up, 100% / ${period + 1}, 0.5px)) + 0.25px)`
  if (typeof CSS === 'undefined' || !CSS.supports?.('grid-template-columns', track)) return
  const normal = { period, slant: 0 }
  return (cell: Cell, slant = 0, advance?: GridAdvance) => {
    wrapPeriods.set(cell, slant || advance ? { period, slant, advance } : normal)
    return slant ? `calc(${track} - ${slant}px)` : track
  }
}

// Invert the track for column AutoFit, including italic clearance.
// Keep the viewer's usual clearance when it covers the grid allowance.
export function fitColumnText(cell: Cell, advance: number) {
  const grid = wrapPeriods.get(cell)
  if (!grid) return advance + 3
  const width = advance + grid.slant
  return width + Math.max(3, Math.ceil((2 * width) / grid.period) / 2)
}

// Excel reserves a fifth of the selected italic cut's ascent after
// rounding the track. Monotype Corsiva has only a slanted face.
export function italicClearance(identity: FontIdentity, em: number) {
  const name = identity.name.toLowerCase()
  if (!identity.italic && name !== 'monotype corsiva') return 0
  const design = officeCell(identity) ?? substitutePitch(identity, true)
  const device = deviceMetrics(identity, em, sheetStyles.get(name), design)
  const ascent = device?.ascent ?? Math.round(em * (design?.ascent ?? 0))
  return Math.floor(ascent / 5) / 2
}

// Stored row heights use points in XML and twentieths of a point in BIFF.
// Truncate only after conversion, keeping the original half-pixel boundary.
export const rowPixels = (points: number) =>
  Math.max(0, Math.min(1000, Math.floor((points * 8) / 3) / 2))

// Compute in the grid's half-pixel units. Excel reserves a full em above
// the baseline, mirrors excess ascent below it and splits external leading.
// A short ascent uses one unit of that leading before the split.
function gridPitch(em: number, ascent: number, descent: number, external = 0) {
  const pad =
    Math.max(0, ascent - em) + Math.max(0, Math.floor((external - (ascent < em ? 1 : 0)) / 2))
  return { pitch: (em + descent + 2 * pad + 1) / 2, below: (descent + pad) / 2 }
}

// Private and installed faces use the same grid. Resolve the selected
// face's device bounds first, then its own Windows design cell.
function fontPitch(
  selected: FontIdentity,
  em: number,
  sheet?: readonly number[],
  fallback?: DesignCell,
) {
  const device = deviceMetrics(selected, em, sheet, fallback)
  if (device) return gridPitch(em, device.ascent, device.descent, device.externalLeading)
  const face = windowsCell(selected) ?? fallback
  if (!face) return
  const { ascent, leading, externalLeading = 0 } = face
  const units = (ratio: number) => Math.round(em * ratio)
  const descent = units(leading - ascent)
  // Keep the previous estimate for unverified typewriter substitutes.
  if (!selected.embedded && selected.family === 'Lucida Sans Typewriter')
    return {
      pitch: (units(ascent) + descent + units(externalLeading + 0.035) + 1) / 2,
      below: descent / 2,
    }
  return gridPitch(em, units(ascent), descent, units(externalLeading))
}

function sheetAliasTarget(key: string, aliases: ReadonlyMap<string, string>) {
  for (const face of aliases.values()) if (face.trim().toLowerCase() === key) return true
  return false
}

// Use the worksheet-only device styles for the selected local face.
// A CSS override or the target of an alias may have different metrics.
export function localSheetStyles(name: string, aliases?: ReadonlyMap<string, string>) {
  const key = name.trim().toLowerCase()
  const variants = sheetStyles.get(key)
  if (!variants || !aliases) return
  const cells = documentCells(aliases)
  if (!cells.localFamily(name)) return
  if (sheetAliasTarget(key, aliases)) return
  // A system substitute such as regular Arial for Arial Narrow
  // can pass the browser's family presence check.
  return cells.officeAvailable(name) ? variants : false
}

// A row can use a format for height without painting any of its text.
type RowWarning = {
  family: string
  present: boolean | undefined
  provenance: FontMetricWarning['provenance']
}

export function rowMetrics(
  name: string,
  points: number,
  aliases?: ReadonlyMap<string, string>,
  bold = false,
  italic = false,
  family?: string,
  fallback?: string,
):
  | { pitch: number; below?: number; estimated?: true; fallback?: string; warning?: RowWarning }
  | undefined {
  if (name.length > 100) return
  const identity = fontIdentity(name, aliases, bold, italic)
  const selected = metricFace(identity)
  const em = gridEm(points)
  const variants = identity.alias ? undefined : localSheetStyles(selected.name, aliases)
  const metrics = fontPitch(selected, em, variants || undefined)
  // Prefer a missing face's worksheet device profile over a
  // general design estimate, retaining the latter for CSS overrides.
  const key = name.trim().toLowerCase()
  const sheet = !identity.alias && !variants ? sheetStyles.get(key) : undefined
  if (metrics && !sheet) return metrics
  const cells = aliases && documentCells(aliases)
  const present = variants !== false && cells?.available(selected.name)
  // An Office installation may supply a face absent in the browser.
  // Preserve taller cached heights with either kind of substitute.
  if (present === false && aliases && cells) {
    const design = sheet ? undefined : (officeCell(identity) ?? substitutePitch(identity, true))
    const grid =
      (sheet || design) &&
      !identity.alias &&
      !sheetAliasTarget(key, aliases) &&
      cells.missingLatin(identity)
        ? fontPitch(identity, em, sheet, design)
        : undefined
    const substitute =
      grid ??
      (!metrics && fallback && cells.available(fallback)
        ? fontPitch(fontIdentity(fallback, undefined, bold, italic), em)
        : undefined)
    if (substitute) {
      const warning: RowWarning | undefined = cells.listener
        ? { family: name, present, provenance: 'preset' }
        : undefined
      return { ...substitute, estimated: true, fallback: grid ? undefined : fallback, warning }
    }
  }
  if (metrics) return metrics
  // CSS normal can include part of the Windows ascender in its gap.
  // Treat it as part of the measured cell, not a second external margin.
  const stack = family && sheetFont(identity, family, em).face
  const browser = fallbackCell(aliases, identity, stack, null)
  const warning: RowWarning | undefined =
    cells?.listener && name.trim()
      ? {
          family: name.trim(),
          present: cells.measuredPresence(identity),
          provenance: browser ? 'browser' : 'estimate',
        }
      : undefined
  if (browser) {
    const units = (ratio: number) => Math.round(em * ratio)
    const pitch = gridPitch(
      em,
      units(browser.ascent + browser.externalLeading),
      units(browser.leading - browser.ascent),
    )
    if (!present) return { ...pitch, estimated: true, warning }
    return warning ? { ...pitch, warning } : pitch
  }
  return { pitch: Math.max(1, Math.ceil(1.2 * em)) / 2, estimated: true, warning }
}

// Retain the original row floors for auto-fit and the drawing constraints
// for local resizes. Release these private metrics with the sheet.
export const sheetMetrics = new WeakMap<
  Sheet,
  {
    anchors: AnchorMap
    standard?: number
    grid?: RotationGrid
    exceptions?: Map<number, number>
    extra?: Map<number, number>
  }
>()

// The pitch repeats for every wrapped line and includes the vertical margins.
export function setRowPitch(style: Style, pitch?: number) {
  if (!pitch) return
  style.lineHeight = pitch + 'px'
  style.paddingTop = style.paddingBottom = '0px'
}

export function sheetFont(identity: FontIdentity, family: string, size: number): MeasuredFont {
  const weight = identity.bold ? 'bold' : uiSemilight(identity.alias ?? identity.name)?.weight
  const face =
    (identity.italic ? 'italic ' : '') + (weight ? weight + ' ' : '') + size + 'px ' + family
  return { identity, face: readyFont(face), size, spacing: 0, widthScale: 1 }
}

function fontSize(style?: Style) {
  const size = style?.fontSize
  return size ? parseFloat(size) * (size.endsWith('pt') ? 4 / 3 : 1) : 14
}

// Cell styles already contain the CSS stack, including any local substitution.
// Resolve the final weight and slant after table and conditional overrides.
export function cellFont(style?: Style) {
  const family = style?.fontFamily ?? defaultFamily
  // The private paint prefix always retains the authored family next.
  const name = family
    .replace(/^"FolioAptos\d+", (?="Aptos", )/i, '')
    .split(',', 1)[0]
    .trim()
    .replace(/^["']|["']$/g, '')
  const identity = fontIdentity(
    name,
    undefined,
    style?.fontWeight === 'bold',
    style?.fontStyle === 'italic',
  )
  const font = sheetFont(identity, family, fontSize(style))
  return style?.letterSpacing ? { ...font, spacing: parseFloat(style.letterSpacing) || 0 } : font
}

export function cellPadding(style: Style | undefined, side: 'paddingLeft' | 'paddingRight') {
  const pad = style?.[side]
  return pad ? parseFloat(pad) * (pad.endsWith('em') ? fontSize(style) : 1) : 2
}

// CSS preserves line feeds in text nodes. Normalize standalone CR from
// BIFF and escaped SpreadsheetML without changing the stored cell value.
export const displayText = (text: string) =>
  text.includes('\r') ? text.replace(/\r\n?/g, '\n') : text

// SpreadsheetML textRotation and BIFF8 XF.trot share an encoding.
// Conditional formatting can replace a cell's style after import.
export const cellRotations = new WeakMap<Cell, number>()

export function setCellRotation(cell: Cell, rotation = 0) {
  if (
    !cell.blank &&
    (rotation === 255 || (Number.isInteger(rotation) && rotation > 0 && rotation <= 180))
  )
    cellRotations.set(cell, rotation)
}

// Store only parsed properties. Shared string runs can be reused by many
// cells without retaining the worksheet DOM or changing the public Cell.
export type CellRun = {
  text: string
  style: Style
  join?: boolean
  hyphen?: { advance: number; spacing: number }
}
export const richCells = new WeakMap<Cell, readonly CellRun[]>()
// Positive values reserve room on the left, negative on the right.
// Overflow markers span the original cell, even for a formatted label.
export const cellIndents = new WeakMap<Cell, number>()

export const shrinkToFit = new WeakSet<Cell>()

// Use one display cell for measurement and paint. Raw text still drives
// search, selection, charts and the clipboard.
export const measuredLabels = new WeakMap<Cell, Cell>()
export function gridCell(cell: Cell) {
  const format = textFormats.get(cell)
  if (!format) return cell
  const known = measuredLabels.get(cell)
  if (known) return known
  const raw = displayText(cell.text)
  const result = textSection(format, raw)
  if (!result) return cell
  const { parts, spacing } = result
  const text = parts.map((p) => p ?? raw).join('')
  const label = { ...cell, text }
  const original = richCells.get(cell)
  if (original) {
    const runs: CellRun[] = []
    for (const part of parts) {
      if (runs.length + (part === null ? original.length : 1) > 4096) return cell
      if (part === null) runs.push(...original)
      else runs.push({ text: part, style: {} })
    }
    if (runs.length) richCells.set(label, runs)
  }
  if (spacing.left || spacing.right || spacing.fill) numberSpacing.set(label, spacing)
  setCellRotation(label, cellRotations.get(cell))
  const indent = cellIndents.get(cell)
  if (indent) cellIndents.set(label, indent)
  if (shrinkToFit.has(cell)) shrinkToFit.add(label)
  return label
}

// A text fill consumes the space left after formatting. AutoFit measures
// its contents before adding fill characters or overflow markers.
export function wrappedFill(cell: Cell) {
  const pad = numberSpacing.get(cell)
  return !!(
    pad &&
    pad !== 'overflow' &&
    pad.fill &&
    !cell.numberKind &&
    cell.style?.whiteSpace === 'pre-wrap'
  )
}

export function hasFormatSpacing(cell: Cell) {
  return numberSpacing.has(cell)
}

// Use the worksheet digit grid for numeric dates. Named months and
// localized text still need the browser's shaping and fallback.
export function numericDate(cell: Cell) {
  return cell.numberKind === 'date' && /^\d+\/\d+\/\d+$/.test(cell.text)
}

// A format overflow, like an invalid date, shows width-dependent markers
// even when the original value itself would fit.
export function invalidNumber(cell: Cell) {
  return cell.numberKind === 'invalid-date' || numberSpacing.get(cell) === 'overflow'
}

// A suppressed zero still blocks overflow and keeps its formatted
// text for selection, search and copy. Only its grid label is absent.
export const hiddenZeros = new WeakSet<Cell>()
export function hideZeros(zeros: Set<Cell>) {
  for (const cell of zeros) {
    hiddenZeros.add(cell)
    cellRotations.delete(cell)
    shrinkToFit.delete(cell)
  }
}

// Keep only explicit font declarations on styles. A format can supply
// grid dimensions without ever supplying a glyph to a populated cell.
export function sheetWarnings(aliases?: ReadonlyMap<string, string>) {
  const cells = warningCells(aliases)
  if (!cells) return
  const faces = new WeakMap<Style, string | RowWarning>()
  const shared = new WeakMap<readonly CellRun[], boolean>()
  const check = (style: Style) => {
    const name = faces.get(style)
    if (!name) return
    faces.delete(style)
    if (typeof name !== 'string') return cells.report(name.family, name.present, name.provenance)
    const id = fontIdentity(
      name,
      aliases,
      style.fontWeight === 'bold',
      style.fontStyle === 'italic',
    )
    if (windowsCell(metricFace(id))) cells.preset(id)
  }
  // A shared string can inherit its cell's font on just some spans.
  function cell(text: string, style?: Style, runs?: readonly CellRun[]) {
    if (runs) {
      let inherits = shared.get(runs)
      if (inherits === undefined) {
        inherits = false
        for (const run of runs) {
          if (!run.text.trim()) continue
          if (run.style.fontFamily) check(run.style)
          else inherits = true
        }
        shared.set(runs, inherits)
      }
      if (!inherits) return
    }
    if (style && faces.has(style) && text.trim()) check(style)
  }
  return { faces, cell }
}

// Generated spaces and word joiners leave Find and copy untouched.
// Scope the rule to one cell and share it between wrap measurements.
let wrapStyle: CSSStyleSheet | undefined
export function wrapRules(inline: HTMLElement) {
  try {
    if (!wrapStyle) {
      if (!CSS.supports('selector(::slotted([data-hyphen])::after)')) return false
      const sheet = new CSSStyleSheet()
      sheet.insertRule(
        '::slotted([data-hyphen])::after { content:" "; white-space:normal; letter-spacing:var(--folio-hyphen-spacing) }',
      )
      // Keep internal punctuation in the same word until an emergency
      // break. The generated joiners have no advance or copied text.
      sheet.insertRule(
        '::slotted([data-join])::before,::slotted([data-join])::after { content:"\u2060";letter-spacing:0 }',
      )
      wrapStyle = sheet
    }
    if (!('adoptedStyleSheets' in ShadowRoot.prototype)) return false
    const root = inline.attachShadow({ mode: 'closed' })
    root.append(document.createElement('slot'))
    root.adoptedStyleSheets = [wrapStyle]
    return true
  } catch {
    return false
  }
}

// Only auto-sized labels measured at this width may rebalance leading.
// A natural measurement box has no height and keeps the original pitch.
export const substituteLabels = new WeakMap<Cell, { width: string; height: number }>()

function paintSubstitute(box: HTMLElement, cell: Cell, text: string, inline?: HTMLElement) {
  const fit = substituteLabels.get(cell)
  if (!fit) return
  const font = cellFont(cell.style)
  const local = sheetStyles.has(font.identity.name.toLowerCase())
  const padding = local ? parseFloat(cell.style?.paddingBottom ?? '') || 0 : 0
  const height = parseFloat(box.style.height)
  const pitch = parseFloat(cell.style?.lineHeight ?? '')
  const count = fit.height / pitch
  // A shared row baseline can add bottom padding. The Normal font can
  // also make a single short line taller than its own cell.
  if (
    box.style.width !== fit.width ||
    !(Number.isInteger(count) && count >= (local ? 1 : 2)) ||
    !(height === fit.height + padding || (local && count === 1 && height > fit.height + padding)) ||
    box.style.alignContent === 'start' ||
    box.style.alignContent === 'end'
  )
    return
  try {
    const c = (context ??= document.createElement('canvas').getContext('2d'))
    if (!c) return
    c.save()
    try {
      c.font = font.face
      c.fontKerning = 'none'
      c.letterSpacing = '0px'
      c.textRendering = 'auto'
      // With hard breaks use the actual first and last lines. For soft
      // wraps, bound both edges without another DOM layout.
      const lines = text.split('\n')
      const hard = lines.length === count
      const top = c.measureText(hard ? lines[0] : text)
      const bottom = hard ? c.measureText(lines[count - 1]) : top
      const a = top.fontBoundingBoxAscent,
        d = top.fontBoundingBoxDescent
      const up = top.actualBoundingBoxAscent,
        down = bottom.actualBoundingBoxDescent
      // CSS splits leading and floors the space above the baseline.
      const baseline = (p: number) => a + Math.floor((p - a - d) / 2)
      const start = baseline(pitch)
      // A hard line touching the upper edge can lose ink to pixel rounding.
      const high = local && (up > start || (hard && up === start))
      if (!(up > 0 && (high || down > pitch - start))) return
      // Reserve both one-pixel cell insets and a pixel for rounding.
      // Allow half the rounding pixel per edge in a soft wrap.
      // For hard lines that still spill
      // or whose bold ink already exceeds the pitch, keep lines apart.
      const gaps = count - 1,
        excess = up + down - pitch
      const reduction = gaps ? Math.max(0, excess + 3) / gaps : 0
      const shrink = !local && hard && (excess + 2 > gaps || (excess > 0 && font.identity.bold))
      const line = shrink
        ? pitch + Number(font.identity.bold)
        : Math.max(font.size, pitch - Math.min(local && !hard ? 1.5 : 1, reduction))
      const ink = up + down + gaps * line
      // A single label has no interline gap. Keep its size through
      // half-pixel rounding when centering the ink is sufficient.
      const scale =
        !gaps && excess > 0.5 && !font.spacing
          ? Math.min(1, (height - 0.5) / ink)
          : shrink
            ? (fit.height - 3) / ink
            : 1
      if (!(scale > 0 && scale <= 1 && (!gaps || ink * scale <= fit.height))) return
      // A fitted multiline label fills the row. Split any change in
      // leading between its two edges to keep the measured ink inside.
      if (gaps) box.style.alignContent = 'center'
      const span = inline ?? document.createElement('span')
      const dy = (line + up - down) / 2 - baseline(line)
      span.style.translate = '0 ' + (dy * scale + (!gaps ? padding / 2 : 0)) + 'px'
      if (inline) {
        // Generated spacing runs use the same face and line pitch.
        // Keep their advances, hard breaks and selection intact.
        for (const part of inline.querySelectorAll('span')) part.style.lineHeight = line + 'px'
        if (scale < 1) inline.style.transform = 'scale(' + scale + ')'
        return
      }
      span.style.lineHeight = line + 'px'
      if (scale < 1) {
        // Scale both axes and restore each hard line's measured advance.
        // Keep the text and its line feeds intact for copy and search.
        span.style.transform = 'scale(' + scale + ')'
        span.style.transformOrigin = 'left center'
        span.style.width = 100 / scale + '%'
        span.style.whiteSpace = 'pre'
        for (const [i, value] of lines.entries()) {
          const part = document.createElement('span')
          if (value) {
            const width = c.measureText(value).width
            part.style.letterSpacing = (width / scale - width) / value.length + 'px'
          }
          part.textContent = value + (i < gaps ? '\n' : '')
          span.append(part)
        }
      } else span.textContent = text
      box.replaceChildren(span)
      return true
    } finally {
      c.restore()
    }
  } catch {
    // A blocked or incomplete canvas retains normal text.
  }
}

function displayRuns(cell: Cell, text: string): readonly CellRun[] | undefined {
  if (cell.numberKind || (text !== cell.text && /^#+$/.test(text))) return
  const runs = richCells.get(cell)
  if (text === displayText(cell.text)) return runs
  const pad = numberSpacing.get(cell)
  if (!pad || pad === 'overflow' || !pad.fill || pad.at === undefined) return
  const length = text.length - cell.text.length
  if (length <= 0) return
  const fill = {
    text: text.slice(pad.at, pad.at + length),
    style: { letterSpacing: 'var(--folio-fill-spacing,normal)' },
  }
  if (!runs || (wrapPeriods.has(cell) && pad.at > 0 && pad.at < cell.text.length))
    return [
      { text: cell.text.slice(0, pad.at), style: {} },
      fill,
      { text: cell.text.slice(pad.at), style: {} },
    ]
  // A * token ends the preceding literal, so it always lands at a run boundary.
  let offset = 0,
    i = 0
  while (i < runs.length && offset < pad.at) offset += runs[i++].text.length
  return [...runs.slice(0, i), fill, ...runs.slice(i)]
}

// A single grid item keeps adjacent runs in the same inline formatting
// context. Suppress the parent font strut so small lines can shrink.
export function paintCellText(box: HTMLElement, cell: Cell | undefined, text: string) {
  // Keep the full punctuation advance at a boundary. A trailing
  // ideographic space can still hang outside the line in pre-wrap.
  if (cell?.style?.lineBreak === 'anywhere' || cell?.style?.wordBreak === 'keep-all')
    box.style.setProperty('text-spacing-trim', 'space-all')
  // Only expanded fills need a single line. Let AutoFit measure the
  // unfilled text, which can wrap even when no fill character fits.
  const pad = cell && numberSpacing.get(cell)
  if (pad && (cell?.numberKind || (pad !== 'overflow' && pad.fill && text !== cell?.text)))
    box.style.whiteSpace = 'pre'
  // A terminal LF starts an empty worksheet line. Give that line
  // an inline box without inserting a character into the stored value.
  const trailing = box.style.whiteSpace === 'pre-wrap' && text.endsWith('\n')
  let runs = cell && displayRuns(cell, text)
  if (trailing && !runs) runs = [{ text, style: {} }]
  if (!runs) {
    if (cell && box.style.height && paintSubstitute(box, cell, text)) return
    box.textContent = text
    return
  }
  const inline = document.createElement('span')
  const rules = runs.some((run) => run.hyphen || run.join) && wrapRules(inline)
  inline.style.lineHeight = '0'
  // The containing block's font supplies the eight-space tab stops.
  if (!text.includes('\t')) inline.style.fontSize = '0'
  for (const run of runs) {
    const span = document.createElement('span')
    span.style.fontSize = cell?.style?.fontSize ?? '14px'
    span.style.lineHeight = cell?.style?.lineHeight ?? '1.2'
    Object.assign(span.style, run.style)
    if (run.style.fontFamily) span.style.fontFamily = readyFont(run.style.fontFamily)
    let label = run.text
    // The break belongs to its own run and can raise the previous line.
    // Give it that run's pitch without adding a second font baseline.
    if (label.startsWith('\n') && inline.lastChild) {
      const newline = document.createElement('span')
      newline.style.lineHeight = span.style.lineHeight
      newline.style.verticalAlign = 'bottom'
      newline.textContent = '\n'
      inline.append(newline)
      label = label.slice(1)
    }
    const last = trailing && run === runs[runs.length - 1]
    if (label || last) {
      span.textContent = label
      if (last) span.append(document.createElement('br'))
      if (rules && run.join) span.dataset.join = ''
      if (rules && run.hyphen) {
        span.dataset.hyphen = ''
        span.style.letterSpacing = -run.hyphen.advance + 'px'
        span.style.setProperty('--folio-hyphen-spacing', run.hyphen.spacing + 'px')
      }
      inline.append(span)
    }
  }
  if (cell && box.style.height) paintSubstitute(box, cell, text, inline)
  box.replaceChildren(inline)
}

let context: CanvasRenderingContext2D | null
function cellInset(style?: Style) {
  return (
    cellPadding(style, 'paddingLeft') +
    cellPadding(style, 'paddingRight') +
    (parseFloat(style?.borderLeft ?? '') || 0) +
    (parseFloat(style?.borderRight ?? '') || 0)
  )
}

// CSS border boxes grow to fit their padding. Keep oversized indents
// within the column without reducing the width requested by AutoFit.
export function limitIndent(box: HTMLElement, cell: Cell, width: number) {
  const indent = cellIndents.get(cell)
  if (!indent) return
  const room = width - cellInset(cell.style)
  if (room < 0) {
    const side = indent > 0 ? 'paddingLeft' : 'paddingRight'
    box.style[side] = Math.max(0, cellPadding(cell.style, side) + room) + 'px'
  }
}

export function cellMetrics(cell: Cell) {
  const { style } = cell
  const font = cellFont(style)
  const inset = cellInset(style)
  function width(text: string) {
    const c = (context ??= document.createElement('canvas').getContext('2d'))
    if (!c) throw Error('Canvas unavailable')
    // Match the DOM's language and bitmap strikes. A larger nominal em
    // can select different glyph widths, particularly for MS PGothic.
    const lang = document.documentElement?.lang
    if (c.canvas && c.canvas.lang !== lang) c.canvas.lang = lang ?? ''
    // Canvas auto can omit kerning between adjacent kana that the grid retains.
    c.textRendering = 'optimizeLegibility'
    let result = 0,
      advance = 0
    const runs = !cell.numberKind && text === cell.text && richCells.get(cell)
    let tab = style?.tabSize === '0' ? 0 : undefined
    if (tab === undefined && runs && text.includes('\t')) {
      const scale = setTextFont(c, font.face, font.spacing)
      tab = measureAdvance(c, ' ', font, undefined, scale).advance
    }
    const append = (label: string, face: MeasuredFont, runStyle?: Style) => {
      c.fontKerning = runStyle?.fontKerning === 'none' ? 'none' : 'auto'
      const scale = setTextFont(c, face.face, face.spacing)
      // AutoFit must use the same full-width cells as the DOM. Measuring
      // adjacent punctuation on canvas can silently compress its advance.
      const measure = (s: string) => {
        if (
          (runStyle?.lineBreak === 'anywhere' || runStyle?.wordBreak === 'keep-all') &&
          (face.identity.family === 'MS Gothic' ||
            face.identity.family === 'MS Mincho' ||
            face.identity.family === 'Noto Sans JP')
        ) {
          const wide = measureAdvance(c, '一', face, undefined, scale).advance
          if (runStyle.fontFeatureSettings === '"hwid"')
            return ((wide + face.spacing) * s.length) / 2
          if (!/[ -~]/.test(s)) return wide * s.length
          return (
            measureAdvance(c, '一' + s.replace(/[^ -~]/g, '一') + '一', face, undefined, scale)
              .advance -
            2 * wide
          )
        }
        const width = measureAdvance(c, s, face, undefined, scale).advance
        // Layout rounds each generated span up to a subpixel. Canvas
        // retains the fractions, which add up across a long fitted line.
        return runs && wrapPeriods.has(cell) ? Math.ceil(width * 64) / 64 : width
      }
      if (!/[\t\n]/.test(label)) {
        advance += measure(label)
        return
      }
      for (const [i, line] of label.split('\n').entries()) {
        if (i) {
          result = Math.max(result, advance)
          advance = 0
        }
        if (!line.includes('\t')) advance += measure(line)
        else {
          // CSS Text §4.2 defaults to eight-space tab stops. Skip a stop
          // less than half a space from the current position.
          const space = tab ?? measure(' ')
          for (const [j, run] of line.split('\t').entries()) {
            if (j && space) advance = (Math.floor((advance / space + 0.5) / 8) + 1) * 8 * space
            advance += measure(run)
          }
        }
      }
    }
    if (runs) {
      for (const run of runs) {
        const resolved = { ...style, ...run.style }
        append(run.text, cellFont(resolved), resolved)
      }
    } else append(displayText(text), font, style)
    return Math.max(result, advance)
  }
  const pad = numberSpacing.get(cell)
  if (!pad || pad === 'overflow') return { inset, width }
  // An _x or an unoccupied ? already contributes one blank to the
  // cell text. Reserve the difference using the final styled face.
  const gap = (glyphs: string) =>
    glyphs ? width(glyphs) - width(' '.repeat([...glyphs].length)) : 0
  const left = Math.max(-cellPadding(style, 'paddingLeft'), gap(pad.left))
  const right = Math.max(-cellPadding(style, 'paddingRight'), gap(pad.right))
  return {
    inset: inset + left + right,
    width,
    spacing: { left, right, fill: pad.fill, at: pad.at, tracking: font.spacing },
  }
}

type RotationGrid = ReturnType<typeof rotationGrid>

// Each upright letter advances by one worksheet pitch. Wrapping
// treats a hard break as a new column and uses the longest column.
function stackedHeight(cell: Cell) {
  const wrap = cell.style?.whiteSpace === 'pre-wrap'
  let height = 0,
    column = 0
  const runs = richCells.get(cell)
  for (const run of runs ?? [cell]) {
    const line = run.style?.lineHeight ?? cell.style?.lineHeight
    if (!line?.endsWith('px')) return
    const pitch = parseFloat(line)
    for (const ch of displayText(run.text)) {
      // A hard break terminates an unwrapped rich column, unlike a
      // plain string where the break consumes another grid position.
      if (runs && !wrap && ch === '\n') return column + 1
      if (wrap && ch === '\n') {
        height = Math.max(height, column)
        column = 0
      } else if (!/[\u0300-\u036f]/u.test(ch)) column += pitch * (wrap ? ch.length : 1)
    }
  }
  return Math.max(height, column) + 1
}

function sourceFonts(identity: FontIdentity, aliases?: ReadonlyMap<string, string>) {
  if (
    aliases &&
    !substitute(aliases, identity.name) &&
    !sheetAliasTarget(identity.name.toLowerCase(), aliases)
  )
    return aliases
}

export function sheetIndent(
  normal: () => Style | undefined,
  mdw: number,
  aliases?: ReadonlyMap<string, string>,
) {
  let unit: number | undefined
  const left = new WeakMap<Style, Style>()
  const right = new WeakMap<Style, Style>()
  return (cell: Cell, level: number, rtl: boolean) => {
    const { style } = cell
    if (!style || cell.blank || !(level > 0)) return
    // One level is three spaces of Normal. Round each space on the
    // worksheet grid before multiplying, independently of the cell's face.
    if (unit === undefined) {
      try {
        unit = (3 * gridAdvance(normal(), aliases).advance(' ')) / 2
      } catch {
        unit = 0
      }
      if (!(unit > 0 && Number.isFinite(unit))) unit = mdw
    }
    // General has already resolved to a physical edge. Padding moves
    // centered text by half the padding width. Center Across Selection
    // takes half the offset of ordinary Center.
    const center = style.textAlign === 'center'
    const fromRight = center ? !rtl : style.textAlign === 'right'
    const pixels = level * unit * (center && !cell.centerAcross ? 2 : 1)
    const cache = fromRight ? right : left
    let result = cache.get(style)
    if (!result) {
      const side = fromRight ? 'paddingRight' : 'paddingLeft'
      result = { ...style, [side]: cellPadding(style, side) + pixels + 'px' }
      cache.set(style, result)
    }
    cell.style = result
    cellIndents.set(cell, fromRight ? -pixels : pixels)
  }
}

// Fills and overflow markers use the same half-pixel grid.
// Measure the selected face at design size to avoid small bitmap strikes.
function gridAdvance(style?: Style, aliases?: ReadonlyMap<string, string>, device?: GridAdvance) {
  const { identity, face, size, spacing } = cellFont(style)
  const { family } = identity
  const em = Math.round(2 * size)
  const fonts = sourceFonts(identity, aliases)
  const fixed =
    fonts &&
    (family === 'MS Gothic' || family === 'SimSun') &&
    missingAsian(identity, fonts, family, family === 'SimSun' ? '宋体' : 'ＭＳ ゴシック')
  const names = family && japaneseFamily(family)
  const jp =
    (family === 'Meiryo' || family === 'Meiryo UI' || family === 'Yu Gothic') &&
    names &&
    fonts &&
    !identity.italic &&
    missingAsian(identity, fonts, names[0], names[1])
      ? japaneseWidths.get(family)
      : undefined
  const faceWidths = identity.bold ? jp?.bold : jp
  const profile =
    fonts &&
    !fixed &&
    (family === 'Microsoft YaHei'
      ? romanMetrics(fonts, identity, false)
      : missingLatinWidths(identity, fonts, false))
  const c = (context ??= document.createElement('canvas').getContext('2d'))
  if (!c) throw Error('Canvas unavailable')
  c.font = face.replace(/[\d.]+px/, '2048px')
  c.letterSpacing = '0px'
  const advance = (ch: string) => {
    // Match the checked worksheet advances used to wrap the label.
    if (device && ch.length === 1 && ch >= ' ' && ch <= '~') {
      const value = device(ch)
      if (value !== undefined && value > 0 && Number.isFinite(value)) return value
    }
    if (faceWidths && ch >= ' ' && ch <= '~')
      return Math.round((japaneseAdvance(ch, faceWidths) * em) / 256)
    const ratio =
      fixed && ch >= ' ' && ch <= '~' ? 0.5 : profile ? profile.units(ch) / profile.em : 0
    // A substitute can have a half-width missing glyph for a full ideograph.
    const width = ratio || (/^[\u3400-\u9fff]$/.test(ch) ? 1 : c.measureText(ch).width / 2048)
    return Math.round(width * em)
  }
  return { advance, spacing }
}

// Text fills share the marker grid. Account for each rich run in
// its own face, then fit the repeated character in the cell face.
export function textFill(cell: Cell, sheet: Sheet | undefined, fill: string, room: number) {
  const aliases = sheet && sheetMetrics.get(sheet)?.grid?.aliases
  const base = gridAdvance(cell.style, aliases, wrapPeriods.get(cell)?.advance)
  const step = base.advance(fill)
  if (!(step > 0)) return
  let left = room * 2
  // Ignore runs generated solely for wrapping. Their substitute sizes
  // would change the number of repeats in a fitted label.
  const runs = wrapPeriods.has(cell) ? undefined : richCells.get(cell)
  for (const run of runs ?? [cell]) {
    const { advance } = runs ? gridAdvance({ ...cell.style, ...run.style }, aliases) : base
    for (const ch of run.text) {
      // A line feed occupies a grid position during fill calculation.
      left -= advance(ch === '\n' ? '0' : ch)
      if (left < 0) return 'overflow'
    }
  }
  const count = Math.min(
    1024,
    Math.floor((32767 - cell.text.length) / fill.length),
    Math.floor(left / step),
  )
  if (count > 0) return { count, width: (count * step) / 2 }
}

export function markerGrid(cell: Cell, sheet?: Sheet) {
  const grid = wrapPeriods.get(cell)
  const { advance, spacing } = gridAdvance(
    cell.style,
    sheet && sheetMetrics.get(sheet)?.grid?.aliases,
    grid?.advance,
  )
  // A measured wrap track already includes the quarter-digit margins.
  const pad = grid ? 0 : Math.ceil(Math.max(...Array.from('0123456789', advance)) / 4) / 2 - 2
  return { step: Math.max(1, advance('#') / 2), pad, spacing, advance }
}

// Prefer verified worksheet widths. Missing-face profiles only apply
// when no alias, local or CSS face supplies the glyphs.
function rotationFont(c: CanvasRenderingContext2D, style?: Style, grid?: RotationGrid) {
  const aliases = grid?.aliases
  const font = cellFont(style)
  const { face, size, identity } = font
  const em = Math.round(2 * size)
  c.font = face.replace(/[\d.]+px/, em + 'px')
  const names = japaneseFamily(identity.name)
  const fonts = sourceFonts(identity, aliases)
  const device = fonts && grid?.device(c, font, em)
  const latin = fonts && !device && !names && missingLatinWidths(identity, fonts, false)
  const asian =
    fonts && names?.[0] === 'Yu Gothic UI' && !identity.italic && deviceAsianWidths(identity, fonts)
  const jp =
    fonts &&
    !asian &&
    (names?.[0] === 'MS PGothic' || names?.[0] === 'Yu Gothic') &&
    !identity.italic &&
    missingAsian(identity, fonts, names[0], names[1])
      ? japaneseWidths.get(names[0])
      : undefined
  const table = identity.bold ? jp?.bold : jp
  const widths = new Map<string, number>()
  return (ch: string) => {
    const known = widths.get(ch)
    if (known !== undefined) return known
    const ratio = asian
      ? asian.units(ch) / asian.em
      : table
        ? japaneseAdvance(ch, table) / 256
        : latin && ch >= ' ' && ch <= '~'
          ? latin.units(ch) / latin.em
          : 0
    const measured = device && ch.length === 1 && ch >= ' ' && ch <= '~' ? device(ch) : undefined
    const value =
      measured ?? Math.round(ch === '\n' ? em / 2 : ratio ? ratio * em : c.measureText(ch).width)
    if (widths.size < 128) widths.set(ch, value)
    return value
  }
}

// Round each unkerned advance before projecting the line. Keep complex
// shaping on the browser path, including when canvas is unavailable.
function projectedHeight(cell: Cell, cos: number, sin: number, grid: RotationGrid) {
  const { mdw } = grid
  if (!/^[ -~\n\rぁ-ゖゝゞァ-ヾ\u3400-\u9fff]+$/.test(cell.text)) return
  const c = (context ??= document.createElement('canvas').getContext('2d'))
  if (!c) return
  const wrap = cell.style?.whiteSpace === 'pre-wrap'
  const runs = richCells.get(cell)
  let width = 0,
    pitch = 0,
    advance = 0
  c.save()
  try {
    c.fontKerning = 'none'
    c.letterSpacing = '0px'
    const base = rotationFont(c, cell.style, grid)
    const margin = Math.ceil(base('0') / 4)
    spans: for (const run of runs ?? [cell]) {
      const style = runs ? { ...cell.style, ...run.style } : cell.style
      if (!style?.lineHeight?.endsWith('px')) return
      pitch = Math.max(pitch, parseFloat(style.lineHeight))
      const measure = runs ? rotationFont(c, style, grid) : base
      for (const ch of displayText(run.text)) {
        if (ch === '\n' && wrap) {
          width = Math.max(width, advance)
          advance = 0
        } else if (ch === '\n' && runs && !cos) break spans
        else advance += measure(ch)
      }
    }
    width = Math.max(width, advance)
    // At a quarter turn each complete group of four Normal digits
    // adds one grid unit, even at an exact multiple.
    if (!cos) return width / 2 + margin + Math.max(1.5, (Math.floor(width / (8 * mdw)) + 1) / 2)
    // Snap the projected text and each side margin separately. The sine
    // of 30 degrees falls just below one half in binary arithmetic.
    const side = Math.round(margin * (sin + Number.EPSILON))
    return Math.round(width * sin + 2 * pitch * cos) / 2 + side + 0.5
  } finally {
    c.restore()
  }
}

// Read layout pixels before embedding transforms or zoom. Imported
// rows use the worksheet grid. Explicit row AutoFit also leaves
// room for the browser's full label, even above the file format cap.
export function orientedSize(
  style: CSSStyleDeclaration,
  rotation: number,
  cell?: Cell,
  grid?: RotationGrid,
  imported = false,
) {
  const w = parseFloat(style.width),
    h = parseFloat(style.height)
  let width = w,
    height = h,
    target
  if (rotation === 255) target = cell && stackedHeight(cell)
  else {
    const { cos, sin } = rotationAxes(rotation)
    width = w * cos + h * sin
    height = w * sin + h * cos
    target = cell && grid && projectedHeight(cell, cos, sin, grid)
  }
  if (target) height = imported ? target : Math.max(target, height)
  height += parseFloat(style.paddingTop) + parseFloat(style.paddingBottom)
  return { width, height }
}

export function rotationAxes(rotation: number) {
  const angle = rotation <= 90 ? -rotation : rotation - 90
  const theta = (Math.abs(angle) * Math.PI) / 180
  return { angle, sin: Math.sin(theta), cos: Math.abs(angle) === 90 ? 0 : Math.cos(theta) }
}

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

// Project the available height back along the text axis. Keep words
// intact where possible and only break inside an oversized word.
function wrapDiagonal(cell: Cell, sheet: Sheet, room: number) {
  const c = (context ??= document.createElement('canvas').getContext('2d'))
  if (!c) return
  c.save()
  try {
    c.fontKerning = 'none'
    c.letterSpacing = '0px'
    const advance = rotationFont(c, cell.style, sheetMetrics.get(sheet)?.grid)
    const limit = room * 2 - 2 * Math.ceil(advance('0') / 4)
    const lines: string[] = []
    const chars = [...graphemes.segment(cell.text)].map((g) => g.segment)
    let start = 0,
      space = 0,
      width = 0
    for (let i = 0; i < chars.length; i++) {
      const w = advance(chars[i])
      if (chars[i] === ' ') space = i + 1
      else if (i > start && width + w > limit) {
        const end = space || i
        lines.push(chars.slice(start, end).join(''))
        start = end
        i = end - 1
        space = width = 0
        continue
      }
      width += w
    }
    lines.push(chars.slice(start).join(''))
    return lines
  } finally {
    c.restore()
  }
}

// With only one line of height, consecutive diagonal lines intersect
// the row at pitch / sin(angle). Rotate each intact grapheme in place.
export function diagonalLine(
  cell: Cell,
  rotation: number,
  height: number,
  column: number,
  sheet: Sheet,
) {
  if (
    !cell.text ||
    cell.style?.whiteSpace !== 'pre-wrap' ||
    cell.numberKind ||
    cell.rowSpan ||
    cell.colSpan ||
    rotation === 255 ||
    rotation === 90 ||
    rotation === 180 ||
    cell.text.length > 512
  )
    return
  const pitch = parseFloat(cell.style.lineHeight ?? '')
  if (!pitch) return
  const tall = height > pitch + 0.5
  const { sin, cos, angle } = rotationAxes(rotation)
  const entries: { text: string; style?: Cell['style'] }[] = []
  const runs = richCells.get(cell)
  const text = displayText(cell.text)
  if (!text.trim()) return
  const metrics = cellMetrics(cell)
  let breadth = pitch,
    depth = pitch
  if (tall) {
    if (runs || /[\t\n]/.test(text)) return
    const labels = wrapDiagonal(cell, sheet, (height - 0.5 - pitch * cos) / sin)
    if (!labels || labels.length < 2) return
    const w = Math.max(...labels.map((q) => metrics.width(q.trimEnd())))
    breadth = w * cos + pitch * sin
    depth = w * sin + pitch * cos
    for (const text of labels) entries.push({ text })
  } else {
    let index = 0,
      end = runs?.[0]?.text.length ?? 0
    for (const item of graphemes.segment(text)) {
      while (runs && index + 1 < runs.length && item.index >= end) end += runs[++index].text.length
      const letter = item.segment
      const previous = entries.at(-1)
      // A soft break consumes trailing spaces. Each empty hard line
      // keeps its own grid position, even with no visible glyph.
      if (previous && /^\s+$/u.test(letter) && !previous.text.includes('\n'))
        previous.text += letter
      else entries.push({ text: letter, style: runs?.[index].style })
    }
  }
  const step = pitch / sin
  // Near horizontal, multiple letters still fit on a diagonal. Avoid
  // one pitch per character when the gap exceeds the whole label.
  if (entries.length > 1 && step > column && step > pitch * entries.length) return
  const width = step * (entries.length - 1) + breadth
  return {
    width: width + metrics.inset,
    paint(label: HTMLElement) {
      label.style.display = 'grid'
      if (!tall) label.style.alignSelf = 'center'
      label.style.gridTemplate = '100% / repeat(' + entries.length + ',' + step + 'px)'
      label.style.placeItems = 'center'
      label.style.justifyContent = 'center'
      label.style.width = width + 'px'
      label.style.height = depth + 'px'
      label.style.whiteSpace = 'nowrap'
      let n = entries.length
      for (const { text, style } of entries) {
        const span = document.createElement('span')
        if (style) {
          Object.assign(span.style, style)
          if (style.fontFamily) span.style.fontFamily = readyFont(style.fontFamily)
        }
        // A clockwise turn places the next line to the left.
        if (angle > 0) span.style.gridArea = '1 / ' + n--
        span.style.width = 'max-content'
        span.style.transform = 'rotate(' + angle + 'deg)'
        span.textContent = text
        label.append(span)
      }
    },
  }
}

// A natural-height copy of the grid cell. Both the imported row model
// and the live auto-fit use CSS for fallback glyphs and Unicode breaks.
export function measureBox(
  box: HTMLElement,
  cell: Cell,
  width: number,
  text = displayText(cell.text),
  stackHeight?: number,
) {
  const style = cell.style
  box.style.cssText =
    'display:grid;box-sizing:border-box;padding:1px 2px;white-space:pre;overflow:hidden'
  box.style.font = cellFont(style).face
  box.style.lineHeight = style?.lineHeight ?? '1.2'
  box.style.width = width + 'px'
  for (const key of [
    'whiteSpace',
    'tabSize',
    'direction',
    'fontKerning',
    'letterSpacing',
    'overflowWrap',
    'lineBreak',
    'wordBreak',
    'textAlign',
    'gridTemplateColumns',
    'justifyContent',
    'paddingLeft',
    'paddingRight',
    'paddingTop',
    'paddingBottom',
    'borderLeft',
    'borderRight',
  ] as const) {
    if (style?.[key]) box.style[key] = style[key]
  }
  const rotation = cellRotations.get(cell)
  if (!rotation) limitIndent(box, cell, width)
  if (rotation) {
    // Measure hard lines without wrapping along the original horizontal
    // axis. Only column fitting constrains the height of an upright stack.
    box.style.boxSizing = 'content-box'
    box.style.width = 'max-content'
    if (rotation === 255) {
      box.style.writingMode = 'vertical-rl'
      box.style.textOrientation = 'upright'
      box.style.lineBreak = 'anywhere'
      if (stackHeight && box.style.whiteSpace === 'pre-wrap') {
        const padding = parseFloat(box.style.paddingTop) + parseFloat(box.style.paddingBottom)
        box.style.height = Math.max(0, stackHeight - padding) + 'px'
      } else box.style.whiteSpace = 'pre'
    } else box.style.whiteSpace = 'pre'
  }
  // Excel draws top and bottom rules inside the available height. They
  // do not add space to an automatically sized row.
  paintCellText(box, cell, text)
}
