import aptosData from './data/aptosAdvances.json' with { type: 'json' }
import { documentCells } from './fallback.js'
import type { FontIdentity } from './metrics.js'

const { aptosSymbols, aptosClusters } = aptosData
const aptosRows = aptosData.aptosRows as unknown as readonly [number, number[], number[]][]
const aptosPairs = aptosData.aptosPairs as unknown as readonly [string, string, number[]][]

// Nominal widths in 2048 units per em, measured in the browser with
// optional ligatures and kerning disabled. Printable ASCII comes first,
// followed by the characters below. For the two precomposed ligatures
// absent from YaHei, PowerPoint measurements match Arial.
const extra = '°\u00a0–—‘’“”•…ﬁﬂ'

// prettier-ignore
const yahei = [
  606, 640, 892, 1307, 1201, 1822, 1782, 525, 684, 684, 932, 1519, 493, 886, 493, 875,
  1201, 1201, 1201, 1201, 1201, 1201, 1201, 1201, 1201, 1201, 493, 493, 1519, 1519, 1519, 989,
  2112, 1441, 1285, 1370, 1560, 1126, 1088, 1523, 1584, 602, 811, 1300, 1051, 2001, 1665, 1669,
  1253, 1669, 1337, 1182, 1174, 1529, 1385, 2084, 1321, 1236, 1270, 684, 852, 684, 1519, 918,
  604, 1132, 1308, 1027, 1310, 1162, 710, 1310, 1261, 545, 547, 1115, 545, 1919, 1262, 1302,
  1308, 1310, 782, 948, 763, 1262, 1075, 1617, 1038, 1084, 1007, 684, 551, 684, 1519, 835,
  606, 1106, 2212, 2048, 2048, 2048, 2048, 900, 1666, 1024, 1024,
]

// prettier-ignore
const yaheiBold = [
  610, 714, 1067, 1311, 1263, 1907, 1866, 631, 798, 798, 998, 1559, 585, 894, 585, 968,
  1263, 1263, 1263, 1263, 1263, 1263, 1263, 1263, 1263, 1263, 585, 585, 1559, 1559, 1559, 971,
  2109, 1540, 1400, 1379, 1621, 1171, 1143, 1567, 1682, 687, 963, 1419, 1120, 2106, 1737, 1676,
  1346, 1676, 1430, 1232, 1281, 1590, 1464, 2204, 1434, 1328, 1332, 798, 951, 798, 1559, 918,
  683, 1183, 1364, 1058, 1361, 1192, 830, 1361, 1322, 606, 618, 1221, 606, 2011, 1327, 1346,
  1364, 1361, 868, 1011, 848, 1327, 1182, 1744, 1198, 1176, 1052, 798, 699, 798, 1559, 839,
  610, 1106, 2212, 2048, 2048, 2048, 2048, 900, 1972, 1251, 1251,
]

// Keep stable views for the document's per-cut verification cache.
export const yaheiMarks = '·▪•–—‘’“”…'
const yaheiCuts = [yahei, yaheiBold].map((row, bold) => ({
  em: 2048,
  ascii: row.slice(0, 95),
  marks: Array.from(yaheiMarks, (ch) => {
    if (ch === '▪') return bold ? 782 : 783
    // The middle dot matches a period in regular and a bullet in bold.
    if (ch === '·') ch = bold ? '•' : '.'
    return ch === '.' ? row[14] : row[95 + extra.indexOf(ch)]
  }),
}))

// All four Arial Black styles gave the same widths and pair deltas at
// 1024 and 2048 px. Both regular and bold requests select weight 900.
// prettier-ignore
const arialBlack = [
  683, 682, 1024, 1352, 1366, 2048, 1821, 569, 797, 797, 1139, 1352, 682, 682, 682, 569,
  1366, 1366, 1366, 1366, 1366, 1366, 1366, 1366, 1366, 1366, 682, 682, 1352, 1352, 1352, 1251,
  1516, 1593, 1593, 1593, 1593, 1479, 1366, 1706, 1706, 797, 1366, 1706, 1366, 1933, 1706, 1706,
  1479, 1706, 1593, 1479, 1479, 1706, 1593, 2048, 1593, 1593, 1479, 797, 569, 797, 1352, 1024,
  682, 1366, 1366, 1366, 1366, 1366, 797, 1366, 1366, 682, 682, 1366, 682, 2048, 1366, 1366,
  1366, 1366, 909, 1251, 909, 1366, 1251, 1933, 1366, 1251, 1139, 797, 569, 797, 1352, 819,
  683, 1024, 2048, 569, 569, 1024, 1024, 1024, 2048, 1366, 1366, 1366, 683,
]
const arialBlackExtra = extra + '¥·'

