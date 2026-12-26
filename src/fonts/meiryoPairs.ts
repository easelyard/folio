// Meiryo and Meiryo UI share these ASCII metrics. Measured at a
// 2048 px design em with optional ligatures disabled. The upright
// advances are already present in the shared Japanese width profiles.
// prettier-ignore
const italic = [
  696, 776, 920, 1646, 1272, 2106, 1431, 530, 900, 900, 1272, 1646, 715, 900, 715, 920,
  1272, 1272, 1272, 1272, 1272, 1272, 1272, 1272, 1272, 1272, 880, 880, 1646, 1646, 1646, 1087,
  2048, 1387, 1400, 1350, 1535, 1266, 1173, 1498, 1522, 828, 912, 1353, 1141, 1703, 1518, 1547,
  1260, 1547, 1398, 1299, 1302, 1493, 1397, 2056, 1371, 1292, 1333, 900, 1272, 900, 1646, 1272,
  1272, 1184, 1242, 1035, 1242, 1176, 690, 1239, 1265, 524, 677, 1127, 524, 1956, 1265, 1207,
  1242, 1242, 849, 1017, 777, 1263, 1154, 1694, 1130, 1154, 1035, 1228, 900, 1228, 1646,
]
// prettier-ignore
const boldItalic = [
  680, 788, 1095, 1706, 1386, 2300, 1696, 607, 1008, 1008, 1386, 1706, 711, 958, 711, 1217,
  1386, 1386, 1386, 1386, 1386, 1386, 1386, 1386, 1386, 1386, 827, 827, 1706, 1706, 1706, 1192,
  2055, 1516, 1498, 1409, 1618, 1338, 1266, 1587, 1651, 1042, 1038, 1522, 1235, 1859, 1658, 1625,
  1421, 1641, 1535, 1381, 1354, 1603, 1491, 2152, 1492, 1438, 1378, 1008, 1386, 1008, 1706, 1386,
  1386, 1282, 1354, 1113, 1354, 1257, 796, 1350, 1386, 625, 764, 1273, 625, 2090, 1386, 1322,
  1354, 1354, 959, 1120, 867, 1386, 1237, 1817, 1300, 1237, 1152, 1335, 1024, 1335, 1706,
]

