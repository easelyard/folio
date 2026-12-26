import { documentCells } from './fallback.js'
import { aptosAdjustments, pairTable, romanMetrics, slant } from './romanAdvances.js'
import { sourceMetrics, type DesignCell, type FontIdentity } from './metrics.js'

// Printable ASCII in native design units, independent of the substitute
// used to paint the glyphs. The first entry is an ordinary space.
export interface LatinWidths {
  readonly em: number
  readonly ascii: readonly number[]
  readonly average: number
  readonly yen: number
  readonly symbols?: Readonly<Record<string, number>>
  readonly simulatedBold?: boolean
  readonly ligatures?: ReadonlyMap<string, number>
  readonly legacyPairsOnly?: boolean
  readonly substitutePair?: DesignCell['classicPair']
  readonly classicPair?: DesignCell['classicPair']
}

// CSS advances with kerning off at 2048 px, checked in Word with repeated
// characters at 18 pt. The italic and simulated bold cuts use the same base.
// prettier-ignore
const centuryAscii = [
  /* U+0020 */  569,  606,  797, 1139, 1139, 1706, 1669,  418,  682,  682, 1024, 1241,
  /* U+002C */  569,  682,  569,  569, 1139, 1139, 1139, 1139, 1139, 1139, 1139, 1139,
  /* U+0038 */ 1139, 1139,  569,  569, 1241, 1241, 1241,  909, 1509, 1479, 1479, 1479,
  /* U+0044 */ 1593, 1479, 1366, 1593, 1706,  834, 1139, 1593, 1366, 1933, 1669, 1593,
  /* U+0050 */ 1366, 1593, 1479, 1290, 1366, 1669, 1479, 2009, 1442, 1442, 1251,  682,
  /* U+005C */ 1241,  682, 1241, 1024,  682, 1139, 1139,  909, 1176, 1024,  682, 1100,
  /* U+0068 */ 1251,  645,  606, 1214,  645, 1821, 1251, 1024, 1176, 1139,  909,  948,
  /* U+0074 */  797, 1251, 1100, 1593, 1100, 1100,  985,  682, 1241,  682, 1241,
]

// Group the measured pair adjustments by design value. Canvas separates
// words, so pairs involving a space were measured in tracked Word runs.
function pairs(em: number, groups: [number, ...string[]][]) {
  const map = new Map<string, number>()
  for (const [delta, ...names] of groups) for (const name of names) map.set(name, delta / em)
  return {
    classicPair: (left: number, right: number) => map.get(String.fromCharCode(left, right)) ?? 0,
    adjustments: () => map,
  }
}

// Share the nominal widths and the same pair map across Word and DrawingML.
export const century = {
  units(ch: string) {
    if (ch.length !== 1) return 0
    return ch === '°' ? 819 : (centuryAscii[ch.charCodeAt(0) - 32] ?? 0)
  },
  ascii: centuryAscii,
  yen: 1442,
  em: 2048,
  average: 951, // Truncated OS/2 weighted Latin average.
  simulatedBold: true,
  // prettier-ignore
  ...pairs(2048, [
    [-264, 'P,', 'P.', 'V,', 'V.'],
    [-227, 'AV', 'F,', 'F.', 'VA', 'W,', 'W.', 'Y,', 'Y-', 'Y.', 'Ya', 'Ye', 'Yo'],
    [-227, 'Yp', 'Yq', 'Yv', 'v,', 'v.', 'y,', 'y.'],
    [-188, 'AW', 'AY', 'LV', 'LY', 'T,', 'T-', 'T.', 'Te', 'To', 'V-', 'Va', 'Ve'],
    [-188, 'Vo', 'Vy', 'WA', 'Y:', 'Y;', 'YA', 'Yu', 'w,', 'w.'],
    [-166, 'Tc'],
    [-152, 'Av', 'Aw', 'Ay', 'FA', 'LW', 'PA', 'V:', 'V;', 'Vr', 'Vu', 'Wa', 'Wy'],
    [-152, 'r,', 'r.'],
    [-145, 'Tu', 'Tw'],
    [-127, 'Ta', 'Tr', 'Ts'],
    [-113, ' A', '11', 'A ', 'AT', 'LT', 'Ly', 'T:', 'T;', 'TA', 'We', 'Wo', 'Wr'],
    [-113, 'Wu'],
    [-106, 'Ty'],
    [-90, 'Vi', 'Yi'],
    [-76, ' Y', 'RV', 'RW', 'RY', 'W-', 'W:', 'W;', 'Wi'],
    [-51, 'Ti'],
    [-37, 'L ', 'P ', 'Ry', 'r-'],
  ]),
}

// Measured at 2048 px per em, with optional ligatures and kerning off.
// Upright, italic, bold, bold italic. Each cut has its own native advances.
// prettier-ignore
const cambria = [
  [
    451, 585, 805, 1268, 1036, 1822, 1408, 485, 782, 782, 875, 1134, 420, 680, 420, 1004,
    1134, 1134, 1134, 1134, 1134, 1134, 1134, 1134, 1134, 1134, 540, 540, 1134, 1134, 1134, 865,
    1813, 1276, 1252, 1152, 1355, 1178, 1099, 1251, 1406, 664, 628, 1289, 1099, 1670, 1394, 1338,
    1163, 1338, 1272, 1016, 1214, 1327, 1236, 1887, 1170, 1168, 1101, 717, 1004, 717, 1134, 759,
    583, 1000, 1121, 903, 1136, 999, 620, 1012, 1130, 569, 545, 1074, 556, 1704, 1143, 1087,
    1139, 1120, 847, 880, 693, 1131, 1032, 1586, 990, 1032, 931, 793, 648, 793, 1459,
  ],
  [
    451, 574, 797, 1268, 1000, 1757, 1350, 480, 761, 761, 850, 1082, 408, 653, 408, 954,
    1082, 1082, 1082, 1082, 1082, 1082, 1082, 1082, 1082, 1082, 530, 530, 1082, 1082, 1082, 834,
    1813, 1205, 1221, 1105, 1324, 1164, 1079, 1198, 1370, 656, 613, 1235, 1071, 1622, 1374, 1273,
    1137, 1273, 1209, 986, 1175, 1295, 1178, 1836, 1116, 1122, 1049, 694, 954, 694, 1082, 759,
    554, 1077, 1067, 887, 1073, 936, 599, 1070, 1086, 555, 545, 1018, 546, 1636, 1096, 1038,
    1079, 1068, 834, 782, 707, 1096, 942, 1490, 920, 942, 921, 768, 646, 768, 1082,
  ],
  [
    451, 686, 865, 1265, 1112, 1998, 1515, 515, 836, 836, 927, 1213, 475, 690, 475, 1035,
    1213, 1213, 1213, 1213, 1213, 1213, 1213, 1213, 1213, 1213, 573, 573, 1213, 1213, 1213, 925,
    1887, 1335, 1334, 1174, 1443, 1183, 1129, 1324, 1478, 716, 698, 1396, 1128, 1733, 1391, 1424,
    1257, 1424, 1355, 1051, 1309, 1385, 1299, 1969, 1267, 1238, 1160, 753, 1035, 753, 1213, 759,
    583, 1096, 1211, 960, 1223, 1087, 668, 1065, 1222, 644, 619, 1212, 631, 1823, 1236, 1166,
    1223, 1211, 945, 940, 748, 1223, 1087, 1635, 1076, 1087, 981, 804, 656, 804, 1213,
  ],
  [
    451, 672, 820, 1232, 1062, 1991, 1458, 500, 812, 812, 899, 1173, 461, 666, 461, 983,
    1173, 1173, 1173, 1173, 1173, 1173, 1173, 1173, 1173, 1173, 555, 555, 1173, 1173, 1173, 898,
    1887, 1258, 1280, 1130, 1390, 1150, 1098, 1268, 1415, 699, 682, 1341, 1088, 1676, 1355, 1383,
    1221, 1383, 1294, 1026, 1234, 1339, 1221, 1904, 1200, 1181, 1114, 727, 983, 727, 1173, 721,
    554, 1167, 1162, 926, 1167, 1021, 656, 1157, 1187, 619, 608, 1102, 608, 1774, 1199, 1106,
    1170, 1156, 934, 906, 745, 1197, 1024, 1583, 989, 1024, 967, 759, 633, 759, 1173,
  ],
]

