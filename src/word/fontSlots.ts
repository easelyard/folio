import { documentCells } from '../fonts/fallback.js'
import { greekAccents, wordRtlWidths } from '../fonts/latinWidths.js'
import type { Font } from './styles.js'

// MS-OI29500 §2.1.88 classifies the first UTF-16 unit, including
// surrogates. Keep the rest of each grapheme with its base character.
const ascii = /[\u0590-\u07bf\ufb1d-\ufdff\ufe70-\ufefe]/u
const east =
  /[\u1100-\u11ff\u2f00-\u2fdf\u2ff0-\u319f\u3200-\u4dbf\u4e00-\u9faf\ua000-\ua4cf\uac00-\ud7af\ud800-\udfff\uf900-\ufaff\ufe30-\ufe6f\uff00-\uffef]/u
const hinted =
  /[\u00a1\u00a4\u00a7\u00a8\u00aa\u00ad\u00af-\u00b4\u00b6-\u00ba\u00bc-\u00bf\u00d7\u00f7\u02b0-\u03cf\u0400-\u04ff\u2000-\u27bf\u2e80-\u2eff\ue000-\uf8ff\ufb00-\ufb1c]/u
const chinese =
  /[\u00e0\u00e1\u00e8-\u00ea\u00ec\u00ed\u00f2\u00f3\u00f9\u00fa\u00fc\u1e00-\u1eff]/u
export const pinyinVowels = /[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜü]/u
const extended = /[\u0100-\u02af]/u

// KS X 1001 rows 42–93 contain Hanja. Malgun Gothic covers this
// repertoire. Other unified ideographs use a Chinese fallback.
let hanja: Set<string> | null | undefined
function koreanHan(ch: string) {
  if (hanja === undefined) {
    try {
      const bytes = new Uint8Array(52 * 94 * 2)
      for (let i = 0; i < 52 * 94; i++) {
        bytes[2 * i] = 0xca + Math.floor(i / 94)
        bytes[2 * i + 1] = 0xa1 + (i % 94)
      }
      hanja = new Set(new TextDecoder('euc-kr', { fatal: true }).decode(bytes))
    } catch {
      hanja = null
    }
  }
  return hanja?.has(ch) ?? true
}

// In the absence of a local face, keep the Windows Shift JIS
// repertoire on its Japanese stack. A local glyph probe takes priority.
let kanji: Set<string> | null | undefined
export function japaneseHan(ch: string) {
  if (kanji === undefined) {
    try {
      // WHATWG Shift_JIS lead ranges 81–9F and E0–FC each have
      // 188 trails, skipping 7F. Only unified ideographs are queried.
      const bytes = new Uint8Array((31 + 29) * 188 * 2)
      for (let i = 0; i < bytes.length / 2; i++) {
        const lead = Math.floor(i / 188)
        const trail = i % 188
        bytes[2 * i] = (lead < 31 ? 0x81 : 0xe0 - 31) + lead
        bytes[2 * i + 1] = (trail < 63 ? 0x40 : 0x41) + trail
      }
      kanji = new Set(new TextDecoder('shift_jis').decode(bytes))
    } catch {
      kanji = null
    }
  }
  return kanji?.has(ch) ?? true
}

const hangul = /[\uac00-\ud7a3]/u
const sans = (ch: string) => (hangul.test(ch) ? 'Malgun Gothic' : undefined)
const serif = (ch: string) => (hangul.test(ch) ? 'Batang' : undefined)
const korean = (fallback: string) => (ch: string) =>
  /[\u4e00-\u9fff]/u.test(ch) && !koreanHan(ch) ? fallback : undefined
const sansKorean = korean('Microsoft YaHei')
const serifKorean = korean('SimSun')

// A supplied theme with an empty East Asian slot has different
// fallbacks from Word's built-in theme. Both use themeFontLang.
export function defaultEastFace(script: string, major: boolean, customTheme: boolean) {
  if (customTheme) {
    if (script === 'Jpan') return major ? 'MS Gothic' : 'MS Mincho'
    if (script === 'Hang') return major ? 'Microsoft YaHei' : 'Batang'
    if (script === 'Hant') return major ? 'MingLiU' : 'PMingLiU'
    return major ? 'SimHei' : 'SimSun'
  }
  if (script === 'Jpan') return major ? 'Yu Gothic Light' : 'Yu Mincho'
  if (script === 'Hang') return 'Malgun Gothic'
  if (script === 'Hant') return 'PMingLiU'
  return major ? 'DengXian Light' : 'DengXian'
}