// Each string holds successive two-character pairs with the same
// adjustment. Columns are regular, bold, italic and bold italic.
// prettier-ignore
const pairs: [number, string, string, string, string][] = [
  [-358, "F,F.P,P.", "F.P,P.", "F.P,P.", "F.P,P."],
  [-330, "Y,Y.", "Y,Y.", "Y,Y.", "Y,Y."],
  [-309, "T,T.", "T,T.", "T,T.", "T,T."],
  [-299, "\",\".V,V.", "\",\".F,V,V.", "\",\".F,V,V.", "\",\".F,V,V."],
  [-289, "r,r.", "r,r.", "r,r.", "r,r."],
  [-240, "TaW,W.", "TaW,W.", "TaW,W.", "TaW,W."],
  [-219, "','.TcTeTo", "','.TcTeTo", "','.TcTeTo", "','.TcTeTo"],
  [-209, "Tgy,y.", "TgTuy,y.", "Tgy,y.", "TgTuy,y."],
  [-199, "1%T:T;TmTrTuY:Y;v,v.", "1%T:T;TmTrTsY:Y;v,v.", "1%T:T;TmTrTuY:Y;v,v.", "1%T:T;TmTrTsY:Y;v,v."],
  [-188, "TvTwTy", "TvTwTxTyTz", "TvTwTy", "LTTvTwTxTyTz"],
  [-184, "", "", "LT", "LY"],
  [-178, "Ts", "LT", "Ts", ""],
  [-174, "LT", "LY", "", "TA"],
  [-170, "1\"TxTz", "1\"", "1\"LYTxTz", "1\"AT"],
  [-160, ".-1'L-LY", ".-1'ATL-TA", ".-1'L-", ".-1'L-"],
  [-154, "", "", "", "AY"],
  [-150, "-TT-", "-TT-", "-TT-", "-TLVT-"],
  [-139, "-Y.,Y-YaeTf,f.", "-YY-YaeTf,f.", ".,Y-eTf,f.", "-YY-YaeTf,f."],
  [-129, "YeYgYoYq", "YeYgYoYq", "-YYa", "YeYgYoYq"],
  [-125, "", "AYYA", "", "YA"],
  [-119, "ATL'TATjYd", "L'Yd", "ATK-L'TATjYeYgYoYq", "L'LvYd"],
  [-109, ",}-J.}K-LVYsYu", ",}-J.}K-LVLvYsYu", ",}-J.}AYLVLvYd", ",}-J.}K-YsYu"],
  [-104, "", "", "", "AV"],
  [-98, "'A,),[.).[FALWVaVeVoWaWeWoYmYnYpYrYvk-", "'A,),[.).[FALWLyTjVaVeVoWaWeWoYmYnYpYrYvk-", "'A,),].).]LWLyYsYuk-", "'A,),].).]LWLyTjVaVeVoWaWeWoYmYnYpYrYvk-"],
  [-88, "LvLyw,w.", ".,AVVAw,w.", "VaVeVoWaWeWoX-YmYnYpYrYvw,w.", ".,FAVAw,w."],
  [-84, "R-", "IwKvPAPJR-", "R-", "IwKvPAPJR-"],
  [-80, "-XAYKvKyV:V;W:W;X-YA", "-XKyV:V;W:W;X-XeXo", "-XKvKyV:V;W:W;", "-XDTDYKyOTOYV:V;W:W;X-XeXo"],
  [-74, "", "IvIy", "", "AWIvIy"],
  [-70, "FaKwXeXoXy", "DTFaKwOTTJTOTQXy", "7/AVDTKwOTXoXy", "FaKwLUTJTOTQXy"],
  [-63, "VyWyZy", "VyWyZy", "Zy", "VyWyZy"],
  [-61, "TZ", "", "TZ", ""],
  [-59, "/47/AVBTF:F;KaKeKoVAVrVuWrWuX:X;YzZ-ZeZocT", "/47/AWBTF:F;IcIdIeIgIoIqKaKeKoKuTCTGVrVuWAWrWuX:X;YzZ-ZeZocT", "/4AWAvBTF:F;FaKaKeKoKuX:X;XeYAZ-ZeZocT", "/47/BTF:F;IcIdIeIgIoIqKaKeKoKuLCLGLOLQTCTGVrVuWAWrWuX:X;YzZ-ZeZocT"],
  [-53, "", "Ia", "VyWy", "Ia"],
  [-51, "", "TZ", "", "TZ"],
  [-49, "-A-V-W-xA-AWAvAyC-D,D.DTIvIyKuOTPAPJPaPePoQTRTTOTQV-W-WAXaZaf-x-", "-A-V-W-xA-AvAyC-D,D.DYIsLUOYPaPePoQTQYRTV-W-XaXuYCYGYOYQZaf-x-", "-A-V-W-x/TA-AyC-D,D.IvIyLCLGLOLQLUPJQTRTT/TOTQV-VrVuW-WrWuXaYzZaf-x-", "-A-V-W-x/TA-AUAvAyC-D,D.IsPaPePoQTQYRTRYT/V-W-XaXuZaf-x-"],
  [-43, "YJ", "YJ", "", "KUSYYJox"],
  [-39, "-v-y-zFZFeFoIcIdIeIgIoIqLUReRoTCTGZwt-v-vay-ya", "-v-y-zAjFJFZFeFoIuIxKnKrReRoSTZwt-v-vay-ya", "-v-y-zAwDYFAFZIcIdIeIgIoIqOYPaPePoTCTGXuYJZwt-v-y-", "-v-y-zAjBYDVDXFJFZFeFoIuIxKnKrOVOXReRoSTZwt-v-y-"],
  [-35, "IaIw", "TSZCZGZOZQ", "IaIwavay", "TSZCZGZOZQavay"],
  [-29, "-I-Z4\"4'AwDJI-IsJ,J.O,O.Q,Q.RySvSyTJU,U.Xub,o,p,ra", "-I-Z4\"4'AfAtAwDIDJDZI-ICIGIOIQIjIzJ,J.KCKGKOKQKULCLGLOLQO,O.OIOZQ.RySSSYSvSyU,U.b,o,p,ra", "-I-Z/,/.4\"4'DJFeFoI-IsJ,J.LeLoLuO,O.PAQ.ReRoSvSyTJU,U.b,o,ovowoxoyp,", "-I-Z/,/.4\"4'ACAGAOAQAfAtAwDIDJDWDZI-ICIGIOIQIjIzJ,J.KCKGKOKQLuO,O.OIOWOZPYQ.RySSSvSyU,U.b,hvhymvmynvnyo,ovp,ra"],
  [-25, "", "AUJAPsUAUJfcfefo", "AURYaw", "JALeLoPsUAUJaw"],
  [-23, "ETxexo", "xexo", "", "xcxexo"],
  [-20, "SS", "", "SS", ""],
  [-18, "-S-a-wA:A;AtB,B.DWDYDZFJGTIuKCKGKOKQLCLGLOLQOYOZPsRaS,S.SwYCYGYOYQZCZGZOZQb.c-hvhykekomvmynvnyo.oxp.r-w-waxcz-", "-S-a-wA:A;ACAGAOAQAbAcAdAeAgAhAiAkAlAmAnAoApAqArAuAzB,B.BYDADWDXETGTGYImInIpIrOAOJOXQIRYRaS,S.SwXCXGXOXQXrb.c-fdfgfqhvhykekomvmynvnyo.oxp.r-w-waxcz-", "-S-a-w/Y/ZA:A;ACAGAOAQAtAuAxB,B.CeCoDWDZETFJGTGYIuK/KCKGKOKQKnKrL/OZRaS,S.STSwWiY/Z/ZCZGZOb.c-eveweyhvhykekomvmynvnyo.p.r-raw-yaz-", "-S-a-w/Y/ZA:A;AbAcAdAeAgAhAiAkAlAmAnAoApAqArAuAzB,B.DAETEYGTGYImInIpIrK/L/OJQIRaS,S.SwXCXGXOXQXrY/Z/b.bvbyc-fcfdfefgfofqhwkekomwnwo.oyp.pvpyr-vaw-wayaz-"],
  [-16, "vevoycyeyo", "vevoycyeyo", "", ""],
  [-14, "OJavayovoy", "CSCZLeLoPIPuRuavayovoy", "RyVAWA", "CSCZPIPuRuaxxdxq"],
  [-12, "", "", "xcxexo", ""],
  [-10, "TSzezo", "zezo", "TSzezo", "zezo"],
  [-8, "ACAGAOAQASAUAjAuDADVDXFnFrFuJAKUOAOVOXRYRuUAVCVGVOVQXCXGXOZZawfyhwmwnwtyxdxgydygyqzczdzgzq", "ASCADVFnFrFuItKYKiKjOVPnPrQAVCVGVOVQZZawfyhwmwnwtctetotyxdxgydygyqzczdzgzq", "/XASAjDVDXFnFrFuFyGWJAKUOVOXRuVCVGVOVQX/XCXGXOZZfyhwmwnwtyvawaxdxgzczdzgzq", "/XASCAFnFrFuItKYKiKjPnPrQARZVCVGVQX/YCYGYOYQZZexfyowtctetotyxgydygyqzczdzgzq"],
  [-6, "", "", "ss", ""],
  [-4, "bypy", "bypy", "bypy", ""],
  [8, "B-SA", "B-SA", "B-RwSArcrdrergrorq", "B-SAvoyo"],
  [14, "ff", "ff", "ff", "LAff"],
  [18, "BAPYPfPyrww/", "BAPfPyrww/", "7\"7%7'BAGAPYPfPyrsw/yjzy", "BAPfPyrww/"],
  [29, "2/FTG-fbfhfifkflqjr/rfrjrtrvrxryrzy/", "2/AJF!G-T!fbfhfifkflqjr/rfrjrtrvrxryrzy/", "/92/3/5/FTG-fbfhfifkflqjr/rwy/", "2/AJF!G-T!fbfhfifkflqjr/rfrjrtrvrxryrzy/"],
  [37, "TT", "", "TT", ""],
  [39, "&Xf/ft", "&XFTf/ft", "&XAJf/ftrfrjrtrvrxryrz", "&XFTf/ft"],
  [47, "", "TT", "", "TT"],
  [49, "0sf!f*", "0sf!f*", "0s6/", "0sf!f*"],
  [59, "&J2nF?T?", "&J2n", "&J2nF?T?", "&J2n"],
  [70, "", "", "8/f!f*", ""],
  [80, "&A", "&A", "&A", "&A"],
  [88, "(j3r[j{j", "(j3rF?T?[j{j", "(j3r[j{j", "(j3rF?T?[j{j"],
  [98, "4tLJf)f[f}x/", "4tLJf)f[f}x/", "4tLJf)f]f}x/", "4tLJf)f]f}x/"],
  [109, "0t2t3t5t6t8t9ta/k/z/", "0t2t3t5t6t8t9ta/k/z/", "0t2t3t5t6t8t9ta/k/z/", "0t2t3t5t6t8t9ta/k/z/"],
  [119, "7td/h/i/l/m/n/t/u/", "7td/h/i/l/m/n/t/u/", "7td/h/i/l/m/n/t/u/", "7td/h/i/l/m/n/t/u/"],
  [129, "f\"f'", "f\"f'", "", "f\"f'"],
  [139, "Qjb/e/f?g/j/o/p/q/", "Qjb/e/f?g/j/o/p/q/", "Qjb/e/f\"f'g/j/o/p/q/", "Qjb/e/f?g/j/o/p/q/"],
  [150, "s/", "s/", "s/", "s/"],
  [160, "", "", "f?", ""],
  [199, "c/", "c/", "c/", "c/"],
]

const cache = new Map<number, Map<string, number>>()
export function meiryoMetrics(bold: boolean, slanted: boolean, kern: boolean) {
  const ascii = slanted ? (bold ? boldItalic : italic) : undefined
  if (!kern) return { ascii }
  const cut = slanted ? (bold ? 4 : 3) : bold ? 2 : 1
  let adjustments = cache.get(cut)
  if (!adjustments) {
    adjustments = new Map()
    for (const row of pairs) {
      const names = row[cut]
      for (let i = 0; i < names.length; i += 2)
        adjustments.set(names.slice(i, i + 2), row[0] / 2048)
    }
    cache.set(cut, adjustments)
  }
  return { adjustments, ascii }
}
