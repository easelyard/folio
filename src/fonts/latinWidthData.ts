import { aptosRows } from './aptosAdvances.js'

// Reuse the upright advances in the shared Display substitution probe.
export const aptosDisplay = { widths: aptosRows[4][1] }
export const aptosDisplayBold = { widths: aptosRows[6][1] }

// Nominal advances (2048/em) for the bases of Calibri's precomposed
// letters. Order A–Z, a–z in regular, italic, bold, bold italic.
// prettier-ignore
export const calibriBases = [
  [
    1185, 1114, 1092, 1260, 1000, 941, 1292, 1276, 516, 653, 1064, 861, 1751,
    1322, 1356, 1058, 1378, 1112, 941, 998, 1314, 1162, 1822, 1063, 998, 959,
    981, 1076, 866, 1076, 1019, 625, 964, 1076, 470, 490, 931, 470, 1636,
    1076, 1080, 1076, 1076, 714, 801, 686, 1076, 925, 1464, 887, 927, 809,
  ],
  [
    1185, 1114, 1070, 1260, 1000, 941, 1292, 1276, 516, 653, 1064, 861, 1751,
    1320, 1340, 1058, 1360, 1112, 926, 998, 1314, 1162, 1823, 1063, 998, 959,
    1053, 1053, 852, 1053, 978, 625, 1053, 1053, 470, 490, 931, 470, 1620,
    1053, 1051, 1053, 1053, 702, 797, 686, 1053, 913, 1464, 887, 916, 809,
  ],
  [
    1241, 1148, 1084, 1291, 999, 940, 1305, 1292, 546, 678, 1120, 866, 1790,
    1349, 1385, 1090, 1405, 1153, 968, 1014, 1337, 1211, 1856, 1128, 1064, 979,
    1011, 1099, 857, 1099, 1031, 648, 971, 1099, 503, 523, 983, 503, 1666,
    1099, 1101, 1099, 1099, 728, 817, 710, 1099, 969, 1526, 941, 970, 814,
  ],
  [
    1241, 1148, 1062, 1291, 999, 940, 1305, 1292, 546, 678, 1120, 866, 1790,
    1344, 1369, 1090, 1387, 1153, 953, 1014, 1337, 1211, 1857, 1128, 1064, 979,
    1081, 1081, 843, 1081, 1006, 648, 1081, 1080, 503, 523, 983, 503, 1646,
    1080, 1080, 1081, 1081, 721, 807, 710, 1080, 961, 1526, 941, 963, 814,
  ],
]

// Unkerned Canvas advances at 2048 px. Calibri shares the letters
// above and tabular digits across cuts. The remaining ASCII characters
// follow code point order, regular then bold. In italics only the two
// slashes vary.
// prettier-ignore
export const calibriPunctuation = [
  [
    463, 667, 821, 1020, 1038, 1464, 1397, 452, 621, 621, 1020, 1020, 511, 627, 517, 791,
    548, 548, 1020, 1020, 1020, 949, 1831, 628, 791, 628, 1020, 1020, 596, 644, 943, 644,
    1020,
  ],
  [
    463, 667, 898, 1020, 1038, 1493, 1443, 478, 638, 638, 1020, 1020, 528, 627, 547, 880,
    565, 565, 1020, 1020, 1020, 949, 1840, 665, 880, 665, 1020, 1020, 615, 704, 973, 704,
    1020,
  ],
]