const linkedToYaHei = /^(?:MS Mincho|MS Gothic|Meiryo|Yu Gothic(?: Bold| Light)?)$/
export function japaneseSubstitute(family: string) {
  if (family === 'Yu Mincho') return 'SimSun'
  if (linkedToYaHei.test(family)) return 'Microsoft YaHei'
}

// An ideographic space uses the same fallback cell as CJK
// punctuation in a Western font without East Asian coverage.
const ideographicSpace = (ch: string) => (ch === '\u3000' ? 'SimSun' : undefined)
const ideograph =
  /[\u3000-\u301f\u3041-\u30ff\u3400-\u9fff\uff01-\uff0f\uff1a-\uff20\uff3b-\uff40\uff5b-\uff5e]/u
const western = (ch: string) => (ideograph.test(ch) ? 'SimSun' : serif(ch))
// The East Asian slot can select a Western face for a character
// that also has a full-width form in GB 2312. Word uses the Chinese
// cell for the Greek and Russian alphabets even when the Western face has the glyph.
const gbAlphabet = 'Α-ΡΣ-Ωα-ρσ-ωА-Яа-яЁё'
export const gbLetters = new RegExp('^[' + gbAlphabet + ']+$', 'u')
export const gbSymbols = new RegExp('^[“”‘’' + gbAlphabet + ']+$', 'u')
// Hinted letters and quotes occupy separate East Asian cells.
export function gbCell(text: string, font: Font) {
  return (
    (font.chinese || font.japanese) &&
    (font.identity.family === 'SimSun' || font.fixedJapanese) &&
    !font.identity.alias &&
    !font.identity.embedded &&
    gbSymbols.test(text)
  )
}
// A high ANSI run can coalesce with its half-width Latin neighbours.
export const gbText = new RegExp('^[ -~“”‘’' + gbAlphabet + ']+$', 'u')
// GB 2312 has the ordinary Greek alphabet without final sigma or accents.
export const additionalGreek = 'ς' + greekAccents
export const greekFallback = (ch: string) => additionalGreek.includes(ch)
// Fixed Japanese faces also carry these letters, at half width.
export const japaneseSymbols = new RegExp('^[“”‘’' + gbAlphabet + additionalGreek + ']+$', 'u')
const westernEast = (ch: string) =>
  gbSymbols.test(ch) ? 'SimSun' : greekFallback(ch) ? 'Cambria' : western(ch)
const westernSans = (ch: string) => (ideograph.test(ch) ? 'Microsoft YaHei' : sans(ch))

export function regionalFace(family: string, latinOnly = false) {
  if (latinOnly) {
    if (/^(?:Arial|Calibri|Aptos|Verdana)$/.test(family)) return westernSans
    if (/^(?:Times New Roman|Cambria|Georgia)$/.test(family)) return western
    if (/^(?:MS Mincho|Meiryo|Yu Gothic(?: Bold)?)$/.test(family)) return sans
    return
  }
  if (family === 'Malgun Gothic') return sansKorean
  if (family === 'Batang') return serifKorean
  if (family === 'Century') return (ch: string) => ideographicSpace(ch) ?? serif(ch)
  if (family === 'Verdana') return ideographicSpace
  if (family === 'SimSun') return (ch: string) => (greekFallback(ch) ? 'Cambria' : serif(ch))
  if (/^(?:DengXian(?: Light)?|PMingLiU|Yu Mincho)$/.test(family)) return serif
  if (/^(?:Arial|Calibri|Cambria|Times New Roman)$/.test(family)) return westernEast
  if (
    linkedToYaHei.test(family) ||
    /^(?:MingLiU|SimHei|Microsoft YaHei|Microsoft JhengHei)$/.test(family)
  )
    return sans
}

