import type { Cell } from '../api.js'
import { calendarLocale, calendarName } from './calendarNames.js'

// SpreadsheetML built-in formats.
export const builtins: Record<number, string> = {
  1: '0',
  2: '0.00',
  3: '#,##0',
  4: '#,##0.00',
  5: '$#,##0;($#,##0)',
  6: '$#,##0;($#,##0)',
  7: '$#,##0.00;($#,##0.00)',
  8: '$#,##0.00;($#,##0.00)',
  9: '0%',
  10: '0.00%',
  11: '0.00E+00',
  12: '# ?/?',
  13: '# ??/??',
  14: 'm/d/yyyy',
  15: 'd-mmm-yy',
  16: 'd-mmm',
  17: 'mmm-yy',
  18: 'h:mm AM/PM',
  19: 'h:mm:ss AM/PM',
  20: 'h:mm',
  21: 'h:mm:ss',
  22: 'm/d/yy h:mm',
  30: 'm/d/yy',
  31: 'yyyy年m月d日',
  32: 'h时mm分',
  33: 'h时mm分ss秒',
  34: 'yyyy年m月',
  35: 'm月d日',
  36: 'yyyy年m月',
  37: '#,##0;(#,##0)',
  38: '#,##0;(#,##0)',
  39: '#,##0.00;(#,##0.00)',
  40: '#,##0.00;(#,##0.00)',
  41: '_(* #,##0_);_(* (#,##0);_(* "-"_);_(@_)',
  42: '_($* #,##0_);_($* (#,##0);_($* "-"_);_(@_)',
  43: '_(* #,##0.00_);_(* (#,##0.00);_(* "-"??_);_(@_)',
  44: '_($* #,##0.00_);_($* (#,##0.00);_($* "-"??_);_(@_)',
  45: 'mm:ss',
  46: '[h]:mm:ss',
  47: 'mm:ss.0',
  48: '##0.0E+0',
}

const pad = (n: number, length: number) => String(n).padStart(length, '0')
const months =
  'January February March April May June July August September October November December'.split(' ')
const days = 'Sunday Monday Tuesday Wednesday Thursday Friday Saturday'.split(' ')

// Calendar era and weekday tokens used by Japanese Excel formats.
const eras = [
  [20190501, '令和', 'R'],
  [19890108, '平成', 'H'],
  [19261225, '昭和', 'S'],
  [19120730, '大正', 'T'],
  [18680908, '明治', 'M'],
] as const