// prettier-ignore
const lucida = [
  648, 648, 765, 1295, 1295, 1369, 1428, 469, 666, 666, 987, 1628, 648, 1185, 648, 1074,
  1295, 1295, 1295, 1295, 1295, 1295, 1295, 1295, 1295, 1295, 648, 648, 1628, 1628, 1628, 864,
  1758, 1413, 1178, 1417, 1534, 1110, 1098, 1480, 1505, 590, 637, 1337, 1092, 1764, 1513, 1591,
  1132, 1591, 1295, 1103, 1295, 1419, 1339, 1752, 1282, 1276, 1238, 666, 1074, 666, 1295, 1024,
  1258, 1131, 1289, 1049, 1289, 1141, 753, 1277, 1271, 592, 623, 1197, 592, 1912, 1271, 1258,
  1289, 1289, 838, 1044, 766, 1271, 1060, 1578, 1256, 1070, 1174, 666, 765, 666, 1295, 567,
  648, 1024, 2048, 648, 648, 765, 765, 1295, 2048, 1320, 1326,
]

// Only a few letters change width in the italic Verdana faces.
export function slant(base: readonly number[], changes: Record<string, number>) {
  const widths = base.slice()
  for (const [ch, units] of Object.entries(changes)) widths[ch.charCodeAt(0) - 32] = units
  return widths
}

// prettier-ignore
const verdana = [
  720, 806, 940, 1676, 1302, 2204, 1488, 550, 930, 930, 1302, 1676, 745, 930, 745, 930,
  1302, 1302, 1302, 1302, 1302, 1302, 1302, 1302, 1302, 1302, 930, 930, 1676, 1676, 1676, 1117,
  2048, 1400, 1404, 1430, 1578, 1295, 1177, 1588, 1539, 862, 931, 1419, 1140, 1726, 1532, 1612,
  1235, 1612, 1424, 1400, 1262, 1499, 1400, 2025, 1403, 1260, 1403, 930, 930, 930, 1676, 1302,
  1302, 1230, 1276, 1067, 1276, 1220, 720, 1276, 1296, 562, 705, 1212, 562, 1992, 1296, 1243,
  1276, 1276, 874, 1067, 807, 1296, 1212, 1676, 1212, 1212, 1076, 1300, 930, 1300, 1676, 1110,
  720, 1302, 2048, 550, 550, 940, 940, 1117, 1676, 1280, 1282,
]
const verdanaItalic = slant(verdana, {
  A: 1398,
  D: 1568,
  V: 1398,
  W: 2028,
  g: 1273,
  k: 1202,
  m: 1993,
  v: 1210,
  y: 1210,
})

// prettier-ignore
const verdanaBold = [
  700, 824, 1203, 1776, 1456, 2605, 1766, 680, 1113, 1113, 1456, 1776, 740, 983, 740, 1412,
  1456, 1456, 1456, 1456, 1456, 1456, 1456, 1456, 1456, 1456, 824, 824, 1776, 1776, 1776, 1263,
  1974, 1590, 1560, 1482, 1700, 1399, 1332, 1661, 1715, 1118, 1137, 1579, 1305, 1941, 1734, 1741,
  1501, 1741, 1602, 1455, 1396, 1663, 1564, 2311, 1564, 1509, 1417, 1113, 1412, 1113, 1776, 1456,
  1456, 1368, 1432, 1205, 1432, 1360, 865, 1432, 1459, 700, 825, 1374, 700, 2167, 1459, 1406,
  1432, 1432, 1018, 1215, 933, 1459, 1331, 2006, 1370, 1333, 1222, 1456, 1113, 1456, 1776, 1203,
  700, 1456, 2048, 680, 680, 1203, 1203, 1456, 2148, 1490, 1496,
]
const verdanaBoldItalic = slant(verdanaBold, { o: 1404, v: 1329 })

