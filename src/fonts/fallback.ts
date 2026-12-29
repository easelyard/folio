import { readyFont, refreshFonts } from './ready.js'
import type { FontMetricWarning, OpenOptions } from '../api.js'
import { fontAvailable, measureBounds, syntheticBold } from './probe.js'
import { invokeWarning } from '../warnings.js'
import type { LatinWidths } from './latinWidths.js'
import aptosData from './data/aptosAdvances.json' with { type: 'json' }
import latinData from './data/latinWidthData.json' with { type: 'json' }
import { japaneseFamily, localCjkFallback, uiSemilight, type LineMetrics } from './family.js'
import {
  fontIdentity,
  metricFace,
  sourceMetrics,
  textCell,
  type FontIdentity,
  type MeasuredFont,
} from './metrics.js'

const aptosRows = aptosData.aptosRows as unknown as readonly [number, number[], number[]][]
const aptosDisplay = { widths: aptosRows[4][1] }
const aptosDisplayBold = { widths: aptosRows[6][1] }
const { arialAscii } = latinData

type Fonts = ReadonlyMap<string, string>
type BrowserCell = LineMetrics & { externalLeading: number }
const cells = new WeakMap<Fonts, DocumentCells>()
// A larger power of two keeps common design units exact and reduces
// rounding of fractional line gaps below the browser's font size limit.
const em = 4096
const limit = 512

// CSS normal combines external leading and the intrinsic USE_TYPO_METRICS
// gap. For a bare cell no larger than an em, keep a gap that restores a
// full em or whose removal would discard at least a third of the line.
// Charts instead require the normal line to reach their 1.15 em pitch.
export function browserTextCell(
  cell: BrowserCell,
  policy: 'normal' | 'intrinsic' | 'chart',
): LineMetrics {
  const { ascent, leading, externalLeading } = cell
  const height = leading + externalLeading
  const intrinsic =
    policy === 'chart'
      ? height >= 1.15
      : (leading < 1 && height >= 1) || externalLeading >= leading / 2
  return policy === 'normal' || (leading <= 1 && intrinsic)
    ? { ascent: ascent + externalLeading, leading: height }
    : cell
}

// 1lh measures the normal line including external leading. The three empty
// inline blocks expose the parent font's bounds without measuring glyph ink.
// Local offsets ignore transforms and their differences ignore generated content.
function normalCell(font: string) {
  let box: HTMLSpanElement | undefined
  try {
    if (typeof document === 'undefined' || !document.body) return
    box = document.createElement('span')
    box.style.cssText =
      'all:initial!important;position:fixed!important;display:block!important;visibility:hidden!important;' +
      'pointer-events:none!important;contain:layout style paint!important;overflow:hidden!important;' +
      'width:0!important;white-space:pre!important;height:1lh!important'
    box.style.setProperty('font', font, 'important')
    if (!box.style.fontSize) return
    const zoom = document.body.currentCSSZoom
    if (zoom > 0 && zoom !== 1) box.style.setProperty('zoom', String(1 / zoom), 'important')
    // Older engines need a line of text to supply the normal line height.
    if (box.style.height !== '1lh') box.textContent = '\u200b'
    const mark = (align: string) => {
      const span = document.createElement('span')
      span.style.cssText =
        'all:initial!important;display:inline-block!important;height:0!important;width:0!important;overflow:hidden!important'
      span.style.setProperty('vertical-align', align, 'important')
      return span
    }
    const top = mark('text-top')
    const baseline = mark('baseline')
    const bottom = mark('text-bottom')
    box.append(top, baseline, bottom)
    document.body.appendChild(box)
    const height = box.offsetHeight / em
    const leading = (bottom.offsetTop - top.offsetTop) / em
    const ascent = (baseline.offsetTop - top.offsetTop) / em
    if (
      height >= 0.5 &&
      height <= 3 &&
      leading >= 0.5 &&
      leading <= 3 &&
      ascent > 0 &&
      ascent <= leading
    )
      return { ascent, leading, externalLeading: Math.max(0, height - leading) }
  } catch {
    // The host may only provide a canvas.
  } finally {
    box?.remove()
  }
}

function measure(c: CanvasRenderingContext2D | null | undefined, font: string) {
  font = readyFont(font)
  const normal = normalCell(font)
  if (!c) return normal
  try {
    c.font = font
    const { fontAscent: ascent, fontDescent: descent } = measureBounds(c, 'Hg', 1 / em)
    if (ascent !== undefined && descent !== undefined && ascent > 0 && descent >= 0) {
      const leading = ascent + descent
      if (leading >= 0.5 && leading <= 3) {
        const height = normal ? normal.leading + normal.externalLeading : leading
        return { ascent, leading, externalLeading: Math.max(0, height - leading) }
      }
    }
  } catch {
    // Keep the CSS line box if detailed canvas metrics are disabled.
  }
  return normal
}

function liberationFace(family: FontIdentity['family']) {
  if (family === 'Arial') return 'Liberation Sans'
  if (family === 'Times New Roman') return 'Liberation Serif'
}

