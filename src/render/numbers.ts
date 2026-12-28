import type { Cell } from '../api.js'

// SpreadsheetML built-in formats. Localized IDs use a stable, unambiguous date order.
const builtins: Record<number, string> = {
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

const dateField = /[ymdhs]|g+e+|aaa/i

function calendar(
  serial: number,
  pattern: string,
  mask: string,
  date1904: boolean,
  japanese: boolean,
) {
  // Excel rounds to the displayed precision in seconds even when
  // the format omits seconds. Carry into the day before reading dates.
  const precision = Math.min(3, mask.match(/\.(0+)/)?.[1].length ?? 0)
  const scale = 10 ** precision
  const half = 0.5 / (86400 * scale)
  const rounded = Math.abs(serial) + half
  // A standalone elapsed unit has no epoch or calendar limit.
  // A clock field or a fractional second restores the date rules.
  const scalar = !precision && !dateField.test(mask.replace(/\[[hms]+\]/gi, ''))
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
  const era = eras.find(([start]) => start <= dateKey)
  const twelve = /AM\/PM|A\/P/i.test(mask)
  let previous = '',
    seenMinute = false,
    residual = seconds
  return pattern.replace(
    /"[^"]*"|\[[hms]+\]|am\/pm|a\/p|a{3,4}|g+|e+|y+|m+|d+|h+|s+|\.0+/gi,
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
        case 'y':
          return pad(date.getUTCFullYear(), 4).slice(length <= 2 ? -2 : 0)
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
          if (length >= 3 && japanese) return month + 1 + '月'
          if (length >= 3)
            return months[month].slice(0, length === 3 ? 3 : length === 5 ? 1 : undefined)
          return pad(month + 1, length)
        }
        case 'd':
          if (length > 2 && japanese) return '日月火水木金土'[weekday] + (length >= 4 ? '曜日' : '')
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

const decimalFormats = new Map<number, Intl.NumberFormat>()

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
type Spacing = { left: string; right: string; fill: string; at?: number }
export const numberSpacing = new WeakMap<Cell, Spacing>()
type Pad = { section: number; pos: number; token: string }
const unsafePad = /[\p{C}\p{M}\p{Emoji_Modifier}\p{Regional_Indicator}]/u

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
  const fallback = (id >= 27 && id <= 36) || (id >= 50 && id <= 58) ? 'yyyy-mm-dd' : ''
  const format = custom ?? builtins[id] ?? fallback
  // Only stored zeros without a dedicated format section can be hidden.
  let explicitZero = false
  const formatted = (cell: Cell) => {
    if (zeros && value === 0 && !explicitZero) zeros.add(cell)
    return cell
  }
  const general = (shorten = false): Cell =>
    formatted({
      text: Number(value.toPrecision(15)).toString(),
      numberKind: 'number',
      ...(shorten ? { general: true as const } : {}),
    })
  if (!format || /^general$/i.test(format)) return general(true)
  if (format.length > 512 || format === '@') return general()
  // Keep the positions of alignment tokens in the unexpanded section.
  let pads: Pad[] | undefined
  const sections = ['']
  for (const token of format.match(/"[^"]*"|[\\_*].|./gu) ?? []) {
    if (token.length > 1 && (token[0] === '*' || token[0] === '_')) {
      const section = sections.length - 1
      pads ??= []
      pads.push({ section, pos: sections[section].length, token })
    }
    if (token === ';') sections.push('')
    else if (token[0] !== '*')
      sections[sections.length - 1] +=
        token[0] === '_' ? '" "' : token[0] === '\\' ? '"' + token.slice(1) + '"' : token
  }
  explicitZero = sections.length >= 3
  const a = condition(sections[0]),
    b = condition(sections[1])
  const first = matches(a, value),
    second = matches(b, value)
  let index = 0
  if (first !== undefined || second !== undefined) {
    if (!(first ?? value >= 0)) index = second === false ? 2 : 1
  } else if (value < 0 && sections.length > 1) index = 1
  else if (value === 0 && sections.length > 2) index = 2
  const part = sections[index]
  if (part === undefined) return general()
  // A section that matches only negatives supplies its own sign.
  // With one condition the second section acts as its complement.
  let sign = ''
  if (value < 0) {
    const test = index === 0 ? a : index === 1 ? b : undefined
    if (test) {
      const { op, bound } = test
      const negativeOnly = op === '<' ? bound <= 0 : (op === '<=' || op === '=') && bound < 0
      if (!negativeOnly) sign = '-'
    } else if (index !== 1 || a?.op === '=' || (a && a.bound > 0)) sign = '-'
  }
  const pattern = untag(part)
  const mask = pattern.replace(/"[^"]*"/g, (s) => ' '.repeat(s.length))
  const japanese = /\[\$[^\]]*-(?:0*411|ja-JP)\]/i.test(part)
  const placeholder = /general/i.exec(mask)
  if (placeholder) {
    // Only bare General can be shortened by the grid. Keep literals
    // outside its placeholder, including spaces inside quotes.
    const prefix = pattern.slice(0, placeholder.index).replaceAll('"', '')
    const suffix = pattern.slice(placeholder.index + placeholder[0].length).replaceAll('"', '')
    if (!prefix && !suffix) return general(true)
    return formatted({
      text: sign + prefix + Math.abs(Number(value.toPrecision(15))) + suffix,
      numberKind: 'number',
    })
  }
  if (dateField.test(mask)) {
    const text = calendar(value, pattern, mask, date1904, japanese)
    if (text === undefined) return formatted({ text: raw, numberKind: 'invalid-date' })
    return formatted({ text: sign + text, numberKind: 'date' })
  }
  const spacing =
    (pads || mask.includes('?')) && !unsafePad.test(format)
      ? { left: '', right: '', fill: '' }
      : undefined
  const text = numericMask(raw, value, pattern, mask, sign, spacing)
  const cell: Cell = { text, numberKind: 'number' }
  if (spacing && text && (pads ? alignment(spacing, part, pads, index, sign, text) : spacing.right))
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
// that fits its slots. Question marks keep the slash and digits aligned.
function fractionText(n: number, top: number, bottom: number, whole?: string) {
  const limit = 10 ** Math.min(bottom, 6) - 1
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
  const numerator = Math.round(n * denominator)
  const units = whole ? Math.floor(numerator / denominator) : 0
  let prefix = ''
  if (whole && (units || denominator === 1 || whole.includes('0'))) {
    prefix = String(units).padStart(whole.replace(/[^0]/g, '').length, '0')
    if (whole.includes(',')) prefix = prefix.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
    if (denominator === 1) return prefix + ' '.repeat(top + bottom + 2)
    prefix += ' '
  }
  const digits = String(numerator - units * denominator).padStart(top, ' ')
  return prefix + digits + '/' + String(denominator).padEnd(bottom, ' ')
}