// Each string stores consecutive pairs sharing a signed adjustment.
// Expand each fixed set only when a missing face needs kerning.
export function pairTable(groups: [number, string][]) {
  let cache: Map<string, number> | undefined
  return () => {
    if (!cache) {
      cache = new Map()
      for (const [delta, pairs] of groups)
        for (let i = 0; i < pairs.length; i += 2) cache.set(pairs.slice(i, i + 2), delta / 2048)
    }
    return cache
  }
}

// prettier-ignore
const yaheiPairs = pairTable([
  [-352, "P,P.P…"],
  [-247, "V.V…"],
  [-237, "‘A“A"],
  [-234, "Ta"],
  [-228, "TcTdTeTgToTq"],
  [-224, ",‘,’,“,”.‘.“L*…‘…“"],
  [-221, "V,"],
  [-215, "Ya"],
  [-211, ".’.”Y.Y…’c…’…”"],
  [-208, "A’A”"],
  [-194, "T.TxT…YcYdYeYgYoYq"],
  [-192, "TmTnTpTrTu"],
  [-190, "Y,"],
  [-186, "‘‘’’"],
  [-184, "r.r…"],
  [-179, "*A’A"],
  [-171, "PAYAr,‘d’J’d’e’g’o“J”d”e”g”o"],
  [-168, "AY"],
  [-166, "*JA‘A“F,F.F…TATs”A"],
  [-159, "ATVa"],
  [-157, "o\"o'‘J’q"],
  [-152, "L‘L“YmYnYpYrYu“g"],
  [-150, "k-"],
  [-144, "FAYs"],
  [-141, "o’o”"],
  [-139, "A*D,D.D…LYL’PJQ.Q…T,TzVcVdVeVgVoVqW.W…f,f.f…r-v.v…‘c‘e‘g‘o“c“d“e”s"],
  [-137, "y.y…"],
  [-129, "p‘p’p”"],
  [-126, "AVLVL”VAW,v,’s"],
  [-122, "LTTJTwTyt-"],
  [-112, "e\"e'n\"n'’a“,“.“…"],
  [-110, "*c*d*e*g*o*qJ,J.J…L?LvTvcTf-w.w…y,’,’.’…”,”.”…"],
  [-104, "Tf"],
  [-99, "BTDTKyO,O.OTO…Q,QTTCTGTOTQ"],
  [-97, "KCKGKOKQw,"],
  [-84, "o“‘s“s"],
  [-82, "FaLyPcPdPePgPoVmVnVpVrVuWacYy?"],
  [-80, "AWKvPqWA"],
  [-76, "LOLQVJ"],
  [-71, "\"s'sBYFJJJLCLGLwPaStVsYJo‘u\"u'‘C"],
  [-66, "PX"],
  [-64, "Ro"],
  [-62, "ReRg"],
  [-59, "CCCGCQ"],
  [-57, "DXKwRTRcRdRqZyp“t?"],
  [-55, "\"r'r"],
  [-53, "DZGTLWOZQZSvWcWdWeWgWoWq"],
  [-51, "KtSy"],
  [-49, "YCYGYOYQ"],
  [-46, "AvVCVGVQ"],
  [-44, "UAkckekgko"],
  [-42, "RY"],
  [-40, "AyJAOXQXofpfva"],
  [-38, "”c"],
  [-36, "DA"],
  [-31, "LURCRG"],
  [-29, "ACAGAOAUAtAwCOFSGVGyJaKcKdKeKgKoKqLtOAQASwVSYSYfbakdkqoaparcrdrergrorqtctd"],
  [-27, "OYbxoxpx"],
  [-25, "T:T;XCXGXOXQ"],
  [-22, "RORQ"],
  [-17, "kttetgtotqvdvqxcxdxexgxoxq"],
  [-13, "VOvcvevgvo"],
  [-11, "OJPGQYbfwdwewqycydyeygyoyq"],
  [-6, "TXwcwgwo"],
  [-4, "rmrn"],
  [2, "C?"],
  [4, "ETyf"],
  [6, "yt"],
  [9, "EX"],
  [11, "EAFf"],
  [15, "FTrs"],
  [19, "fbfhfx"],
  [31, "EWTYtxy\"y'"],
  [36, "XTfy"],
  [38, "jj"],
  [40, "KXft"],
  [42, "K,K;KZPWTTTWT’T”VTWTYTZTfvfwrfrz"],
  [46, "TV"],
  [51, "gj"],
  [62, "RJX.X…"],
  [64, "AZLALZrtrx"],
  [71, "f?"],
  [73, "A,A;EJX,"],
  [76, "cJ"],
  [89, "R;X;ZJf:f;f}f’f”k,k.k:k;k…r:r;rvrwry‘T’T“T”T"],
  [97, "KJ"],
  [102, "AJf‘f“"],
  [104, "XJ"],
  [108, "LJ"],
  [110, "qj"],
  [131, "r’r”"],
  [152, "f)f]"],
  [177, "r‘r“"],
  [219, "{j"],
  [252, "(j[j"],
])

