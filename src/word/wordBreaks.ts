import type { TextItem } from './characters.js'
import { fitsGroup } from './japanese.js'
import type { Item } from './model.js'
import type { paragraphStyle } from './paragraphStyle.js'
import type { Font } from './styles.js'
import { east, wordUnits } from './typography.js'

function movableText(item: Item, allowShift = false): item is TextItem {
  return (
    item.kind === 'text' &&
    !item.note &&
    !item.fitted &&
    !item.font.vertical &&
    !item.font.border &&
    (allowShift || !item.font.shift)
  )
}

export function plainText(item: Item, allowShift = false): item is TextItem {
  return movableText(item, allowShift) && (!item.shrink || item.text === ' ')
}

export function afterSpaces(items: Item[], index = 0) {
  for (; index < items.length; index++) {
    const item = items[index]
    if (!plainText(item) || item.text !== ' ') break
  }
  return index
}

export function startsWithNote(items: Item[]) {
  return items[0]?.kind === 'text' && items[0].font.noteMark
}

// A space-delimited word can span Hangul cells, Latin fragments,
// slashes and formatting boundaries. Move it before splitting it.
export const westernWord = /^[\x21-\x7e\p{Script=Latin}\p{M}’”…‑‐–—]+$/u
const mixedWord = /^[\x21-\x7e\p{Script=Latin}\p{M}’”…‑‐–—\uac00-\ud7a3]+$/u

export function wholeWordStart(
  items: Item[],
  text: string,
  room: number,
  { wordEnd, wholeWords }: ReturnType<typeof paragraphStyle>['wrapping'],
  { latinOnly }: Font,
  japanese?: (item: TextItem, next: string) => boolean,
) {
  // In the Latin-only slot a fallback ideograph remains part of
  // its space-delimited word, even across a change of typeface.
  const wordPart = latinOnly
    ? /^[\x21-\x7e\p{Script=Latin}\p{M}’”…‑‐–—\u2e80-\u9fff\uac00-\ud7ff\uf900-\ufaff\uff00-\uffef]+$/u
    : wholeWords
      ? mixedWord
      : westernWord
  if (!wordPart.test(text)) return -1
  let fallback = latinOnly && east.test(text)
  let start = items.length
  while (start) {
    const item = items[start - 1]
    if (japanese && item.kind === 'text' && item.font.japanese && east.test(item.text)) break
    if (!plainText(item)) return -1
    // A fallback word can leave even its leading spaces on the
    // previous line. Narrow and nonbreaking spaces stay attached.
    if (latinOnly && fallback && /^[ \u2002\u2003\u200b\u3000]$/u.test(item.text)) return start
    if (item.text === ' ') return start === afterSpaces(items) ? 0 : start
    // A Latin word can start directly after a Chinese character.
    if (
      (!latinOnly || !item.font.latinOnly) &&
      !item.font.koreanLanguage &&
      /^\p{Script=Han}$/u.test(item.text)
    )
      break
    if (
      !wordPart.test(item.text) ||
      (latinOnly && !item.font.latinOnly && !westernWord.test(item.text))
    )
      return -1
    if (wordEnd.test(item.text)) break
    if (latinOnly && !fallback && east.test(item.text)) fallback = true
    // A hanging indent can make the following line narrower.
    room -= item.width
    if (room < -0.01) return -1
    start--
  }
  // The first Western character still observes kinsoku at the Japanese
  // boundary. Even a mark with a compressible bearing can move with it.
  if (japanese) {
    const first = items[start]
    let next = first?.kind === 'text' ? first.text[0] : text[0]
    while (start) {
      const item = items[start - 1]
      if (!movableText(item) || !item.font.japanese || !japanese(item, next)) break
      room -= item.width
      if (room < -0.01) return -1
      next = item.text
      start--
    }
  }
  return start
}