// Consecutive character pairs with equal adjustments at a 2048 px em.
// The italic cuts have identical positioning. Expand each cut on first use.
// prettier-ignore
const cambriaPairs: [number, string, string, string][] = [
  [-280, "\"A'A", "", "\"A'AP,P."],
  [-260, "P,P.", "P,P.", ""],
  [-250, "Y-", "LT", ""],
  [-244, "", "", "LT"],
  [-240, "", "\"A'A", "T,T.Y-"],
  [-238, "", "", "V,V."],
  [-230, "T,T.", "T,T.Y-", ""],
  [-228, "", "", "TA"],
  [-223, "", "", "LY"],
  [-220, "", "L\"L'LY", "F,F.Y,Y."],
  [-215, "", "", "W,W."],
  [-214, "", "LV", ""],
  [-210, "-TF,F.LTLYT-V,V.Y,Y.YA", "-TF,F.T-V,V.Y,Y.", "-TT-YA"],
  [-200, "W,W.r,r.", "LWW,W.", "r,r."],
  [-192, "", "", "VA"],
  [-190, "-YA\"A'L\"L'", "-YA\"A'", "A\"A'L\"L'LVv,v.y,y."],
  [-189, "", "", "PA"],
  [-180, "YcYdYeYgYoYq", "A*", "-YTcTdTeToTqYcYdYeYgYoYq"],
  [-178, "", "", "WA"],
  [-174, "", "YaYcYdYeYgYoYq", "FA"],
  [-173, "", "AT", ""],
  [-172, "VA", "AY", ""],
  [-170, "LVv,v.y,y.", "L*Ys", ""],
  [-168, "", "", "w,w."],
  [-166, "TcTdTeToTq", "", ""],
  [-165, "", "", "AT"],
  [-162, "TA", "", ""],
  [-160, "A*TaYs", "YA", "A*TaYs"],
  [-159, "", "TA", "LW"],
  [-155, "", "", "VcVdVeVoVq"],
  [-153, "WA", "VAWA", ""],
  [-150, "Yaw,w.", "", "Ya"],
  [-148, "AY", "", "AY"],
  [-146, "", "AV", ""],
  [-143, "PA", "", ""],
  [-141, "", "", "AV"],
  [-140, ",\",'.\".'FATgVcVdVeVoVqYz", ",\",'.\".'", ",\",'.\".'TgTsV-Yz"],
  [-139, "", "TaTcTdTeTgToTq", ""],
  [-135, "KvKy", "AW", "KvKy"],
  [-134, "", "", "Va"],
  [-133, "", "", "Vs"],
  [-130, "TsV-YvYwYxYy", "V-Yz", "L*YvYwYxYy"],
  [-129, "", "", "WcWdWeWoWq"],
  [-126, "", "VaVcVdVeVgVoVq", ""],
  [-125, "", "", "W-"],
  [-124, "", "YmYnYpYr", "Vg"],
  [-121, "AV", "", ""],
  [-120, "ATL*LWVaVuWcWdWeWoWqY:Y;YmYnYrYu", "FAX-Y:Y;", "VuY:Y;YmYnYrYu"],
  [-114, "", "Yu", "Ws"],
  [-113, "-X", "PA", "-X"],
  [-110, "KwV:V;VgVzW-Yp", "V:V;VsW-WaWcWdWeWgWoWq", "KwV:V;VzYp"],
  [-108, "", "", "AW"],
  [-107, "", "AU", "UAWg"],
  [-106, "", "RY", ""],
  [-104, "", "", "Wa"],
  [-103, "", "-X", ""],
  [-102, "", "Ws", ""],
  [-100, "TzVsVxX-", "K-LvLwLyVmVnVpVrVzr,r.", "FcFdFeFoFqVxX-"],
  [-99, "", "", "RY"],
  [-96, "RY", "", ""],
  [-95, "", "LUWz", ""],
  [-93, "", "", "AvAyRV"],
  [-92, "", "RV", ""],
  [-91, "", "DYOYQY", "YCYGYOYQ"],
  [-90, "-VKCKGKOKQVvVwVyWaWgXvXy", "-VTsVxYx", "-VFaVvVwVyXvXy"],
  [-88, "AW", "", ""],
  [-87, "", "", "AwLvLy"],
  [-85, "Ws", "AvAwAy", "VmVnVr"],
  [-84, "", "", "K-RT"],
  [-83, "AvAyRV", "GT", ""],
  [-81, "YCYGYOYQ", "", ""],
  [-80, "FcFdFeFoFqLvLyP-x-", "KvKwKyRWVuWmWnWpWrYtYvYwYyv,v.w,w.y,y.", "F-P-R-Vpk-x-"],
  [-79, "", "RT", ""],
  [-78, "UA", "", ""],
  [-76, "", "Wu", "AUDAOAQA"],
  [-75, "", "ACAGAOAQWxXCXGXOXQ", "Fs"],
  [-74, "Xw", "KCKGKOKQ", "Xw"],
  [-73, "R\"R'", "R\"R'", ""],
  [-72, "", "-W", ""],
  [-71, "", "", "RWXCXGXOXQ"],
  [-70, "FaFgK-TmTnTrTxVmVnVpVrWuZvZyk-", "A-KuP-TzXu", "FgGYTmTnTrTxVCVGVOVQWu"],
  [-69, "", "", "GT"],
  [-68, "", "DTOTQT", ""],
  [-67, "Aw", "RU", "DXOXQXU,U."],
  [-65, "Tp", "DWFaFcFdFeFgFoFqGYOWQW", "Tpavayhvhymvmynvny"],
  [-64, "RT", "DVOVQV", "JA"],
  [-62, "", "DXOXQX", "awhwmwnw"],
  [-61, "RW", "", "RU"],
  [-60, "-S-xDAF-F:F;FsKuOAQATwVCVGVOVQWvWwWxWyWzZwa\"a'b\"b'e\"e'h\"h'm\"m'n\"n'o\"o'p\"p'", "-S-xAuF:F;XaXcXdXeXgXoXqk-x-", "-S-xF:F;GVKCKGKOKQTwTzWvWwWxWyWza\"a'b\"b'e\"e'h\"h'm\"m'n\"n'o\"o'p\"p'"],
  [-58, "", "GV", "DYOYQYTCTGTOTQvcvdvevovqycydyeyoyq"],
  [-57, "", "", "Lw"],
  [-56, "", "YCYGYOYQ", "WCWGWOWQWmWnWr"],
  [-55, "", "XvXwXy", "R\"R'"],
  [-54, "LU", "", "LUdvdyiviylvlyuvuy"],
  [-53, "", "BYGW", "xcxdxexoxq"],
  [-52, "-W", "", "-W"],
  [-51, "", "KaKcKdKeKgKoKq", "PcPdPePoPq"],
  [-50, "-ZD,D.FzLwO,O.Q,Q.R-RvRyT:T;TuTvTyWmWnWr", "-ZD,D.F-FzO,O.Q,Q.R-T:T;Yf", "-ZD,D.FzO,O.PaQ,Q.RvRyT:T;TuTvTyWpwcwdwewowq"],
  [-49, "U,U.", "U,U.", "DVOVQVVS"],
  [-48, "AUDYOYQYXCXGXOXQ", "UA", "-ADTOTQT"],
  [-46, "RU", "", "RCRGRORQ"],
  [-45, "GYKcKdKeKoKqKtxcxdxexoxq", "PXVvVwVy", "Kudwiwkulwuw"],
  [-44, "DXOXQXvaya", "", "AtBYGWbvbyovoypvpyvaya"],
  [-43, "JA", "JA", "ACAGAOAQAubwowpw"],
  [-42, "", "XU", ""],
  [-41, "RCRGRORQdvdyiviylvlyuvuy", "", ""],
  [-40, ":\":';\";'A-DZEvEyFmFnFpFrFxOZPaQZRuSvSyVfVtW:W;WCWGWOWQWpXcXdXeXoXqXuYfYta*avayh*hvhym*mvmyn*nvnyvcvdvevovqycydyeyoyq", ":\":';\";'D\"D'FsKmKnKpKrKtO\"O'Q\"Q'SvSwSyTmTnTpTrTuVfVtW:W;Xtt-", ":\":';\";'A-EvEyFCFGFOFQFmFnFpFrFxRuSvSyVfVtW:W;XcXdXeXoXqXuYfYtZvZya*exh*m*n*"],
  [-39, "NA", "NA", "NA"],
  [-38, "-APcPdPePoPqwa", "AtWt", "wa"],
  [-37, "RcRdReRoRq", "", "RcRdReRoRq"],
  [-36, "BY", "", ""],
  [-35, "dwiwkckdkekokqlwrauwvgyg", "BVLCLGLOLQRCRGRORQRaRcRdReRgRoRqRuWvWwWyXmXnXpXr", "DZKcKdKeKoKqKtOZQZeveyjvjykckdkekokqravgyg"],
  [-34, "", "", "bxoxpx"],
  [-33, "ACAGAOAQDVOVQVZCZGZOZQ", "STVCVGVOVQ", "BX"],
  [-32, "EwRtUXXU", "UX", "EwLCLGLOLQPgRJRtUXXUYSvsys"],
  [-31, "", "bxoxpx", "SAXSZCZGZOZQ"],
  [-30, "ASAtCvCyD\"D'FuFvFyG\"G'GvGyKSKUN,N.O\"O'Q\"Q'R*RSTfXtb*bvbxbye*o*ovoxoyp*pvpxpyrcrdrerorqv-w-xuy-", "BTC-CCCGCOCQCaCcCdCeCgCoCqCzDAE-ETEaEcEdEeEgEoEqG\"G'KULtLuN,N.OAPYPaPcPdPePgPoPqQAR*TxWCWGWOWQWfYiYjr-", "CCCGCOCQCvCyD\"D'FuFvFyG\"G'GvGyKULJN,N.O\"O'Q\"Q'R*TfXtZwb*e*o*p*rcrdrerorqv-w-xuy-"],
  [-29, "AuVS", "", ""],
  [-28, "BVDTGTOTQTTCTGTOTQWfxa", "TCTGTOTQZCZGZOZQhvhwhymvmwmynvnwny", "BVDWOWQWWftctdtetotqxa"],
  [-27, "awhwmwnw", "", "ws"],
  [-26, "BARwXSwcwdwewowq", "", "AcAdAeAoAqBARwTS"],
  [-25, "GVSTSXfcfdfefofqjvjykuvhvkvlxgyhykyl", "AaAbAcAdAeAgAhAkAlAoAqDZEVEYOZQZSubvbwbygzjzkuovowoypvpwpyqz", "STSXWSjwvhvkvlxgyhykyl"],
  [-24, "CwSwexfa", "BWRbRhRkRl", "CwSw"],
  [-23, "BXRJ", "", "ASFZPs"],
  [-22, "PgSVSYYSvsys", "SVSYYS", "GAGZ"],
  [-21, "", "", "GX"],
  [-20, "BvBwByRgRsRzUaWtXpXsZueveyfgwhwkwlxsz-", "ASAfAiAjAmAnApArCTCmCnCpCrCuECEGEOEQEuFZFmFnFpFrFuFxKiKjRiRjRmRnRpRrRtRvRwRySiSjSmSnSpSrSzTtc-kakckdkekgkokqrarcrdrergrorqxaxcxdxexgxoxqxx", "BvBwByECEGEOEQFfRSRsRzUaWtXpXsZub,b.e,e.ewkvkwkyo,o.p,p.whwkwlxsz-"],
  [-19, "kb", "LJxu", "TZkb"],
  [-18, "SAqvqytctdtetotq", "-A", "qvqy"],
  [-17, "AJgaws", "AJESktvbvhvkvlwbwhwkwlybyhykyl", "AJezgawb"],
  [-16, "AcAdAeAoAqGZPXRasxvbyb", "GZXS", "PXsxvbyb"],
  [-15, "AbBTBZCuEAFCFGFOFQFwGAGXKJLCLGLOLQPsfskakgkpksqwsvsytbtgwg", "EWGAGXKJLbLfLhLkLlStbzebehekelexezgagcgdgegggogqgxjajcjdjejgjojqjxozpzqaqcqdqeqgqoqqqxtfxtzazczdzezgzozq", "AbBTBZCuEAFwKJSVSYSZVikgkpsvsytbtgwg"],
  [-14, "EuLSRZghgkglrgwbxb", "LSSWgvgwgyjvjwjyqvqwqyrbrhrkrlsztatctdtetgtotq", "CcCdCeCoCqEuLSPCPGPOPQRZghgkglqwrgxb"],
  [-13, "CSNX", "BXNXxz", "CSNXcccdcecocq"],
  [-12, "CCCGCOCQgb", "es", "gb"],
  [-11, "", "vxwxyx", ""],
  [-10, "DWEcEdEeEoEqEtGWGwKTOWQWbwowpwrbrhrkrlsw", "FCFGFOFQKTLiLjLmLnLpLrRSSASXTXVSWSXTavawaycacbcccdcecgchckclcocqdvdwdyiviwiylvlwlyuvuwuyvavcvdvevgvovqwawcwdwewgwowqxbxhxkxlyaycydyeygyoyqzbzhzkzlzz", "ApBWEcEdEeEoEqEtGwKTrbrhrkrlsw"],
  [-9, "", "vswsys", ""],
  [1, "HUIUMU", "HUIUMU", "HUIUMU"],
  [10, "", "BAcvcwcy", "Ka"],
  [15, "", "Pt", "SaScSdSeSoSq"],
  [16, "", "PCPGPOPQ", ""],
  [17, "", "", "gj"],
  [20, "", "BvBwBytz", ""],
  [23, "", "tx", ""],
  [30, "(g[gr*t*t,t.{g", "DvDwDyOvOwOyQvQwQyrvrwrytvtwty", "(g[gg,g.r*t*t,t.{g"],
  [40, "", "fvfwfyt,t.", ""],
  [50, "(y[y{y", "", "(y[y{y"],
  [55, "", "PvPwPy", ""],
  [60, "(J(j[J[j{J{j", "(J[J{J", "(J(j[J[j{J{j"],
  [110, "f%f^f|", "f%f^f|", "f%f^f|"],
  [170, "f!f\"f'f)f*f7f?f\\f]f}", "f!f\"f'f)f*f7f?f\\f]f}", "f!f\"f'f)f*f7f?f\\f]f}"],
]