// prettier-ignore
const yaheiBoldPairs = pairTable([
  [-376, "P,"],
  [-334, "P."],
  [-287, "P…"],
  [-242, "Y."],
  [-240, "Y,"],
  [-224, "V."],
  [-223, ",‘,’,“,”.‘.“‘A“A"],
  [-222, ".’"],
  [-221, "L*V,"],
  [-220, "’c"],
  [-202, "TcTdTeTgToTq"],
  [-201, "V…Ya"],
  [-200, ".”A’A”T."],
  [-199, "YcYdYeYgYoYq"],
  [-193, "Ta"],
  [-180, "…“"],
  [-177, "r."],
  [-176, "‘‘’’"],
  [-175, "r,‘d’J’d’e’g’o“J”d”e”g”o"],
  [-174, "o'‘J’q"],
  [-172, "o’o”’s"],
  [-171, "Y…p‘p’p”"],
  [-169, "Tr"],
  [-166, "AYTsYA"],
  [-165, "Va"],
  [-159, "TxT…"],
  [-157, "TmTnTu"],
  [-156, "LYT,…‘"],
  [-155, "ATF,F.TA"],
  [-149, "e'r…"],
  [-148, "Yp"],
  [-147, "*ATp…’…”"],
  [-144, "PJYmYnYrYu"],
  [-143, "LTTJVcVdVeVoVq"],
  [-138, "’A"],
  [-137, "*JA‘A“”A"],
  [-135, "F…L‘L“PA“g"],
  [-134, "A*VgW.v.‘c‘e‘g‘o“c“d“e”s"],
  [-132, "W,v,"],
  [-131, "n'"],
  [-129, "o\""],
  [-127, "LV"],
  [-126, "k-"],
  [-125, "Ysy."],
  [-123, "AVFA"],
  [-122, "y,"],
  [-119, "VJYJ"],
  [-116, "VA"],
  [-114, "D,D.D…L’Q…W…f,f.f…r-v…"],
  [-113, "L”"],
  [-112, "y…"],
  [-111, "’a"],
  [-110, "O,"],
  [-107, "'s"],
  [-101, "TwTyt-"],
  [-99, "Lv"],
  [-93, "Ky"],
  [-92, "Q.Tz"],
  [-91, "*c*d*e*g*o*qJ,J.J…L?TvcTe\"f-n\"w.w…’,’.’…“,“.“…”,”.”…"],
  [-90, "Tf"],
  [-89, "OTQTw,"],
  [-88, "o“‘s“s"],
  [-87, "O.Q,Wa"],
  [-86, "o‘u'‘C"],
  [-84, "TOTQp“t?"],
  [-83, "Vs"],
  [-82, "O…"],
  [-80, "DTTCTG"],
  [-78, "KvLyVmVpVrWA"],
  [-75, "LW"],
  [-73, "AW"],
  [-68, "FaPcPdPePgPoPqVncY"],
  [-67, "KCKGKOKQLw"],
  [-65, "'rCCCGDX"],
  [-63, "JA"],
  [-62, "Vu"],
  [-58, "BTWcWdWeWgWo"],
  [-57, "\"sBYFJJJLCLGLOLQPaStu\""],
  [-56, "ReRgRo"],
  [-55, "KtKwRcRdRqSyZy"],
  [-54, "YCYGYOYQ"],
  [-53, "OX"],
  [-51, "PX"],
  [-50, "CQ"],
  [-49, "Av"],
  [-48, "UA"],
  [-45, "RT"],
  [-44, "\"rDZGTOZQZSvWq"],
  [-43, "AyQXVCVG"],
  [-42, "LU"],
  [-41, "AtOYbxoxpx"],
  [-38, "AUV:V;"],
  [-36, "UJxcxdxexgxoxq"],
  [-34, "ofpfva"],
  [-33, "ACAOAwDAOAYf"],
  [-32, "XCXGXOXQkckekgko"],
  [-30, "QY”c"],
  [-29, "VQ"],
  [-27, "CO"],
  [-25, "RY…—"],
  [-24, "AGFSGVGyJaKcKdKeKgKoKqLtQARCRGSwVSYSbakdkqoaparq…–"],
  [-23, "RORQ"],
  [-22, "OJvevgvovqycydyeygyoyq"],
  [-21, "‘—’“"],
  [-20, "W:W;"],
  [-19, "T:T;"],
  [-14, "vcvd"],
  [-12, "kt"],
  [-10, "bfrcrdrergrotctdwcwdwewgwowq"],
  [-9, "tetgtotq"],
  [-8, "y?"],
  [-5, "VO"],
  [-4, "TXoj"],
  [4, "yt"],
  [5, "rhrmrnru"],
  [7, "ri"],
  [8, "PG"],
  [9, "EVKTfkfl"],
  [12, "rs"],
  [14, "V?kz"],
  [15, "yf"],
  [16, "ET"],
  [17, "Ff"],
  [18, "fhfx"],
  [22, "C?K?gj"],
  [26, "FTy\""],
  [29, "AZEA"],
  [31, "fbtx"],
  [32, "WTjj"],
  [39, "EXPW"],
  [40, "f*"],
  [42, "EWTYXTfyy'"],
  [43, "KXKZTTTWT’T”VTYTZTftfvfwrz"],
  [50, "X…"],
  [51, "LA"],
  [54, "RJrf"],
  [55, "EJ"],
  [57, "ZJ"],
  [59, "rx"],
  [61, "TV"],
  [63, "K,K;LZX.rt"],
  [64, "A,A;X,"],
  [66, "LJX;f}"],
  [67, "KJf?"],
  [74, "k…"],
  [76, "cJ"],
  [77, "XJrw"],
  [86, "AJ"],
  [88, "R;f:f;f’f”k,k.k:k;r:r;rvry‘T’T“T”T"],
  [90, "f‘f“"],
  [92, "f)f]"],
  [98, "qj"],
  [133, "r’r”"],
  [176, "r‘r“"],
  [177, "{j"],
  [192, "[j"],
  [210, "(j"],
])

