// ECMA-376 §17.18.59. Word cycles through the 46 modern katakana
// without doubling the letter after the first cycle (MS-OI29500 §2.1.548c).
const aiueo =
  'アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲン'

export function sequence(n: number, type: string) {
  if (Number.isSafeInteger(n) && n >= 0) {
    if (type === 'aiueoFullWidth' && n > 0) return aiueo[(n - 1) % aiueo.length]
    if (type === 'decimalEnclosedCircle' && n >= 1 && n <= 20)
      return String.fromCharCode(0x2460 + n - 1)
    if (type === 'decimalFullWidth')
      return String(n).replace(/\d/g, (digit) => String.fromCharCode(0xff10 + Number(digit)))
  }
  // ECMA-376 §§17.16.4.3.1 and 17.18.59. Each cycle repeats
  // the same letter one more time (Z, AA, BB, ... ZZ, AAA).
  if (type === 'upperLetter' || type === 'lowerLetter') {
    // Bound the label before expanding an arbitrary starting number.
    if (!Number.isSafeInteger(n) || n < 1 || n > 26 * 256) return String(n)
    const base = type === 'upperLetter' ? 65 : 97
    return String.fromCharCode(base + ((n - 1) % 26)).repeat(Math.ceil(n / 26))
  }
  if (type.endsWith('Roman') && n > 0 && n < 4000) {
    let roman = ''
    for (const [amount, glyph] of [
      [1000, 'M'],
      [900, 'CM'],
      [500, 'D'],
      [400, 'CD'],
      [100, 'C'],
      [90, 'XC'],
      [50, 'L'],
      [40, 'XL'],
      [10, 'X'],
      [9, 'IX'],
      [5, 'V'],
      [4, 'IV'],
      [1, 'I'],
    ] as const) {
      while (n >= amount) {
        roman += glyph
        n -= amount
      }
    }
    return type === 'upperRoman' ? roman : roman.toLowerCase()
  }
  if (/chinese|ideograph/i.test(type) && n > 0 && n < 100) {
    const digits = '零一二三四五六七八九'
    return (
      (n >= 20 ? digits[Math.floor(n / 10)] : '') +
      (n >= 10 ? '十' : '') +
      (n % 10 ? digits[n % 10] : '')
    )
  }
  return type === 'decimalZero' ? String(n).padStart(2, '0') : String(n)
}