function cambriaKerning(column: 1 | 2 | 3) {
  let values: Map<string, number> | undefined
  return (left: number, right: number) => {
    if (!values) {
      values = new Map()
      for (const row of cambriaPairs) {
        const names = row[column]
        for (let i = 0; i < names.length; i += 2) values.set(names.slice(i, i + 2), row[0] / 2048)
      }
    }
    return values.get(String.fromCharCode(left, right)) ?? 0
  }
}

const italic = cambriaKerning(2)
const adjustments = [cambriaKerning(1), italic, cambriaKerning(3), italic]
const cambriaWidths: LatinWidths[] = cambria.map((ascii, cut) => ({
  ascii,
  em: 2048,
  average: sourceMetrics.Cambria.averageWidth * 2048,
  substitutePair: adjustments[cut],
  yen: [1248, 1227, 1313, 1251][cut],
}))

// Malgun Gothic, regular and bold. Measured repeated characters in
// Word at 20pt. Keep the won sign distinct from backslash and yen.
// prettier-ignore
const malgun = [
  [
    720, 592, 809, 1242, 1128, 1713, 1675, 475, 624, 624, 870, 1435, 448, 840, 448, 811,
    1128, 1128, 1128, 1128, 1128, 1128, 1128, 1128, 1128, 1128, 448, 448, 1435, 1435, 1435, 942,
    2007, 1348, 1195, 1300, 1469, 1059, 1021, 1438, 1484, 553, 737, 1209, 983, 1878, 1567, 1584,
    1169, 1584, 1249, 1113, 1094, 1439, 1299, 1954, 1231, 1154, 1193, 624, 1564, 624, 1435, 872,
    557, 1065, 1230, 968, 1233, 1096, 648, 1233, 1185, 504, 504, 1036, 504, 1802, 1185, 1227,
    1230, 1233, 724, 887, 706, 1185, 998, 1508, 952, 1009, 946, 624, 490, 624, 1435,
  ],
  [
    720, 662, 975, 1245, 1187, 1793, 1755, 577, 733, 733, 934, 1473, 536, 847, 536, 899,
    1187, 1187, 1187, 1187, 1187, 1187, 1187, 1187, 1187, 1187, 536, 536, 1473, 1473, 1473, 926,
    2005, 1441, 1305, 1308, 1527, 1102, 1074, 1479, 1576, 635, 882, 1322, 1049, 1974, 1634, 1591,
    1259, 1591, 1339, 1159, 1193, 1498, 1374, 2068, 1338, 1242, 1252, 733, 1564, 733, 1473, 872,
    632, 1113, 1283, 998, 1282, 1126, 763, 1282, 1244, 562, 572, 1137, 562, 1890, 1246, 1270,
    1283, 1282, 806, 946, 787, 1246, 1099, 1629, 1102, 1097, 990, 733, 632, 733, 1473,
  ],
]