// Standalone era and Buddhist year fields also select calendar formatting.
// Leave unquoted units next to numeric placeholders on the numeric path.
const calendarField = (mask: string) =>
  /[ymdhs]|aaa/i.test(mask) || (/[ge]|b(?![12])/i.test(mask) && !/[0#?@]/.test(mask))

function calendar(
  serial: number,
  pattern: string,
  mask: string,
  date1904: boolean,
  locale: string | undefined,
) {
  // Excel rounds to the displayed precision in seconds even when
  // the format omits seconds. Carry into the day before reading dates.
  const precision = Math.min(3, mask.match(/\.(0+)/)?.[1].length ?? 0)
  const scale = 10 ** precision
  const half = 0.5 / (86400 * scale)
  const rounded = Math.abs(serial) + half
  // A standalone elapsed unit has no epoch or calendar limit.
  // A clock field or a fractional second restores the date rules.
  const scalar = !precision && !calendarField(mask.replace(/\[[hms]+\]/gi, ''))
  if (!scalar && (rounded >= (date1904 ? 2957004 : 2958466) || (serial < 0 && !date1904))) return
  const day = scalar ? 0 : Math.floor(rounded)
  const hours = (rounded % 1) * 24
  const minutes = (hours % 1) * 60
  const seconds = (minutes % 1) * 60
  // In the 1900 system serial 1 is a Sunday and serial 60 a Wednesday.
  const weekday = (day + (date1904 ? 5 : 6)) % 7
  // Excel counts the fictitious 1900-02-29 as day 60.
  const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, day < 60 ? 31 : 30)
  // Excel displays serial zero as January 0, 1900.
  const zero = !date1904 && day === 0
  const date = new Date(epoch + (zero ? 1 : day) * 86400000)
  const hour = Math.floor(hours)
  const dateKey = date.getUTCFullYear() * 10000 + (date.getUTCMonth() + 1) * 100 + date.getUTCDate()
  // Gregorian g is empty and e displays the calendar year.
  const era = /^ja(-|$)/i.test(locale ?? '') ? eras.find(([start]) => start <= dateKey) : undefined
  const twelve = /AM\/PM|A\/P/i.test(mask)
  let previous = '',
    seenMinute = false,
    residual = seconds
  // Leave B1/B2 calendar selectors untouched.
  return pattern.replace(
    /"[^"]*"|\[[hms]+\]|am\/pm|a\/p|a{3,4}|g+|e+|b+(?![12])|y+|m+|d+|h+|s+|\.0+/gi,
    (part, offset) => {
      const key = part[0].toLowerCase()
      const length = part.length
      const prior = previous
      if (key !== '"' && key !== '.') previous = key
      switch (key) {
        case '"':
          return part.slice(1, -1)
        case 'g':
          if (!era) return ''
          return length === 1 ? era[2] : length === 2 ? era[1][0] : era[1]
        case 'e':
          return pad(
            era ? date.getUTCFullYear() - Math.floor(era[0] / 10000) + 1 : date.getUTCFullYear(),
            length,
          )
        case 'b':
        case 'y':
          return pad(date.getUTCFullYear() + (key === 'b' ? 543 : 0), 4).slice(length <= 2 ? -2 : 0)
        case 'm': {
          // A short m beside seconds is a minute unless the clock
          // already used one, as in h:mm:ss m/d/yy.
          if (
            length <= 2 &&
            (prior === 'h' ||
              (prior === 's' && !seenMinute) ||
              /^[^[ymdhs]*s/i.test(mask.slice(offset + length)))
          ) {
            seenMinute = true
            return pad(Math.floor(minutes), length)
          }
          const month = date.getUTCMonth()
          if (length >= 3 && locale) return calendarName(locale, true, month, length)
          if (length >= 3)
            return months[month].slice(0, length === 3 ? 3 : length === 5 ? 1 : undefined)
          return pad(month + 1, length)
        }
        case 'd':
          if (length > 2 && locale) return calendarName(locale, false, weekday, length)
          if (length > 2) return days[weekday].slice(0, length === 3 ? 3 : undefined)
          return pad(zero ? 0 : !date1904 && day === 60 ? 29 : date.getUTCDate(), length)
        case 'h':
          return pad(twelve ? hour % 12 || 12 : hour, length)
        case 's':
          return pad(Math.floor(seconds), length)
        case 'a':
          if (!part.includes('/')) return '日月火水木金土'[weekday] + (length >= 4 ? '曜日' : '')
          return length === 3 ? part[hour < 12 ? 0 : 2] : hour < 12 ? 'AM' : 'PM'
        case '.':
          residual = Number(((seconds % 1) * scale).toPrecision(15))
          return '.' + pad(Math.floor(residual) % scale, precision)
        case '[': {
          previous = part[1].toLowerCase()
          // After a date or time field, the next elapsed unit receives
          // the residual seconds. Preserve the multiplication order at ties.
          let elapsed = prior ? residual + half : rounded
          if (previous === 's') elapsed *= 60
          if (previous !== 'h') elapsed *= 60
          const amount = elapsed * 24
          return Number.isFinite(amount)
            ? pad(Math.floor(amount), length - 2)
            : String(Math.abs(serial))
        }
        default:
          return part
      }
    },
  )
}

export function formatNumber(
  raw: string,
  id: number,
  custom: string | undefined,
  date1904: boolean,
) {
  return formatCellNumber(raw, id, custom, date1904).text
}

// Conditions belong to the first two numeric sections. Compare the
// unscaled input, before percent, rounding or thousands scaling.
function condition(section: string | undefined) {
  const match = section
    ?.replace(/"[^"]*"/g, '')
    .match(/\[\s*(<=|>=|<>|=|<|>)\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*\]/i)
  if (!match) return
  return { op: match[1], bound: Number(match[2]) }
}

function matches(test: ReturnType<typeof condition>, value: number) {
  if (!test) return
  const { op, bound: n } = test
  switch (op) {
    case '<':
      return value < n
    case '<=':
      return value <= n
    case '>':
      return value > n
    case '>=':
      return value >= n
    case '=':
      return value === n
    case '<>':
      return value !== n
  }
}

// Width-independent display instructions. A chart or a clipboard consumer
// only needs the original text, even when the grid repeats a character.
export type Spacing = { left: string; right: string; fill: string; at?: number }
export const numberSpacing = new WeakMap<Cell, Spacing | 'overflow'>()
type Pad = { section: number; pos: number; token: string }
export const unsafePad = /[\p{C}\p{M}\p{Emoji_Modifier}\p{Regional_Indicator}]/u

function untag(part: string) {
  return part.replace(/"[^"]*"|\[([^\]]*)\]/g, (token, tag?: string) => {
    if (tag === undefined || /^[hms]+$/i.test(tag)) return token
    const currency = tag.match(/^\$([^\]-]+)/)?.[1]
    return currency ? '"' + currency + '"' : ''
  })
}