function validFamily(name: string) {
  return name.length > 0 && name.length <= 256 && !/["\\\p{Cc}]/u.test(name)
}

function primaryFont(name: string, bold = false, italic = false) {
  const faces = japaneseFamily(name) ?? [name]
  return (italic ? 'italic ' : '') + (bold ? 'bold ' : '') + em + 'px "' + faces.join('", "') + '"'
}

function arialWidths(c: CanvasRenderingContext2D, bold: boolean) {
  const zero = c.measureText('0')
  if (
    zero.width === (1139 * em) / 2048 &&
    c.measureText('W').width === (1933 * em) / 2048 &&
    c.measureText('i').width === ((bold ? 569 : 455) * em) / 2048
  )
    return zero
}

// Windows can resolve Arial Narrow to ordinary Arial even with independent
// CSS fallbacks. Require Arial's regular digit width and matching bounds
// and proportional advances before treating the narrow face as absent.
function substitutedArial(c: CanvasRenderingContext2D) {
  c.save()
  try {
    c.letterSpacing = '0px'
    c.font = primaryFont('Arial Narrow')
    const zero = arialWidths(c, false)
    if (!zero) return false
    const arial = primaryFont('Arial')
    if (readyFont(arial) !== arial) return false
    c.font = arial
    const regular = arialWidths(c, false)
    return (
      !!regular &&
      zero.fontBoundingBoxAscent === regular.fontBoundingBoxAscent &&
      zero.fontBoundingBoxDescent === regular.fontBoundingBoxDescent
    )
  } catch {
    return false
  } finally {
    c.restore()
  }
}

// Arial Narrow has the same ASCII advances in italic as in upright.
// Arial and Liberation Sans share the wider design. Check each requested
// weight before using either face for a missing narrow variant.
type NarrowFace = { name: string; scale: number }
const narrowFaces = new WeakMap<CanvasRenderingContext2D, (NarrowFace | null)[]>()
export function narrowFace(c: CanvasRenderingContext2D, bold: boolean, italic: boolean) {
  const index = Number(bold) * 2 + Number(italic)
  let faces = narrowFaces.get(c)
  if (!faces) narrowFaces.set(c, (faces = []))
  if (faces[index] !== undefined) return faces[index]
  c.save()
  try {
    c.letterSpacing = '0px'
    c.fontKerning = 'none'
    const width = (ch: string) => (c.measureText(ch).width * 2048) / em
    for (const name of ['Arial Narrow', 'Arial', 'Liberation Sans']) {
      const primary = primaryFont(name, bold, italic)
      if (!fontAvailable(c, primary + ', ')) continue
      c.font = primary
      if (
        name === 'Arial Narrow' &&
        width('0') === 934 &&
        width('W') === 1585 &&
        width('i') === (bold ? 467 : 373) &&
        width('m') === (bold ? 1493 : 1399) &&
        width(' ') === 467
      )
        return (faces[index] = { name, scale: 1 })
      if (arialWidths(c, bold) && width('m') === (bold ? 1821 : 1706) && width(' ') === 569)
        return (faces[index] = { name, scale: 0.82 })
      // Preserve an actual local face with different metrics.
      if (name === 'Arial Narrow') break
    }
  } catch {
    // Keep the authored stack when measurements are unavailable.
  } finally {
    c.restore()
  }
  return (faces[index] = null)
}

// CJK fallback glyphs often have identical advances. Require two glyphs
// whose ink is independent of the fallback, and check that the fallback
// stacks actually produce different glyphs without the selected face.
function coversCjk(c: CanvasRenderingContext2D, primary: string, single?: string) {
  if (readyFont(primary) !== primary) return
  const style = primary.slice(0, primary.indexOf('"'))
  function same(prefix: string, glyph: string) {
    c.font = readyFont(
      prefix + '"MS Gothic", "Microsoft YaHei", "Malgun Gothic", "Noto Sans CJK JP", sans-serif',
    )
    const a = measureBounds(c, glyph)
    c.font = readyFont(prefix + '"MS Mincho", "SimSun", "Batang", "Noto Serif CJK JP", serif')
    const b = measureBounds(c, glyph)
    // Missing ink metrics or a non-finite advance cannot prove fallback.
    if (
      single &&
      ![a, b].every(
        (m) =>
          m.advance > 0 &&
          Number.isFinite(m.advance) &&
          m.inkLeft !== undefined &&
          m.inkRight !== undefined &&
          m.inkAscent !== undefined &&
          m.inkDescent !== undefined,
      )
    )
      return true
    return (
      a.advance === b.advance &&
      a.inkLeft === b.inkLeft &&
      a.inkRight === b.inkRight &&
      a.inkAscent === b.inkAscent &&
      a.inkDescent === b.inkDescent
    )
  }
  if (single) return same(primary, single)
  // A subset may only include one script. Stop at two independent
  // matches, without depending on the text in the current paragraph.
  let matches = 0,
    fallback = false
  for (const glyph of '中文日本あア한글') {
    if (!same(primary, glyph)) fallback = true
    else if (!same(style, glyph) && ++matches === 2) return true
  }
  // Indistinguishable fallbacks cannot establish coverage either way.
  if (!matches && fallback) return false
}

class PresenceProbe {
  readonly known = new Map<string, boolean | undefined>()
  context?: CanvasRenderingContext2D | null

  present(font: string) {
    if (typeof document === 'undefined') return
    const key = font.toLowerCase()
    if (this.known.has(key)) return this.known.get(key)
    if (this.known.size >= limit) return
    try {
      if (this.context === undefined)
        this.context = document.createElement('canvas').getContext('2d')
      if (!this.context) return
      const present = availability(this.context, font + ', ')
      this.known.set(key, present)
      return present
    } catch {
      this.context = null
    }
  }
}

// The browser cannot enumerate installed faces. A loaded CSS subset can
// cover the document's text while lacking the Latin sample entirely.
function availability(
  c: CanvasRenderingContext2D,
  primary: string,
  sample = 'Wim03',
  alternate = 'serif',
) {
  if (readyFont(primary) !== primary) return
  const width = (tail: string) => {
    c.font = primary + tail
    return c.measureText(sample).width
  }
  const a = width('monospace')
  const b = width(alternate)
  // Zero or non-finite widths cannot establish presence or absence.
  if (a > 0 && b > 0 && Number.isFinite(a + b)) return a === b
}

function absent(c: CanvasRenderingContext2D, primary: string, sample?: string) {
  return availability(c, primary, sample) === false
}

class DocumentCells {
  private checked?: Set<string>
  // Any declaration blocks local-only assumptions. Record separately
  // whether at least one face in the family is already loaded.
  private loaded?: Map<string, boolean>

  private cssFamily(name: string, ready = false) {
    if (!this.loaded) {
      if (document.fonts?.size > limit) return !ready
      const loaded = new Map<string, boolean>()
      document.fonts?.forEach((entry) => {
        if (entry.status === 'error' || entry.family.length > 258) return
        const key = entry.family.replace(/^["']|["']$/g, '').toLowerCase()
        if (!loaded.get(key)) loaded.set(key, entry.status === 'loaded')
      })
      this.loaded = loaded
    }
    // primaryFont uses the same stack and cache key for equivalent
    // Japanese names, so a CSS override under either spelling applies.
    const loaded = this.loaded
    const match = (face: string) =>
      ready ? !!loaded.get(face.toLowerCase()) : loaded.has(face.toLowerCase())
    return match(name) || !!japaneseFamily(name)?.some(match)
  }

  preset({ name, alias, embedded, bold, italic, missingName }: FontIdentity) {
    if (!this.listener || embedded || this.warned.size >= limit) return
    if (missingName) return this.warn(missingName, 'font-unavailable', 'preset')
    const family = name.trim()
    const face = alias ?? family
    if (!validFamily(family) || !validFamily(face)) return
    const key = family.toLowerCase()
    const checked = (this.checked ??= new Set())
    if (checked.size >= limit || checked.has(key) || typeof document === 'undefined') return
    checked.add(key)
    if (!alias && this.menus.get(primaryFont(face, bold, italic).toLowerCase()) === 'grouped')
      return this.warn(family, 'font-unavailable', 'preset')
    const font =
      primaryFont(face, bold, italic) + ', ' + (japaneseFamily(face) ? '' : localCjkFallback(face))
    const probe = (this.diagnostics ??= new PresenceProbe())
    try {
      if (probe.context === undefined)
        probe.context = document.createElement('canvas').getContext('2d')
      const c = probe.context
      if (!c || !absent(c, font)) return
      const ui = uiSemilight(face)
      if (ui && !absent(c, ui.weight + ' ' + em + 'px ' + ui.stack)) return
      for (const word of font.matchAll(/"([^"]+)"/g)) if (this.cssFamily(word[1])) return
      this.warn(family, 'font-unavailable', 'preset')
    } catch {
      // Absence is uncertain when the host does not expose font diagnostics.
    }
  }

  private readonly layout = new PresenceProbe()
  private substitutedNarrow?: boolean
  private diagnostics?: PresenceProbe
  private readonly missing = new Map<string, boolean>()
  private readonly classic = new Map<string, boolean>()
  private readonly coverage = new Map<string, boolean | undefined>()
  private readonly cache = new Map<string, BrowserCell | undefined>()
  private readonly warned = new Set<string>()
  listener?: OpenOptions['onWarning']

  // A loaded CSS subset can cover the text but omit the Latin probe.
  // Keep its paint stack without treating it as a verified local face.
  declaredCss(name: string) {
    try {
      return this.cssFamily(name.trim())
    } catch {
      return true
    }
  }

  loadedCss(name: string) {
    try {
      return this.cssFamily(name.trim(), true)
    } catch {
      return false
    }
  }

  private presence(name: string, present: boolean | undefined) {
    if (present === false && this.loadedCss(name)) return
    return present
  }

  // Missing fontBoundingBox metrics are not evidence of a missing face.
  available(name: string) {
    if (!validFamily(name)) return
    const font = primaryFont(name)
    if (readyFont(font) !== font) return
    return this.presence(name, this.layout.present(font))
  }

  localFamily(name: string) {
    try {
      // Check declarations before measuring: a canvas probe can start a CSS download.
      return !this.cssFamily(name.trim()) && !!this.available(name)
    } catch {
      return false
    }
  }

  private readonly simulations = new Map<string, boolean>()
  simulatedBold(name: string) {
    const cache = this.simulations
    const known = cache.get(name)
    if (known !== undefined) return known
    if (cache.size >= limit || !this.localFamily(name) || !this.layout.context) return false
    const result = syntheticBold(this.layout.context, primaryFont(name) + ', ')
    cache.set(name, result)
    return result
  }

  // Private names created by the caller-supplied face loader.
  readonly supplied = new Set<string>()
  private readonly registered = new Map<string, Set<number> | null>()
  private readonly ascii = new Map<string, { expected: readonly number[]; matches: boolean }>()

  // Check every printable Latin advance of a loaded cut, including
  // space. Even sub-unit differences can accumulate across a line.
  matchesAscii(
    name: string,
    cut: number,
    widths: Pick<LatinWidths, 'em' | 'ascii'>,
    device = false,
    stroke = 0,
  ) {
    const font = primaryFont(name, cut >= 2, !!(cut % 2))
    const key = device ? 'device:' + stroke + font : font
    const prior = this.ascii.get(key)
    if (prior?.expected === widths.ascii) return prior.matches
    if (this.ascii.size >= limit || !this.available(name)) return false
    const c = this.layout.context
    if (!c) return false
    let matches = false
    c.save()
    try {
      c.font = font
      // Isolate unshaped glyphs for device advances.
      if (device) c.textRendering = 'optimizeSpeed'
      c.letterSpacing = '0px'
      c.fontKerning = 'none'
      matches = widths.ascii.every(
        (v, i) =>
          Math.abs(
            (c.measureText(String.fromCharCode(i + 32)).width * widths.em) / em -
              v -
              (i ? stroke : 0),
          ) < 0.01,
      )
    } catch {
      // An inconclusive measurement preserves the registered metrics.
    } finally {
      c.restore()
    }
    this.ascii.set(key, { expected: widths.ascii, matches })
    return matches
  }

  // Only a complete, static CSS registration can identify a missing
  // style. A subset, duplicate, pending load or metric override leaves
  // the browser in charge. Never probe an unloaded face.
  registeredCuts(name: string) {
    const key = name.toLowerCase()
    if (this.registered.has(key)) return this.registered.get(key)
    if (!this.loadedCss(name) || this.registered.size >= limit) return
    let cuts: Set<number> | null = new Set()
    try {
      document.fonts.forEach((face) => {
        if (!cuts || face.family.replace(/^["']|["']$/g, '').toLowerCase() !== key) return
        const cut =
          Number(face.style === 'italic') +
          2 * Number(face.weight === '700' || face.weight === 'bold')
        if (
          face.status !== 'loaded' ||
          !/^(400|700|normal|bold)$/.test(face.weight) ||
          !/^(normal|italic)$/.test(face.style) ||
          !/^(normal|100%)$/.test(face.stretch) ||
          face.unicodeRange.toUpperCase() !== 'U+0-10FFFF' ||
          ('variant' in face && face.variant !== 'normal') ||
          face.featureSettings !== 'normal' ||
          face.variationSettings !== 'normal' ||
          !('sizeAdjust' in face) ||
          face.sizeAdjust !== '100%' ||
          face.ascentOverride !== 'normal' ||
          face.descentOverride !== 'normal' ||
          face.lineGapOverride !== 'normal' ||
          cuts.has(cut)
        )
          cuts = null
        else cuts.add(cut)
      })
    } catch {
      cuts = null
    }
    this.registered.set(key, cuts)
    return cuts
  }

  // Liberation Sans is next in the Arial stack and shares its advances.
  // Rule out a registered CSS subset under either name before using it.
  localLatin(identity: FontIdentity) {
    return (
      this.localFamily(identity.name) ||
      (identity.family === 'Arial' &&
        this.missingLatin(identity) &&
        this.localFamily('Liberation Sans'))
    )
  }

  officeAvailable(name: string) {
    const present = this.available(name)
    if (!present || !/^Arial Narrow$/i.test(name) || !this.layout.context) return present
    return !(this.substitutedNarrow ??= substitutedArial(this.layout.context))
  }

  private read(font: string) {
    const key = font.toLowerCase()
    if (this.cache.has(key)) return this.cache.get(key)
    if (this.cache.size >= limit) return
    const cell = measure(this.layout.context, font)
    this.cache.set(key, cell)
    return cell
  }

  private readonly serifCuts: (boolean | undefined)[] = []

  // Match only the local Noto Serif cuts whose glyph widths differ from
  // the PowerPoint release. Preserve CSS overrides and other revisions.
  notoSerifCut(bold: boolean) {
    const index = Number(bold)
    const prior = this.serifCuts[index]
    if (prior !== undefined) return prior
    this.serifCuts[index] = false
    if (!this.localFamily('Noto Serif') || !this.layout.context) return false
    const c = this.layout.context
    c.save()
    try {
      c.letterSpacing = '0px'
      c.fontKerning = 'none'
      c.font = primaryFont('Noto Serif', bold, false)
      const widths = bold ? [1067, 352, 986, 565, 550, 481] : [1047, 320, 945, 559, 474, 451]
      this.serifCuts[index] = widths.every(
        (w, i) => Math.round((c.measureText('Wim0?s'[i]).width * 1000) / em) === w,
      )
    } catch {
      // Inconclusive probes leave the browser-selected face intact.
    } finally {
      c.restore()
    }
    return this.serifCuts[index]
  }

  private readonly partialAptos: (boolean | undefined)[] = []

  // Partial local installations can resolve both italic weights to
  // the same cut. Verify the upright face and both italic weights.
  aptosItalicFallback(narrow = false) {
    const index = Number(narrow)
    const prior = this.partialAptos[index]
    if (prior !== undefined) return prior
    this.partialAptos[index] = false
    const name = narrow ? 'Aptos Narrow' : 'Aptos'
    if (!this.localFamily(name) || !this.layout.context) return false
    const c = this.layout.context
    c.save()
    try {
      c.letterSpacing = '0px'
      c.fontKerning = 'none'
      const matches = (bold: boolean, italic: boolean, widths: number[]) => {
        c.font = primaryFont(name, bold, italic)
        return widths.every((n, i) => c.measureText('WiXp0'[i]).width === (n * em) / 2048)
      }
      const upright = narrow ? [1665, 459, 1035, 1053, 1038] : [1827, 489, 1132, 1149, 1094]
      const italic = narrow ? [1665, 441, 1034, 1052, 1038] : [1927, 545, 1227, 1202, 1094]
      this.partialAptos[index] =
        matches(false, false, upright) &&
        matches(false, true, italic) &&
        matches(true, true, italic)
    } catch {
      // Preserve the browser's selected style on uncertain results.
    } finally {
      c.restore()
    }
    return this.partialAptos[index]
  }

  missingWordLatin(identity: FontIdentity) {
    return (
      this.missingLatin(identity) ||
      (identity.italic &&
        (identity.family === 'Aptos Narrow' && identity.bold
          ? this.aptosItalicFallback(true)
          : identity.family === 'Aptos' && !identity.bold && this.aptosItalicFallback()))
    )
  }

  // Keep CSS subsets and inconclusive probes on the browser path.
  missingLatin(identity: FontIdentity) {
    const name = identity.name.trim()
    const present = this.available(name)
    const c = this.layout.context
    if (present === undefined || !c) return false
    if (present && (identity.family !== 'Aptos' || identity.alias || identity.embedded))
      return false
    const font = primaryFont(name, identity.bold, identity.italic)
    const key = font.toLowerCase()
    if (this.missing.has(key)) return this.missing.get(key)
    if (this.missing.size >= limit) return false
    let missing = false
    try {
      if (this.cssFamily(name)) return false
      if (present) {
        // Some systems group Aptos Display under Aptos. Require an
        // exact match to the Display cut before using Aptos advances.
        const { widths } = identity.bold ? aptosDisplayBold : aptosDisplay
        c.font = font
        // A browser may synthesize the slant or use Display Italic.
        // Match a whole cut, using 2048 px canvas advances for Wim0p.
        const sample = 'Wim0p'
        const actual = Array.from(sample, (ch) => (c.measureText(ch).width * 2048) / em)
        missing = actual.every((v, i) => v === widths[sample.charCodeAt(i) - 32])
        if (!missing && identity.italic) {
          const italic = identity.bold
            ? [1885, 492, 1716, 1106, 1111]
            : [1814, 431, 1627, 1071, 1064]
          missing = actual.every((v, i) => v === italic[i])
        }
      } else missing = absent(c, font + ', ')
    } catch {
      // Unavailable diagnostics keep the browser-selected face.
    }
    this.missing.set(key, missing)
    return missing
  }

  private readonly menus = new Map<string, 'grouped' | 'exact' | false>()

  // Browser family grouping can select a different Word menu face.
  // Confirm both the design and matching Latin and Japanese outlines.
  // A CSS declaration, partial coverage or inconclusive bounds must
  // leave the browser's own choice intact.
  matchesMenu(
    identity: FontIdentity,
    menu: string,
    widths: Pick<LatinWidths, 'ascii' | 'em'>,
    cell: LineMetrics,
    grouped = false,
  ) {
    const { bold, italic } = identity
    const name = identity.name.trim()
    if (!this.localFamily(name) || !this.localFamily(menu)) return false
    const font = primaryFont(name, bold, italic)
    const other = primaryFont(menu, bold, italic)
    if (readyFont(font) !== font || readyFont(other) !== other) return false
    const key = font.toLowerCase()
    const known = this.menus.get(key)
    if (known !== undefined) return !!known
    const c = this.layout.context
    if (!c || this.menus.size >= limit) return false
    let same = false
    c.save()
    try {
      c.letterSpacing = '0px'
      c.fontKerning = 'none'
      same =
        this.matchesAscii(name, 2 * Number(bold) + Number(italic), widths) &&
        this.coversCjk(identity) === true &&
        this.coversCjk({ ...identity, name: menu }) === true &&
        Array.from('W田あア。').every((ch) => {
          c.font = font
          const a = measureBounds(c, ch, 1 / em)
          c.font = other
          const b = measureBounds(c, ch, 1 / em)
          return (
            a.fontAscent === cell.ascent &&
            a.fontDescent === cell.leading - cell.ascent &&
            a.advance > 0 &&
            (Object.keys(a) as (keyof typeof a)[]).every(
              (k) => Number.isFinite(a[k]) && a[k] === b[k],
            )
          )
        })
    } catch {
      // Preserve an independently registered face.
    } finally {
      c.restore()
    }
    this.menus.set(key, same && (grouped ? 'grouped' : 'exact'))
    return same
  }

  // Some fontconfig substitutions provide compatible Latin widths but
  // a different Hebrew or Arabic repertoire. Require the Latin cut,
  // the double arrow and each requested script probe to agree.
  private liberationSymbol(
    { name, family, bold, italic }: FontIdentity,
    ch: string,
    other = liberationFace(family),
  ) {
    if (!other || !this.localFamily(name) || !this.localFamily(other)) return false
    const chars = 'Wim03⇔' + ch
    const a = this.sampleAdvances(name, bold, italic, chars)
    if (a?.[5] !== (family === 'Courier New' ? 1229 / 2048 : 1)) return false
    const b = this.sampleAdvances(other, bold, italic, chars)
    return !!b && a.every((v, i) => Number.isFinite(v) && v > 0 && v === b[i])
  }

  missingBidi(identity: FontIdentity, fonts?: Fonts) {
    const other =
      identity.family === 'Courier New' ? 'Liberation Mono' : liberationFace(identity.family)
    return (
      !identity.alias &&
      !identity.embedded &&
      !identity.missingName &&
      !fonts?.has(identity.name.trim().toLowerCase()) &&
      !this.declaredCss(identity.name) &&
      (!other || (!fonts?.has(other.toLowerCase()) && !this.declaredCss(other))) &&
      (this.missingLatin(identity) || (!!other && this.liberationSymbol(identity, 'אשاب', other)))
    )
  }

  missingArialBidi(identity: FontIdentity) {
    return identity.family === 'Arial' && this.missingBidi(identity)
  }

  private readonly symbolFallbacks = new Map<string, boolean>()

  // A verified local cut may still rely on fallback for a symbol.
  missingSymbol(identity: FontIdentity, symbol: string, math = false) {
    const font = primaryFont(identity.alias ?? identity.name.trim(), identity.bold, identity.italic)
    const key = font.toLowerCase() + symbol + Number(math)
    const prior = this.symbolFallbacks.get(key)
    if (prior !== undefined) return prior
    const c = this.layout.context
    if (!c) return
    c.save()
    try {
      c.letterSpacing = '0px'
      // Two generic stacks can still select the same fallback.
      // Compare a symbol face with an independent local alternative.
      // A symbol-only family may not cover the Latin probe.
      const alternate =
        '‧◆✓★'.includes(symbol) &&
        !this.cssFamily('Segoe UI Symbol') &&
        !this.cssFamily('Noto Sans Symbols 2')
          ? '"Segoe UI Symbol", "Noto Sans Symbols 2", serif'
          : undefined
      const present = availability(c, font + ', ', symbol, alternate)
      let fallback = present === false
      if (present && (math || '▶‣✓★◎◇'.includes(symbol))) {
        let family = 'Cambria Math'
        if (symbol === '‣') family = 'Times New Roman'
        if (symbol === '✓' || symbol === '★') {
          family = this.localFamily('MS Gothic')
            ? 'MS Gothic'
            : symbol === '✓'
              ? 'Cascadia Code'
              : 'Microsoft YaHei'
        }
        if (this.localFamily(family) && this.localFamily('Segoe UI Symbol')) {
          c.font = readyFont(font + ', "' + family + '"')
          const a = c.measureText(symbol).width
          c.font = readyFont(font + ', "Segoe UI Symbol"')
          const b = c.measureText(symbol).width
          fallback = a > 0 && b > 0 && Number.isFinite(a + b) && a !== b
        } else if (math && this.localFamily('MS Gothic'))
          fallback = availability(c, font + ', ', symbol, '"MS Gothic"') === false
        if (!fallback && math && !identity.alias && !identity.embedded)
          fallback = this.liberationSymbol(identity, symbol)
      }
      // A long document can exceed one cache of individual glyphs.
      // Evict old probes without disabling later measurements.
      if (this.symbolFallbacks.size >= limit) this.symbolFallbacks.clear()
      this.symbolFallbacks.set(key, fallback)
      return fallback
    } catch {
      // An inconclusive probe retains browser shaping.
    } finally {
      c.restore()
    }
  }

  private readonly office = new Map<string, number[]>()

  matchesOffice(identity: FontIdentity, widths: LatinWidths, one?: number) {
    const name = identity.name.trim()
    if (identity.alias || identity.embedded || !this.localFamily(name)) return false
    return this.matchesAdvances(name, identity.bold, identity.italic, widths, one)
  }

  // Also verify a privately named local() face just installed by this document.
  matchesAdvances(
    name: string,
    bold: boolean,
    italic: boolean,
    widths: Pick<LatinWidths, 'ascii' | 'em'>,
    one?: number,
  ) {
    const chars = one === undefined ? 'Wim03AVTo' : 'Wim03AVTo1'
    const sample = this.sampleAdvances(name, bold, italic, chars)
    return (
      !!sample &&
      sample.every(
        (v, i) =>
          Math.round(v * widths.em) ===
          (chars[i] === '1' ? one : widths.ascii[chars.charCodeAt(i) - 32]),
      )
    )
  }

  // A symbol cmap may not cover the Latin probe. Require the requested
  // glyph to have its own advance, independent of the fallback family.
  hasSymbol(name: string, glyph: string, bold: boolean, italic: boolean) {
    if (this.declaredCss(name) || this.available(name) === undefined) return false
    const c = this.layout.context
    const font = primaryFont(name, bold, italic) + ', '
    const key = font.toLowerCase() + glyph
    if (this.coverage.has(key)) return this.coverage.get(key)
    if (!c || this.coverage.size >= limit || readyFont(font) !== font) return false
    const style = font.slice(0, font.indexOf('"'))
    const width = (face: string, text = glyph) => {
      c.font = face
      return c.measureText(text).width
    }
    let present = false
    c.save()
    try {
      c.letterSpacing = '0px'
      const actual = width(font + 'sans-serif')
      const fallback = width(style + 'sans-serif')
      const missing = width(font + 'sans-serif', '\uffff')
      present =
        actual > 0 &&
        fallback > 0 &&
        Number.isFinite(actual + fallback + missing) &&
        actual !== fallback &&
        actual !== missing &&
        actual === width(font + 'serif')
    } catch {
      // Keep the Unicode alternative when no reliable probe is possible.
    } finally {
      c.restore()
    }
    this.coverage.set(key, present)
    return present
  }

  matchesSymbolFace(name: string, chars: string, widths: readonly number[], cut = 0) {
    if (!this.localFamily(name)) return false
    const sample = this.sampleAdvances(name, cut >= 2, !!(cut % 2), chars)
    return !!sample && sample.every((v, i) => v * 2048 === widths[i])
  }

  private sampleAdvances(name: string, bold: boolean, italic: boolean, chars: string) {
    if (!this.layout.context) return
    const font = primaryFont(name, bold, italic)
    if (readyFont(font) !== font) return
    const key = font + chars
    let sample = this.office.get(key)
    if (!sample) {
      const c = this.layout.context
      if (this.office.size >= limit) return
      c.save()
      try {
        c.letterSpacing = '0px'
        c.fontKerning = 'none'
        c.font = font
        sample = Array.from(chars, (ch) => c.measureText(ch).width / em)
        this.office.set(key, sample)
      } catch {
        return
      } finally {
        c.restore()
      }
    }
    return sample
  }

  // Canvas does not expose the source of pair positioning. Require the
  // requested cut's advances and pair adjustments before using its measured
  // classic pairs. Keep CSS overrides and uncertain probes on browser shaping.
  matchesClassic(identity: FontIdentity, widths: LatinWidths, registered = false) {
    const name = registered && identity.alias ? identity.alias : identity.name.trim()
    const probe = widths.probePair
    const pair = probe ?? widths.classicPair
    const words = probe ? ['AV', 'AT'] : ['AV', 'To']
    if (!pair || !this.available(name) || !this.layout.context) return false
    const font = primaryFont(name, identity.bold, identity.italic)
    const key = (registered ? 'css:' : '') + font.toLowerCase()
    const prior = this.classic.get(key)
    if (prior !== undefined) return prior
    if (this.classic.size >= limit) return false
    const c = this.layout.context
    let result = false
    try {
      if (!registered && this.cssFamily(name)) return false
      c.save()
      try {
        c.font = font
        c.textRendering = 'auto'
        c.letterSpacing = '0px'
        c.fontKerning = 'none'
        const measure = (text: string) => c.measureText(text).width / em
        const advance = (text: string) => {
          let units = 0
          for (const ch of text) units += widths.ascii[ch.charCodeAt(0) - 32]
          return units / widths.em
        }
        // Also check unkerned pairs in case the host ignores fontKerning.
        // A non-binary em such as Sitka's 2250 can incur fractional
        // rounding. Compare OpenType measurements in native units.
        // Default contextual alternates can change lower-case forms.
        // Check unambiguous capitals and digits on OpenType faces.
        const same = (s: string, w: number) =>
          probe
            ? Math.round(measure(s) * widths.em) === Math.round(w * widths.em)
            : measure(s) === w
        const chars = probe ? ' WDM034AVTY' : ' Wim03AVTo'
        const plain = [probe ? 'A034' : 'Wim03', ...chars, ...words].every((s) =>
          same(s, advance(s)),
        )
        c.fontKerning = 'normal'
        result =
          plain &&
          words.every((s) => {
            const delta = pair(s.charCodeAt(0), s.charCodeAt(1))
            return delta !== 0 && same(s, advance(s) + delta)
          })
      } finally {
        c.restore()
      }
    } catch {
      // Retain the installed face without assuming any classic pairs.
    }
    this.classic.set(key, result)
    return result
  }

  // An absent Latin sample alone cannot establish missing East Asian coverage.
  missingCjk(identity: FontIdentity) {
    return this.missingLatin(identity) && this.coversCjk(identity) === false
  }

  // A full-width advance does not establish that a Japanese face
  // covers a Chinese ideograph. Require distinct ink from fallback.
  private readonly glyphs = new Map<string, boolean>()
  missingIdeograph(identity: FontIdentity, ch: string) {
    const { name, bold, italic } = identity
    const font = primaryFont(name, bold, italic) + ', '
    const key = font + ch
    if (this.glyphs.has(key)) return this.glyphs.get(key)
    if (this.glyphs.size >= limit || !this.localFamily(name) || !this.layout.context) return
    try {
      const missing = coversCjk(this.layout.context, font, ch) === false
      this.glyphs.set(key, missing)
      return missing
    } catch {
      // Leave uncertain coverage to the browser.
    }
  }

  // A missing glyph follows the first face's .notdef advance. Require
  // the same ink as a Unicode noncharacter on two independent stacks.
  missingBox(face: string, ch: string, expected: number) {
    const c = this.layout.context
    if (!c || readyFont(face) !== face) return false
    const font = face.replace(/[\d.]+px /, em + 'px ')
    const key = expected + font + ch
    const prior = this.symbolFallbacks.get(key)
    if (prior !== undefined) return prior
    for (const name of font.matchAll(/"([^"]+)"/g)) if (this.declaredCss(name[1])) return false
    const fields = ['advance', 'inkLeft', 'inkRight', 'inkAscent', 'inkDescent'] as const
    const sample = (stack: string) => {
      c.font = stack
      const a = measureBounds(c, ch)
      const b = measureBounds(c, '\uffff')
      if (
        a.advance > 0 &&
        a.inkRight &&
        a.inkAscent &&
        fields.every((key) => Number.isFinite(a[key]) && a[key] === b[key])
      )
        return a.advance
    }
    c.save()
    try {
      c.letterSpacing = '0px'
      const a = sample(font)
      const b = a && a !== em * expected && sample(font.replace('px ', 'px monospace, '))
      const missing = !!b && a !== b
      if (this.symbolFallbacks.size >= limit) this.symbolFallbacks.clear()
      this.symbolFallbacks.set(key, missing)
      return missing
    } catch {
      return false
    } finally {
      c.restore()
    }
  }

  // Verify actual coverage independently of the Latin face probe.
  coversCjk({ alias, name, bold, italic }: FontIdentity) {
    const requested = primaryFont(alias ?? name.trim(), bold, italic)
    // Include the authored face and its local alternatives only if the
    // requested face was unavailable. Never probe the generic paint stack.
    const primary = this.layout.known.get(requested.toLowerCase())
      ? requested + ', '
      : primaryFont(name.trim(), bold, italic) + ', ' + localCjkFallback(name)
    const key = primary.toLowerCase()
    if (this.coverage.has(key)) return this.coverage.get(key)
    if (!this.layout.context || this.coverage.size >= limit) return
    let covered
    try {
      covered = coversCjk(this.layout.context, primary)
    } catch {
      // Leave the result unknown when the browser cannot measure glyphs.
    }
    this.coverage.set(key, covered)
    return covered
  }

  warn(
    family: string,
    reason: FontMetricWarning['reason'],
    provenance: FontMetricWarning['provenance'],
  ) {
    if (!this.listener || this.warned.size >= limit) return
    const key = reason + ':' + family.toLowerCase()
    if (this.warned.has(key)) return
    this.warned.add(key)
    invokeWarning(this.listener, { code: 'font-metrics-fallback', family, reason, provenance })
    refreshFonts()
  }

  // Painted runs may supply only glyph advances. An independent width
  // probe cannot exhaust layout slots or disable the layout canvas.
  painted({ identity, face }: MeasuredFont, preset: boolean) {
    if (this.warned.size >= limit) return
    const { alias, name, bold, italic } = identity
    const family = name.trim()
    if (!validFamily(family)) return
    const target = alias ?? family
    const requested = primaryFont(target, bold, italic)
    const key = requested.toLowerCase()
    const known = this.layout.known.get(key)
    const present = this.presence(target, known)
    if (preset) return this.report(family, present, 'preset')
    const measured = known ? key : face.replace(/[\d.]+px/, em + 'px').toLowerCase()
    if (this.cache.has(measured))
      return this.report(family, present, this.cache.get(measured) ? 'browser' : 'estimate')
    const result = known ?? (this.diagnostics ??= new PresenceProbe()).present(requested)
    const source = result === undefined ? 'estimate' : 'browser'
    this.report(family, this.presence(target, result), source)
  }

  // Use the exact weighted request from the preceding fallback measurement.
  // Looking up a deferred warning must not spend another layout probe.
  measuredPresence({ alias, name, bold, italic }: FontIdentity) {
    const target = alias ?? name.trim()
    const key = primaryFont(target, bold, italic).toLowerCase()
    return this.presence(target, this.layout.known.get(key))
  }

  report(
    family: string,
    present: boolean | undefined,
    provenance: FontMetricWarning['provenance'],
  ) {
    const reason =
      present === false
        ? 'font-unavailable'
        : provenance === 'browser'
          ? 'missing-profile'
          : 'metrics-unavailable'
    this.warn(family, reason, provenance)
  }

  fallback(
    { alias, name, bold, italic }: FontIdentity,
    stack?: string,
    authored: string | null = name,
  ) {
    const family = name.trim()
    if (!validFamily(family)) return
    const target = alias ?? family
    const requested = primaryFont(target, bold, italic)
    const present = this.presence(target, this.layout.present(requested))
    // A missing family can still be measured through the host's actual
    // paint stack, with the size normalized before caching.
    const font = present ? requested : stack?.replace(/[\d.]+px/, em + 'px')
    const cell = font ? this.read(font) : undefined
    if (authored !== null) this.report(authored.trim(), present, cell ? 'browser' : 'estimate')
    return cell
  }
}

// A failed registration probe must not disable layout measurements
// for unrelated families or snapshot the document's CSS ahead of layout.
export function localAptosProbe() {
  const cells = new DocumentCells()
  if (cells.localFamily('Aptos')) return cells
}

export function documentCells(fonts: Fonts) {
  let state = cells.get(fonts)
  if (!state) cells.set(fonts, (state = new DocumentCells()))
  return state
}

const courierAscii = Array<number>(95).fill(sourceMetrics['Courier New'].averageWidth * 2048)

// Office hosts share these missing Latin family substitutions.
// Keep the original request for diagnostics and select the substitute
// once, so ink, advances and line metrics use the same face.
export function officeSubstitute(
  identity: FontIdentity,
  fonts?: Fonts,
  worksheet = false,
): FontIdentity {
  if (!fonts || identity.family || identity.alias || identity.embedded || identity.missingName)
    return identity
  const name = identity.name.trim()
  let target: string
  if (/^Myriad Pro Light(?: Cond)?$/i.test(name)) target = 'Segoe UI Light'
  else if (
    /^Myriad Pro(?: (?:Regular|Italic|Black|Medium|Extra|Condensed))?$/i.test(name) ||
    /^Myriad Pro (?:(?:Semi)?Bold(?: Cond)?|Cond(?: Bold)?)$/i.test(name) ||
    /^Lucida Grande(?: Bold)?$/i.test(name)
  )
    target = 'Segoe UI'
  // Helvetica Neue Light and Helvetica Light differ across hosts and styles.
  else if (
    /^Helvetica Neue(?: LT(?: Std| Pro)?| Medium| Bold| UltraLight| Condensed)?$/i.test(name) ||
    /^(?:Helvetica(?:Neue(?:-Light)?)?|Geneva)$/i.test(name)
  )
    target = 'Arial'
  else if (/^MS Sans Serif$/i.test(name)) target = 'Microsoft Sans Serif'
  else if (/^Palatino(?:-Roman| Bold)?$/i.test(name)) target = 'Palatino Linotype'
  else if (/^Times(?: Roman)?$/i.test(name)) target = 'Times New Roman'
  else if (/^Courier$/i.test(name)) target = 'Courier New'
  // Worksheet shapes fall through to Calibri even with a different
  // theme and Normal style. Preserve other known design profiles.
  else if (worksheet && !textCell(identity))
    target = /^Liberation Sans$/i.test(name) ? 'Arial' : 'Calibri'
  else return identity
  const cells = documentCells(fonts)
  if (
    fonts.has(target.toLowerCase()) ||
    cells.declaredCss(name) ||
    (worksheet && cells.declaredCss(target))
  )
    return identity
  // A local mapper may supply the compatible cut directly. Keep the
  // requested paint face and accept its cell only after all printable
  // ASCII advances agree with the corresponding Office cut.
  if (worksheet && /^(Helvetica|Liberation Sans|Courier)$/i.test(name) && cells.localFamily(name)) {
    const family = target === 'Arial' ? 'Arial' : 'Courier New'
    const ascii = family === 'Arial' ? arialAscii[Number(identity.bold)] : courierAscii
    return cells.matchesAscii(
      name,
      2 * Number(identity.bold) + Number(identity.italic),
      { em: 2048, ascii },
      true,
    )
      ? { ...identity, family }
      : identity
  }
  if (!cells.missingLatin(identity)) return identity
  return { ...fontIdentity(target, fonts, identity.bold, identity.italic), missingName: name }
}

export function clearCells(fonts: Fonts) {
  cells.delete(fonts)
}

export function warningCells(fonts?: Fonts) {
  const state = fonts && cells.get(fonts)
  if (state?.listener) return state
}

// Some faces supply glyph advances without setting the line's baseline.
// Report only after the host has selected the glyphs to paint.
export function fontWarnings(fonts: Fonts | undefined, profile = textCell) {
  const state = warningCells(fonts)
  if (!state) return
  let previous: FontIdentity | undefined
  return (font: MeasuredFont, preset = false) => {
    const { identity } = font
    if (identity === previous) return
    previous = identity
    if (profile(metricFace(identity))) state.preset(identity)
    else state.painted(font, preset)
  }
}

export function presetWarnings(fonts?: Fonts) {
  const state = warningCells(fonts)
  if (state) return (identity: FontIdentity) => state.preset(identity)
}

export function fallbackCell(
  fonts: Fonts | undefined,
  identity: FontIdentity,
  stack?: string,
  // Pass null to measure a layout candidate without reporting it as used.
  authored?: string | null,
) {
  return fonts && documentCells(fonts).fallback(identity, stack, authored)
}