// Classic Word positioning measured with separated Latin pairs, both
// weights. Omit changes within the resolution of the width controls.
// prettier-ignore
const malgunPairs = [
  pairs(2048, [
    [-352, 'P,', 'P.'], [-246, 'V.'], [-234, 'Ta'], [-228, 'Tc', 'To'], [-227, 'Te'],
    [-221, 'V,'], [-215, 'Ya'], [-212, 'Y.'], [-195, 'T.', 'Yo'], [-194, 'Yc', 'Ye'],
    [-193, 'Tr', 'Tu'], [-190, 'Y,'], [-184, 'r.'], [-172, 'YA'], [-171, 'PA', 'r,'],
    [-168, 'AY'], [-167, 'TA', 'Ts'], [-165, 'F,', 'F.'], [-160, 'AT'], [-158, 'Va'],
    [-153, 'Yu'], [-152, 'Yr'], [-150, 'k-'], [-143, 'FA', 'Ys'],
    [-140, 'T,', 'Tz', 'Ve', 'r-'], [-139, 'LY', 'Vo', 'W.'], [-138, 'f,', 'f.', 'v.'],
    [-137, 'y.'], [-127, 'W,'], [-126, 'LV', 'v,'], [-125, 'AV', 'VA'], [-124, 'LT'],
    [-122, 'Ty', 't-'], [-121, 'Tw'], [-110, 'f-', 'w.', 'y,'], [-99, 'DT', 'Ky'],
    [-98, 'OT', 'TO'], [-95, 'w,'], [-94, 'KO'], [-83, 'Wa'],
    [-82, 'Fa', 'Ly', 'Pe', 'Po', 'Vr'], [-81, 'AW', 'Vu', 'WA'], [-77, 'LO'], [-71, 'Pa'],
    [-54, 'LW'], [-53, 'We', 'Wo'], [-48, 'YO'], [-44, 'ke'], [-43, 'ko'], [-40, 'Ay', 'va'],
    [-39, 'of'], [-37, 'DA'], [-31, 'AG'], [-29, 'AO', 'Ke', 'OA', 're', 'ro'],
    [-28, 'AC', 'Ko'], [-27, 'AU', 'OY', 'T:', 'T;'], [-17, 'te', 'to'], [-16, 'kt'],
    [-14, 'vo'], [-12, 'VO', 've', 'we'], [-11, 'ye'], [-10, 'yo'], [-4, 'rn', 'wo'],
    [-3, 'W:', 'W;'], [5, 'yf'], [7, 'yt'], [15, 'rs'], [31, 'TY'], [35, 'fy'],
    [40, 'TT', 'TW', 'WT', 'YT'], [41, 'PW', 'ft'], [42, 'K,', 'VT'], [43, 'rf'], [45, 'TV'],
    [64, 'LA'], [65, 'rt'], [73, 'A,', 'A;'], [88, 'ry'], [89, 'k,', 'k.', 'k:', 'k;'],
    [90, 'f:', 'f;', 'r:', 'r;'], [108, 'LJ'],
  ]).classicPair,
  pairs(2048, [
    [-375, 'P,'], [-334, 'P.'], [-241, 'Y.'], [-239, 'Y,'], [-224, 'V.'], [-221, 'V,'],
    [-203, 'To'], [-202, 'Tc', 'Te'], [-201, 'Ya'], [-200, 'Yo'], [-199, 'T.', 'Yc'],
    [-198, 'Ye'], [-194, 'Ta'], [-176, 'r.'], [-174, 'r,'], [-168, 'Tr'], [-166, 'Ts', 'Va'],
    [-165, 'AY'], [-164, 'YA'], [-157, 'Tu'], [-156, 'LY'],
    [-155, 'AT', 'F,', 'F.', 'T,', 'TA'], [-144, 'Yr'], [-142, 'LT', 'Ve', 'Vo', 'Yu'],
    [-135, 'v.'], [-134, 'PA', 'W.'], [-131, 'v,'], [-129, 'W,'], [-127, 'LV'], [-126, 'k-'],
    [-124, 'AV', 'FA', 'Ys', 'y.'], [-122, 'y,'], [-116, 'VA'], [-114, 'r-'],
    [-113, 'f,', 'f.'], [-102, 'Tw', 't-'], [-101, 'Ty'], [-93, 'Ky'], [-92, 'Tz'],
    [-91, 'f-', 'w.'], [-89, 'w,'], [-88, 'OT'], [-87, 'Wa'], [-85, 'TO'],
    [-78, 'DT', 'Ly', 'Vr'], [-77, 'WA'], [-76, 'LW'], [-74, 'AW'], [-70, 'Fa', 'KO'],
    [-68, 'Pe', 'Po'], [-60, 'Wo'], [-59, 'LO', 'Vu'], [-58, 'Pa', 'We'], [-56, 'YO'],
    [-44, 'Ay', 'OY'], [-39, 'AU'], [-38, 'V:', 'V;'], [-35, 'of'], [-34, 'AC', 'va'],
    [-33, 'AO', 'OA'], [-32, 'ke', 'ko'], [-31, 'DA'], [-28, 'Ko'], [-25, 'Ke'], [-24, 'AG'],
    [-23, 'vo'], [-22, 've'], [-21, 'ye', 'yo'], [-19, 'T:', 'T;', 'W:', 'W;'],
    [-12, 'kt', 'ro', 'wo'], [-11, 'to'], [-10, 're', 'we'], [-7, 'te'], [-6, 'VO'],
    [4, 'yt'], [6, 'rn', 'ru'], [7, 'ri'], [14, 'rs'], [16, 'yf'], [33, 'WT'], [38, 'PW'],
    [42, 'TW', 'TY', 'ft', 'fy'], [43, 'TT', 'VT', 'YT'], [51, 'LA'], [55, 'rf'],
    [62, 'K,', 'TV', 'rt'], [64, 'A,', 'A;'], [67, 'LJ'], [87, 'ry'],
    [88, 'f:', 'f;', 'r:', 'r;'], [89, 'k,', 'k.', 'k:', 'k;'],
  ]).classicPair,
]