export function formatCellNumber(
  raw: string,
  id: number,
  custom: string | undefined,
  date1904: boolean,
  zeros?: Set<Cell>,
): Cell {
  if (!raw.trim()) return { text: '' }
  const value = Number(raw)
  if (!Number.isFinite(value)) return { text: raw }
  // Date IDs without a specific mask share the default short date.
  const fallback = (id >= 27 && id <= 29) || (id >= 50 && id <= 58) ? builtins[14] : ''
  const format = custom ?? builtins[id] ?? fallback
  // Only stored zeros without a dedicated format section can be hidden.
  let explicitZero = false
  const formatted = (cell: Cell) => {
    if (zeros && value === 0 && !explicitZero) zeros.add(cell)
    return cell
  }
  const general = (shorten = false, display = value): Cell =>
    formatted({
      text: Number(display.toPrecision(15)).toString(),
      numberKind: 'number',
      ...(shorten ? { general: true as const } : {}),
    })
  if (!format || /^general$/i.test(format)) return general(true)
  if (format.length > 512 || format === '@') return general()
  // Keep the positions of alignment tokens in the unexpanded section.
  let pads: Pad[] | undefined
  let textSection = 0
  const sections = ['']
  for (const token of format.match(/"[^"]*"|[\\_*].|\[[^\]]*\]|./gu) ?? []) {
    if (token.length > 1 && (token[0] === '*' || token[0] === '_')) {
      const section = sections.length - 1
      pads ??= []
      pads.push({ section, pos: sections[section].length, token })
    }
    if (token === '@') textSection = sections.length
    if (token === ';') sections.push('')
    else if (token[0] !== '*')
      sections[sections.length - 1] +=
        token[0] === '_' ? '" "' : token[0] === '\\' ? '"' + token.slice(1) + '"' : token
  }
  // A trailing text section can follow fewer than three numeric sections.
  if (sections.length > 1 && textSection === sections.length) sections.pop()
  explicitZero = sections.length >= 3
  const a = condition(sections[0]),
    b = condition(sections[1])
  const first = matches(a, value),
    second = matches(b, value)
  let index = 0
  if (first !== undefined || second !== undefined) {
    // The default tests are positive and negative. A two-section
    // format with just the first test uses its complement instead.
    const useSecond = second ?? (!explicitZero || value < 0)
    if (!(first ?? value > 0)) index = useSecond ? 1 : 2
  } else if (value < 0 && sections.length > 1) index = 1
  else if (value === 0 && sections.length > 2) index = 2
  const part = sections[index]
  if (part === undefined) {
    // A lone condition falls back to General. Two failed tests with no
    // third section show overflow even when the sheet suppresses zeros.
    if (index === 1) return general()
    const cell: Cell = { text: raw, numberKind: 'number' }
    numberSpacing.set(cell, 'overflow')
    return cell
  }
  // A section that matches only negatives supplies its own sign.
  let sign = ''
  if (value < 0) {
    const test = index === 0 ? a : index === 1 ? b : undefined
    if (test) {
      const { op, bound } = test
      const negativeOnly = op === '<' ? bound <= 0 : (op === '<=' || op === '=') && bound < 0
      if (!negativeOnly) sign = '-'
    } else if (index !== 1 || (!explicitZero && (a?.op === '=' || (a && a.bound > 0)))) sign = '-'
  }
  // A section with only formatting tags implies General. A bare empty
  // section retains its own sign and contains no numeric field.
  const pattern = untag(part) || (part ? 'General' : '')
  const mask = pattern.replace(/"[^"]*"/g, (s) => ' '.repeat(s.length))
  const placeholder = /general/i.exec(mask)
  if (placeholder) {
    // Only bare General can be shortened by the grid. Keep literals
    // outside its placeholder, including spaces inside quotes.
    const prefix = pattern.slice(0, placeholder.index).replaceAll('"', '')
    const suffix = pattern.slice(placeholder.index + placeholder[0].length).replaceAll('"', '')
    if (!prefix && !suffix) return general(true, sign ? value : Math.abs(value))
    return formatted({
      text: sign + prefix + Math.abs(Number(value.toPrecision(15))) + suffix,
      numberKind: 'number',
    })
  }
  if (calendarField(mask)) {
    const text = calendar(value, pattern, mask, date1904, calendarLocale(part))
    if (text === undefined) return formatted({ text: raw, numberKind: 'invalid-date' })
    return formatted({ text: sign + text, numberKind: 'date' })
  }
  const spacing =
    (pads || mask.includes('?')) && !unsafePad.test(format)
      ? { left: '', right: '', fill: '' }
      : undefined
  const text = numericMask(raw, value, pattern, mask, sign, spacing)
  if (text === roundedZero) {
    // Losing an automatic minus can select a different condition. Try
    // the original magnitude once. A positive input never adds a sign.
    const retry = formatCellNumber(String(-value), id, custom, date1904)
    if (numberSpacing.get(retry) === 'overflow' || retry.numberKind === 'invalid-date')
      retry.text = raw
    return retry
  }
  const cell: Cell = { text: text ?? raw, numberKind: 'number' }
  if (text === undefined) numberSpacing.set(cell, 'overflow')
  else if (
    spacing &&
    text &&
    (pads ? alignment(spacing, part, pads, index, sign, text) : spacing.right)
  )
    numberSpacing.set(cell, spacing)
  return formatted(cell)
}

