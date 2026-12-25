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
  41: '#,##0',
  42: '$#,##0',
  43: '#,##0.00',
  44: '$#,##0.00',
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

function calendar(serial: number, pattern: string, date1904: boolean, japanese: boolean) {
  const millis = Math.round(serial * 86400000)
  const day = Math.floor(millis / 86400000)
  // Excel counts the fictitious 1900-02-29 as day 60.
  const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, day < 60 ? 31 : 30)
  // Excel displays serial zero as January 0, 1900.
  const zero = !date1904 && day === 0
  const date = new Date(epoch + millis + (zero ? 86400000 : 0))
  if (!Number.isFinite(date.getTime())) return String(serial)
  const hour = date.getUTCHours()
  const dateKey = date.getUTCFullYear() * 10000 + (date.getUTCMonth() + 1) * 100 + date.getUTCDate()
  const era = eras.find(([start]) => start <= dateKey)
  const twelve = /AM\/PM|A\/P/i.test(pattern)
  let previous = ''
  return pattern.replace(
    /"[^"]*"|\[[hms]+\]|am\/pm|a\/p|a{3,4}|g+|e+|y+|m+|d+|h+|s+|\.0+/gi,
    (part, offset) => {
      const key = part[0].toLowerCase()
      const length = part.length
      const minute = previous === 'h' || /^\s*:\s*s/i.test(pattern.slice(offset + length))
      if (key !== '"') previous = key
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
          if (minute) return pad(date.getUTCMinutes(), length)
          const month = date.getUTCMonth()
          if (length >= 3 && japanese) return month + 1 + '月'
          if (length >= 3)
            return months[month].slice(0, length === 3 ? 3 : length === 5 ? 1 : undefined)
          return pad(month + 1, length)
        }
        case 'd':
          if (length > 2 && japanese)
            return '日月火水木金土'[date.getUTCDay()] + (length >= 4 ? '曜日' : '')
          if (length > 2) return days[date.getUTCDay()].slice(0, length === 3 ? 3 : undefined)
          return pad(zero ? 0 : !date1904 && day === 60 ? 29 : date.getUTCDate(), length)
        case 'h':
          return pad(twelve ? hour % 12 || 12 : hour, length)
        case 's':
          return pad(date.getUTCSeconds(), length)
        case 'a':
          if (!part.includes('/'))
            return '日月火水木金土'[date.getUTCDay()] + (length >= 4 ? '曜日' : '')
          return (hour < 12 ? 'AM' : 'PM').slice(0, length === 3 ? 1 : 2)
        case '.':
          return '.' + pad(date.getUTCMilliseconds(), 3).slice(0, length - 1)
        case '[': {
          previous = part[1].toLowerCase()
          const unit = previous === 'h' ? 3600000 : previous === 'm' ? 60000 : 1000
          return pad(Math.floor(millis / unit), length - 2)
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
function condition(section: string | undefined, value: number) {
  const match = section
    ?.replace(/"[^"]*"/g, '')
    .match(/\[\s*(<=|>=|<>|=|<|>)\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*\]/i)
  if (!match) return
  const n = Number(match[2])
  switch (match[1]) {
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

export function formatCellNumber(
  raw: string,
  id: number,
  custom: string | undefined,
  date1904: boolean,
): Cell {
  if (!raw.trim()) return { text: '' }
  const value = Number(raw)
  if (!Number.isFinite(value)) return { text: raw }
  const fallback = (id >= 27 && id <= 36) || (id >= 50 && id <= 58) ? 'yyyy-mm-dd' : ''
  const format = custom ?? builtins[id] ?? fallback
  const general = (shorten = false): Cell => ({
    text: Number(value.toPrecision(15)).toString(),
    numberKind: 'number',
    ...(shorten ? { general: true as const } : {}),
  })
  if (!format || /^general$/i.test(format)) return general(true)
  if (format.length > 512 || format === '@') return general()
  // Split only unquoted sections. Preserve text and alignment pads, but
  // omit the repeat-to-fill token: its count depends on the final cell width.
  const sections = ['']
  for (const token of format.match(/"[^"]*"|[\\_*].|./gu) ?? []) {
    if (token === ';') sections.push('')
    else if (token[0] !== '*')
      sections[sections.length - 1] +=
        token[0] === '_' ? '" "' : token[0] === '\\' ? '"' + token.slice(1) + '"' : token
  }
  const first = condition(sections[0], value),
    second = condition(sections[1], value)
  let index = 0
  if (first !== undefined || second !== undefined) {
    if (!(first ?? value >= 0)) index = second === false ? 2 : 1
  } else if (value < 0 && sections.length > 1) index = 1
  else if (value === 0 && sections.length > 2) index = 2
  const part = sections[index]
  if (part === undefined) return general()
  const sign =
    value < 0 && (index !== 1 || (first !== undefined && second !== undefined)) ? '-' : ''
  const pattern = part.replace(/"[^"]*"|\[([^\]]*)\]/g, (token, tag?: string) => {
    if (tag === undefined || /^[hms]+$/i.test(tag)) return token
    const currency = tag.match(/^\$([^\]-]+)/)?.[1]
    return currency ? '"' + currency + '"' : ''
  })
  const mask = pattern.replace(/"[^"]*"/g, (s) => ' '.repeat(s.length))
  const japanese = /\[\$[^\]]*-(?:0*411|ja-JP)\]/i.test(part)
  const placeholder = /general/i.exec(mask)
  if (placeholder) {
    // Only bare General can be shortened by the grid. Keep literals
    // outside its placeholder, including spaces inside quotes.
    const prefix = pattern.slice(0, placeholder.index).replaceAll('"', '')
    const suffix = pattern.slice(placeholder.index + placeholder[0].length).replaceAll('"', '')
    if (!prefix && !suffix) return general(true)
    return {
      text: sign + prefix + Math.abs(Number(value.toPrecision(15))) + suffix,
      numberKind: 'number',
    }
  }
  if (/[ymdhs]|g+e+|aaa/i.test(mask)) {
    // Durations have no calendar epoch. Format the magnitude before applying the sign.
    if (/\[[hms]+\]/i.test(mask)) {
      return {
        text: sign + calendar(Math.abs(value), pattern, date1904, japanese),
        numberKind: 'date',
      }
    }
    // The 1904 epoch permits negative offsets back to 1900-01-01.
    // Both systems end after 9999-12-31, including its fractional hours.
    if (value < (date1904 ? -1460 : 0) || value >= (date1904 ? 2957004 : 2958466))
      return { text: raw, numberKind: 'invalid-date' }
    return { text: calendar(value, pattern, date1904, japanese), numberKind: 'date' }
  }
  return { text: numericMask(raw, value, pattern, mask, sign), numberKind: 'number' }
}