const malgunWidths: LatinWidths[] = malgun.map((ascii, cut) => ({
  ascii,
  em: 2048,
  average: 1024,
  yen: ascii[16],
  classicPair: malgunPairs[cut],
  symbols: {
    '₩': cut ? 1680 : 1564,
    '·': ascii[14],
    '‘': cut ? 572 : 473,
    '’': cut ? 572 : 473,
    '–': 1051,
    '…': cut ? 1806 : 1514,
  },
}))

type Pair = NonNullable<LatinWidths['substitutePair']>

// The Display cut shares most Aptos pair positions. For Narrow
// the scale approximates the observed ratio across Latin pairs.
function pair(table: ReturnType<typeof pairTable>, scale = 1): Pair {
  return (a, b) => (table().get(String.fromCharCode(a, b)) ?? 0) * scale
}

// Stronger CSS pair adjustments grouped to about one hundredth of an
// em. This approximates uninstalled cuts without a full kerning table.
// prettier-ignore
const lightPairs = pairTable([
  [-280, "P."],
  [-260, "P,Y,"],
  [-240, "W,Y."],
  [-220, "F,T,T.W.r."],
  [-200, "F.V."],
  [-180, "TcTeTor,v,v.w,,W.Y"],
  [-160, "ATLYPATATaTgTsTzT-V,y,,V,Y.T.V.W"],
  [-140, "AYLTLVPJTdTmTnTpTqTrTuYAYcYeYgYof,f.w.y.,T"],
  [-120, "FALWVaYaYdYqY-.-"],
  [-100, "FJKOKQKvKwTvTwTxTyVcVeVgV-W-YJYs-Y"],
  [-80, "AVAWKCKGKyLvLyTfTtVAVJVdVoVqVsVzWAWJWcWdWeWoWqWsX-YmYnYpYrYuYyYzkok-.v.y"],
  [-60, "D,EfFaLwOTOXP-TGTJTOTQWaWgWmWnWpWrWuWyXGYCYGYOYQYfYvYwYxfdfefgfqf-kdkekqr-t-xexox-.w"],
  [-40, "AtBTBXBYD.EaEeEoEvEyFsFvFwFyKWKaKcKeKgKmKnKoKpKrKuKzLGLOLQLULtOYOZO,PaPcPdPePoPqPsQTQYReRoRwRyTCUAUJU.VmVnVpVrVuVvVyWvWwWxWzXCXOXQXdXeXoXqXuXvXwYjYtZvZwZyZ-aybxfafcfogagthykakcmynyoxo,pxrarorssyv-w-xaxcxdxqy-zazczdzezozq-x,t.C.G.f.t"],
  [40, "QJ"],
  [60, "Qg"],
  [80, "Qj"],
  [120, "Q,"],
])
// prettier-ignore
const uiPairs = pairTable([
  [-220, "Ta"],
  [-200, "TcTdTeTgToTq"],
  [-180, "TmTnTpTrTxYaYcYdYeYgYoYq"],
  [-160, "TsYA"],
  [-140, "ATAVAWAYLTPATAVaYmYnYpYrYs"],
  [-120, "FALVLWLYPJTJTwTyTzVAVcVdVeVgVoVq"],
  [-100, "BTDTLvLwLyOTQTRTTCTGTOTfTv"],
  [-80, "JJKCKGKOKyPcPdPePgPoPqVmVnVpVrWAWaWcWdWeWgWoWqYCYGYO"],
  [-60, "BYCCCGCODXFJFaKvKwLCLGLOPaRcRdReRgRoRqStSySzVJVsYJZy"],
  [-40, "ACAGAOAUAvAwAyDADVDWDZGTGVGWGXGyGzJAKoKqKtLUOAOVOWOXOYOZPXQAQVQWQXQYQZSvTSUAVCVGVOVu"],
  [40, "KVKWKYKZTTTVTWTY"],
  [60, "AZKXLALZRJ"],
  [80, "ZJ"],
  [100, "AJKJLJXJ"],
])
// prettier-ignore
const uiBoldPairs = pairTable([
  [-340, "P,"],
  [-300, "P."],
  [-220, "Y,Y."],
  [-200, "V,V."],
  [-180, "TaTcTdTeTgToTqT.YaYcYdYeYgYoYq"],
  [-160, "AYTrTsVaYAr,r."],
  [-140, "ATF,F.LTLYPJTATJTmTnTpTuTxT,VcVdVeVoVqYmYnYpYrYu"],
  [-120, "AVFALVPAVJVgW,W.YJYsk-v,v.y,y."],
  [-100, "D,D.LvO,TwTyVAf,f.r-t-"],
  [-80, "DTJ,J.KvKyLWLyOTO.QTQ,Q.TCTGTOTQTfTvTzVmVpVrVsWAWacTf-w,w."],
  [-60, "AWBYCCCGDXFJFaJAJJKCKGKOKQKtKwLCLGLOLQLwOXPaPcPdPePgPoPqRcRdReRgRoRqStSyVnVuWcWdWeWgWoYCYGYOYQZycY"],
  [-40, "AtAvAyBTCQDZGTLUOYOZPXQXQZRTSvUAVCVGWqbxoxpx"],
  [40, "EJEWEXKXKZLARJTTTWTYVTXTYTZJZTfvfwfyrz"],
  [60, "A,KJK,LJLZTVXJX,X.rfrtrx"],
  [80, "AJcJk,k.rvrwry"],
  [100, "qj"],
])

