import { documentCells } from '../fonts/fallback.js'
import { embeddedFaces, japaneseFamily, substitute } from '../fonts/family.js'
import gridDeltaData from '../fonts/data/gridDeltas.json' with { type: 'json' }
import gridWidthData from '../fonts/data/gridWidthData.json' with { type: 'json' }
import { japaneseWidths, japaneseAdvance } from '../fonts/japaneseWidths.js'
import { deviceLatinWidths } from '../fonts/latinWidths.js'
import type { FontIdentity, MeasuredFont } from '../fonts/metrics.js'
import { romanMetrics } from '../fonts/romanAdvances.js'
import { deviceAsianWidths, missingAsian } from '../fonts/wordAsianWidths.js'
import { fontAvailable } from '../render/advances.js'
import { japaneseGrid } from './japaneseGrid.js'
import { italicClearance, wrapScale } from './typography.js'

const gridCuts = new Map<string, number[]>(
  gridDeltaData.gridCuts as unknown as readonly [string, number[]][],
)
const { gridDeltas } = gridDeltaData
const { probes } = gridWidthData
const gridWidths = new Map<string, { check: number[]; index: string; profiles: string[] }>(
  gridWidthData.gridWidths as unknown as readonly [
    string,
    { check: number[]; index: string; profiles: string[] },
  ][],
)

// A local font mapper can resolve Arial or Times to Liberation. Only
// use that match after the device advances agree. Verify ink against
// the exact local substitute, excluding CSS and document aliases.
function liberationCut(
  c: CanvasRenderingContext2D,
  identity: FontIdentity,
  fonts: ReadonlyMap<string, string>,
  sample: TextMetrics[],
) {
  const { family, bold, name } = identity
  const other =
    family === 'Arial'
      ? 'Liberation Sans'
      : family === 'Times New Roman'
        ? 'Liberation Serif'
        : undefined
  const cells = documentCells(fonts)
  if (!other || !cells.localFamily(name) || !cells.localFamily(other) || substitute(fonts, other))
    return false
  for (const target of fonts.values())
    if (target.trim().toLowerCase() === other.toLowerCase()) return false
  c.save()
  try {
    c.font = (bold ? 'bold ' : '') + '2048px "' + other + '"'
    return sample.every((a, i) => {
      const b = c.measureText(probes[i])
      return (
        a.width === b.width &&
        Number.isFinite(a.actualBoundingBoxRight) &&
        a.actualBoundingBoxRight === b.actualBoundingBoxRight
      )
    })
  } finally {
    c.restore()
  }
}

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
  if (
    c &&
    (family === 'Verdana' || family === 'Calibri') &&
    (!aliases || !documentCells(aliases).localFamily(name))
  )
    return
  if (aliases) for (const face of aliases.values()) if (face.trim().toLowerCase() === key) return
  // A missing face can be painted by a separately registered Carlito subset.
  if (!c && family === 'Calibri') {
    if (!aliases || documentCells(aliases).declaredCss('Carlito') || substitute(aliases, 'Carlito'))
      return
    for (const target of aliases.values()) if (target.trim().toLowerCase() === 'carlito') return
  }
  if (family === 'Meiryo' && aliases) {
    const widths = japaneseWidths.get(family)
    const table = bold ? widths?.bold : widths
    const cells = documentCells(aliases)
    if (
      !table ||
      aliases.has('メイリオ') ||
      (c
        ? !cells.localFamily(name) ||
          cells.declaredCss('メイリオ') ||
          !cells.matchesAscii(name, 2 * Number(bold), table, true)
        : !missingAsian(identity, aliases, name, 'メイリオ'))
    )
      return
    return (ch: string) => Math.round((table.ascii[ch.charCodeAt(0) - 32] * em) / table.em)
  }
  if ((family === 'Aptos' || family === 'Microsoft YaHei') && aliases) {
    const yahei = family === 'Microsoft YaHei'
    const roman = romanMetrics(aliases, identity, false, yahei ? 'mixed' : false)
    if (!roman) return
    return (ch: string) => {
      const width = (roman.units(ch) * em) / roman.em
      // YaHei punctuation can land just below a midpoint. Round to
      // the nearest layout subpixel before snapping to the worksheet.
      return Math.round(yahei ? Math.round(width * 64) / 64 : width)
    }
  }
  const data = gridWidths.get((bold ? 'bold ' : '') + key)
  if (!data) return
  if (c) {
    const sample = Array.from(probes, (ch) => c.measureText(ch))
    if (!sample.every((m, i) => m.width === data.check[2 * i])) return
    if (
      !sample.every((m, i) => Math.abs(m.actualBoundingBoxRight - data.check[2 * i + 1]) <= 32) &&
      (!aliases || !liberationCut(c, identity, aliases, sample))
    )
      return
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

// Rotated Latin text uses the same hinted advances as wrapped text.
// Probe the selected local face before falling back to design widths.
export function rotationGrid(mdw: number, aliases?: ReadonlyMap<string, string>) {
  const cache = new Map<string, ReturnType<typeof gridAdvances>>()
  function device(c: CanvasRenderingContext2D, font: MeasuredFont, em: number) {
    const { name, italic } = font.identity
    if (!aliases || italic || em < 18 || em > 60 || !gridWidths.has(name.toLowerCase())) return
    if (cache.has(font.face)) return cache.get(font.face)
    let read: ReturnType<typeof gridAdvances>
    const cells = documentCells(aliases)
    if (cells.missingLatin(font.identity)) read = gridAdvances(undefined, font, em, aliases)
    else if (cells.localFamily(name)) {
      c.save()
      try {
        c.font = font.face.split(',', 1)[0].replace(/[\d.]+px/, '2048px')
        read = gridAdvances(c, font, em, aliases)
      } finally {
        c.restore()
      }
    }
    if (cache.size === 128) cache.clear()
    cache.set(font.face, read)
    return read
  }
  return { mdw, aliases, device }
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
  // As in AutoFit, allow one layout subpixel for rounding a measured
  // span up. Preserve supplied fonts and inconclusive presence probes.
  const local = !supplied && aliases && documentCells(aliases).localFamily(font.identity.name)
  const offset = gridOffset(c, font, advance)
  return { margin, advance, offset, original: offset, precision: local ? 0.25 - 1 / 64 : 0.25 }
}

// Convert worksheet units to CSS spacing once per font and glyph.
function gridOffset(
  c: CanvasRenderingContext2D,
  font: MeasuredFont,
  advance: (ch: string) => number | undefined,
  mode?: 'estimate' | 'device' | 'japanese',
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
    // A device blank has a known target width and no ink to overlap.
    const minimum = mode === 'device' && (ch === ' ' || ch === '\u00a0') ? -natural : -natural / 4
    room?.set(ch, requested - minimum)
    const delta = room || mode === 'device' ? Math.max(minimum, requested) : requested
    offsets.set(ch, delta)
    return delta
  }
}