// Printable ASCII from space to tilde. Arial shares each weight's
// widths with its italic. Times uses all four cuts in the order above.
// prettier-ignore
export const arialAscii = [
  [
    569, 569, 727, 1139, 1139, 1821, 1366, 391, 682, 682, 797, 1196, 569, 682, 569, 569,
    1139, 1139, 1139, 1139, 1139, 1139, 1139, 1139, 1139, 1139, 569, 569, 1196, 1196, 1196, 1139,
    2079, 1366, 1366, 1479, 1479, 1366, 1251, 1593, 1479, 569, 1024, 1366, 1139, 1706, 1479, 1593,
    1366, 1593, 1479, 1366, 1251, 1479, 1366, 1933, 1366, 1366, 1251, 569, 569, 569, 961, 1139,
    682, 1139, 1139, 1024, 1139, 1139, 569, 1139, 1139, 455, 455, 1024, 455, 1706, 1139, 1139,
    1139, 1139, 682, 1024, 569, 1139, 1024, 1479, 1024, 1024, 1024, 684, 532, 684, 1196,
  ],
  [
    569, 682, 971, 1139, 1139, 1821, 1479, 487, 682, 682, 797, 1196, 569, 682, 569, 569,
    1139, 1139, 1139, 1139, 1139, 1139, 1139, 1139, 1139, 1139, 682, 682, 1196, 1196, 1196, 1251,
    1997, 1479, 1479, 1479, 1479, 1366, 1251, 1593, 1479, 569, 1139, 1479, 1251, 1706, 1479, 1593,
    1366, 1593, 1479, 1366, 1251, 1479, 1366, 1933, 1366, 1366, 1251, 682, 569, 682, 1196, 1139,
    682, 1139, 1251, 1139, 1251, 1139, 682, 1251, 1251, 569, 569, 1139, 569, 1821, 1251, 1251,
    1251, 1251, 797, 1139, 682, 1251, 1139, 1593, 1139, 1139, 1024, 797, 573, 797, 1196,
  ],
]
// prettier-ignore
export const timesAscii = [
  [
    512, 682, 836, 1024, 1024, 1706, 1593, 369, 682, 682, 1024, 1155, 512, 682, 512, 569,
    1024, 1024, 1024, 1024, 1024, 1024, 1024, 1024, 1024, 1024, 569, 569, 1155, 1155, 1155, 909,
    1886, 1479, 1366, 1366, 1479, 1251, 1139, 1479, 1479, 682, 797, 1479, 1251, 1821, 1479, 1479,
    1139, 1479, 1366, 1139, 1251, 1479, 1479, 1933, 1479, 1479, 1251, 682, 569, 682, 961, 1024,
    682, 909, 1024, 909, 1024, 909, 682, 1024, 1024, 569, 569, 1024, 569, 1593, 1024, 1024,
    1024, 1024, 682, 797, 569, 1024, 1024, 1479, 1024, 1024, 909, 983, 410, 983, 1108,
  ],
  [
    512, 682, 860, 1024, 1024, 1706, 1593, 438, 682, 682, 1024, 1382, 512, 682, 512, 569,
    1024, 1024, 1024, 1024, 1024, 1024, 1024, 1024, 1024, 1024, 682, 682, 1382, 1382, 1382, 1024,
    1884, 1251, 1251, 1366, 1479, 1251, 1251, 1479, 1479, 682, 909, 1366, 1139, 1706, 1366, 1479,
    1251, 1479, 1251, 1024, 1139, 1479, 1251, 1706, 1251, 1139, 1139, 797, 569, 797, 864, 1024,
    682, 1024, 1024, 909, 1024, 909, 569, 1024, 1024, 569, 569, 909, 569, 1479, 1024, 1024,
    1024, 1024, 797, 797, 569, 1024, 909, 1366, 909, 909, 797, 819, 563, 819, 1108,
  ],
  [
    512, 682, 1137, 1024, 1024, 2048, 1706, 569, 682, 682, 1024, 1167, 512, 682, 512, 569,
    1024, 1024, 1024, 1024, 1024, 1024, 1024, 1024, 1024, 1024, 682, 682, 1167, 1167, 1167, 1024,
    1905, 1479, 1366, 1479, 1479, 1366, 1251, 1593, 1593, 797, 1024, 1593, 1366, 1933, 1479, 1593,
    1251, 1593, 1479, 1139, 1366, 1479, 1479, 2048, 1479, 1479, 1366, 682, 569, 682, 1190, 1024,
    682, 1024, 1139, 909, 1139, 909, 682, 1024, 1139, 569, 682, 1139, 569, 1706, 1139, 1024,
    1139, 1139, 909, 797, 682, 1139, 1024, 1479, 1024, 1024, 909, 807, 451, 807, 1065,
  ],
  [
    512, 797, 1137, 1024, 1024, 1706, 1593, 569, 682, 682, 1024, 1167, 512, 682, 512, 569,
    1024, 1024, 1024, 1024, 1024, 1024, 1024, 1024, 1024, 1024, 682, 682, 1167, 1167, 1167, 1024,
    1704, 1366, 1366, 1366, 1479, 1366, 1366, 1479, 1593, 797, 1024, 1366, 1251, 1821, 1479, 1479,
    1251, 1479, 1366, 1139, 1251, 1479, 1366, 1821, 1366, 1251, 1251, 682, 569, 682, 1167, 1024,
    682, 1024, 1024, 909, 1024, 909, 682, 1024, 1139, 569, 569, 1024, 569, 1593, 1139, 1024,
    1024, 1024, 797, 797, 569, 1139, 909, 1366, 1024, 909, 797, 713, 451, 713, 1167,
  ],
]