// CSS advances at 2048 px, checked against repeated characters in
// Word at 20 pt. Printable ASCII, then yen, middle dot, single and
// double quotes, en and em dashes, and ellipsis. Use the weighted
// Latin mean as an approximation for fractional width percentages.
function officeWidths(
  widths: number[],
  average: number,
  substitutePair?: Pair,
  simulatedBold = false,
): LatinWidths {
  const [yen, dot, ls, rs, ld, rd, en, em, ellipsis] = widths.slice(95)
  return {
    em: 2048,
    average,
    ascii: widths.slice(0, 95),
    yen,
    symbols: { '·': dot, '‘': ls, '’': rs, '“': ld, '”': rd, '–': en, '—': em, '…': ellipsis },
    simulatedBold,
    substitutePair,
  }
}

// prettier-ignore
const light = officeWidths([
  463, 667, 779, 1020, 1038, 1448, 1372, 438, 612, 612, 1020, 1020, 501, 627, 501, 742,
  1038, 1038, 1038, 1038, 1038, 1038, 1038, 1038, 1038, 1038, 538, 538, 1020, 1020, 1020, 949,
  1826, 1154, 1096, 1096, 1243, 1001, 942, 1285, 1268, 500, 640, 1033, 858, 1730, 1307, 1340,
  1040, 1364, 1090, 927, 990, 1302, 1135, 1804, 1027, 961, 949, 608, 742, 608, 1020, 1020,
  586, 964, 1064, 871, 1064, 1012, 612, 960, 1064, 452, 471, 903, 452, 1620, 1064, 1068,
  1064, 1064, 706, 792, 673, 1064, 901, 1431, 857, 903, 806, 612, 927, 612, 1020, 1038,
  501, 501, 501, 838, 838, 1020, 1854, 1391,
], 825, pair(lightPairs), true)
// prettier-ignore
const display = officeWidths([
  395, 504, 757, 1082, 1071, 1690, 1276, 431, 603, 603, 780, 1071, 504, 714, 504, 695,
  1071, 1071, 1071, 1071, 1071, 1071, 1071, 1071, 1071, 1071, 504, 504, 1071, 1071, 1071, 996,
  1799, 1188, 1193, 1343, 1341, 1107, 1043, 1375, 1355, 481, 650, 1134, 992, 1567, 1394, 1424,
  1138, 1424, 1209, 1118, 977, 1333, 1175, 1814, 1127, 1095, 1056, 603, 695, 603, 1071, 942,
  1130, 1002, 1062, 1009, 1062, 1012, 580, 900, 1036, 431, 431, 916, 499, 1638, 1036, 1050,
  1062, 1062, 635, 948, 622, 1036, 886, 1466, 902, 886, 872, 603, 449, 603, 1071, 1071,
  504, 483, 483, 857, 858, 942, 1884, 1594,
], 817, pair(aptosAdjustments(false)))
// prettier-ignore
const displayBold = officeWidths([
  395, 535, 860, 1149, 1106, 1719, 1342, 475, 690, 690, 879, 1106, 535, 747, 535, 792,
  1106, 1106, 1106, 1106, 1106, 1106, 1106, 1106, 1106, 1106, 535, 535, 1106, 1106, 1106, 1029,
  1818, 1250, 1227, 1382, 1388, 1125, 1058, 1404, 1398, 547, 714, 1235, 1007, 1626, 1426, 1443,
  1199, 1443, 1250, 1175, 1022, 1372, 1230, 1886, 1212, 1172, 1121, 690, 792, 690, 1106, 942,
  1130, 1039, 1109, 1040, 1110, 1054, 651, 967, 1092, 492, 492, 1023, 572, 1721, 1092, 1085,
  1109, 1110, 702, 991, 683, 1093, 973, 1531, 1001, 973, 921, 690, 515, 690, 1106, 1106,
  535, 558, 558, 1012, 1013, 942, 1884, 1662,
], 862, pair(aptosAdjustments(true)))
// prettier-ignore
const narrow = officeWidths([
  383, 667, 695, 1020, 1038, 1558, 1204, 394, 623, 623, 1020, 1038, 533, 627, 533, 641,
  1038, 1038, 1038, 1038, 1038, 1038, 1038, 1038, 1038, 1038, 533, 533, 1038, 1038, 1038, 932,
  1651, 1094, 1132, 1296, 1284, 1043, 983, 1323, 1323, 498, 625, 1069, 935, 1479, 1320, 1367,
  1083, 1367, 1137, 1063, 893, 1271, 1087, 1665, 1035, 1009, 963, 554, 641, 554, 1038, 852,
  1022, 998, 1053, 982, 1053, 994, 570, 921, 1038, 459, 459, 917, 497, 1606, 1038, 1034,
  1053, 1053, 633, 907, 607, 1045, 848, 1344, 831, 848, 818, 554, 946, 554, 1038, 1038,
  534, 506, 506, 876, 876, 852, 1704, 1621,
], 805, pair(aptosAdjustments(false), .89))
// prettier-ignore
const narrowBold = officeWidths([
  370, 667, 773, 1020, 1038, 1541, 1249, 424, 628, 628, 1020, 1038, 546, 627, 546, 724,
  1038, 1038, 1038, 1038, 1038, 1038, 1038, 1038, 1038, 1038, 546, 546, 1038, 1038, 1038, 941,
  1568, 1132, 1143, 1298, 1296, 1054, 985, 1313, 1337, 557, 682, 1151, 941, 1504, 1323, 1347,
  1115, 1347, 1166, 1102, 922, 1265, 1125, 1720, 1099, 1078, 1002, 622, 724, 622, 1038, 829,
  994, 1022, 1085, 1016, 1085, 1036, 622, 944, 1076, 515, 516, 988, 556, 1650, 1076, 1059,
  1085, 1086, 688, 941, 654, 1075, 912, 1386, 910, 912, 855, 622, 955, 622, 1038, 1038,
  552, 546, 546, 992, 993, 829, 1657, 1669,
], 837, pair(aptosAdjustments(true), .79))
// prettier-ignore
const ui = officeWidths([
  561, 582, 803, 1210, 1104, 1676, 1639, 471, 618, 618, 854, 1401, 444, 819, 444, 798,
  1104, 1104, 1104, 1104, 1104, 1104, 1104, 1104, 1104, 1104, 444, 444, 1401, 1401, 1401, 918,
  1956, 1321, 1174, 1268, 1436, 1036, 1000, 1405, 1454, 545, 731, 1188, 964, 1839, 1532, 1544,
  1147, 1544, 1225, 1088, 1073, 1407, 1272, 1913, 1208, 1132, 1168, 618, 776, 618, 1401, 850,
  549, 1042, 1204, 946, 1206, 1071, 641, 1206, 1159, 496, 496, 1018, 496, 1764, 1159, 1200,
  1204, 1206, 712, 869, 694, 1159, 981, 1480, 940, 991, 926, 618, 490, 618, 1401, 1104,
  444, 469, 469, 772, 772, 1024, 2048, 1501,
], 906, pair(uiPairs))
// prettier-ignore
const uiBold = officeWidths([
  565, 670, 1010, 1213, 1178, 1776, 1740, 600, 756, 756, 932, 1448, 555, 828, 555, 908,
  1178, 1178, 1178, 1178, 1178, 1178, 1178, 1178, 1178, 1178, 555, 555, 1448, 1448, 1448, 897,
  1954, 1440, 1313, 1278, 1510, 1090, 1065, 1456, 1569, 649, 912, 1329, 1047, 1960, 1618, 1553,
  1258, 1553, 1337, 1148, 1200, 1481, 1366, 2058, 1342, 1243, 1243, 756, 893, 756, 1448, 850,
  643, 1102, 1270, 983, 1268, 1108, 785, 1268, 1233, 582, 582, 1145, 582, 1876, 1239, 1252,
  1270, 1268, 815, 901, 797, 1239, 1110, 1633, 1131, 1102, 981, 756, 668, 756, 1448, 1178,
  555, 594, 594, 1010, 1010, 1024, 2048, 1868,
], 969, pair(uiBoldPairs))
// prettier-ignore
const uiItalic = officeWidths([
  563, 653, 766, 1210, 1104, 1686, 1576, 463, 623, 623, 856, 1403, 446, 819, 446, 811,
  1104, 1104, 1104, 1104, 1104, 1104, 1104, 1104, 1104, 1104, 446, 446, 1403, 1403, 1403, 881,
  1966, 1294, 1174, 1309, 1458, 1022, 1001, 1409, 1450, 545, 709, 1228, 948, 1675, 1538, 1544,
  1178, 1544, 1192, 1018, 1077, 1411, 1286, 1903, 1210, 1135, 1167, 623, 791, 623, 1403, 850,
  715, 1110, 1110, 893, 1110, 997, 604, 1110, 1141, 530, 492, 1004, 530, 1757, 1151, 1096,
  1110, 1110, 727, 809, 662, 1143, 969, 1475, 932, 991, 926, 623, 492, 623, 1403, 1104,
  446, 432, 432, 766, 766, 1024, 2048, 1507,
], 884)
// prettier-ignore
const uiBoldItalic = officeWidths([
  563, 709, 1010, 1171, 1180, 1778, 1641, 600, 758, 758, 932, 1450, 555, 827, 555, 909,
  1180, 1180, 1180, 1180, 1180, 1180, 1180, 1180, 1180, 1180, 555, 555, 1450, 1450, 1450, 920,
  1954, 1440, 1327, 1300, 1542, 1085, 1067, 1452, 1565, 649, 907, 1333, 1049, 1781, 1636, 1554,
  1290, 1554, 1311, 1100, 1202, 1481, 1366, 2064, 1341, 1245, 1243, 758, 895, 758, 1450, 850,
  899, 1214, 1214, 946, 1214, 1065, 768, 1214, 1225, 650, 538, 1151, 650, 1866, 1225, 1178,
  1214, 1214, 819, 899, 768, 1225, 1092, 1628, 1122, 1102, 995, 758, 668, 758, 1450, 1180,
  555, 596, 596, 1010, 1010, 1024, 2048, 1872,
], 964)