// The numeric field can change length through grouping, scale and rounding.
// Expand a single fill in the literal prefix or at the end. Match against
// the formatted prefix so a malformed mask cannot split a character.
function alignment(
  spacing: Spacing,
  part: string,
  pads: Pad[],
  index: number,
  sign: string,
  text: string,
) {
  let count = 0
  for (const { section, pos, token } of pads) {
    if (section !== index) continue
    if (++count > 3) return
    const ch = token.slice(1)
    if (token[0] === '_') {
      if (!untag(part.slice(0, pos)) && text.startsWith(' ')) spacing.left = ch
      else if (part.slice(pos) === '" "' && text.endsWith(' ')) spacing.right += ch
      else return
    } else {
      if (spacing.fill) return
      spacing.fill = ch
      if (pos === part.length) continue
      const before = untag(part.slice(0, pos))
      if (/[0?#]/.test(before.replace(/"[^"]*"/g, ''))) return
      const prefix = (text.startsWith(sign) ? sign : '') + before.replaceAll('"', '')
      if (!text.startsWith(prefix)) return
      spacing.at = prefix.length
    }
  }
  return count > 0
}

// A variable denominator uses the last continued-fraction convergent
// that fits its slots.
function variableDenominator(n: number, slots: number) {
  const limit = 10 ** Math.min(slots, 7) - 1
  let previous = 0,
    denominator = 1
  for (let f = n % 1; f > 0; ) {
    const inverse = 1 / f
    const term = Math.floor(inverse)
    const next = term * denominator + previous
    if (next > limit) break
    previous = denominator
    denominator = next
    f = inverse - term
  }
  return denominator
}

function fractionText(n: number, top: string, bottom: string, whole?: string) {
  // A numeric denominator is fixed. Round to its units before separating
  // the integer part and leave the resulting fraction unreduced.
  // The denominator behaves as a 16-bit field. Above 32768 its complement
  // gives the number of variable denominator slots.
  const literal = Number(bottom) || 0
  if (!Number.isSafeInteger(literal)) return
  const field = literal % 65536
  const fixed = field <= 32768 ? field : 0
  const denominator = fixed || variableDenominator(n, literal ? 65536 - field : bottom.length)
  const total = Math.round(n * denominator)
  if (!Number.isFinite(total)) return
  // Fixed fractions overflow above 32767. Check the numerator
  // before carrying a rounded mixed fraction into its whole part.
  if (fixed && total - (whole ? Math.floor(n) * denominator : 0) > 32767) return
  const units = whole ? Math.floor(total / denominator) : 0
  const numerator = total - units * denominator
  const hide = whole && !numerator && !top.includes('0')
  let prefix = ''
  if (whole) {
    const digits = units || hide ? String(units) : ''
    prefix = fillDigits(whole.replaceAll(',', ''), digits)
    if (whole.includes(',')) prefix = prefix.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
    if (hide) {
      const width = top.includes('?') || bottom.includes('?') ? top.length + bottom.length + 2 : 0
      return { text: prefix + ' '.repeat(width), suppressSign: false }
    }
    if (prefix || top.includes('?')) prefix += ' '
  }
  // Missing numerator digits align right, optional denominator digits left.
  let divisor = String(denominator)
  // A fixed mask prints its original digits up to the computed width.
  if (literal) divisor = bottom.slice(0, divisor.length).padEnd(bottom.length, ' ')
  else if (divisor.length < bottom.length) {
    const spare = unusedDigits(bottom.slice(0, bottom.length - divisor.length))
    divisor = spare.replaceAll(' ', '') + divisor + spare.replaceAll('0', '')
  }
  const text = prefix + fillDigits(top, String(numerator)) + '/' + divisor
  // Only a standalone fraction suppresses its automatic minus at zero.
  return { text, suppressSign: !whole && !numerator }
}

// Unoccupied slots retain a required zero, disappear (#), or reserve a digit (?).
function unusedDigits(slots: string) {
  return slots.replaceAll('#', '').replaceAll('?', ' ')
}

function fillDigits(slots: string, digits: string) {
  return digits.length < slots.length
    ? unusedDigits(slots.slice(0, slots.length - digits.length)) + digits
    : digits
}

// Integer placeholders on both sides of a literal share one number.
// Fill from the right and keep excess digits before the first slot.
function integerField(digits: string, whole: string, pattern: string, offset: number) {
  if (!/[^0#?,]/.test(whole)) {
    const text = fillDigits(whole.replaceAll(',', ''), digits)
    return whole.replace(/,+$/, '').includes(',')
      ? text.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
      : text
  }
  let end = digits.length,
    text = ''
  for (let i = whole.length - 1; i >= 0; i--) {
    const ch = whole[i]
    if (/[0#?]/.test(ch)) text = (end ? digits[--end] : unusedDigits(ch)) + text
    else if (ch !== ',') text = pattern[offset + i] + text
  }
  return digits.slice(0, end) + text.replaceAll('"', '')
}

const decimalFormats = new Map<number, Intl.NumberFormat>()

function decimalDigits(n: number, precision: number) {
  // Decimal rounding avoids binary ties such as 1.005 rounding down to 1.00.
  let formatter = decimalFormats.get(precision)
  if (!formatter) {
    formatter = new Intl.NumberFormat('en-US', {
      useGrouping: false,
      minimumFractionDigits: precision,
      maximumFractionDigits: precision,
    })
    decimalFormats.set(precision, formatter)
  }
  return formatter.format(Number(n.toPrecision(15))).split('.')
}

const roundedZero = Symbol('rounded negative zero')

function numericMask(
  raw: string,
  value: number,
  pattern: string,
  mask: string,
  sign: string,
  spacing?: Spacing,
) {
  // Spaces outside quotes are also literals, including those between
  // a numeric field and its unit. Alignment tokens are handled separately.
  const literal = (v: string) => v.replaceAll('"', '')
  const match =
    /(?:[0#?][0#?,]*(?:[ ()+-]+[0#?][0#?,]*)*(?:\.[0#?]*)?|\.[0#?]+)(?:,*E[+-][0#?]+)?,*/i.exec(
      mask,
    )
  if (!match) {
    if (mask.includes('@')) return raw
    return sign + literal(pattern)
  }
  const code = match[0].replace(/,+$/, '')
  const prefix = literal(pattern.slice(0, match.index))
  const suffix = literal(pattern.slice(match.index + match[0].length))
  const [field, exponent] = code.split(/[Ee]/)
  const mantissa = exponent ? field.replace(/,+$/, '') : field
  const [whole, fraction = ''] = mantissa.split('.')
  // A scientific exponent supplies the entire scale. Decimal formats
  // allow thousands scaling immediately before or after the decimal part.
  let n = Math.abs(value)
  if (!exponent) {
    const percents = mask.match(/%/g)?.length ?? 0
    const commas = match[0].length - code.length + (whole.match(/,+$/)?.[0].length ?? 0)
    n = (n * 100 ** percents) / 1000 ** commas
  }
  if (!Number.isFinite(n)) return raw
  const ratio = /^(?:([0#?,]+) +)?([0#?]+)\/(\d*[1-9]\d*|[0#?]+)/.exec(mask.slice(match.index))
  if (ratio) {
    const after = literal(pattern.slice(match.index + ratio[0].length))
    const fraction = fractionText(n, ratio[2], ratio[3], ratio[1])
    if (!fraction) return
    return (fraction.suppressSign ? '' : sign) + prefix + fraction.text + after
  }
  const slots = exponent ? whole.replace(/[^0#?]/g, '').length : 0
  const precision = Math.min(20, fraction.length)
  let power = 0,
    amount = n
  if (exponent && n) {
    // Engineering formats group exponents by the number of integer slots.
    // Shift the decimal exponent directly, including for subnormal numbers.
    const [coefficient, order] = n.toExponential().split('e')
    // With no integer slot, the leading significant digit follows the point.
    power = slots ? Math.floor(Number(order) / slots) * slots : Number(order) + 1
    amount = Number(coefficient + 'e' + (Number(order) - power))
    if (!Number.isFinite(amount)) return raw
  }
  let [a, b = ''] = decimalDigits(amount, precision)
  // Rounding can carry into a new exponent group.
  if (exponent && a !== '0' && a.length > slots) {
    power += slots || 1
    a = slots ? '1' : ''
    if (!slots) b = '1'.padEnd(precision, '0')
  }
  // Fit rounded digits against the decimal point, including when
  // rounding left the entire field empty.
  if (a === '0') a = exponent ? '0'.repeat(slots) : ''
  // Ignore digits in literals when suppressing a rounded negative zero.
  if (!exponent && sign && !a && !/[1-9]/.test(b)) return roundedZero
  a = integerField(a, whole, pattern, match.index)
  if (b.endsWith('0')) {
    b = b.replace(/0+$/, '')
    b += unusedDigits(fraction.slice(b.length, precision))
  }
  let body = a + (mantissa.includes('.') ? '.' + b : '')
  if (exponent) {
    const direction = power < 0 ? '-' : exponent[0] === '+' ? '+' : ''
    body += 'E' + direction + fillDigits(exponent.slice(1), String(Math.abs(power)))
  } else if (spacing && body.endsWith(' ') && (!suffix || suffix === ' ')) {
    spacing.right = '0'.repeat(body.length - body.trimEnd().length)
  }
  return sign + prefix + body + suffix
}
