import { arialAscii, tahoma, tahomaBold } from './latinWidthData.js'

// Arabic joining types for the core alphabet. A right-joining letter
// such as alef can connect only to its logical predecessor.
const dual = /[\u0626\u0628\u062a-\u062e\u0633-\u063a\u0640-\u0647\u0649\u064a]\p{M}*$/u
const following = /^[\u0622-\u063a\u0640-\u064a]/u
export function arabicJoin(left: string, right: string) {
  return following.test(right) && dual.test(left)
}

// Advances in 2048/em, regular and bold for Arial, then Tahoma.
// The Hebrew letters are in Unicode order, followed by maqaf,
// paseq, sof pasuq, geresh and gershayim.
// prettier-ignore
const hebrew = [
  [1153, 1110, 817, 1041, 1233, 505, 783, 1226, 1208, 505, 1043, 944, 948, 1226,
   1231, 505, 722, 1176, 1084, 1160, 1119, 945, 980, 1126, 1043, 1422, 1316,
   784, 563, 569, 483, 854],
  [1193, 1179, 935, 1126, 1258, 559, 846, 1261, 1283, 559, 1068, 1005, 1016, 1251,
   1290, 559, 790, 1256, 1113, 1216, 1202, 1023, 1048, 1173, 1068, 1464, 1379,
   915, 613, 682, 566, 1033],
  [1378, 1310, 964, 1230, 1402, 561, 638, 1402, 1432, 561, 1272, 1272, 1272, 1402,
   1402, 741, 821, 1496, 1328, 1356, 1335, 975, 1211, 1387, 1166, 1670, 1452,
   784, 463, 724, 432, 822],
  [1564, 1430, 1109, 1350, 1564, 734, 767, 1564, 1582, 704, 1385, 1377, 1336, 1564,
   1564, 865, 991, 1627, 1492, 1427, 1399, 1162, 1368, 1467, 1327, 1750, 1640,
   886, 624, 744, 564, 1002],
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
// prettier-ignore
const tahomaForms: [string, ...number[]][] = [
  ['ء',  782,  782,  782,  782,  866,  866,  866,  866],
  ['آأإا',  494,  494,  606,  606,  627,  627,  698,  698],
  ['ؤو',  854,  854,  909,  909, 1083, 1083, 1157, 1157],
  ['ئى', 1786,  573, 2042,  719, 1991,  698, 2247,  793],
  ['بتث', 1653,  573, 1919,  719, 1901,  698, 2107,  793],
  ['ة',  965,  965, 1176, 1176, 1114, 1114, 1362, 1362],
  ['جحخ', 1247, 1350, 1434, 1393, 1425, 1538, 1618, 1538],
  ['دذ',  958,  958, 1118, 1118, 1114, 1114, 1178, 1178],
  ['رز',  741,  741,  854,  854,  946,  946, 1042, 1042],
  ['سش', 2478, 2007, 2652, 2173, 2871, 2247, 3004, 2335],
  ['صض', 2365, 1552, 2384, 1571, 2910, 1905, 3043, 2023],
  ['طظ', 1380, 1380, 1442, 1442, 1663, 1663, 1765, 1765],
  ['عغ', 1241, 1214, 1200,  989, 1427, 1391, 1384, 1208],
  ['ـ',  524,  524,  524,  524,  586,  586,  586,  586],
  ['ف', 1782,  840, 1855, 1032, 2095, 1110, 2154, 1171],
  ['ق', 1782,  840, 1821, 1032, 2023, 1110, 2165, 1171],
  ['ك', 1485,  983, 1638, 1090, 1749, 1139, 1843, 1225],
  ['ل', 1325,  575, 1481,  719, 1579,  698, 1675,  797],
  ['م', 1210, 1044, 1407, 1243, 1386, 1221, 1511, 1350],
  ['ن', 1356,  573, 1542,  719, 1591,  698, 1729,  793],
  ['ه',  965, 1376, 1176, 1126, 1114, 1593, 1362, 1186],
  ['ي', 1786,  573, 2042,  719, 1991,  698, 2345,  793],
]
const arabic = [forms, tahomaForms].map((rows) => {
  const map = new Map<string, number[]>()
  for (const [keys, ...row] of rows) for (const ch of keys) map.set(ch, row)
  return map
})
const ascii = [...arialAscii, tahoma.widths, tahomaBold.widths]
const digits = [1077, 1150, 1171, 1253]
const lamAlef = [
  [1114, 1230],
  [996, 1108],
  [1247, 1454],
  [1399, 1493],
]
const allah = [
  [1624, 1262],
  [1744, 1440],
  [2444, 1987],
  [3027, 2486],
]
const punctuation = '،؛٫٬٪٭؟'
const marks = [
  [653, 653, 653, 653, 1077, 1077, 730],
  [653, 653, 653, 653, 1077, 1077, 730],
  [725, 725, 725, 725, 1171, 1118, 971],
  [743, 743, 743, 725, 1497, 1204, 1160],
]
export function arialBidiUnits(text: string, bold: boolean) {
  return bidiUnits(text, bold, 0)
}
export function tahomaBidiUnits(text: string, bold: boolean) {
  return bidiUnits(text, bold, 1)
}

// Return no estimate for an unsupported cluster. The entire token
// then retains browser shaping, including its marks and punctuation.
function bidiUnits(text: string, bold: boolean, family: 0 | 1) {
  const weight = Number(bold)
  const cut = family * 2 + weight
  const alphabet = arabic[family]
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
    const row = alphabet.get(c)
    if (row) {
      if (c === 'ل' && /[آأإا]/u.test(next)) {
        sum += lamAlef[cut][Number(previous)] + (cut === 1 && next === 'آ' ? 112 : 0)
        previous = false
        i++
        continue
      }
      // Final Allah ligature (U+FDF2) and the corresponding lam-lam-heh form.
      if (!previous && (c === 'ا' || c === 'ل')) {
        const fragment = c === 'ا' ? 'الله' : 'لله'
        if (text.startsWith(fragment, i) && !joinsFollowing(text[i + fragment.length])) {
          sum += allah[cut][Number(c === 'ل')]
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
    if (n >= 0x05d0 && n <= 0x05ea) sum += hebrew[cut][n - 0x05d0]
    else if ('־׀׃׳״'.includes(c)) sum += hebrew[cut][27 + '־׀׃׳״'.indexOf(c)]
    else if (/[٠-٩۰-۹]/u.test(c)) sum += cut === 3 && /[٣-٩۳-۹]/u.test(c) ? 1303 : digits[cut]
    else if (punctuation.includes(c)) sum += marks[cut][punctuation.indexOf(c)]
    else if (n >= 32 && n <= 126 && !/[a-z]/i.test(c)) sum += ascii[cut][n - 32]
    else return
  }
  return sum
}

function joinsFollowing(ch: string | undefined) {
  return !!ch && (ch === '\u200d' || following.test(ch))
}