// Modern Word normally leaves the Segoe UI italic cuts unkerned.
// For classic shaping keep the stronger measured pairs, including
// the exact AV and To probes used to recognize local variants.
// prettier-ignore
const uiSlant = { ...uiItalic, legacyPairsOnly: true, classicPair: pair(pairTable([
  [-360, ",‘,’,“,”.‘.’.“.”"],
  [-300, "P,P."],
  [-260, "Y.‘A“A"],
  [-240, "L’L”T,T.V.Y,"],
  [-220, "V,’c"],
  [-200, "A“L‘L“‘‘’’"],
  [-184, "To"],
  [-180, "LYTaTcTdTeTgTqW.‘d’A’J’d’e’g’o“J”A”d”e”g”o"],
  [-160, "A‘F.LTLVYaYdYgYqr,r.‘J’q“g"],
  [-140, "ATAYF,TsW,YcYeYo‘c‘e‘g‘o’s“c“d“e”s"],
  [-121, "AV"],
  [-120, "A’A”LCLGLOLQLWPAPJTmTnTpTrTuTvTwTxVJVaVdVgVqv,v.y,y.’a’,’.“,“.”,”."],
  [-100, "BTDTFJKCKGKOKQKyLUOTQTQYTATJTyTzVAVcVeVoYJk-r-"],
  [-80, "ACAGAOAQAvBYDVDYJ,J.KvLvLyOYO.PXPZQ.SvSyTCTGTOTQUJVmVnVpVrVsVuXyYAYmYnYpYrYsYucTcYf,f.w,w.‘C‘s“s"],
  [-60, "AWAyJJKwOVO,PTQVQ,RTXaXcXdXeXocVo’"],
  [60, "LArw"],
  [80, "AJA,CJLJjjr’r”"],
  [100, "KJQjqj‘T’T“T”T"],
  [120, "r‘r“"],
  [140, "f‘f“"],
  [180, "f’f”"],
])) }
// prettier-ignore
const uiBoldSlant = { ...uiBoldItalic, legacyPairsOnly: true, classicPair: pair(pairTable([
  [-380, "P,P."],
  [-260, "V.‘A“A"],
  [-242, "To"],
  [-240, "TaTcTdTeTgTqV,,‘,’,“,”.‘.“"],
  [-220, "A’A”YaY.’c”J.’.”"],
  [-200, "TmTnTpTrTuTxT.YcYdYeYgYoYqY,r.‘‘’’"],
  [-180, "AYA‘A“F,F.PATATsYAr,‘d’A’J’d’e’g’o“J”A”d”e”g”o"],
  [-160, "ATFAL‘L“VaYmYnYpYrYsYuk-o’o”‘J’q“g"],
  [-140, "D,D.LVLYL’L”PJQ.TzT,VAVcVdVeVgVoVqW,W.f,f.p‘p’p”r-v,v.y.‘c‘e‘g‘o’s“c“d“e”s"],
  [-135, "AV"],
  [-120, "J,J.LTLvTJTfTvTwTycTf-t-w.y,’a’,’.“,“.”,”."],
  [-100, "BTDTDYKCKGKOKQKyOTO,O.QTQYQ,TCTGTOTQw,"],
  [-80, "AWBYFJFaJJKvLCLGLOLQLwLyPZPaPcPdPePgPoPqStVJVmVnVpVrVsVuWAWaXyYJcYo‘o“‘C‘s“s"],
  [-60, "AQCCCGCQDVDXKwOVPTPXQVRTRcRdReRgRoRqXcXeXoZycVkap“"],
  [60, "AZLALZRJT‘T“X.rtrx"],
  [80, "A,EJK.X,cJ"],
  [100, "AJKJQjZJf‘f’f“f”k,k.rvrwry‘T’T“T”T"],
  [120, "LJXJqj"],
  [140, "r’r”"],
  [180, "r‘r“"],
])) }