// §17.3.1.45: retain styled fragments of a space-delimited word together.
// Hyphens and slashes still give the following fragment a break opportunity.
export const latinToken = /^[\p{Script=Latin}\p{M}0-9.,…;:!?'‘’“”"()/‑-]+$/u
// Plain Hebrew and Arabic words can use the same interword fit.
export const bidiWord = /^(?=\p{L}[\p{L}\p{M}]*$)[\p{Script=Arabic}\p{Script=Hebrew}\p{M}]+$/u
// Greek words in proportional faces have the same interword
// spacing opportunities as Latin words on justified lines.
export const greekWord = /^\p{Script=Greek}+$/u
export const interwordToken = (text: string) => latinToken.test(text) || greekWord.test(text)
export function wordStart(items: Item[], room: number, next: string, ordinary: boolean) {
  let start = items.length
  const word = bidiWord.test(next) ? bidiWord : latinToken
  let joined = next.includes('‑')
  while (start) {
    const part = items[start - 1]
    if (!plainText(part)) break
    if (/[ /-]$/.test(part.text)) return (ordinary || joined) && start < items.length ? start : -1
    if (!word.test(part.text)) {
      // East Asian letters are individual tokens. Keep the letter
      // immediately before a nonbreaking hyphen in the same group.
      if (next.startsWith('‑') && /^\p{L}$/u.test(part.text) && part.width <= room) start--
      break
    }
    next = part.text
    joined ||= next.includes('‑')
    room -= part.width
    if (room < 0) return -1
    start--
  }
  // A joined word may also begin after a tab or an ideograph.
  return joined && start < items.length ? start : -1
}

// ECMA-376 §17.18.44: "both" adjusts interword space, not letters.
export function fitInterwordSpaces(
  items: Item[],
  next: string,
  excess: number,
  classicAverage?: (font: Font) => number | undefined,
  kern = 0,
  end?: number,
  hanging = 0,
  bidi = false,
) {
  const token = bidi ? (text: string) => bidiWord.test(text) : interwordToken
  if (!token(next)) return
  let letters = bidi || /[\p{Script=Latin}\p{Script=Greek}]/u.test(next)
  let available = 0
  let word = false
  let boundary = 0,
    stretch = 0
  // Only spaces between actual words can shrink. The reference and
  // indent still count towards the occupied width.
  const start = classicAverage ? 0 : afterSpaces(items, startsWithNote(items) ? 1 : 0)
  function allowance(item: TextItem) {
    if (!classicAverage) return item.width / 4
    const { font } = item
    // Word 2003–2010 stops at half the selected face's average advance.
    const average = classicAverage(font)
    // The pair with the incoming word is committed only if it fits.
    const width = item.width + (item === items.at(-1) ? kern : 0)
    return average ? Math.max(0, width - (font.size * average) / 2) : 0
  }
  for (let i = start; i < items.length; i++) {
    const item = items[i]
    // An inline picture keeps its advance. In a justified line the
    // spaces between words can still contract around it.
    if (end !== undefined && item.kind === 'image' && item.picture) {
      word = true
      continue
    }
    if (!plainText(item)) return
    if (classicAverage && (item.font.spacing || item.font.widthScale !== 1)) return
    if (item.text === ' ') {
      if (!word || item.width <= 0 || item.font.spacing) return
      // The shorter line ends before this space. Its previous spaces
      // can expand by half, twice the amount they can contract.
      if (end !== undefined) {
        stretch = 2 * available
        boundary = i
      }
      available += allowance(item)
      word = false
    } else {
      if (!token(item.text)) return
      // A suffix split across runs has the same break after a hyphen
      // or slash as one supplied in a single text run.
      if (end !== undefined && /[-/]$/.test(item.text)) boundary = -1
      letters ||= /[\p{Script=Latin}\p{Script=Greek}]/u.test(item.text)
      word = true
    }
  }
  const need = excess - hanging
  if (!letters || boundary < 0 || wordUnits(need - available) > 0) return
  if (end !== undefined && stretch > 0) {
    // Limit both alternatives to their full budget at the same precision.
    // A hanging Western quote still needs the space that precedes its word.
    const room =
      end -
      items[boundary].x -
      (hanging && /[”’]$/u.test(next) && !classicAverage ? items[boundary].width : 0)
    const shorter = { index: boundary, room: Math.min(room, stretch), stretch }
    if (!fitsGroup(shorter, need, available)) return
  }
  for (let i = start; i < items.length; i++) {
    const item = items[i]
    if (item.kind === 'text' && item.text === ' ') item.shrink = allowance(item) || undefined
  }
  return excess > available + 0.01 ? hanging : 0
}