// Numbering glyphs use the level's font slot. East Asian hints can
// send even a Western symbol to a different run cell and paint face.
function markerLink(family: string, text: string, asian: boolean) {
  if (family === 'Yu Gothic Light') return text === '➢' ? 'Segoe UI Symbol' : undefined
  if (!/^(?:Arial|Calibri|Times New Roman|Symbol)$/.test(family)) return
  if (/^[➢✓]$/u.test(text)) return 'Segoe UI Symbol'
  if (text === '◉') return 'Cambria Math'
  if (asian) {
    if (/^[・･㊀-㊉]$/u.test(text)) return 'Microsoft YaHei'
    if (/^[◦▪]$/u.test(text)) return 'Times New Roman'
    if (ideograph.test(text) || /^[·•●◎□○■◆◇☆★※–①-⑳]$/u.test(text)) return 'SimSun'
  } else {
    if (/^[☆★]$/u.test(text)) return 'Segoe UI Symbol'
    if (/^[◎◆◇]$/u.test(text)) return 'Cambria Math'
    if (family === 'Calibri' && text === '※') return 'Microsoft YaHei'
    if (family === 'Calibri' && text === '■') return 'Arial'
    if (family === 'Times New Roman' && /^[①-⑩]$/u.test(text)) return 'Cambria Math'
  }
}

export function markerFallback(
  font: Font,
  text: string,
  asian: boolean,
  fonts: ReadonlyMap<string, string>,
) {
  const face = font.identity
  if (
    !directScriptFont(font) ||
    !face.family ||
    face.name.trim().toLowerCase() !== face.family.toLowerCase()
  )
    return
  const target = markerLink(face.family, text, asian)
  if (!target) return
  const cells = documentCells(fonts)
  // Check for a supplied face before any glyph measurement. A local
  // Western family can also be registered with a separate CJK subset.
  if (cells.declaredCss(face.name)) return
  if (asian && !font.eastAsianCell) {
    if (
      !(cells.localFamily(face.name) || cells.missingLatin(face)) ||
      cells.coversCjk(face) !== false
    )
      return
  } else if (!cells.missingLatin(face) && !cells.missingSymbol(face, text, true)) return
  return target
}

export const usesAscii = (s: string) => s.charCodeAt(0) < 128 || ascii.test(s[0])

export function directScriptFont(font: Font) {
  const { alias, embedded, missingName } = font.identity
  return !alias && !embedded && !missingName && !font.registeredLatin
}

// Word links the Hebrew and Arabic glyphs of these Windows faces
// separately. Resolve a linked face only if its script occurs.
export function linkedScripts(
  font: Font,
  fonts: ReadonlyMap<string, string>,
  make: (name: string) => Font,
  bidiLanguage?: string,
) {
  if (!directScriptFont(font)) return
  const { name, italic } = font.identity
  const face = name.trim()
  const serif = /^(?:Cambria|Georgia)$/i.test(face)
  const sans =
    /^(?:Aptos|Verdana|Arial Narrow)$/i.test(face) || (italic && /^Segoe UI$/i.test(face))
  let hebrew: string | undefined, arabic: string
  if (serif || sans) {
    hebrew = serif ? 'Times New Roman' : 'Arial'
    arabic = italic ? 'Tahoma' : hebrew
  } else {
    const semibold = /^Segoe UI Semibold$/i.test(face)
    if (!italic && !(font.rtl && semibold && font.bidiUnits)) return
    if (!semibold && !/^(?:Arial|Calibri(?: Light)?|Courier New|Times New Roman)$/i.test(face))
      return
    // Explicit RTL chooses an italic cut for the entire run, including
    // Western text. These faces lack Arabic italic. A Hebrew language
    // keeps the true italic cut, except Semibold also lacks Hebrew.
    if (font.rtl && (semibold || !/^he(?:-|$)/i.test(bidiLanguage ?? ''))) {
      if (
        fonts.has(face.toLowerCase()) ||
        (!font.bidiUnits && !documentCells(fonts).localFamily(face))
      )
        return
      // Missing and local faces use the same posture. Keep Western
      // fragments on the matching upright advances of that cut.
      const selected = { ...font }
      if (italic) {
        selected.face = font.face.replace(/^italic /, '')
        selected.syntheticItalic = true
      }
      if (font.bidiUnits) selected.latinWidths = wordRtlWidths(semibold, font.latinWidths)
      return () => selected
    }
    if (semibold) hebrew = 'Arial'
    arabic = 'Tahoma'
  }
  const link = (target: string) => {
    const cells = documentCells(fonts)
    if (fonts.has(target.toLowerCase()) || cells.declaredCss(face) || cells.declaredCss(target))
      return font
    // Respect an inconclusive family probe. A known missing source can
    // still link to a local face or its verified design advances.
    if (!cells.localFamily(face) && !cells.missingLatin(font.identity)) return font
    const linked = make(target)
    if (
      linked.identity.name !== target ||
      !directScriptFont(linked) ||
      (!linked.bidiUnits && !cells.localFamily(target))
    )
      return font
    const { ink, underline, underlineColor, border, declaredPreset } = font
    return Object.assign(linked, { ink, underline, underlineColor, border, declaredPreset })
  }
  let arabicFont: Font | undefined, hebrewFont: Font | undefined
  return (segment: string) => {
    const n = segment.charCodeAt(0)
    if (n >= 0x0600 && n <= 0x06ff) return (arabicFont ??= link(arabic))
    if (hebrew && n >= 0x0590 && n <= 0x05ff) return (hebrewFont ??= link(hebrew))
    return font
  }
}

