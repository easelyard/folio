import notoData from './data/notoAdvances.json' with { type: 'json' }
import officeData from './data/officeAdvances.json' with { type: 'json' }
import latinData from './data/latinWidthData.json' with { type: 'json' }
import { documentCells } from './fallback.js'
import { bundledFamilies } from './family.js'
import { missingAsian } from './wordAsianWidths.js'
import { aptosWidths, aptosStyle, pairTable, romanMetrics, slant } from './romanAdvances.js'
import { sourceMetrics, type DesignCell, type FontIdentity } from './metrics.js'

type PairGroup = [number, string]
type OfficeCut = {
  style: 'serif' | 'sans' | 'script'
  cuts: number[]
  joined?: boolean
  isolated?: boolean
  deviceOnly?: boolean
  compressed?: boolean
  devicePairs?: number[]
}
type OfficeRow = [
  em: number,
  average: number,
  simulatedBold: boolean,
  widths: number[],
  pairs?: number | null,
  ligatures?: number[] | null,
  modern?: number | PairGroup[],
]
type NotoRow = [
  average: number,
  widths: number[],
  pairs: number,
  local: number[],
  av: number,
  at: number,
]

const { notoSymbols } = notoData
const notoRows = notoData.notoRows as unknown as readonly NotoRow[]
const notoPairs = notoData.notoPairs as unknown as readonly PairGroup[][]

const { clusters, joinedClusters, isolatedClusters } = officeData
const officeCuts = new Map<string, OfficeCut>(
  officeData.officeCuts as unknown as readonly [string, OfficeCut][],
)
const officeRows = officeData.officeRows as unknown as readonly OfficeRow[]
const officePairs = officeData.officePairs as unknown as readonly PairGroup[][]

const calibriLightLigatures = new Map<string, number>(
  latinData.calibriLightLigatures as unknown as readonly [string, number][],
)
const data = {
  ...latinData,
  calibriPairs: latinData.calibriPairs as unknown as PairGroup[][],
  segoeLightPairs: latinData.segoeLightPairs as unknown as [number, number, string][],
  tahomaPairs: latinData.tahomaPairs as unknown as PairGroup[],
  segoeSemiboldPairs: latinData.segoeSemiboldPairs as unknown as PairGroup[],
  calibriLightLigatures,
  calibriLightItalicLigatures: new Map(calibriLightLigatures).set('ft', 1229),
  calibriLightPairs: latinData.calibriLightPairs as unknown as PairGroup[],
  segoeDevicePairs: latinData.segoeDevicePairs as unknown as PairGroup[][],
  segoeUIPairs: latinData.segoeUIPairs as unknown as PairGroup[],
  segoeUIBoldPairs: latinData.segoeUIBoldPairs as unknown as PairGroup[],
  segoeUIItalicPairs: latinData.segoeUIItalicPairs as unknown as PairGroup[],
  segoeUIBoldItalicPairs: latinData.segoeUIBoldItalicPairs as unknown as PairGroup[],
  nirmalaPairs: latinData.nirmalaPairs as unknown as PairGroup[],
}