// Advances at 2048 units per em, measured in CSS and checked against
// repeated characters at 20 pt in Word. Each row contains printable
// ASCII, then yen, middle dot, single and double quotes, en and em
// dashes, and ellipsis. The average approximates fractional scaling.
// prettier-ignore
export const calibriLight = { average: 825, widths: [
  463, 667, 779, 1020, 1038, 1448, 1372, 438, 612, 612, 1020, 1020, 501, 627, 501, 742,
  1038, 1038, 1038, 1038, 1038, 1038, 1038, 1038, 1038, 1038, 538, 538, 1020, 1020, 1020, 949,
  1826, 1154, 1096, 1096, 1243, 1001, 942, 1285, 1268, 500, 640, 1033, 858, 1730, 1307, 1340,
  1040, 1364, 1090, 927, 990, 1302, 1135, 1804, 1027, 961, 949, 608, 742, 608, 1020, 1020,
  586, 964, 1064, 871, 1064, 1012, 612, 960, 1064, 452, 471, 903, 452, 1620, 1064, 1068,
  1064, 1064, 706, 792, 673, 1064, 901, 1431, 857, 903, 806, 612, 927, 612, 1020, 1038,
  501, 501, 501, 838, 838, 1020, 1854, 1391,
] }
// prettier-ignore
export const segoeUI = { average: 906, widths: [
  561, 582, 803, 1210, 1104, 1676, 1639, 471, 618, 618, 854, 1401, 444, 819, 444, 798,
  1104, 1104, 1104, 1104, 1104, 1104, 1104, 1104, 1104, 1104, 444, 444, 1401, 1401, 1401, 918,
  1956, 1321, 1174, 1268, 1436, 1036, 1000, 1405, 1454, 545, 731, 1188, 964, 1839, 1532, 1544,
  1147, 1544, 1225, 1088, 1073, 1407, 1272, 1913, 1208, 1132, 1168, 618, 776, 618, 1401, 850,
  549, 1042, 1204, 946, 1206, 1071, 641, 1206, 1159, 496, 496, 1018, 496, 1764, 1159, 1200,
  1204, 1206, 712, 869, 694, 1159, 981, 1480, 940, 991, 926, 618, 490, 618, 1401, 1104,
  444, 469, 469, 772, 772, 1024, 2048, 1501,
] }
// prettier-ignore
export const segoeUIBold = { average: 969, widths: [
  565, 670, 1010, 1213, 1178, 1776, 1740, 600, 756, 756, 932, 1448, 555, 828, 555, 908,
  1178, 1178, 1178, 1178, 1178, 1178, 1178, 1178, 1178, 1178, 555, 555, 1448, 1448, 1448, 897,
  1954, 1440, 1313, 1278, 1510, 1090, 1065, 1456, 1569, 649, 912, 1329, 1047, 1960, 1618, 1553,
  1258, 1553, 1337, 1148, 1200, 1481, 1366, 2058, 1342, 1243, 1243, 756, 893, 756, 1448, 850,
  643, 1102, 1270, 983, 1268, 1108, 785, 1268, 1233, 582, 582, 1145, 582, 1876, 1239, 1252,
  1270, 1268, 815, 901, 797, 1239, 1110, 1633, 1131, 1102, 981, 756, 668, 756, 1448, 1178,
  555, 594, 594, 1010, 1010, 1024, 2048, 1868,
] }
// prettier-ignore
export const segoeUIItalic = { average: 884, widths: [
  563, 653, 766, 1210, 1104, 1686, 1576, 463, 623, 623, 856, 1403, 446, 819, 446, 811,
  1104, 1104, 1104, 1104, 1104, 1104, 1104, 1104, 1104, 1104, 446, 446, 1403, 1403, 1403, 881,
  1966, 1294, 1174, 1309, 1458, 1022, 1001, 1409, 1450, 545, 709, 1228, 948, 1675, 1538, 1544,
  1178, 1544, 1192, 1018, 1077, 1411, 1286, 1903, 1210, 1135, 1167, 623, 791, 623, 1403, 850,
  715, 1110, 1110, 893, 1110, 997, 604, 1110, 1141, 530, 492, 1004, 530, 1757, 1151, 1096,
  1110, 1110, 727, 809, 662, 1143, 969, 1475, 932, 991, 926, 623, 492, 623, 1403, 1104,
  446, 432, 432, 766, 766, 1024, 2048, 1507,
] }
// prettier-ignore
export const segoeUIBoldItalic = { average: 964, widths: [
  563, 709, 1010, 1171, 1180, 1778, 1641, 600, 758, 758, 932, 1450, 555, 827, 555, 909,
  1180, 1180, 1180, 1180, 1180, 1180, 1180, 1180, 1180, 1180, 555, 555, 1450, 1450, 1450, 920,
  1954, 1440, 1327, 1300, 1542, 1085, 1067, 1452, 1565, 649, 907, 1333, 1049, 1781, 1636, 1554,
  1290, 1554, 1311, 1100, 1202, 1481, 1366, 2064, 1341, 1245, 1243, 758, 895, 758, 1450, 850,
  899, 1214, 1214, 946, 1214, 1065, 768, 1214, 1225, 650, 538, 1151, 650, 1866, 1225, 1178,
  1214, 1214, 819, 899, 768, 1225, 1092, 1628, 1122, 1102, 995, 758, 668, 758, 1450, 1180,
  555, 596, 596, 1010, 1010, 1024, 2048, 1872,
] }