// A Latin grid can fall back to proportional Japanese glyphs. Measure
// them against this label's full stack, independent of the cached
// primary face, and place them on whole worksheet cells.
export function fullWidthOffsets(c: CanvasRenderingContext2D, font: MeasuredFont) {
  const em = Math.round(2 * font.size)
  // Enclosed digits and geometric marks use 2048 design units.
  // Cambria regular has wider solid marks than the other cuts.
  const { family, bold, italic } = font.identity
  const cambria = family === 'Cambria'
  const regular = cambria && !bold && !italic
  function units(ch: string) {
    if (ch >= '①' && ch <= '⑳') return cambria ? 2459 : 2720
    if (ch === '○') return cambria ? 1230 : 1126
    if (ch === '■') return regular ? 1730 : 1237
    if (ch === '●') return regular ? 1711 : 1237
    return 2048
  }
  return gridOffset(c, font, (ch) => Math.round((em * units(ch)) / 2048))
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

function fitLatin(
  c: CanvasRenderingContext2D,
  font: MeasuredFont,
  advance: (ch: string) => number,
) {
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
  const size = Math.min(font.size, Math.max(font.size * 0.6, fit))
  return size === font.size
    ? font
    : { ...font, size, face: font.face.replace(/[\d.]+px/, size + 'px') }
}

// Excel applies the same device grid to available and missing faces.
// Leave aliases, CSS subsets and unverified local styles to the browser.
function japaneseProfile(
  identity: FontIdentity,
  aliases: ReadonlyMap<string, string>,
  local: boolean,
) {
  const names = japaneseFamily(identity.name)
  if (!names || identity.italic) return
  const widths = japaneseWidths.get(names[0])
  const table = identity.bold ? widths?.bold : widths
  if (!table) return
  const cells = documentCells(aliases)
  if (
    local
      ? !cells.matchesAscii(identity.name, 2 * Number(identity.bold), table, true) ||
        !cells.coversCjk(identity)
      : !missingAsian(identity, aliases, names[0], names[1])
  )
    return
  return {
    em: 256,
    units(ch: string) {
      if (names[0] === 'Yu Gothic') {
        if (/[□■○●①-⑳★☆⇒]/.test(ch)) return 256
        if (/[\uff61-\uff9f]/.test(ch)) return 128
      }
      return japaneseAdvance(ch, table)
    },
    simulatedBold: false,
    compressed: false,
  }
}

// The Japanese wrap allowance belongs to the CSS face only. Recover
// the original em before rounding each worksheet advance.
function designGrid(
  c: CanvasRenderingContext2D,
  font: MeasuredFont,
  asian: boolean,
  aliases: ReadonlyMap<string, string>,
  scale: number,
) {
  const em = Math.round((2 * font.size) / scale)
  if (em < 18 || em > 255 || !unmodifiedFace(font, aliases)) return
  const cells = documentCells(aliases)
  const local = cells.localFamily(font.identity.name)
  const verified = local ? 'grid' : false
  const profile = asian
    ? (deviceAsianWidths(font.identity, aliases, verified) ??
      japaneseProfile(font.identity, aliases, local))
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
  const display = local || asian ? font : fitLatin(c, font, advance)
  if (!display) return
  const room = local || asian ? undefined : new Map<string, number>()
  const offset = gridOffset(c, display, advance, undefined, room)
  return {
    margin,
    advance,
    offset,
    original: display === font ? offset : gridOffset(c, font, advance, 'device'),
    room,
    local,
    slant: asian ? 0 : italicClearance(font.identity, em),
    fitted: display !== font ? display : undefined,
  }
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
  const { name, bold } = font.identity
  // A face can provide reliable advances without a Windows height profile.
  // Probe the selected CSS face, including weight, without its fallback stack.
  const large = primary.replace(/[\d.]+px/, '2048px')
  const installed = fontAvailable(c, large + ', ')
  if (japanese) {
    const grid = japaneseGrid(c, font, mdw, installed, unmodifiedFace(font, aliases))
    if (!grid) return
    const { full, fullCells, advance } = grid
    const digit = advance('0'),
      margin = Math.ceil(digit / 4)
    const measure = gridOffset(c, font, advance, 'japanese')
    const offset = (ch: string) => measure(ch <= '~' || ch === '\u3000' ? ch : '一')
    return {
      margin,
      advance: () => full,
      fullCells,
      substitute: !installed,
      japanese: { margin, offset, digit },
    }
  }

  // Meiryo wraps already have a CSS allowance. Undo it for device
  // widths and keep the shared Japanese baseline when fitting Latin.
  const meiryo = font.identity.family === 'Meiryo'
  const em = Math.round((2 * font.size) / (meiryo ? wrapScale(mdw) : 1))
  if (em < 18 || em > 60) return
  if (!installed) {
    const fonts = unmodifiedFace(font, aliases)
    if (!fonts || !documentCells(fonts).missingLatin(font.identity)) return
    const advance = gridAdvances(undefined, font, em, fonts)
    if (!advance) return
    const margin = Math.ceil(advance('0') / 4)
    const room = new Map<string, number>()
    const fitted = meiryo ? font : fitLatin(c, font, advance)
    if (!fitted) return
    const offset = gridOffset(c, fitted, advance, 'device', room)
    return {
      offset,
      room,
      fitted: fitted !== font ? fitted : undefined,
      device: {
        margin,
        advance,
        offset,
        original: fitted === font ? offset : gridOffset(c, font, advance, 'device'),
        precision: 0.25,
      },
    }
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

// Cache measurements for one workbook. Keep the same font and canvas
// for the browser estimate and for verified device and design advances.
export function gridMetrics(mdw: number, aliases?: ReadonlyMap<string, string>) {
  const cache = new Map<string, ReturnType<typeof gridFont>>()
  // Multiple sizes of a profiled face must not displace browser probes.
  const presetFonts = new Map<string, ReturnType<typeof gridFont>>()
  // A separate cache keeps design profiles out of the browser probe budget.
  const measured = new Map<string, ReturnType<typeof designGrid>>()
  return (
    canvas: CanvasRenderingContext2D,
    font: MeasuredFont,
    asian: boolean,
    japanese: boolean,
    scaled = false,
  ) => {
    const primary = font.face.split(',', 1)[0]
    const upright = !asian && !font.identity.italic
    const preset =
      japanese ||
      font.identity.family === 'Aptos' ||
      gridWidths.has(font.identity.name.toLowerCase())
    const profiles = preset ? presetFonts : cache
    if (upright && !profiles.has(primary) && profiles.size < (preset ? 512 : 128))
      profiles.set(primary, gridFont(canvas, font, primary, japanese, mdw, aliases))
    const metrics = upright ? profiles.get(primary) : undefined
    let design: ReturnType<typeof designGrid>
    if (!metrics?.device && !japanese && aliases) {
      const key = (scaled ? 'jp:' : asian ? 'ea:' : 'latin:') + font.face
      if (!measured.has(key)) {
        // The row fitter already bounds the work. Keep only a window
        // of profiles without dropping later styles in large workbooks.
        if (measured.size === 512) measured.clear()
        measured.set(key, designGrid(canvas, font, asian, aliases, scaled ? wrapScale(mdw) : 1))
      }
      design = measured.get(key)
    }
    return { metrics, design }
  }
}