function numericMask(raw: string, value: number, pattern: string, mask: string, sign: string) {
  const literal = (v: string) => v.trim().replace(/"/g, '')
  const match = /[0#?][0#?,]*(?:\.[0#?]+)?(?:E[+-]0+)?,*/i.exec(mask)
  if (!match) return mask.includes('@') ? raw : literal(pattern)
  const code = match[0].replace(/,+$/, '')
  const prefix = literal(pattern.slice(0, match.index))
  const suffix = literal(pattern.slice(match.index + match[0].length))
  const n =
    (Math.abs(value) * (mask.includes('%') ? 100 : 1)) / 1000 ** (match[0].length - code.length)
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
  } else if (/\?+\/\?+/.test(mask)) {
    let best = 1
    for (let i = 2; i <= (mask.includes('??') ? 99 : 9); i++) {
      if (Math.abs(n - Math.round(n * i) / i) < Math.abs(n - Math.round(n * best) / best)) best = i
    }
    const num = Math.round(n * best)
    return (
      sign +
      (num % best
        ? (num >= best ? Math.floor(num / best) + ' ' : '') + (num % best) + '/' + best
        : String(num / best))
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
    a = a.padStart(whole.replace(/[^0]/g, '').length, '0')
    if (whole.replace(/,+$/, '').includes(',')) a = a.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
    const min = fraction.lastIndexOf('0') + 1
    while (b.length > min && b.endsWith('0')) b = b.slice(0, -1)
    body = a + (b ? '.' + b : '')
  }
  return sign + prefix + body + suffix
}