export function fontSelector(
  latin: Font,
  asian: Font,
  highAnsi: (ch: string) => Font,
  eastHint: boolean,
  chineseLanguage: boolean,
  chineseCharset: boolean,
) {
  return (segment: string) => {
    const ch = segment[0]
    if (usesAscii(segment)) return latin
    if (
      east.test(ch) ||
      (eastHint &&
        (hinted.test(ch) ||
          (chineseLanguage && chinese.test(ch)) ||
          ((chineseLanguage || chineseCharset) && extended.test(ch))))
    )
      return asian
    const high = highAnsi(ch)
    // A fixed Japanese horizontal bar takes double-byte tracking
    // even without a hint when both slots resolve to the same face.
    return ch === '―' &&
      high.fixedJapanese &&
      !high.identity.embedded &&
      high.face === asian.face &&
      asian.japanese &&
      high.spacing !== asian.spacing
      ? asian
      : high
  }
}

export function japaneseSlot(text: string, hint: boolean) {
  return east.test(text) || (hint && hinted.test(text))
}

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

// Look ahead only through the first grapheme. A lone high surrogate
// would select the East Asian slot for every supplementary emoji.
export function spaceFollower(text: string, index = 0) {
  if (
    text.charCodeAt(index) < 128 ||
    !/^\p{Extended_Pictographic}/u.test(text.slice(index, index + 2))
  )
    return text[index]
  return graphemes.segment(text.slice(index, index + 48)).containing(0)?.segment
}

// Distinct ASCII and high ANSI requests can share a single shaped run.
export function reportSlots(font: Font, text: string, report: (face: Font['identity']) => void) {
  if (!font.declaredPreset && !font.highPreset) return
  if (font.highPreset === undefined) {
    if (font.declaredPreset && text.trim()) report(font.declaredPreset)
    return
  }
  let low = font.declaredPreset,
    high = font.highPreset
  for (const { segment } of graphemes.segment(text)) {
    if (!segment.trim()) continue
    if (usesAscii(segment)) {
      if (low) report(low)
      low = undefined
    } else {
      if (high) report(high)
      high = null
    }
    if (!low && !high) break
  }
}

// Split after tokenization so a change of face does not create a
// word boundary. Shape consecutive graphemes using the same face together.
export function* fontParts(text: string, slot: (segment: string) => Font) {
  let font: Font | undefined
  let start = 0
  for (const { segment, index } of graphemes.segment(text)) {
    const next = slot(segment)
    if (!font) {
      font = next
      continue
    }
    if (next === font) continue
    // Word keeps the same substitute until it runs out of glyphs
    // or the requested face can resume. Real spaces end the token.
    if (next.wordSymbol && font.wordSymbol?.[segment[0]]) continue
    yield { text: text.slice(start, index), font }
    font = next
    start = index
  }
  if (font) yield { text: text.slice(start), font }
}