// Printable ASCII in native design units, independent of the substitute
// used to paint the glyphs. The first entry is an ordinary space.
export interface LatinWidths {
  readonly office?: 'serif' | 'sans' | 'script' | 'mono'
  readonly em: number
  readonly ascii: readonly number[]
  readonly average: number
  readonly yen: number
  readonly symbols?: Readonly<Record<string, number>>
  readonly simulatedBold?: boolean
  readonly ligatures?: ReadonlyMap<string, number>
  readonly separateLigatures?: 'ff' | 'fi'
  readonly legacyPairsOnly?: boolean
  readonly substitutePair?: DesignCell['classicPair']
  readonly classicPair?: DesignCell['classicPair']
  // Browser pair validation always uses the modern positioning data.
  readonly probePair?: DesignCell['classicPair']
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

// Century's curly quotes have the same advances as their ASCII forms.
// Preserve the installed face's own punctuation shaping.
const centurySubstitute: LatinWidths = {
  ...century,
  symbols: {
    '‘': century.units("'"),
    '’': century.units("'"),
    '“': century.units('"'),
    '”': century.units('"'),
  },
}

export function wordSubstituteWidths(widths: LatinWidths) {
  return widths === century ? centurySubstitute : widths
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

export function cambriaKerning(column: 1 | 2 | 3, rows = cambriaPairs) {
  let values: Map<string, number> | undefined
  return (left: number, right: number) => {
    if (!values) {
      values = new Map()
      for (const row of rows) {
        const names = row[column]
        for (let i = 0; i < names.length; i += 2) values.set(names.slice(i, i + 2), row[0] / 2048)
      }
    }
    return values.get(String.fromCharCode(left, right)) ?? 0
  }
}

const italic = cambriaKerning(2)
const adjustments = [cambriaKerning(1), italic, cambriaKerning(3), italic]
export const greekLetters = 'ΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤΥΦΧΨΩαβγδεζηθικλμνξοπρςστυφχψω'
// Unaccented Greek capitals and lowercase, including final sigma.
// prettier-ignore
const cambriaGreek = [
  [
    1276, 1252, 1098, 1220, 1178, 1101, 1406, 1338, 664, 1289, 1240, 1670,
    1394, 1171, 1338, 1381, 1163, 1122, 1214, 1244, 1608, 1170, 1603, 1391,
    1176, 1137, 1038, 1075, 909, 819, 1112, 1120, 582, 1079, 999, 1118,
    987, 829, 1087, 1233, 1090, 883, 1171, 979, 1108, 1458, 995, 1473,
    1538,
  ],
  [
    1205, 1221, 1073, 1171, 1164, 1049, 1370, 1274, 656, 1235, 1205, 1622,
    1374, 1112, 1273, 1350, 1137, 1077, 1175, 1145, 1481, 1116, 1509, 1325,
    1143, 1079, 979, 1024, 887, 854, 1094, 1112, 588, 1010, 961, 1110,
    977, 877, 1038, 1194, 1077, 861, 1135, 980, 1073, 1389, 958, 1386,
    1489,
  ],
  [
    1335, 1334, 1128, 1315, 1183, 1160, 1478, 1444, 716, 1396, 1336, 1733,
    1391, 1211, 1424, 1436, 1257, 1210, 1309, 1352, 1642, 1267, 1716, 1524,
    1268, 1231, 1157, 1169, 1009, 934, 1227, 1188, 672, 1237, 1081, 1246,
    1137, 911, 1166, 1286, 1199, 979, 1253, 1141, 1188, 1544, 1100, 1642,
    1636,
  ],
  [
    1258, 1280, 1128, 1279, 1150, 1114, 1415, 1403, 699, 1341, 1258, 1676,
    1355, 1188, 1383, 1397, 1221, 1186, 1234, 1352, 1677, 1200, 1641, 1534,
    1309, 1180, 1135, 1135, 988, 893, 1188, 1214, 672, 1227, 1081, 1221,
    1100, 829, 1106, 1343, 1178, 977, 1253, 1141, 1167, 1497, 1090, 1518,
    1569,
  ],
]

// Precomposed Greek letters normally share the advance of their
// unaccented forms. Cambria uses a separate width for initial tonos.
export const greekAccents = 'ΆΈΉΊΌΎΏΐΪΫάέήίΰϊϋόύώ'
export function greekWidths(widths: number[], capitals?: number[]) {
  const result: Record<string, number> = Object.fromEntries(
    Array.from(greekLetters, (ch, i) => [ch, widths[i]]),
  )
  for (const [i, ch] of Array.from(greekAccents).entries())
    result[ch] = capitals?.[i] ?? result[ch.normalize('NFD')[0]]
  return result
}

const cambriaTonos = [
  [1267, 1446, 1664, 922, 1507, 1594, 1391],
  [1205, 1416, 1614, 907, 1458, 1485, 1489],
  [1335, 1465, 1762, 1003, 1586, 1721, 1651],
  [1258, 1479, 1749, 1031, 1602, 1738, 1734],
]
// Regular Cambria and Cambria Math share these operator advances.
export const mathOperators: Readonly<Record<string, number>> = {
  '⇐': 1773,
  '⇒': 1773,
  '⇑': 1200,
  '⇓': 1200,
  '⇔': 2120,
  '⇕': 1200,
  '∴': 1174,
  '∵': 1174,
  '∼': 1459,
  '≃': 1530,
  '≅': 1530,
  '≔': 1915,
  '⌊': 717,
  '⌋': 717,
  '⌈': 717,
  '⌉': 717,
  '⟨': 736,
  '⟩': 736,
}
export const cambriaWidths: LatinWidths[] = cambria.map((ascii, cut) => ({
  ascii,
  em: 2048,
  // The GDI average used to scale glyphs differs for each cut.
  average: [sourceMetrics.Cambria.averageWidth * 2048, 1111, 1228, 1198][cut],
  substitutePair: adjustments[cut],
  classicPair: adjustments[cut],
  symbols: {
    ...greekWidths(cambriaGreek[cut], cambriaTonos[cut]),
    '→': 1716,
    '−': [1134, 1082, 1213, 1173][cut],
    '×': [1134, 1082, 1213, 1173][cut],
    '∆': [1220, 1171, 1315, 1288][cut],
    '‐': [680, 653, 690, 666][cut],
    '‒': [1114, 1114, 1213, 1173][cut],
    '·': [578, 494, 565, 551][cut],
    '–': 1024,
    '—': 2048,
    '•': 908,
    '○': 1230,
    ...(cut === 0
      ? {
          ...mathOperators,
          '▪': 1711,
          '◦': 1711,
          '■': 1730,
          '●': 1711,
          '▶': 1711,
        }
      : {}),
  },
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

// Batang uses one design unit of simulated bold. The proportional
// Latin widths and symbols are measured at 20 pt in Word.
// prettier-ignore
const batang: LatinWidths = {
  em: 1024,
  average: 512,
  simulatedBold: true,
  ascii: [
    341, 320, 427, 638, 574, 876, 853, 256, 386, 386, 512, 853, 299, 640, 299, 384,
    610, 610, 610, 610, 610, 610, 610, 610, 610, 610, 341, 341, 640, 640, 640, 512,
    1024, 754, 725, 725, 752, 688, 660, 758, 784, 334, 436, 764, 654, 916, 794, 754,
    670, 756, 688, 640, 768, 794, 768, 968, 704, 702, 640, 512, 1024, 512, 512, 512,
    597, 555, 590, 555, 590, 590, 374, 597, 588, 296, 299, 586, 299, 866, 584, 597,
    588, 588, 450, 532, 368, 580, 586, 828, 620, 602, 512, 512, 597, 512, 768,
  ],
  yen: 683,
  symbols: {
    '₩': 1024, '·': 341, '‘': 299, '’': 299, '“': 512, '”': 512,
    '–': 512, '—': 1024, '…': 1024,
  },
}

// BatangChe shares Batang's pitch and simulated weight. Its Latin
// characters occupy a half cell, including backslash, yen and won.
const batangChe: LatinWidths = {
  ...batang,
  ascii: Array<number>(95).fill(512),
  yen: 512,
  symbols: {
    '₩': 512,
    '·': 1024,
    '‘': 1024,
    '’': 1024,
    '“': 1024,
    '”': 1024,
    '–': 512,
    '—': 512,
    '…': 1024,
  },
}

export function missingKoreanWidths(identity: FontIdentity, fonts: ReadonlyMap<string, string>) {
  const { family, bold, italic, alias, embedded } = identity
  if (alias || embedded || italic || (family !== 'Malgun Gothic' && family !== 'Batang')) return
  const localized = family === 'Batang' ? '바탕' : '맑은 고딕'
  if (!missingAsian(identity, fonts, family, localized)) return
  return family === 'Batang' ? batang : malgunWidths[Number(bold)]
}

export function missingBatangChe(identity: FontIdentity, fonts: ReadonlyMap<string, string>) {
  if (
    !identity.alias &&
    !identity.embedded &&
    !identity.italic &&
    /^(BatangChe|바탕체)$/i.test(identity.name.trim()) &&
    missingAsian(identity, fonts, 'BatangChe', '바탕체')
  )
    return batangChe
}

type Pair = NonNullable<LatinWidths['substitutePair']>

function pair(table: () => ReadonlyMap<string, number>, scale = 1): Pair {
  return (a, b) => (table().get(String.fromCharCode(a, b)) ?? 0) * scale
}

function officeWidths(
  { widths, average }: { widths: number[]; average: number },
  substitutePair?: Pair,
  simulatedBold = false,
  units = 2048,
): LatinWidths {
  const [yen, dot, ls, rs, ld, rd, en, em, ellipsis] = widths.slice(95)
  return {
    em: units,
    average,
    ascii: widths.slice(0, 95),
    yen,
    symbols: { '·': dot, '‘': ls, '’': rs, '“': ld, '”': rd, '–': en, '—': em, '…': ellipsis },
    simulatedBold,
    substitutePair,
  }
}

// Word uses a 2048-unit edition of the Noto text faces. Keep CSS,
// aliases, embedded fonts and other local revisions on browser shaping.
const notoKerning: Pair[] = []
const notoCuts: LatinWidths[] = []
const notoLocal: LatinWidths[] = []
export function wordNotoWidths(
  identity: FontIdentity,
  fonts: ReadonlyMap<string, string>,
  modern: boolean,
  missing: boolean,
) {
  const name = identity.name.trim()
  if (identity.alias || identity.embedded || !/^Noto (Sans|Serif)$/i.test(name)) return
  const cells = documentCells(fonts)
  if (!(missing ? cells.missingLatin(identity) : cells.localFamily(name))) return
  const cut = 2 * Number(identity.bold) + Number(identity.italic)
  const serif = /Serif$/i.test(name)
  const index = (serif ? 4 : 0) + cut
  const [average, widths, group, ascii, av, at] = notoRows[index]
  const key = index + notoRows.length * Number(modern)
  const table = (notoCuts[key] ??= {
    office: serif ? 'serif' : 'sans',
    em: 2048,
    average,
    ascii: widths.slice(0, 95),
    yen: widths[95],
    symbols: Object.fromEntries(Array.from(notoSymbols, (ch, i) => [ch, widths[95 + i]])),
    substitutePair: modern ? (notoKerning[group] ??= pair(pairTable(notoPairs[group]))) : undefined,
  })
  if (missing) return table
  // Confirm every printable ASCII advance and both positioning probes
  // of the 1000-unit local edition before substituting Office metrics.
  const sample = (notoLocal[index] ??= {
    ...table,
    em: 1000,
    ascii,
    // matchesClassic probes AV and AT, in that order.
    probePair: (_left: number, right: number) => (right === 86 ? av : at) / 1000,
  })
  if (cells.matchesAscii(name, cut, sample) && cells.matchesClassic(identity, sample)) return table
}

// Common precomposed letters use the same advances as the base
// glyphs in both Calibri and Cambria. Exclude horn forms and cuts
// where the accent can widen or narrow the base.
let extended: string | undefined
export function extendedLatin() {
  if (extended !== undefined) return extended
  let letters = 'Łł'
  for (const [first, last] of [
    [0x100, 0x24f],
    [0x1e00, 0x1eff],
  ]) {
    for (let n = first; n <= last; n++) {
      const ch = String.fromCharCode(n)
      const form = ch.normalize('NFD')
      if (/^[A-Za-z]/.test(form) && !form.includes('\u031b') && !'ĎďĽľťǍȀỉ'.includes(ch))
        letters += ch
    }
  }
  return (extended = letters)
}

// Additional coverage checked at 2048 and 8192 ppem. The single-weight
// cuts add the simulated bold advance after selecting a glyph.
function officeSymbols(
  name: string,
  cut: number,
  ascii: readonly number[],
): LatinWidths['symbols'] {
  if (name === 'century gothic')
    return { '•': cut >= 2 ? 1229 : 1241, '▪': 726, '○': 1229, '◦': 726, '■': 1237, '●': 1237 }
  if (name === 'juice itc' || name === 'freestyle script') {
    const juice = name === 'juice itc'
    // Both script faces cover Latin-1. Accents retain the base
    // advance, including the additional letters of the second cut.
    const extra: Record<string, number> = {}
    const letters =
      'ÀÁÂÃÄÅÇÈÉÊËÌÍÎÏÑÒÓÔÕÖÙÚÛÜÝàáâãäåçèéêëìíîïñòóôõöùúûüýÿŠšŸ' + (juice ? 'ĆćČčĞğİŞşŽž' : '')
    for (const ch of letters) extra[ch] = ascii[ch.normalize('NFD').charCodeAt(0) - 32]
    const units = juice
      ? [
          401, 600, 717, 1073, 1141, 674, 1024, 555, 485, 629, 1141, 555, 1024, 1096, 1706, 438,
          436, 1024, 725, 834, 326, 1024, 438, 412, 629, 1079, 1079, 1079, 739, 1171, 682, 1706,
          723, 633, 793, 1014, 598, 1706, 598, 723, 1522, 723, 1683,
        ]
      : [
          536, 700, 700, 700, 1024, 847, 1024, 1543, 512, 565, 1024, 1543, 1024, 700, 700, 461, 461,
          1024, 532, 700, 423, 1024, 461, 512, 565, 1249, 1249, 1249, 750, 1302, 944, 700, 914, 901,
          564, 777, 489, 700, 475, 540, 1365, 700, 1365,
        ]
    let i = 0
    for (const ch of '¡¢£¤¦§¨©ª«¬®¯°±²³´µ¶·¸¹º»¼½¾¿ÆÐ×ØÞßæð÷øþ•€∞') extra[ch] = units[i++]
    if (juice) Object.assign(extra, { '−': 1706, Ł: 614, ł: 371 })
    extra['∙'] = extra['·']
    extra['∆'] = extra['•']
    return extra
  }
  if (name === 'bell mt') return { '•': 725 }
  if (name === 'french script mt') return { '•': 575 }
}

// Build each measured cut and its pair function once. Some italic
// requests use the same advances as an existing upright or bold cut.
const officeCache: LatinWidths[] = []
const officeKerning: Pair[] = []
function officePair(id: number, em: number) {
  return (officeKerning[id] ??= pair(pairTable(officePairs[id]), 2048 / em))
}
function measuredOffice(name: string, cut: number, modern = true) {
  const face = officeCuts.get(name)
  if (!face) return
  const index = face.cuts[cut]
  const [em, average, simulated, widths, group, liga, changes] = officeRows[index]

  const slot = modern && changes !== undefined ? index + officeRows.length : index
  if (officeCache[slot]) return officeCache[slot]
  const pairs = (id: number) => officePair(id, em)
  const probePair = typeof changes === 'number' ? pairs(changes) : undefined
  const classic = group == null ? undefined : pairs(group)
  // A numeric reference selects a complete OpenType table. Otherwise
  // the newer adjustments extend the existing Windows pairs.
  const kern =
    modern && Array.isArray(changes) && group != null
      ? pair(pairTable([...officePairs[group], ...changes]), 2048 / em)
      : ((modern ? probePair : undefined) ?? classic)
  const keys = face.isolated ? isolatedClusters : face.joined ? joinedClusters : clusters
  const ligatures = liga ? new Map(liga.map((v, i) => [keys[i], v])) : undefined
  // In Candara and Constantia a joined glyph retains its outside
  // pair adjustments. Only suppress pairs inside the ligature.
  const shaped: Pair | undefined =
    face.joined && ligatures && kern
      ? (a, b) => (a === 0x66 && ligatures.has(String.fromCharCode(a, b)) ? 0 : kern(a, b))
      : kern
  const measured = officeWidths(
    { widths, average },
    liga || probePair ? shaped : undefined,
    simulated,
    em,
  )
  return (officeCache[slot] = {
    ...measured,
    symbols: { ...measured.symbols, ...officeSymbols(name, cut, measured.ascii) },
    office: face.style,
    classicPair: liga && !face.joined ? undefined : kern,
    probePair,
    // Palatino and regular Candara drop the trailing f adjustment on ff.
    separateLigatures: face.isolated
      ? 'fi'
      : name === 'palatino linotype' || (name === 'candara' && cut === 0)
        ? 'ff'
        : undefined,
    ligatures,
  })
}

// These single-weight faces have Word text cells and verified device
// advances. Keep registered and installed cuts on their own shaping path.
export function missingOfficeWidths(
  identity: FontIdentity,
  fonts: ReadonlyMap<string, string>,
  modern: boolean,
) {
  const { name, alias, embedded, bold, italic } = identity
  if (alias || embedded) return
  const key = name.trim().toLowerCase()
  if (
    !/^(?:candara light|corbel light|gabriola|ink free)$/.test(key) ||
    !documentCells(fonts).missingLatin(identity)
  )
    return
  const widths = measuredOffice(key, 2 * Number(bold) + Number(italic), modern)
  // Corbel Light keeps its pair adjustments with OpenType enabled.
  if (modern && widths?.classicPair) return { ...widths, substitutePair: widths.classicPair }
  return widths
}

const threeCuts = new Set([0, 1, 2])

// Only use a measured style on a matching, fully loaded family.
// A missing italic can slant the upright cut, or embolden a lighter
// italic. Keep explicit aliases, embedded faces and missing weights intact.
export function registeredLatin(
  identity: FontIdentity,
  fonts: ReadonlyMap<string, string>,
  modern: boolean,
) {
  const name = identity.name.trim().toLowerCase()
  const profile = officeCuts.get(name)
  if (!profile && !identity.family?.startsWith('Aptos')) return
  const cells = documentCells(fonts)
  const family = identity.alias ?? identity.name.trim()
  if (identity.alias && (!identity.embedded || !cells.supplied.has(family))) return
  let cuts = cells.registeredCuts(family)
  // An installed three-cut family can also synthesize bold italic
  // from italic. Verify that choice and all three source cuts below.
  if (
    !cuts &&
    !identity.alias &&
    identity.bold &&
    identity.italic &&
    profile &&
    profile.cuts[1] !== profile.cuts[2] &&
    profile.cuts[2] === profile.cuts[3] &&
    cells.localFamily(family) &&
    cells.matchesAscii(family, 3, measuredOffice(name, 1, modern)!)
  )
    cuts = threeCuts
  if (!cuts?.has(0)) return
  // Three supplied Aptos cuts identify both weights and both styles.
  // Only fill the remaining cut after checking all three pair tables.
  const partialAptos = !profile && !!identity.alias && cuts.size === 3
  // Allow synthetic italics only when both upright weights are present.
  // Some one-weight families share the same advances across several cuts.
  const partial = cuts.has(2) && !cuts.has(3)
  for (let cut = 1; cut < 4; cut++) {
    if (partialAptos || cuts.has(cut)) continue
    if (!profile) return
    if (partial && cut % 2) continue
    if (profile.cuts.indexOf(profile.cuts[cut]) === cut) return
  }
  const own = { ...identity, alias: undefined, embedded: undefined }
  const requested = Number(identity.bold) * 2 + Number(identity.italic)
  const widths = latinWidths(own, fonts, false, modern)
  if (!widths || (widths.simulatedBold && (cuts.has(2) || cuts.has(3)))) return
  for (const cut of cuts) {
    const style = { bold: cut >= 2, italic: !!(cut % 2) }
    const face = profile
      ? measuredOffice(name, cut, modern)
      : aptosWidths({ ...own, ...style }, modern)
    if (!face || !cells.matchesAscii(family, cut, face)) return
    if (partialAptos && !cells.matchesClassic({ ...identity, ...style }, face, true)) return
  }
  if (partialAptos) {
    const fallback = !cuts.has(requested)
    if (fallback && identity.bold && !identity.embedded?.syntheticBold) return
    return { widths, fallback }
  }
  let source = requested
  if (!cuts.has(source))
    source = identity.italic && cuts.has(1) ? 1 : Number(identity.bold && cuts.has(2)) * 2
  const fallback = profile && profile.cuts[source] !== profile.cuts[requested]
  return { widths, fallback }
}

// A partial installation may resolve an italic request to its upright
// cut. When Windows slants bold, browsers can instead embolden italic.
export function officeStyle(
  identity: FontIdentity,
  fonts: ReadonlyMap<string, string>,
  widths: LatinWidths,
  kern: boolean,
  modern: boolean,
  scaled: boolean,
  registered?: ReturnType<typeof registeredLatin>,
) {
  if (registered) {
    if (registered.fallback) return 'fallback'
    if (
      (!widths.office || widths.probePair || (widths.classicPair && widths.substitutePair)) &&
      (!kern || documentCells(fonts).matchesClassic(identity, widths, true))
    )
      return 'verified'
    return 'exact'
  }
  // Installed cuts keep browser shaping unless every printable advance
  // and both AV and To match. Probe the browser's normal pair values
  // even when classic Word selects a different pair table.
  if (kern && wordKernedWidths(identity, modern) === widths) {
    const cells = documentCells(fonts)
    const cut = 2 * Number(identity.bold) + Number(identity.italic)
    const sample = {
      ...widths,
      classicPair:
        widths === wordUI[0] ? ui.substitutePair : (widths.classicPair ?? widths.substitutePair),
    }
    if (
      cells.localFamily(identity.name) &&
      cells.matchesAscii(identity.name, cut, widths, true) &&
      cells.matchesClassic(identity, sample)
    )
      return 'verified'
    return
  }
  // Word uses Segoe UI for the Variable name. The verified local cut
  // has a narrow digit 1 and uses upright advances even in italic.
  if (
    !widths.office &&
    /^Segoe UI Variable$/i.test(identity.name.trim()) &&
    documentCells(fonts).matchesOffice(
      identity,
      identity.bold ? uiBold : ui,
      identity.bold ? 891 : 776,
    )
  )
    return 'fallback'
  // Bold synthesis on some hosts widens every visible glyph.
  // Match the actual fixed-pitch cut before using Word's simulation.
  if (
    widths === lucidaConsole &&
    (identity.bold || scaled) &&
    documentCells(fonts).matchesOffice({ ...identity, bold: false }, widths)
  )
    return 'fallback'
  // Some hosts synthesize every Typewriter style from its regular
  // cut. Preserve actual local glyphs and all CSS replacements.
  if (identity.family === 'Lucida Sans Typewriter') {
    const cells = documentCells(fonts)
    if (!cells.matchesOffice(identity, widths)) return
    const symbols = ['¯', '·', '№'].filter((ch) => cells.missingSymbol(identity, ch))
    if (symbols.length) return { symbols, widths }
    return
  }
  // A matching Aptos cut has equal-width ligatures even without kerning.
  if (
    !kern &&
    modern &&
    widths.ligatures &&
    identity.family?.startsWith('Aptos') &&
    documentCells(fonts).matchesOffice(identity, widths)
  )
    return 'verified'
  if ((!identity.italic && !kern && !scaled) || widths.office === 'mono') return
  // Binary and older Word runs use unkerned Nirmala advances.
  // For modern kerning verify both the cut and its pair positions.
  if (
    nirmalaCuts.has(identity.name.trim().toLowerCase()) ||
    (identity.family === 'Cambria' && modern && scaled)
  ) {
    const cells = documentCells(fonts)
    if (
      modern && kern
        ? cells.matchesClassic(identity, widths)
        : cells.matchesOffice(identity, widths)
    )
      return 'verified'
  }
  if (!widths.office) return aptosStyle(identity, fonts, kern, modern)
  const cells = documentCells(fonts)
  if (
    (widths.probePair || (widths.classicPair && widths.substitutePair)) &&
    kern &&
    cells.matchesClassic(identity, widths)
  )
    return 'verified'
  if (cells.matchesOffice(identity, widths)) return 'exact'
  if (!identity.italic) return
  const name = identity.name.trim().toLowerCase()
  const upright = identity.bold ? 2 : 0
  const cuts = officeCuts.get(name)?.cuts
  if (!cuts) return
  const other = measuredOffice(name, cuts[upright] === cuts[upright + 1] ? 1 : upright)
  if (other && other !== widths && cells.matchesOffice(identity, other)) return 'fallback'
}

// Synthetic bold adds one design unit per shaped glyph.
const light = officeWidths(data.calibriLight, pair(pairTable(data.calibriLightPairs)), true)
const lightBody = { ...light, ligatures: data.calibriLightLigatures }
const lightItalic: LatinWidths = {
  ...light,
  ascii: slant(light.ascii, data.calibriLightItalic),
  ligatures: data.calibriLightItalicLigatures,
}

// Segoe UI Light has two real cuts. Both share the same device
// advances with their corresponding simulated bold style.
const lightPair = (style: 0 | 1) =>
  pair(pairTable(data.segoeLightPairs.map((p) => [p[style], p[2]])))
const segoeLight = officeWidths(data.segoeLight, lightPair(0), true)
const segoeLightItalic = officeWidths(data.segoeLightItalic, lightPair(1), true)
const tahoma = officeWidths(data.tahoma, pair(pairTable(data.tahomaPairs)))
const tahomaBold = officeWidths(data.tahomaBold)
// Microsoft Sans Serif shares Arial's printable ASCII except for five glyphs.
// prettier-ignore
const microsoftSans = officeWidths(
  {
    average: 901,
    widths: [
      ...slant(data.arialAscii[0], { ' ': 544, _: 1130, i: 467, j: 467, l: 467 }),
      1139, 569, 455, 455, 682, 682, 600, 1200, 1158,
    ],
  },
  undefined,
  true,
)

const uiSemibold = {
  ...data.segoeSemibold,
  substitutePair: pair(pairTable(data.segoeSemiboldPairs)),
}

// Complex-script runs using a simulated slant retain the upright advances.
export function wordRtlWidths(semibold: boolean, widths?: LatinWidths) {
  return semibold ? uiSemibold : widths === lightItalic ? lightBody : widths
}

const ui = officeWidths(data.segoeUI, pair(pairTable(data.segoeUIPairs)))
const uiBold = officeWidths(data.segoeUIBold, pair(pairTable(data.segoeUIBoldPairs)))
// Modern Word normally leaves Segoe UI italics unkerned. Keep the
// measured pairs for classic shaping and local variant checks.
const uiSlant = {
  ...officeWidths(data.segoeUIItalic),
  legacyPairsOnly: true,
  classicPair: pair(pairTable(data.segoeUIItalicPairs)),
}
const uiBoldSlant = {
  ...officeWidths(data.segoeUIBoldItalic),
  legacyPairsOnly: true,
  classicPair: pair(pairTable(data.segoeUIBoldItalicPairs)),
}

// Simulated bold shares the base advance before the host adds a stroke.
const windowsSans = new Map<string, LatinWidths[]>([
  ['segoe ui light', [segoeLight, segoeLightItalic, segoeLight, segoeLightItalic]],
  ['microsoft sans serif', [microsoftSans, microsoftSans, microsoftSans, microsoftSans]],
  ['tahoma', [tahoma, tahoma, tahomaBold, tahomaBold]],
])
const segoeCuts = [ui, uiSlant, uiBold, uiBoldSlant]
const segoePairs = data.segoeDevicePairs.map((groups) => pair(pairTable(groups)))

// Word also uses the punctuation pairs for the corresponding glyphs.
// PowerPoint keeps only the pairs exposed for the specific code points.
function wordPairs(device: Pair, extra: [number, string][]): Pair {
  const punctuation = pair(pairTable(extra))
  return (a, b) => device(a, b) || punctuation(a, b)
}

// Measured at 2048 px and checked against native Word advances.
// prettier-ignore
const wordSegoe = [
  wordPairs(segoePairs[0], [[233, '(j'], [141, 'f)'], [-102, 'f-'], [-139, 'k-'], [-129, 'r-'], [-113, 't-']]),
  wordPairs(segoePairs[1], [[-41, 'f-'], [-92, 'k-r-'], [2, 't-']]),
  wordPairs(segoePairs[2], [[190, '(j'], [78, 'f)'], [-82, 'f-'], [-113, 'k-'], [-102, 'r-'], [-92, 't-']]),
  wordPairs(segoePairs[3], [[-117, 'f-'], [-160, 'k-'], [-147, 'r-'], [-129, 't-']]),
]
// prettier-ignore
const wordLight = wordPairs(segoeLight.substitutePair!, [[354, '(j'], [215, 'f)'], [-156, 'f-'], [-211, 'k-'], [-197, 'r-'], [-172, 't-']])
// Modern Segoe UI Light changes only the pair Yo.
const modernLight: Pair = (a, b) => (a === 89 && b === 111 ? -150 / 2048 : wordLight(a, b))
// prettier-ignore
const wordSlant = wordPairs(segoeLightItalic.substitutePair!, [[-63, 'f-'], [-88, 'k-'], [-82, 'r-'], [-72, 't-']])
// prettier-ignore
const wordTahoma = wordPairs(tahoma.substitutePair!, [[-55, 'F;'], [-190, 'T;Y;'], [-76, 'V;W;']])

// Modern Word leaves Segoe UI italics unkerned. Tahoma has only
// classic pairs, which tracking or disabled ligatures can restore.
const wordUI = segoeCuts.map((face, cut) => ({
  ...face,
  classicPair: wordSegoe[cut],
  substitutePair: cut === 2 ? wordSegoe[cut] : undefined,
}))
const lightClassic = { ...segoeLight, substitutePair: wordLight }
const lightModern = { ...segoeLight, substitutePair: modernLight }
const lightSlant = {
  ...segoeLightItalic,
  substitutePair: undefined,
  legacyPairsOnly: true,
  classicPair: wordSlant,
}
const classicTahoma = { ...tahoma, substitutePair: undefined, classicPair: wordTahoma }

export function wordKernedWidths(identity: FontIdentity, modern: boolean): LatinWidths | undefined {
  if (identity.alias || identity.embedded) return

  const { name, bold, italic } = identity
  switch (name.trim().toLowerCase()) {
    case 'segoe ui':
      if (modern && !bold && !italic) return
      return wordUI[Number(bold) * 2 + Number(italic)]
    case 'segoe ui light':
      return italic ? lightSlant : modern ? lightModern : lightClassic
    case 'tahoma':
      if (!bold) return classicTahoma
  }
}

// Both Nirmala families reuse Segoe UI's upright Latin advances.
// They have different GDI averages but identical modern kerning.
const nirmalaPair = pair(pairTable(data.nirmalaPairs))
function nirmala(regular: number, bold: number) {
  const classic = [
    { ...ui, average: regular, substitutePair: undefined },
    { ...uiBold, average: bold, substitutePair: undefined },
  ]
  return {
    classic,
    modern: classic.map((cut) => ({
      ...cut,
      substitutePair: nirmalaPair,
      classicPair: nirmalaPair,
    })),
  }
}
const nirmalaCuts = new Map([
  ['nirmala ui', nirmala(1991, 2178)],
  ['nirmala text', nirmala(1950, 2130)],
])

export function nirmalaWidths({ name, bold, alias, embedded }: FontIdentity, modern = false) {
  if (alias || embedded) return
  const cuts = nirmalaCuts.get(name.trim().toLowerCase())
  if (cuts) return (modern ? cuts.modern : cuts.classic)[Number(bold)]
}

const ebrima = [
  { ...ui, substitutePair: undefined },
  { ...uiBold, substitutePair: undefined },
]

// All four styles keep a full cell for printable Latin-1 and the
// punctuation they cover. Leave soft hyphens to the line breaker.
function fixedLatin(advance: number, extra = '', overrides?: Record<string, number>): LatinWidths {
  const symbols: Record<string, number> = {}
  for (let n = 0xa1; n <= 0xff; n++) if (n !== 0xad) symbols[String.fromCharCode(n)] = advance
  for (const ch of '–—‘’‚“”„†‡•…‰‹›€∙√∞≈≠≤≥' + extra) symbols[ch] = advance
  return {
    office: 'mono',
    em: 2048,
    average: advance,
    ascii: Array<number>(95).fill(advance),
    yen: advance,
    symbols: Object.assign(symbols, overrides),
  }
}
const codeMarks = greekLetters + '℮ƒ∆‐―‗‛․′″‼₩←↑→↓↔↕−■□▲○●◦№'
// Cascadia includes Extended-A and Vietnamese letters but only
// a subset of the remaining precomposed accented letters.
let cascadia: LatinWidths | undefined
function cascadiaWidths() {
  if (cascadia) return cascadia
  const extra = 'ǦǧǪǫǰǺǻȘșȚțȞȟȲȳḤḥḰḲḳḴḵḶḷḺḻṈṉṐṑṒṓṚṛṢṣṮẀẁẂẃẄẅ'
  const letters = Array.from(extendedLatin()).filter(
    (ch) => ch < '\u0180' || ch >= '\u1ea0' || extra.includes(ch),
  )
  return (cascadia = fixedLatin(1200, codeMarks + '‑△◆◇✓◎' + letters.join('')))
}
const lucidaConsole = { ...fixedLatin(1234, '―‗‼←↑→↓↔↕−■▲○№'), simulatedBold: true }
// Only Typewriter Italic includes the macron and middle dot.
// Word takes both from Calibri for the other three styles.
// The numero sign comes from Cambria Math, with a simulated bold unit.
const typewriter = [
  fixedLatin(1234, 'ŠšŸƒ∆', { '¯': 807, '·': 517, '№': 2127 }),
  fixedLatin(1234, 'ŠšŸƒ∆', { '№': 2127 }),
  fixedLatin(1234, 'ŠšŸƒ∆', { '¯': 799, '·': 548, '№': 2128 }),
]
let consolas: LatinWidths | undefined

const romanWidths: LatinWidths[] = []

// Device layout can differ from the browser when synthesizing a
// style or choosing between Windows and OpenType pair positioning. Only
// substitute a verified cut, retaining custom faces and incomplete subsets.
function matchesDeviceCut(
  identity: FontIdentity,
  fonts: ReadonlyMap<string, string>,
  table: LatinWidths,
  kern: boolean,
  grid: boolean,
) {
  const { alias, name, bold, italic } = identity
  const key = name.trim().toLowerCase()
  const face = officeCuts.get(key)
  const cut = Number(bold) * 2 + Number(italic)
  const slant =
    italic &&
    face &&
    face.cuts[0] !== face.cuts[1] &&
    (face.devicePairs !== undefined || (bold && face.cuts[2] === face.cuts[3]))
  const fixed = bold && table === lucidaConsole
  const nirmala = kern && nirmalaCuts.get(key)
  // A 2048 px canvas probe can round decimal design widths either
  // side of a device half step. Verify the cut before placing unkerned
  // glyphs on the original grid. Keep shaped pairs on the usual path.
  const decimal = !kern && (table.em === 1000 || table.em === 2000)
  // Cambria also has measured cuts outside the shared Office table.
  const projected = grid
    ? face || identity.family === 'Cambria'
    : face && (decimal || face.deviceOnly || face.devicePairs || (face.compressed && bold))
  if (!slant && !fixed && !nirmala && !projected && !(kern && table.probePair)) return false
  const cells = documentCells(fonts)
  const target = alias ?? name.trim()
  const local = !alias && cells.localFamily(target)
  if (grid && (!local || !projected)) return false
  const matches = (style: number, widths: LatinWidths) =>
    cells.matchesAscii(target, style, widths, true)
  if (!local) {
    const cuts = cells.registeredCuts(target)
    if (!cuts?.has(0) || (table.simulatedBold ? cuts.has(2) || cuts.has(3) : !cuts.has(2)))
      return false
    if (table.simulatedBold && face && face.cuts[0] !== face.cuts[1] && !cuts.has(1)) return false
    for (const style of cuts) {
      const required = face
        ? measuredOffice(key, style, false)
        : nirmala
          ? nirmala.classic[Number(style >= 2)]
          : table
      if (!required || !matches(style, required)) return false
    }
  }
  if (slant) {
    // The browser may embolden the italic in a three-cut family or
    // slant an upright face in a family with separate italic advances.
    const source = face.cuts[2] === face.cuts[3] ? 1 : cut - 1
    const other = measuredOffice(key, source, false)!
    if (other !== table && cells.matchesAdvances(target, bold, italic, other)) {
      if (!matches(source, other) || !matches(cut, other)) return false
      return source !== 1 || matches(2, table)
    }
  }
  // Some hosts expand every visible glyph when synthesizing a bold
  // monospaced cut. Require the corresponding unmodified regular cut.
  if (
    fixed &&
    matches(cut - 2, table) &&
    cells.matchesAscii(target, cut, table, true, Math.round(table.em / 50))
  )
    return true
  if (!matches(cut, table)) return false
  return (
    !(nirmala || (kern && table.probePair)) ||
    cells.matchesClassic(identity, (nirmala && nirmala.modern[Number(bold)]) || table, !local)
  )
}

// Unshaped device text uses a cut's original design advances. Keep
// the requested simulation separate so hosts can apply it at their
// own resolution before adding tracking and pair adjustments. Hosts
// opt in separately to measured cuts that match an available face.
export function deviceLatinWidths(
  identity: FontIdentity,
  fonts: ReadonlyMap<string, string>,
  kern = false,
  verified: boolean | 'grid' = false,
) {
  const { family, name, alias, embedded, bold, italic } = identity
  if (family === 'Malgun Gothic' || family === 'Batang') return
  if (
    (alias || embedded) &&
    !(verified && alias && embedded && documentCells(fonts).supplied.has(alias))
  )
    return
  const key = name.trim().toLowerCase()
  const cut = Number(bold) * 2 + Number(italic)
  // PowerPoint uses Windows pairs even when the browser has different
  // OpenType positioning. Require a match across all printable ASCII
  // advances for an installed cut. Custom registrations keep their shaping.
  if (verified === true && !alias) {
    const segoe = key === 'segoe ui'
    const profile = segoe ? segoeCuts[cut] : windowsSans.get(key)?.[cut]
    if (profile) {
      const cells = documentCells(fonts)
      if (
        !cells.missingLatin(identity) &&
        !(cells.localFamily(name) && cells.matchesAscii(name, cut, profile, true))
      )
        return
      const adjustment = segoe ? segoePairs[cut] : profile.substitutePair
      return deviceProfile(profile, bold, kern ? adjustment : undefined, false)
    }
  }
  const face = officeCuts.get(key)
  const own = alias ? { ...identity, alias: undefined, embedded: undefined } : identity
  const table = face ? measuredOffice(key, cut, false) : latinWidths(own, fonts, kern, false)
  if (!table) return
  if (alias || !documentCells(fonts).missingLatin(identity)) {
    if (!verified || !matchesDeviceCut(identity, fonts, table, kern, verified === 'grid')) return
  }
  const group = face?.devicePairs?.[cut]
  let adjustment: Pair | undefined
  // Lato's measured OpenType pairs do not apply to classic positioning.
  if (kern && key !== 'lato')
    adjustment =
      group === undefined
        ? (table.classicPair ?? table.substitutePair)
        : officePair(group, table.em)
  return deviceProfile(table, bold, adjustment, !!face?.compressed || key === 'calibri light')
}

// Adapt design advances to the common device layout and paint path.
export function deviceProfile(
  table: LatinWidths,
  bold: boolean,
  pair: Pair | undefined,
  compressed: boolean,
) {
  return {
    em: table.em,
    simulatedBold: bold && !!table.simulatedBold,
    compressed: bold && compressed,
    units(ch: string) {
      if (ch.length !== 1) return 0
      if (ch === '¥') return table.yen
      if (ch === '\u00a0') return table.ascii[0]
      return table.ascii[ch.charCodeAt(0) - 32] ?? table.symbols?.[ch] ?? 0
    },
    pair,
    positioned: table.probePair,
  }
}

const calibriAscii = data.calibriBases.map((letters, cut) => {
  const marks = data.calibriPunctuation[cut >> 1]
  const ascii = [
    ...marks.slice(0, 16),
    ...Array<number>(10).fill(sourceMetrics.Calibri.digit * 2048),
    ...marks.slice(16, 23),
    ...letters.slice(0, 26),
    ...marks.slice(23, 29),
    ...letters.slice(26),
    ...marks.slice(29),
  ]
  if (cut % 2) {
    // Forward and backward slashes are the only slanted exceptions.
    ascii[47 - 32] = cut === 1 ? 794 : 889
    ascii[92 - 32] = cut === 1 ? 787 : 870
  }
  return ascii
})

// Widths of complete clusters in distributed text. Keep the same
// four cuts as calibriAscii, with pair kerning disabled.
const calibriClusters = [
  'ff',
  'fi',
  'fj',
  'fl',
  'ft',
  'ffi',
  'ffl',
  'ti',
  'tt',
  'fb',
  'fh',
  'fk',
  'ffb',
  'ffh',
  'ffj',
  'ffk',
  'fft',
  'tti',
  'ttf',
  'tf',
]
// prettier-ignore
const calibriAdvances = [
  [1195, 1084, 1084, 1084, 1261, 1654, 1654, 1141, 1299, 1690, 1691, 1545, 2261, 2261, 1654, 2115, 1832, 1753, 1867, 1254],
  [1195, 1084, 1084, 1084, 1252, 1654, 1654, 1141, 1299, 1668, 1667, 1545, 2238, 2237, 1655, 2115, 1823, 1753, 1867, 1254],
  [1230, 1135, 1135, 1135, 1302, 1718, 1718, 1199, 1344, 1730, 1730, 1613, 2313, 2313, 1718, 2197, 1886, 1832, 1930, 1296],
  [1230, 1135, 1135, 1135, 1293, 1718, 1718, 1199, 1344, 1713, 1711, 1613, 2296, 2293, 1719, 2197, 1877, 1832, 1930, 1296],
]

// Prefer an available metric-compatible substitute or a bundled face.
function calibriFallback(identity: FontIdentity, fonts: ReadonlyMap<string, string>) {
  return (
    !bundledFamilies.has(fonts) &&
    !fonts.has('carlito') &&
    documentCells(fonts).missingLatin({ ...identity, name: 'Carlito' })
  )
}

const calibriProfiles: LatinWidths[] = []

export function missingCalibri(identity: FontIdentity, fonts: ReadonlyMap<string, string>) {
  if (
    identity.alias ||
    identity.embedded ||
    identity.name.trim().toLowerCase() !== 'calibri' ||
    !documentCells(fonts).missingLatin(identity) ||
    !calibriFallback(identity, fonts)
  )
    return
  const cut = Number(identity.bold) * 2 + Number(identity.italic)
  const existing = calibriProfiles[cut]
  if (existing) return existing
  const adjust = pair(pairTable(data.calibriPairs[cut]))
  return (calibriProfiles[cut] = {
    em: 2048,
    ascii: calibriAscii[cut],
    yen: 1038,
    symbols: { '·': identity.bold ? 548 : 517 },
    average: identity.bold ? 1098 : sourceMetrics.Calibri.averageWidth * 2048,
    ligatures: new Map(calibriClusters.map((t, i) => [t, calibriAdvances[cut][i]])),
    classicPair: adjust,
    // Joining ff and tt replaces their internal pair adjustment.
    substitutePair: (a, b) => (a === b && (a === 0x66 || a === 0x74) ? 0 : adjust(a, b)),
  })
}

// Use the known pair adjustments where available, otherwise nominal
// advances. The substitute's kerning belongs to its own outlines.
// A registered fallback or a caller-provided CSS subset has priority.
export function missingLatinWidths(
  identity: FontIdentity,
  fonts: ReadonlyMap<string, string>,
  kern: boolean,
) {
  const { name, bold, italic, alias, embedded } = identity
  if (alias || embedded) return
  const cells = documentCells(fonts)
  const cut = Number(bold) * 2 + Number(italic)
  let row: readonly number[]
  switch (name.trim().toLowerCase()) {
    case 'calibri':
      if (!calibriFallback(identity, fonts)) return
      row = calibriAscii[cut]
      break
    case 'arial':
      row = data.arialAscii[Number(bold)]
      break
    case 'times new roman':
      row = data.timesAscii[cut]
      break
    default: {
      const metrics = deviceLatinWidths(identity, fonts, kern)
      if (!metrics || metrics.compressed || metrics.simulatedBold) return
      return metrics
    }
  }
  if (cells.missingLatin(identity))
    return { em: 2048, units: (ch: string) => row[ch.charCodeAt(0) - 32] ?? 0, pair: undefined }
}

export function latinWidths(
  identity: FontIdentity,
  fonts: ReadonlyMap<string, string>,
  kern: boolean,
  modern = true,
): LatinWidths | undefined {
  const { family, alias, embedded, bold, italic } = identity
  if (alias || embedded) return
  if (family === 'Century') return century
  if (family === 'Malgun Gothic' || family === 'Batang') return missingKoreanWidths(identity, fonts)
  const cut = Number(bold) * 2 + Number(italic)
  if (family === 'Cambria') return cambriaWidths[cut]
  const aptos = aptosWidths(identity, modern)
  if (aptos) return aptos
  const name = identity.name.trim().toLowerCase()
  const measured = windowsSans.get(name)
  if (measured) return documentCells(fonts).missingLatin(identity) ? measured[cut] : undefined
  switch (name) {
    case 'calibri light':
      return italic ? lightItalic : lightBody
    case 'cascadia code':
    case 'cascadia mono':
      return cascadiaWidths()
    case 'lucida console':
      return lucidaConsole
    case 'lucida sans typewriter':
      return typewriter[bold ? 2 : Number(italic)]
    case 'segoe ui variable':
    case 'segoe ui':
      return segoeCuts[cut]
    case 'leelawadee ui':
      return bold ? uiBold : ui
    case 'ebrima':
      return ebrima[Number(bold)]
    case 'consolas': {
      const mono = romanMetrics(fonts, identity, kern)
      if (!mono) return
      return (consolas ??= fixedLatin(mono.units('0'), codeMarks + '‒‖‟‽' + extendedLatin()))
    }
  }
  if (nirmalaCuts.has(name)) return nirmalaWidths(identity, modern)
  const unicode = name === 'lucida sans unicode'
  if (!unicode && family !== 'Verdana') {
    if (officeCuts.get(name)?.deviceOnly) return
    const widths = measuredOffice(name, cut, modern)
    // Lato positions pairs only in the modern shaping path.
    if (widths && !modern && name === 'lato') return { ...widths, substitutePair: undefined }
    return widths
  }
  const metrics = romanMetrics(fonts, identity, kern)
  if (!metrics) return
  const index = unicode ? 4 : cut
  if (romanWidths[index]) return romanWidths[index]
  // The slanted cuts share their weight's GDI average. Lucida Sans
  // Unicode uses the digit width for both yen and middle dot.
  const average = unicode ? 1003 : bold ? 1163 : sourceMetrics.Verdana.averageWidth * metrics.em
  const ascii = Array.from({ length: 95 }, (_, i) => metrics.units(String.fromCharCode(i + 32)))
  const symbols = Array.from(unicode ? '00‘’“”–—…' : '0.‘’“”–—…', (ch) => metrics.units(ch))
  return (romanWidths[index] = officeWidths(
    { average, widths: [...ascii, ...symbols] },
    metrics.adjustments && pair(metrics.adjustments),
    metrics.simulatedBold,
  ))
}