// Unoccupied slots retain a required zero, disappear (#), or reserve a digit (?).
function unusedDigits(slots: string) {
  return slots.replaceAll('#', '').replaceAll('?', ' ')
}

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
  const match = /[0#?][0#?,]*(?:\.[0#?]+)?(?:E[+-]0+)?,*/i.exec(mask)
  if (!match) {
    if (mask.includes('@')) return raw
    const text = literal(pattern)
    return text ? sign + text : ''
  }
  const code = match[0].replace(/,+$/, '')
  const prefix = literal(pattern.slice(0, match.index))
  const suffix = literal(pattern.slice(match.index + match[0].length))
  const n =
    (Math.abs(value) * (mask.includes('%') ? 100 : 1)) / 1000 ** (match[0].length - code.length)
  const ratio = /^(?:([0#,]+) +)?(\?+)\/(\?+)/.exec(mask.slice(match.index))
  if (ratio) {
    const after = literal(pattern.slice(match.index + ratio[0].length))
    return sign + prefix + fractionText(n, ratio[2].length, ratio[3].length, ratio[1]) + after
  }
  const [whole, fraction = ''] = code.split(/[Ee]/)[0].split('.')
  const precision = Math.min(20, fraction.length)
  let body: string
  if (/E/i.test(code)) {
    body = n
      .toExponential(precision)
      .replace(
        /e([+-])(\d+)/,
        (_, sign, exp) => 'E' + sign + exp.padStart(code.split(/[+-]/)[1].length, '0'),
      )
  } else {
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
    let [a, b = ''] = formatter.format(Number(n.toPrecision(15))).split('.')
    // Fit rounded digits against the decimal point, including when
    // rounding left the entire field empty.
    if (a === '0') a = ''
    const slots = whole.replaceAll(',', '')
    if (a.length < slots.length) a = unusedDigits(slots.slice(0, slots.length - a.length)) + a
    if (whole.replace(/,+$/, '').includes(',')) a = a.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
    if (b.endsWith('0')) {
      b = b.replace(/0+$/, '')
      b += unusedDigits(fraction.slice(b.length, precision))
    }
    body = a + (fraction ? '.' + b : '')
    if (spacing && body.endsWith(' ') && (!suffix || suffix === ' ')) {
      spacing.right = '0'.repeat(body.length - body.trimEnd().length)
    }
    // Suppress an automatic minus only when the scaled decimal
    // rounds to zero. An authored prefix or suffix still applies.
    if (sign && !/[1-9]/.test(body)) sign = ''
  }
  return sign + prefix + body + suffix
}