export const calibriLightLigatures = new Map([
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
export const calibriLightItalicLigatures = new Map(calibriLightLigatures).set('ft', 1229)
// prettier-ignore
export const calibriLightItalic = {
  C: 1075, O: 1325, Q: 1346, S: 912, a: 1038, b: 1038, c: 857,
  d: 1038, e: 962, g: 1038, h: 1038, m: 1606, n: 1038, o: 1036,
  p: 1038, q: 1038, r: 692, u: 1038, v: 886, y: 890,
}

// Each string stores consecutive pairs with the same signed adjustment.
// Group nearby adjustments to approximate kerning in a missing face.
// prettier-ignore
export const calibriLightPairs: [number, string][] = [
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
]
// prettier-ignore
export const segoeUIPairs: [number, string][] = [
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
]
// prettier-ignore
export const segoeUIBoldPairs: [number, string][] = [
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
]
// prettier-ignore
export const segoeUIItalicPairs: [number, string][] = [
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
]
// prettier-ignore
export const segoeUIBoldItalicPairs: [number, string][] = [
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
]

// Nirmala UI and Nirmala Text at 2048 px. Subtract the two
// nominal advances from the kerned pair width. Printable ASCII
// and the nine measured symbols agree across all eight cuts.
// prettier-ignore
export const nirmalaPairs: [number, string][] = [
  [-326, "P,P.P…"],
  [-229, "V.V…"],
  [-219, "‘A“A"],
  [-217, "Ta"],
  [-211, "TcTdTeTgToTq"],
  [-207, ",‘,’,“,”.‘.“L*…‘…“"],
  [-205, "V,"],
  [-199, "Ya"],
  [-195, ".’.”Y.Y…’c…’…”"],
  [-193, "A’A”"],
  [-180, "T.TxT…YcYdYeYgYoYq"],
  [-178, "TmTnTpTrTu"],
  [-176, "Y,"],
  [-172, "‘‘’’"],
  [-170, "r.r…"],
  [-166, "*A’A"],
  [-158, "PAYAr,‘d’J’d’e’g’o“J”d”e”g”o"],
  [-156, "AY"],
  [-154, "*JA‘A“F,F.F…TATs”A"],
  [-147, "ATVa"],
  [-145, "o\"o'‘J’q"],
  [-141, "L‘L“YmYnYpYrYu“g"],
  [-139, "k-"],
  [-133, "FAYs"],
  [-131, "o’o”"],
  [-129, "A*D,D.D…LYL’PJQ.Q…T,TzVcVdVeVgVoVqW.W…f,f.f…r-v.v…‘c‘e‘g‘o“c“d“e”s"],
  [-127, "y.y…"],
  [-119, "p‘p’p”"],
  [-117, "AVLVL”VAW,v,’s"],
  [-113, "LTTJTwTyt-"],
  [-104, "e\"e'n\"n'’a“,“.“…"],
  [-102, "*c*d*e*g*o*qJ,J.J…L?LvTvcTf-w.w…y,’,’.’…”,”.”…"],
  [-96, "Tf"],
  [-92, "BTDTKyO,O.OTO…Q,QTTCTGTOTQ"],
  [-90, "KCKGKOKQw,"],
  [-78, "o“‘s“s"],
  [-76, "FaLyPcPdPePgPoVmVnVpVrVuWacYy?"],
  [-74, "AWKvPqWA"],
  [-70, "LOLQVJ"],
  [-66, "\"s'sBYFJJJLCLGLwPaStVsYJo‘u\"u'‘C"],
  [-61, "PX"],
  [-59, "Ro"],
  [-57, "ReRg"],
  [-55, "CCCGCQ"],
  [-53, "DXKwRTRcRdRqZyp“t?"],
  [-51, "\"r'r"],
  [-49, "DZGTLWOZQZSvWcWdWeWgWoWq"],
  [-47, "KtSy"],
  [-45, "YCYGYOYQ"],
  [-43, "AvVCVGVQ"],
  [-41, "UAkckekgko"],
  [-39, "RY"],
  [-37, "AyJAOXQXofpfva"],
  [-35, "”c"],
  [-33, "DA"],
  [-29, "LURCRG"],
  [-27, "ACAGAOAUAtAwCOFSGVGyJaKcKdKeKgKoKqLtOAQASwVSYSYfbakdkqoaparcrdrergrorqtctd"],
  [-25, "OYbxoxpx"],
  [-23, "T:T;XCXGXOXQ"],
  [-20, "RORQ"],
  [-16, "kttetgtotqvdvqxcxdxexgxoxq"],
  [-12, "VOvcvevgvo"],
  [-10, "OJPGQYbfwdwewqycydyeygyoyq"],
  [-6, "TXwcwgwo"],
  [-4, "rmrn"],
  [2, "C?"],
  [4, "ETyf"],
  [6, "yt"],
  [8, "EX"],
  [10, "EAFf"],
  [14, "FTrs"],
  [18, "fbfhfx"],
  [29, "EWTYtxy\"y'"],
  [33, "XTfy"],
  [35, "jj"],
  [37, "KXft"],
  [39, "K,K;KZPWTTTWT’T”VTWTYTZTfvfwrfrz"],
  [43, "TV"],
  [47, "gj"],
  [57, "RJX.X…"],
  [59, "AZLALZrtrx"],
  [66, "f?"],
  [68, "A,A;EJX,"],
  [70, "cJ"],
  [82, "R;X;ZJf:f;f}f’f”k,k.k:k;k…r:r;rvrwry‘T’T“T”T"],
  [90, "KJ"],
  [94, "AJf‘f“"],
  [96, "XJ"],
  [100, "LJ"],
  [102, "qj"],
  [121, "r’r”"],
  [141, "f)f]"],
  [164, "r‘r“"],
  [203, "{j"],
  [233, "(j[j"],
]
