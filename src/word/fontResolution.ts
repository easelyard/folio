import type { Font } from './styles.js'
import { groupedMincho, localizedAsian } from '../fonts/wordAsianWidths.js'
import { latinWidths } from '../fonts/latinWidths.js'
import { browserTextCell, documentCells, fallbackCell } from '../fonts/fallback.js'
import { officeCell, wordPitch } from '../fonts/wordMetrics.js'
import type { wordScript } from '../fonts/wordScript.js'
import {
  japaneseFamily,
  localCjkFallback,
  substitute,
  type WordAlternates,
} from '../fonts/family.js'
import {
  asianMetrics,
  eastAsianCell,
  fontIdentity,
  sourceMetrics,
  textCell,
  type FontIdentity,
} from '../fonts/metrics.js'

export type FontRequest = { name: string; declared: boolean; themed?: boolean }
type ResolvedFace = { name: string; charset?: string; stack?: string[] }

const romanCharsets = new Map([
  ['Malgun Gothic', 'Batang'],
  ['Microsoft YaHei', 'SimSun'],
  ['Microsoft JhengHei', 'PMingLiU'],
])

export class WordFontResolver {
  constructor(
    private readonly fonts: ReadonlyMap<string, string> | undefined,
    private readonly alternates: WordAlternates | undefined,
    private readonly legacy: boolean,
    private readonly compatibilityMode: number,
    private readonly noLeading: boolean,
  ) {}

  available(name: string) {
    return this.fonts && documentCells(this.fonts).available(name.trim())
  }

  resolveFace(name: string, bold = false, italic = false): ResolvedFace {
    if (!this.alternates) return { name }
    const alt = substitute(this.alternates.names, name)
    const fallback = substitute(this.alternates.charsets, name)
    if ((!alt && !fallback) || substitute(this.fonts, name)) return { name }
    const cells = this.fonts && documentCells(this.fonts)
    const primaryFace = fontIdentity(name, this.fonts, bold, italic)
    const menu = !this.legacy && this.compatibilityMode >= 12 && this.fonts
    const grouped = menu && groupedMincho(primaryFace, menu)
    const present = grouped ? false : this.available(name)
    if (present) return { name }
    const alternate = alt && fontIdentity(alt, this.fonts, bold, italic)
    const altPresent =
      alternate &&
      (alternate.alias ||
        (!(menu && groupedMincho(alternate, menu)) && this.available(alternate.name)))
    // A CSS subset may cover the text but omit the Latin probe.
    // Keep each such face ahead of Word's ordinary fallback.
    const primary = present === undefined && cells?.loadedCss(name)
    const secondary = !altPresent && alt && cells?.loadedCss(alt)
    if (primary || secondary) {
      const stack = primary ? [name] : []
      if (alt && (altPresent || secondary)) stack.push(alt)
      if (fallback && !altPresent) stack.push(fallback)
      return { name: stack[0], stack }
    }
    // A Shift JIS alternate can supply a known Japanese menu face
    // even when neither name is installed locally. Keep any supplied,
    // CSS or available alternate ahead of that inference.
    if (menu && present === false && !altPresent && fallback === 'Yu Gothic') {
      const own = localizedAsian(primaryFace, menu)
      if (own.family && !primaryFace.family) return { name, charset: fallback }
      if (alternate && !asianMetrics(own) && (grouped || cells?.missingCjk(own))) {
        const other = localizedAsian(alternate, menu)
        if (
          (japaneseFamily(other.name) || other.family?.startsWith('BIZ ')) &&
          asianMetrics(other) &&
          cells?.missingCjk(other)
        )
          return { name: other.name, charset: fallback }
      }
    }
    // A roman declaration selects a regional serif for a
    // missing CJK declaration. A Western-only local alternate cannot
    // cover that charset. Keep supplied and CSS alternates authoritative.
    if (
      fallback &&
      present === false &&
      this.alternates.roman.has(name.trim().toLowerCase()) &&
      cells?.missingCjk(fontIdentity(name)) &&
      !asianMetrics(fontIdentity(name))
    ) {
      const western =
        alt &&
        altPresent &&
        !substitute(this.fonts, alt) &&
        cells.localFamily(alt) &&
        cells.coversCjk(fontIdentity(alt)) === false
      if (!altPresent || western) {
        const serif =
          romanCharsets.get(fallback) ??
          (western && fallback === 'Yu Gothic' ? 'BIZ UDMincho Medium' : fallback)
        return { name: serif, charset: serif }
      }
    }
    if (alt && altPresent) return { name: alt }
    // The charset suggests a script. A known East Asian face still
    // supplies its own grid pitch and advances when CSS substitutes ink.
    // Retain the FFN choice for the existing availability diagnostic.
    if (fallback && asianMetrics(fontIdentity(name))) return { name, charset: fallback }
    return {
      name: fallback ?? name,
      charset: !this.legacy && present === false ? fallback : undefined,
    }
  }

  preset(request: FontRequest, resolved: ResolvedFace, identity: FontIdentity) {
    if (!request.declared || substitute(this.fonts, resolved.charset)) return
    if (resolved.name === request.name) return identity
    // A charset supplies metrics, but the missing face is the authored one.
    if (!this.legacy && resolved.charset)
      return fontIdentity(request.name, this.fonts, identity.bold, identity.italic)
  }