// prettier-ignore
const arialBlackPairs = pairTable([
  [-385, "P."],
  [-369, "P,"],
  [-348, "Y."],
  [-332, "Y,"],
  [-313, "F.T."],
  [-299, "F,T,"],
  [-262, "V."],
  [-246, "V,"],
  [-193, "FAYAYdYey."],
  [-190, "v."],
  [-176, "Y-Ya"],
  [-174, "AYPAYoYqv,w.y,"],
  [-158, "LYr.w,"],
  [-141, "AT"],
  [-139, "A”OYT-TAToTsr,“A"],
  [-137, "A’"],
  [-123, "TcTeY:Y;YCYGYOYuf.‘A"],
  [-117, "VA"],
  [-113, "AV"],
  [-106, "OXW.f,"],
  [-104, "LTLVL’L”QYTaVeVoYp"],
  [-88, "DAOVQVRYTmTrTuV-VaW,YS"],
  [-72, "ox"],
  [-70, "AUDVDYFeFoFrKCKGKOKeKoOAT:T;TCTGTOTQTzU.UAVCVGVOVQVrVuXCXGXOkekoov"],
  [-55, "nv"],
  [-53, "BUFaJ.JAJeJoJuKuLUO.OTPePoRoU,V:V;WdWeWoYvbvclevexpwswvcvevo’s"],
  [-51, "Revq"],
  [-41, "RQ"],
  [-39, "AQ"],
  [-37, "ACAGAOJ,QTRCRGow"],
  [-35, "AvBAD.JaJyKvKyLCLGLOLWLwO,OWPaRORURVRuTyWCWGWOWaWuatavchckcyfefon’o.oyp.pyvdwowqxcxdxexoyaycydyeyo’d"],
  [-23, "wawdwe"],
  [-20, "AuD,LyNATwW-ebfao,p,wczczdzezo"],
  [-18, "RT"],
  [16, "AWFl"],
  [20, "G.abapbbdddwfkgggl’r"],
  [33, "B.G,Viagrero"],
  [35, "ApC.DWQ.QARwgykylyozrarcwh’l’v"],
  [37, "gr"],
  [39, "Tl"],
  [51, "B,C,egffrdrgrqrs"],
  [55, "Th"],
  [68, "Q,WhWirkrlru"],
  [86, "r:r;rjrprr"],
  [102, "rmrnrt"],
  [119, "f rvry"],
  [170, "f!f?f’f”"],
])

