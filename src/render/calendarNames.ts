// Excel stores locale tags as hexadecimal Windows language identifiers
// or language names. The locale only affects labels, never serial arithmetic.
const languages: Record<number, string> = {
  0x0404: 'zh-TW',
  0x0407: 'de-DE',
  0x040a: 'es-ES',
  0x040c: 'fr-FR',
  0x0410: 'it-IT',
  0x0411: 'ja-JP',
  0x0412: 'ko-KR',
  0x0413: 'nl-NL',
  0x0415: 'pl-PL',
  0x0416: 'pt-BR',
  0x0419: 'ru-RU',
  0x041d: 'sv-SE',
  0x041f: 'tr-TR',
  0x0804: 'zh-CN',
  0x0c04: 'zh-HK',
  0x0c0a: 'es-ES',
  0x0c0c: 'fr-CA',
}

export function calendarLocale(section: string) {
  if (!section.includes('[$')) return
  const code = section.replace(/"[^"]*"/g, '').match(/\[\$[^\]-]*-([a-z0-9-]+)\]/i)?.[1]
  if (!code) return
  if (/^[0-9a-f]{3,8}$/i.test(code)) return languages[parseInt(code, 16) & 0xffff]
  if (/^[a-z]{2,3}(?:-[a-z]{4})?(?:-(?:[a-z]{2}|\d{3}))?$/i.test(code) && !/^en(?:-|$)/i.test(code))
    return code.toLowerCase()
}

// January 2, 2000 was a Sunday. Use independent Gregorian reference
// dates for the month and weekday, including for Excel's 1900-02-29.
const cache = new Map<string, string[]>()
function labels(locale: string, month: boolean, short: boolean) {
  const key = locale + (month ? 'm' : 'd') + (short ? '3' : '4')
  const saved = cache.get(key)
  if (saved) return saved
  const width = short ? 'short' : 'long'
  const fmt = new Intl.DateTimeFormat([locale, 'en-US'], {
    calendar: 'gregory',
    timeZone: 'UTC',
    ...(month ? { month: width } : { weekday: width }),
  })
  const names = Array.from({ length: month ? 12 : 7 }, (_, i) =>
    fmt.format(month ? Date.UTC(2000, i) : Date.UTC(2000, 0, i + 2)),
  )
  if (cache.size >= 64) cache.clear()
  cache.set(key, names)
  return names
}

export function calendarName(locale: string, month: boolean, index: number, length: number) {
  const language = locale.split('-', 1)[0]
  const short = length === 3
  if (month && short && (language === 'ja' || language === 'ko')) return String(index + 1)
  // Traditional Chinese uses written months even in the abbreviated form.
  const written = month && language === 'zh' && (!short || /-(tw|hk|hant)\b/i.test(locale))
  const name = labels(written ? 'zh-CN' : locale, month, short && !written)[index]
  // Excel uses the first character of the full month, including its case.
  const initial = String.fromCodePoint(name.codePointAt(0)!)
  if (length === 5 && month) return language === 'ru' ? initial.toUpperCase() : initial
  // Windows abbreviations differ from standalone CLDR names.
  if (language === 'ru') {
    if (month) return short ? name.slice(0, 3) : initial.toUpperCase() + name.slice(1)
    if (short) return initial.toUpperCase() + name.slice(1)
  }
  if (short) {
    if (language === 'es') return name.slice(0, month ? 3 : 2) + '.'
    if (language === 'sv') return name.slice(0, 3)
    if (language === 'pt' || language === 'nl') return name.replace(/\.$/, '')
    if (language === 'fr' && month && index === 6) return 'juil.'
    if (language === 'de' && month && index === 2) return 'Mrz'
  }
  return name
}
