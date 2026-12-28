import { arialAscii } from './latinWidthData.js'

// Arabic joining types for the core alphabet. A right-joining letter
// such as alef can connect only to its logical predecessor.
const dual = /[\u0626\u0628\u062a-\u062e\u0633-\u063a\u0640-\u0647\u0649\u064a]\p{M}*$/u
const following = /^[\u0622-\u063a\u0640-\u064a]/u
export function arabicJoin(left: string, right: string) {
  return following.test(right) && dual.test(left)
}

// Arial design advances in 2048/em. The Hebrew letters are in Unicode
// order, followed by maqaf, paseq, sof pasuq, geresh and gershayim.
// prettier-ignore
const hebrew = [
  [1153, 1110, 817, 1041, 1233, 505, 783, 1226, 1208, 505, 1043, 944, 948, 1226,
   1231, 505, 722, 1176, 1084, 1160, 1119, 945, 980, 1126, 1043, 1422, 1316,
   784, 563, 569, 483, 854],
  [1193, 1179, 935, 1126, 1258, 559, 846, 1261, 1283, 559, 1068, 1005, 1016, 1251,
   1290, 559, 790, 1256, 1113, 1216, 1202, 1023, 1048, 1173, 1068, 1464, 1379,
   915, 613, 682, 566, 1033],
]

// Isolated, initial, final and medial forms in regular and bold.
// The substitute shapes its own ink. Only the advances are shared.
// prettier-ignore
const forms: [string, ...number[]][] = [
  ['ء',  845,  845,  845,  845,  960,  960,  960,  960],
  ['آ',  424,  424,  470,  470,  488,  488,  519,  519],
  ['أإا',  424,  424,  470,  470,  444,  444,  480,  480],
  ['ؤو',  885,  885,  885,  885,  924,  924,  924,  924],
  ['ئي', 1307,  500, 1205,  500, 1320,  556, 1182,  556],
  ['بتث', 1461,  500, 1461,  500, 1330,  556, 1330,  556],
  ['ة',  578,  578,  768,  768,  702,  702,  850,  850],
  ['جحخ', 1153, 1085, 1077, 1085, 1182, 1072, 1144, 1072],
  ['دذ',  691,  691,  691,  691,  702,  702,  702,  702],
  ['رز', 1001, 1001, 1001, 1001,  886,  886,  886,  886],
  ['سش', 1682, 1087, 1682, 1087, 1842, 1246, 1842, 1246],
  ['صض', 2249, 1733, 2249, 1733, 2176, 1580, 2176, 1580],
  ['طظ', 1191, 1191, 1191, 1191, 1072, 1072, 1072, 1072],
  ['عغ', 1114, 1077,  922,  807, 1108, 1108,  960,  738],
  ['ـ',  424,  424,  424,  424,  406,  406,  406,  406],
  ['ف', 1615,  548, 1615,  538, 1552,  624, 1552,  664],
  ['ق', 1191,  548, 1191,  538, 1254,  624, 1254,  664],
  ['ك', 1231,  807, 1231,  807, 1108,  738, 1108,  738],
  ['ل', 1037,  424, 1037,  424,  924,  480,  924,  480],
  ['م',  692,  807,  692,  807,  738,  850,  738,  850],
  ['ن', 1077,  500, 1077,  500, 1108,  556, 1108,  556],
  ['ه',  578,  922,  768,  807,  702,  960,  850,  924],
  ['ى', 1307,  500, 1205,  500, 1320,  556, 1135,  556],
]
const arabic = new Map<string, number[]>()
for (const [keys, ...row] of forms) for (const ch of keys) arabic.set(ch, row)

// Return no estimate for an unsupported cluster. The entire token
// then retains browser shaping, including its marks and punctuation.
export function arialBidiUnits(text: string, bold: boolean) {
  const weight = Number(bold)
  let sum = 0,
    previous = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i],
      n = text.charCodeAt(i)
    const next = text[i + 1] ?? ''
    if (c === '\u200d') {
      previous = true
      continue
    }
    if (c === '\u200c') {
      previous = false
      continue
    }
    const row = arabic.get(c)
    if (row) {
      if (c === 'ل' && /[آأإا]/u.test(next)) {
        sum += bold ? (next === 'آ' ? 1108 : 996) + (previous ? 112 : 0) : previous ? 1230 : 1114
        previous = false
        i++
        continue
      }
      // Final Allah ligature (U+FDF2) and the corresponding lam-lam-heh form.
      if (!previous && (c === 'ا' || c === 'ل')) {
        const fragment = c === 'ا' ? 'الله' : 'لله'
        if (text.startsWith(fragment, i) && !joinsFollowing(text[i + fragment.length])) {
          sum += c === 'ا' ? (bold ? 1744 : 1624) : bold ? 1440 : 1262
          previous = false
          i += fragment.length - 1
          continue
        }
      }
      const after = dual.test(c) && joinsFollowing(next)
      sum += row[weight * 4 + Number(previous) * 2 + Number(after)]
      previous = after
      continue
    }
    previous = false
    if (n >= 0x05d0 && n <= 0x05ea) sum += hebrew[weight][n - 0x05d0]
    else if ('־׀׃׳״'.includes(c)) sum += hebrew[weight][27 + '־׀׃׳״'.indexOf(c)]
    else if (/[٠-٩۰-۹]/u.test(c)) sum += bold ? 1150 : 1077
    else if ('،؛٫٬'.includes(c)) sum += 653
    else if ('٪٭'.includes(c)) sum += 1077
    else if (c === '؟') sum += 730
    else if (n >= 32 && n <= 126 && !/[a-z]/i.test(c)) sum += arialAscii[weight][n - 32]
    else return
  }
  return sum
}

function joinsFollowing(ch: string | undefined) {
  return !!ch && (ch === '\u200d' || following.test(ch))
}