// prettier-ignore
const verdanaPairs = pairTable([
  [-300, "F,F.F…P,P.P…"],
  [-290, "T,T.T…V,V.V…W,Y,Y.Y…r,r.r…"],
  [-240, "Ta"],
  [-220, "TcTeToW.W…"],
  [-210, ",’,”.’.”Tg’,’.’…”,”.”……’…”"],
  [-200, "T:T;TrTuTvTwTyY:Y;"],
  [-190, "y,y."],
  [-180, "Tsv,v.v…y…"],
  [-170, "LTTz"],
  [-160, ".-L-LYL–L—L’L”"],
  [-150, "-TT-T–T—–T—T"],
  [-140, "-Y:—Y-YaY–Y—eT–Y—Y"],
  [-130, ".,YeYgYoYqf,"],
  [-120, ".–.—ATA’A”L'TAYdf.f…"],
  [-110, "K-K–K—LVLvLyYsYu"],
  [-100, "!’!”'A-JFAFaLWR-R–R—VaVeVoWaWeWoYmYnYpYrYvk-k–k—–J—J‘A’A“A”A"],
  [-80, "-XAYKvKyV:V;W:W;X-XyX–X—YA–X—X"],
  [-70, "KeKoKwR’R”TTw,w.w…’s”s"],
  [-65, "VyWyZy"],
  [-60, "AVBTF:F;KaRTVAVuWrWuXeXoZ-ZeZocT"],
  [-55, "Ry"],
  [-50, "-A-V-W-xA-AWAvAyA–A—A‘A“C-C–C—D,D.DTD…FeFoKuOTPAPaPePoReRoTOV-V–V—W-WAW–W—XaZaZ–Z—f-f–f—x-x–x—–A–V–W–x—A—V—W—x"],
  [-40, "-v-y-zRaTCTGZwt-t–t—v-vav–v—y-yay–y—–v–y–z—v—y—z"],
  [-36, "ra"],
  [-30, "-I-ZAwI-I–I—O,O.O…Q,Q.Q…SvSyXub,o,p,–I—I"],
  [-24, "xexo"],
  [-22, "SS"],
  [-20, "-S-a-wAtB,B.B…DWDYDZJ,J.J…KOLCLGLOOYOZRYRuS,S.SASwS…U,U.U…YOZCZGZOb.b…c-c–c—hvhykekomvmynvnyo.oxo…p.p…r-r–r—w-waw–w—xcz-z–z—–S–a–w—S—a—w"],
  [-18, "vevoycyeyo"],
  [-16, "avay"],
  [-15, "ovoy"],
  [-12, "TSzezo"],
  [-10, "ASAUAuDXJAOXUAXCXGXOZZawfyhwmwnwtyxdxgydygyqzczdzgzq–Z—Z"],
  [-5, "bypy"],
  [10, "B-B–B—"],
  [20, "PYt’t”"],
  [30, "FTr’r”"],
  [40, "’t”t"],
  [50, "f*f’f”"],
  [60, "F?T?f\"f'’W”W"],
  [100, "LJf)f\\f]f}’V”V"],
  [110, "f?’T’Y”T”Y"],
])

