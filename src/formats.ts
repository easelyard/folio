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
  14: 'm/d/yy',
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
const months = 'January February March April May June July August September October November December'.split(
  ' ',
)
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
  const date = new Date(epoch + millis)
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
          if (length >= 3) return months[month].slice(0, length === 3 ? 3 : length === 5 ? 1 : undefined)
          return pad(month + 1, length)
        }
        case 'd':
          if (length > 2 && japanese) return '日月火水木金土'[date.getUTCDay()] + (length >= 4 ? '曜日' : '')
          if (length > 2) return days[date.getUTCDay()].slice(0, length === 3 ? 3 : undefined)
          return pad(!date1904 && day === 60 ? 29 : date.getUTCDate(), length)
        case 'h':
          return pad(twelve ? hour % 12 || 12 : hour, length)
        case 's':
          return pad(date.getUTCSeconds(), length)
        case 'a':
          if (!part.includes('/')) return '日月火水木金土'[date.getUTCDay()] + (length >= 4 ? '曜日' : '')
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

export function formatNumber(raw: string, id: number, custom: string | undefined, date1904: boolean) {
  if (!raw.trim()) return ''
  const value = Number(raw)
  if (!Number.isFinite(value)) return raw
  const fallback = (id >= 27 && id <= 36) || (id >= 50 && id <= 58) ? 'yyyy-mm-dd' : ''
  const format = custom ?? builtins[id] ?? fallback
  const general = () => Number(value.toPrecision(15)).toString()
  if (!format || format.length > 512 || /^(general|@)$/i.test(format)) return general()
  const sections = format.split(';')
  const part = (value < 0 ? sections[1] : value === 0 ? sections[2] : undefined) ?? sections[0]
  const pattern = part
    .replace(/\\(.)/g, '"$1"')
    .replace(/[_*]./g, '')
    .replace(/\[\$([^\]-]*)[^\]]*\]/g, '$1')
    .replace(/\[(?![hms]+\])[^\]]+\]/gi, '')
  const mask = pattern.replace(/"[^"]*"/g, (s) => ' '.repeat(s.length))
  const japanese = /\[\$[^\]]*-(?:0*411|ja-JP)\]/i.test(part)
  if (/general/i.test(mask)) return general()
  if (/[ymdhs]|g+e+|aaa/i.test(mask)) return calendar(value, pattern, date1904, japanese)
  const literal = (v: string) => v.replace(/"/g, '').trim()
  const match = /[0#?,]+(?:\.[0#?]+)?(?:E[+-]0+)?/i.exec(mask)
  if (!match) return mask.includes('@') ? raw : literal(pattern)
  const code = match[0]
  const prefix = literal(pattern.slice(0, match.index))
  const suffix = literal(pattern.slice(match.index + code.length))
  const sign = value < 0 && sections.length < 2 ? '-' : ''
  const n = (Math.abs(value) * (mask.includes('%') ? 100 : 1)) / 1000 ** (code.match(/,+$/)?.[0].length ?? 0)
  const [whole, fraction = ''] = code.split(/[Ee]/)[0].split('.')
  const precision = Math.min(20, fraction.length)
  let body: string
  if (/E/i.test(code)) {
    body = n
      .toExponential(precision)
      .replace(/e([+-])(\d+)/, (_, sign, exp) => 'E' + sign + exp.padStart(code.split(/[+-]/)[1].length, '0'))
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