const lightLigatures = new Map([
  ['ff', 1175],
  ['fi', 1057],
  ['fl', 1057],
  ['ffi', 1620],
  ['ffl', 1620],
  ['ft', 1238],
  ['tt', 1274],
  ['ti', 1109],
  ['fj', 1057],
])
// Synthetic bold adds one design unit per shaped glyph.
const lightBody = { ...light, ligatures: lightLigatures }
const lightItalic: LatinWidths = {
  ...light,
  ligatures: new Map(lightLigatures).set('ft', 1229),
  // prettier-ignore
  ascii:slant(light.ascii, {
C: 1075, O: 1325, Q: 1346, S: 912, a: 1038, b: 1038, c: 857,
d: 1038, e: 962, g: 1038, h: 1038, m: 1606, n: 1038, o: 1036,
p: 1038, q: 1038, r: 692, u: 1038, v: 886, y: 890,
}),
}

// prettier-ignore
const narrowItalic = officeWidths([
  383, 667, 675, 1020, 1038, 1641, 1234, 371, 623, 623, 1020, 1038, 506, 628, 534, 637,
  1038, 1038, 1038, 1038, 1038, 1038, 1038, 1038, 1038, 1038, 534, 507, 1038, 1038, 1038, 939,
  1667, 1096, 1143, 1303, 1280, 1038, 1013, 1322, 1322, 497, 624, 1053, 930, 1477, 1318, 1365,
  1107, 1365, 1133, 1056, 894, 1271, 1085, 1665, 1034, 1009, 949, 549, 638, 542, 1038, 852,
  1022, 993, 1052, 989, 1060, 993, 542, 903, 1037, 441, 441, 918, 486, 1600, 1037, 1032,
  1052, 1057, 630, 905, 588, 1037, 847, 1344, 832, 847, 817, 596, 946, 597, 1038, 1038,
  534, 506, 506, 876, 876, 852, 1704, 1594,
],801,pair(aptosAdjustments(false),.86))
// The bold italic cut was measured directly in Word using repeated
// characters, since CSS may select the lighter weight for both.
// prettier-ignore
const narrowBoldItalic = officeWidths([
  370, 667, 744, 1020, 1038, 1621, 1262, 393, 628, 628, 1020, 1038, 546, 629, 546, 702,
  1038, 1038, 1038, 1038, 1038, 1038, 1038, 1038, 1038, 1038, 546, 547, 1038, 1038, 1038, 945,
  1638, 1125, 1150, 1292, 1286, 1042, 1009, 1303, 1327, 548, 675, 1122, 928, 1495, 1312, 1336,
  1131, 1336, 1155, 1091, 921, 1264, 1117, 1713, 1096, 1071, 983, 607, 713, 589, 1038, 829,
  994, 1016, 1077, 1014, 1085, 1025, 598, 930, 1070, 496, 496, 978, 543, 1621, 1069, 1047,
  1079, 1085, 677, 938, 633, 1069, 904, 1386, 911, 904, 848, 631, 955, 631, 1038, 1038,
  546, 546, 546, 992, 992, 829, 1657, 1617,
],828,pair(aptosAdjustments(true),.79))

// The other UI faces use upright advances for both slants. Ebrima
// and older compatibility modes of Nirmala Text have no Latin pairs.
const ebrima = [
  { ...ui, substitutePair: undefined },
  { ...uiBold, substitutePair: undefined },
]
let consolas: LatinWidths | undefined

// Share each Aptos cut and its pair function across styled runs.
const aptosWidths: LatinWidths[] = []

export function latinWidths(
  identity: FontIdentity,
  fonts: ReadonlyMap<string, string>,
  kern: boolean,
  modern = true,
): LatinWidths | undefined {
  const { family, alias, embedded, bold, italic } = identity
  if (alias || embedded) return
  if (family === 'Century') return century
  if (family === 'Malgun Gothic' && !italic) {
    // A localized registration or CJK-only subset can lack the Latin probe.
    const name = identity.name.trim() === '맑은 고딕' ? family : '맑은 고딕'
    const cells = documentCells(fonts)
    if (
      fonts.has(name.toLowerCase()) ||
      !cells.missingCjk(identity) ||
      !cells.missingCjk({ ...identity, name })
    )
      return
    return malgunWidths[Number(bold)]
  }
  const cut = Number(bold) * 2 + Number(italic)
  if (family === 'Cambria') return cambriaWidths[cut]
  if (family === 'Aptos Display') return bold ? displayBold : display
  if (family === 'Aptos Narrow')
    return bold ? (italic ? narrowBoldItalic : narrowBold) : italic ? narrowItalic : narrow
  switch (identity.name.trim().toLowerCase()) {
    case 'calibri light':
      return italic ? lightItalic : lightBody
    case 'segoe ui':
      return italic ? (bold ? uiBoldSlant : uiSlant) : bold ? uiBold : ui
    case 'leelawadee ui':
      return bold ? uiBold : ui
    case 'nirmala text':
      return modern ? (bold ? uiBold : ui) : ebrima[Number(bold)]
    case 'ebrima':
      return ebrima[Number(bold)]
    case 'consolas': {
      const mono = romanMetrics(fonts, identity, kern)
      if (!mono) return
      const advance = mono.units('0')
      return (consolas ??= officeWidths(Array<number>(104).fill(advance), advance))
    }
  }
  if (family !== 'Aptos') return
  const metrics = romanMetrics(fonts, identity, kern)
  if (!metrics || (kern && !metrics.adjustments)) return
  const pairs = metrics.adjustments
  return (aptosWidths[cut] ??= {
    em: metrics.em,
    average: sourceMetrics.Aptos.averageWidth * metrics.em,
    ascii: Array.from({ length: 95 }, (_, i) => metrics.units(String.fromCharCode(i + 32))),
    yen: sourceMetrics.Aptos.digit * metrics.em,
    substitutePair: pairs ? (a, b) => pairs().get(String.fromCharCode(a, b)) ?? 0 : undefined,
  })
}