// Noto Serif, upright and bold, measured from isolated characters in
// PowerPoint at 125 pt. Printable ASCII is followed by the degree sign.
// prettier-ignore
const notoSerif = [
  260, 333, 408, 559, 559, 896, 742, 220, 346, 346, 500, 559, 250, 310, 250, 288,
  559, 559, 559, 559, 559, 559, 559, 559, 559, 559, 286, 286, 559, 559, 559, 500,
  921, 705, 654, 614, 727, 623, 590, 714, 793, 367, 357, 700, 623, 938, 763, 742,
  604, 742, 656, 544, 613, 717, 675, 1047, 660, 625, 592, 360, 288, 360, 559, 459,
  577, 563, 614, 492, 614, 535, 369, 538, 635, 320, 300, 585, 310, 945, 645, 577,
  614, 614, 471, 451, 352, 635, 579, 862, 578, 565, 511, 428, 559, 428, 559, 400,
]

// prettier-ignore
const notoSerifBold = [
  260, 382, 508, 559, 559, 906, 801, 290, 400, 400, 502, 559, 294, 310, 294, 288,
  559, 559, 559, 559, 559, 559, 559, 559, 559, 559, 304, 304, 559, 559, 559, 550,
  921, 753, 672, 668, 767, 653, 621, 769, 819, 401, 368, 734, 654, 952, 788, 787,
  638, 787, 707, 586, 653, 747, 698, 1067, 732, 693, 666, 414, 288, 414, 559, 459,
  577, 599, 649, 527, 649, 571, 407, 560, 667, 352, 345, 636, 352, 986, 667, 613,
  645, 648, 523, 488, 405, 667, 606, 856, 646, 579, 529, 442, 559, 442, 559, 400,
]

// Across all twelve Aptos cuts the classic pairs are a subset of
// the OpenType pairs. Expand the appropriate set once for each cut.
function aptosCut(index: number, modern: boolean) {
  const [average, widths, liga] = aptosRows[index]
  let cache: Map<string, number> | undefined
  function adjustments() {
    if (!cache) {
      cache = new Map()
      for (const [classic, extra, values] of aptosPairs) {
        const value = values[index]
        if (!value) continue
        const keys = modern ? classic + extra : classic
        for (let i = 0; i < keys.length; i += 2) cache.set(keys.slice(i, i + 2), value / 2048)
      }
    }
    return cache
  }
  const pair = (a: number, b: number) => adjustments().get(String.fromCharCode(a, b)) ?? 0
  const symbols = Object.fromEntries(Array.from(aptosSymbols, (ch, i) => [ch, widths[95 + i]]))
  const ascii = widths.slice(0, 95)
  const ligatures = modern ? new Map(aptosClusters.map((s, i) => [s, liga[i]])) : undefined
  // A precomposed fi or fl stays with a preceding f. Preserve its
  // authored advance and the two UTF-16 positions in the source.
  if (ligatures) {
    for (const form of ['ﬁ', 'ﬂ']) ligatures.set('f' + form, ascii[0x66 - 32] + symbols[form])
  }
  return {
    em: 2048,
    average,
    simulatedBold: false,
    ascii,
    yen: widths[95],
    symbols,
    classicPair: pair,
    substitutePair: pair,
    adjustments,
    ligatures,
    separateLigatures: modern ? ('ff' as const) : undefined,
    units(ch: string) {
      // PowerPoint measures the middle dot like a period. Word uses
      // the canvas advance, which differs for two Aptos Narrow cuts.
      if (ch === '·') return ascii[14]
      return ch.length === 1 ? (ascii[ch.charCodeAt(0) - 32] ?? symbols[ch] ?? 0) : 0
    },
  }
}

const aptosCuts: ReturnType<typeof aptosCut>[] = []
const aptosFamilies = ['Aptos', 'Aptos Display', 'Aptos Narrow']
export function aptosWidths(identity: FontIdentity, modern: boolean) {
  const { family, bold, italic } = identity
  if (!family || identity.alias || identity.embedded) return
  const group = aptosFamilies.indexOf(family)
  if (group < 0) return
  const index = group * 4 + Number(bold) * 2 + Number(italic)
  return (aptosCuts[index + aptosRows.length * Number(modern)] ??= aptosCut(index, modern))
}