  missingFace(identity: FontIdentity, east: boolean) {
    const { name, family, alias } = identity
    // Word uses the Aptos text cell for its Narrow cuts too. Only
    // supply it for an absent face, leaving local and CSS variants intact.
    if (
      !east &&
      !this.legacy &&
      family === 'Aptos Narrow' &&
      !alias &&
      this.fonts &&
      documentCells(this.fonts).missingLatin(identity)
    ) {
      const { ascent, leading } = sourceMetrics.Aptos
      return { ascent, leading }
    }
    if (alias || family || name.length > 256 || textCell(identity) || localCjkFallback(name)) return
    // An Office face can have a known design cell even when the browser
    // has to paint a substitute. Prefer real local measurements if present.
    const office = !east && officeCell(identity, this.legacy || this.compatibilityMode >= 12)
    if (office && this.fonts && documentCells(this.fonts).officeAvailable(name.trim()) === false)
      return office
    const key = name.trim().toLowerCase()
    const unlisted = !this.legacy && !this.alternates?.declared.has(key)
    // On import Word assigns Shift JIS to unlisted East Asian names,
    // independent of the text's language. Binary FFNs carry that byte.
    const asian =
      unlisted &&
      /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(name)
    const grouped =
      !this.legacy &&
      this.compatibilityMode >= 12 &&
      this.fonts &&
      groupedMincho(identity, this.fonts)
    if (east) {
      // A Latin width probe can miss a CJK-only local face.
      if (
        this.legacy ||
        !this.fonts ||
        (!grouped && !documentCells(this.fonts).missingCjk(identity))
      )
        return
      return asian ? 'Yu Gothic' : 'SimSun'
    }
    if (!grouped && this.available(name) !== false) return
    if (asian) return 'Yu Gothic'
    // A document's alternate may exist in Word alone. Keep a known
    // Latin cell and advances together when both names are absent.
    const alt =
      !this.legacy && this.compatibilityMode >= 12 && substitute(this.alternates?.names, name)
    if (alt && this.fonts) {
      const other = fontIdentity(alt, this.fonts, identity.bold, identity.italic)
      const cells = documentCells(this.fonts)
      if (
        textCell(other) &&
        !asianMetrics(other) &&
        cells.missingLatin(identity) &&
        cells.missingLatin(other) &&
        latinWidths(other, this.fonts, false, this.compatibilityMode >= 15)
      )
        return alt
    }
    return unlisted || this.alternates?.roman.has(key) ? 'Cambria' : 'Calibri'
  }

  cellMetrics(
    identity: FontIdentity,
    east: boolean,
    authored: string,
    bare: boolean,
    registered = false,
  ) {
    // The font's codepages apply even when the run uses the Latin slot.
    if (identity.embedded?.eastAsianUnits) return eastAsianCell(identity.embedded)
    if (!identity.embedded) {
      const { family } = identity
      const asian = asianMetrics(identity)
      if (asian) return east || !this.legacy ? asian : undefined
      if (east || family === 'Wingdings' || family === 'Symbol') return
      // WordprocessingML keeps the nominal cell of missing Georgia and
      // Cambria Math. Retain the availability check for binary documents.
      if (
        this.legacy &&
        (family === 'Georgia' || family === 'Cambria Math') &&
        !this.available(family)
      )
        return
    }
    const face = textCell(identity)
    if (!face) return
    if (!east && !this.noLeading && identity.embedded) {
      // A matching supplied face drops historical leading when scaled.
      const historical = wordPitch(identity, authored, face, registered && bare)
      if (historical) return historical
    }
    // Word adds external leading above the baseline before applying the
    // paragraph's spacing multiplier. PowerPoint uses the cell alone.
    // Typewriter's extra leading is historical. Scaled runs drop it
    // while keeping the device leading of Arial and Times New Roman.
    const typewriter =
      bare &&
      !identity.embedded &&
      identity.name === authored &&
      identity.family === 'Lucida Sans Typewriter'
    const extra = this.noLeading || typewriter ? 0 : (face.externalLeading ?? 0)
    return { ascent: face.ascent + extra, leading: face.leading + extra }
  }

  // Both script slots are prepared for a run. Only a slot that actually
  // contributes a cell should trigger measurement or a diagnostic.
  unprofiled(
    font: Font,
    east: boolean,
    authored: string,
    missing: boolean,
    scriptShift?: ReturnType<typeof wordScript>['shift'],
  ): Font {
    const { fonts, noLeading, alternates, legacy } = this
    let resolved: Pick<Font, 'ascent' | 'leading' | 'eastAsianCell'> | undefined
    let shift: number | undefined
    function metrics() {
      if (resolved) return resolved
      if (missing) {
        if (fonts) documentCells(fonts).warn(authored, 'font-unavailable', 'preset')
        return (resolved = font)
      }
      const cell = fallbackCell(fonts, font.identity, font.face, authored)
      if (!cell) return (resolved = font)
      if (east) return (resolved = eastAsianCell(cell))
      // Word uses the selected face's East Asian cell for Latin text too.
      // A caller alias takes precedence over the document's charset.
      if (!legacy && fonts) {
        const { name, alias } = font.identity
        const measured = documentCells(fonts).coversCjk(font.identity)
        if (measured ?? (!alias && substitute(alternates?.charsets, name)))
          return (resolved = eastAsianCell(cell))
      }
      const bare = noLeading || (!legacy && font.widthScale !== 1)
      const historical = wordPitch(font.identity, authored, cell, bare, !!font.measuredMarks)
      if (historical && fonts && documentCells(fonts).available(authored.trim()))
        resolved = historical
      else
        resolved =
          legacy && noLeading ? cell : browserTextCell(cell, noLeading ? 'intrinsic' : 'normal')
      return resolved
    }
    return {
      ...font,
      get shift() {
        return (shift ??= scriptShift ? font.shift + scriptShift(metrics()) : font.shift)
      },
      get leading() {
        return metrics().leading
      },
      get ascent() {
        return metrics().ascent
      },
      get eastAsianCell() {
        return !!metrics().eastAsianCell
      },
    }
  }
}