// If the host synthesizes italics, verify the sampled
// upright advances before using the distinct measured slanted cut.
export function aptosStyle(
  identity: FontIdentity,
  fonts: ReadonlyMap<string, string>,
  kern: boolean,
  modern: boolean,
) {
  const face = aptosWidths(identity, modern)
  if (!face) return
  const cells = documentCells(fonts)
  if (identity.italic) {
    const upright = aptosWidths({ ...identity, italic: false }, modern)
    if (upright && cells.matchesOffice(identity, upright)) return 'fallback'
  }
  if (kern ? cells.matchesClassic(identity, face) : cells.matchesOffice(identity, face))
    return 'verified'
}

// Keep rounding and synthetic weight policies with the layout host.
export function romanMetrics(
  fonts: ReadonlyMap<string, string>,
  identity: FontIdentity,
  kern: boolean,
  marks: boolean | 'mixed' = false,
) {
  const { family, name, bold, italic, alias, embedded } = identity
  if (alias || embedded) return
  let widths: readonly number[] | undefined
  let adjustments: (() => ReadonlyMap<string, number>) | undefined
  const aptos = aptosWidths(identity, false)
  if (aptos) {
    if (documentCells(fonts).missingWordLatin(identity)) return aptos
    if (aptosStyle(identity, fonts, kern, false)) return aptos
    return
  }
  if (family === 'Microsoft YaHei') {
    widths = bold ? yaheiBold : yahei
    adjustments = bold ? yaheiBoldPairs : yaheiPairs
  } else if (/^Arial Black$/i.test(name.trim())) {
    widths = arialBlack
    adjustments = arialBlackPairs
  } else if (family === 'Verdana') {
    widths = bold ? (italic ? verdanaBoldItalic : verdanaBold) : italic ? verdanaItalic : verdana
    if (!bold && !italic) adjustments = verdanaPairs
  } else if (!italic && /^Noto Serif$/i.test(name.trim())) widths = bold ? notoSerifBold : notoSerif
  else if (/^Lucida Sans Unicode$/i.test(name.trim())) widths = lucida
  // The device profile includes the fixed-width symbol repertoire.
  else if (marks || !/^Consolas$/i.test(name.trim())) return
  const cells = documentCells(fonts)
  const serif = widths === notoSerif || widths === notoSerifBold
  const missing = cells.missingLatin(identity)
  // The localized spellings can resolve independently in the CSS stack.
  if (family === 'Microsoft YaHei') {
    const alternate = name.trim() === '微软雅黑' ? family : '微软雅黑'
    if (fonts.has(alternate.toLowerCase())) return
    if (!missing || !cells.missingLatin({ ...identity, name: alternate })) {
      if (marks !== 'mixed' || cells.declaredCss(alternate)) return
      const target = missing ? alternate : name.trim()
      const cut = 2 * Number(bold) + Number(italic)
      const profile = yaheiCuts[Number(bold)]
      if (
        !cells.matchesSymbolFace(target, yaheiMarks, profile.marks, cut) ||
        !cells.matchesAscii(target, cut, profile, true)
      )
        return
    }
  } else {
    // The PowerPoint Noto Serif cuts keep nominal positions above the kerning threshold.
    if (!missing && !(serif && cells.notoSerifCut(bold))) return
  }
  return {
    em: 2048,
    simulatedBold: widths === lucida,
    adjustments,
    units(ch: string) {
      if (ch.length !== 1) return 0
      let index = ch.charCodeAt(0) - 32
      if (index < 0 || index >= 95) {
        if (marks && family === 'Microsoft YaHei') {
          const mark = yaheiMarks.indexOf(ch)
          if (mark >= 0) return yaheiCuts[Number(bold)].marks[mark]
        }
        const offset = (widths === arialBlack ? arialBlackExtra : extra).indexOf(ch)
        if (offset < 0) return 0
        index = 95 + offset
      }
      // Consolas uses a single fixed cell for every supported glyph.
      if (!widths) return 1126
      // Convert Noto Serif's 1000-unit observations to Office's 2048 grid.
      const units = widths[index] ?? 0
      return serif ? Math.round((units * 2048) / 1000) : units
    },
  }
}
