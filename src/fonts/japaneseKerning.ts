import { japaneseFamily } from './family.js'
import { pairTable } from './romanAdvances.js'
import type { FontIdentity } from './metrics.js'

// Horizontal kana kerning in whole percent of an em. Measured from
// paired CSS widths with normal and disabled kerning at 512px. Glyphs
// with identical adjustments share a row or column. Blank cells are
// zero. Round each adjustment in the face's 2048 design units.
type Row = [left: string, regular: number[], light?: number[], bold?: number[]]

function classes(right: string[], rows: Row[]) {
  const starts = new Map<string, Row>()
  const ends = new Map<string, number>()
  for (const row of rows) for (const ch of row[0]) starts.set(ch, row)
  right.forEach((group, index) => {
    for (const ch of group) ends.set(ch, index)
  })
  return (left: string, right: string, weight: 1 | 2 | 3) => {
    const row = starts.get(left)
    if (!row) return 0
    const col = ends.get(right)
    if (col === undefined) return 0
    const fraction = (row[weight] ?? row[1])[col] ?? 0
    return -Math.round((fraction * 2048) / 100) / 2048
  }
}

// prettier-ignore
const gothicHiragana = classes(
  [
    '、。，．',
    'ー',
    'ぁぃぅぇぉっゃゅゎゕゖ',
    'あおぬのめ',
    'いかがきぎさざただなねれわ',
    'うすずちぢゔ',
    'えみゑ',
    'くぐ',
    'けげしじにはばぱほぼぽゆり',
    'こごそぞとどるろゐ',
    'せぜや',
    'つづてで',
    'ひびぴまむもらを',
    'ふぶぷ',
    'へべぺ',
    'ょ',
    'よん',
    'ゝゞ',
  ],
  [
    ['ー', [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 5, 0, 0, 5]],
    ['ぁぃっゎ', [0, 0, 0, 0, 0, 4, 0, 0, 0, 0, 0, 3]],
    ['ぇ', [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 4, 4, 0, 0, 5]],
    ['え', [0, 8, 0, 0, 0, 7, 0, 7, 0, 0, 8, 7, 0, 0, 6]],
    ['かせ', [0, 0, 0, 0, 0, 0, 4, 0, 0, 0, 0, 0, 0, 6, 0, 6, 5]],
    ['が', [8, 0, 0, 0, 0, 0, 6, 0, 0, 0, 0, 0, 0, 4, 0, 8, 6]],
    ['ぎござず',
      [11, 7, 10, 6, 5, 4, 8, 7, 5, 7, 7, 4, 4, 10, 10, 12, 8, 4],
      [11, 7, 10, 6, 3, 0, 6, 7, 0, 7, 3, 0, 0, 10, 10, 8, 8, 4],
      [11, 7, 10, 6, 5, 4, 8, 7, 5, 7, 7, 4, 4, 10, 10, 12, 11, 4],
    ],
    ['く', [0, 6, 0, 0, 0, 5, 0, 4, 0, 0, 5, 5, 0, 0, 6]],
    ['ぐゔ',
      [9, 6, 4, 4, 0, 0, 0, 4, 0, 4, 5, 0, 0, 6, 5, 6, 7],
      [9, 6, 0, 0, 0, 0, 0, 4, 0, 4, 0, 0, 0, 6, 5, 3, 4],
    ],
    ['け', [6, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 6, 0, 6, 6]],
    ['げぜぞど',
      [8, 5, 6, 4, 3, 0, 4, 5, 3, 5, 4, 0, 4, 9, 6, 8, 9],
      [8, 5, 4, 4, 3, 0, 4, 5, 0, 5, 4, 0, 0, 9, 4, 8, 7],
    ],
    ['し', [0, 5, 0, 0, 0, 9, 0, 0, 0, 0, 7, 12]],
    ['す', [12, 5, 5, 0, 0, 0, 4, 4, 0, 4, 0, 0, 0, 9, 5, 9, 7]],
    ['ちふもら', [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 6]],
    ['て', [0, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 4, 4, 5, 4]],
    ['ばぱぼぽ',
      [5, 5, 5, 4, 4, 4, 4, 5, 3, 5, 4, 4, 3, 5, 5, 5, 5, 4],
      [5, 5, 3, 0, 0, 0, 0, 3, 0, 0, 0, 0, 0, 5, 3, 3, 3, 4],
    ],
    ['へ', [0, 0, 0, 0, 0, 5, 0, 0, 0, 0, 0, 5]],
    ['や', [9, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 5, 0, 6, 7]],
    ['れ', [0, 5, 0, 0, 0, 5, 0, 0, 0, 0, 5, 8, 0, 0, 4]],
    ['ん', [0, 5, 0, 0, 0, 5, 0, 0, 0, 0, 5, 8]],
  ],
)

// prettier-ignore
const gothicKatakana = classes(
  [
    '、。，．',
    'ー',
    'ァゥォッャョヮヵ',
    'アオカガスズフブプマラヲン',
    'ィ',
    'イハバパル',
    'ウコゴソゾツヅミヨワヴ',
    'ェュヶ',
    'エモユヱ',
    'キギシジホボポヰ',
    'クグケゲタダヌネ',
    'サザセゼチヂテデナニヤ',
    'トドヒビピリレロ',
    'ノムメ',
    'ヘベペ',
    'ヽヾ',
  ],
  [
    ['ァゥォッャヮヶ', [7, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 5]],
    ['ア', [14, 0, 3, 0, 10, 5, 0, 6, 3, 0, 0, 0, 0, 10, 3]],
    ['ィ',
      [3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 5], undefined, [5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 5],
    ],
    ['イ', [7, 8, 3, 0, 10, 5, 0, 6, 3, 0, 0, 0, 0, 8, 5]],
    ['ウソツフワヲ', [10, 0, 0, 0, 6, 3, 0, 3, 0, 0, 0, 0, 0, 8]],
    ['オ', [10, 0, 0, 0, 0, 4, 0, 0, 0, 0, 0, 0, 0, 7]],
    ['ガゴ',
      [4, 4, 3, 0, 8, 7, 0, 6, 5, 5, 5, 5, 4, 4, 6, 4],
      [4, 4, 0, 0, 3, 4, 0, 3, 3, 0, 3, 3, 0, 4, 3, 4],
    ],
    ['ギズゼデ',
      [6, 4, 3, 3, 8, 4, 3, 6, 4, 4, 4, 4, 3, 7, 5],
      [6, 4, 3, 0, 5, 4, 0, 6, 4, 4, 4, 4, 0, 7, 5],
    ],
    ['ク', [11, 0, 0, 0, 9, 7, 0, 6, 0, 0, 0, 0, 0, 8]],
    ['グゾダヅ',
      [20, 8, 7, 3, 12, 9, 4, 10, 7, 8, 6, 7, 4, 13, 10, 5],
      [20, 8, 7, 0, 12, 9, 0, 10, 7, 6, 6, 7, 0, 13, 10, 5],
    ],
    ['ケゲ', [12, 0, 0, 0, 6, 4, 0, 3, 0, 0, 0, 0, 0, 6]],
    ['サザ', [11, 0, 0, 0, 6, 4, 0, 3, 0, 0, 0, 0, 0, 5]],
    ['シジン', [8, 0, 0, 0, 5, 0, 0, 0, 0, 0, 0, 0, 0, 6]],
    ['タ', [8, 0, 0, 0, 4, 4, 0, 4, 0, 0, 0, 0, 0, 5]],
    ['チヂ', [13, 0, 0, 0, 6, 0, 0, 3, 0, 0, 0, 0, 0, 6]],
    ['テ', [14, 0, 0, 0, 3, 0, 0, 3, 0, 0, 0, 0, 0, 5]],
    ['トド', [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 6]],
    ['ナ', [14, 0, 0, 0, 4, 4, 0, 4, 0, 0, 0, 0, 0, 5]],
    ['ノ', [15, 0, 5, 0, 10, 7, 0, 8, 3, 0, 4, 0, 0, 9, 5]],
    ['ビピヴ', [10, 6, 3, 0, 8, 8, 0, 6, 5, 4, 5, 5, 4, 6, 6, 4]],
    ['ブプ',
      [17, 7, 11, 0, 16, 12, 6, 14, 6, 6, 8, 8, 4, 12, 11, 4],
      [17, 7, 11, 0, 10, 12, 0, 10, 6, 4, 5, 5, 4, 12, 8, 4],
    ],
    ['マ', [8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 5]],
    ['メ', [8, 0, 3, 0, 6, 0, 0, 6, 0, 0, 0, 0, 0, 6]],
    ['ヤ', [7, 0, 0, 0, 6, 4, 0, 3, 0, 0, 0, 0, 0, 6]],
    ['ラ', [10, 0, 0, 0, 5, 0, 0, 0, 0, 0, 0, 0, 0, 5]],
    ['ル', [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 4]],
    ['レー', [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 5]],
  ],
)

// prettier-ignore
const minchoHiragana = classes(
  [
    '、。，．',
    'ー',
    'ぁぃぅぇぉっゃゅょゎ',
    'あうえおそぞぬのめやるろ',
    'いかがきぎさざただちぢつづなねれわ',
    'くぐとど',
    'こごゐ',
    'すず',
    'せぜ',
    'てで',
    'ふぶぷ',
    'へべぺ',
    'みよん',
  ],
  [
    ['ー', [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 5, 0, 5]],
    ['ぁぃぇっゎ', [0, 0, 0, 0, 0, 0, 0, 7, 0, 6]],
    ['え', [0, 0, 0, 0, 0, 0, 0, 7, 6, 7, 0, 6]],
    ['ぎ', [13, 4, 7, 6, 5, 8, 7, 6, 6, 4, 8, 5, 8]],
    ['ぐ', [12, 2, 0, 0, 0, 0, 0, 0, 0, 0, 6, 2, 6]],
    ['げ', [11, 4, 7, 6, 6, 8, 7, 6, 6, 4, 8, 5, 8]],
    ['ざ', [10, 4, 7, 6, 5, 8, 7, 6, 6, 4, 8, 5, 8]],
    ['し', [0, 0, 0, 0, 0, 0, 0, 6, 0, 5]],
    ['すず', [15, 0, 6, 0, 0, 0, 0, 0, 5, 0, 7, 4]],
    ['て', [0, 0, 0, 0, 0, 0, 0, 0, 5, 0, 0, 5]],
    ['ど', [8, 3, 5, 5, 4, 7, 6, 5, 5, 4, 6, 4, 6]],
    ['ふ', [0, 0, 0, 0, 0, 0, 0, 7]],
    ['や', [12, 0, 0, 0, 0, 0, 0, 0, 0, 0, 7]],
  ],
)

// prettier-ignore
const minchoKatakana = classes(
  [
    '、。，．',
    'ー',
    'ァィゥェォッャュョヮ',
    'アウオカガコゴスズソゾツヅトドヌヒビピフブプマミヨラリレロワヱヲン',
    'イハバパ',
    'エモユル',
    'キギシジヘベペホボポ',
    'クグケゲタダネ',
    'サザセゼチヂテデナニヤ',
    'ノムメ',
  ],
  [
    ['ー', [0, 0, 0, 0, 0, 0, 0, 0, 0, 4]],
    ['ァッャレ', [0, 0, 0, 0, 0, 0, 0, 0, 0, 6]],
    ['アソツフ', [17, 0, 0, 0, 0, 0, 0, 0, 0, 8]],
    ['ウメ', [11, 0, 0, 0, 0, 0, 0, 0, 0, 8]],
    ['ガ', [7, 0, 0, 0, 0, 0, 0, 0, 0, 7]],
    ['ギ', [9, 0, 0, 0, 0, 0, 0, 0, 0, 7]],
    ['クヲ', [14, 0, 0, 0, 0, 0, 0, 0, 0, 8]],
    ['グ', [22, 4, 6, 4, 7, 9, 6, 5, 6, 9]],
    ['ケ', [18, 0, 0, 0, 0, 0, 0, 0, 0, 6]],
    ['ゲ', [15, 4, 6, 0, 0, 0, 0, 0, 0, 8]],
    ['ゴタマ', [0, 0, 0, 0, 0, 0, 0, 0, 0, 7]],
    ['サ', [14, 0, 0, 0, 0, 0, 0, 0, 0, 6]],
    ['ザ', [12, 0, 0, 0, 0, 0, 0, 0, 0, 6]],
    ['シ', [11, 0, 0, 0, 0, 0, 0, 0, 0, 6]],
    ['ジン', [15, 0, 0, 0, 0, 0, 0, 0, 0, 6]],
    ['ゾヅ', [20, 4, 7, 3, 6, 6, 6, 6, 6, 8]],
    ['ダ', [17, 4, 6, 3, 6, 6, 5, 6, 6, 7]],
    ['チテナ', [17, 0, 0, 0, 0, 0, 0, 0, 0, 6]],
    ['ヂデ', [16, 0, 0, 0, 0, 0, 0, 0, 0, 7]],
    ['ノ', [18, 0, 0, 0, 0, 0, 0, 0, 0, 9]],
    ['ブ', [19, 4, 6, 3, 5, 6, 5, 6, 6, 7]],
    ['プ', [19, 4, 6, 3, 5, 6, 5, 5, 6, 7]],
    ['ヤ', [10, 0, 0, 0, 0, 0, 0, 0, 0, 7]],
    ['ラ', [13, 0, 0, 0, 0, 0, 0, 0, 0, 7]],
    ['ル', [0, 0, 0, 0, 0, 0, 0, 0, 0, 5]],
    ['ワ', [15, 0, 0, 0, 0, 0, 0, 0, 0, 9]],
    ['ヴ', [14, 0, 4, 0, 0, 0, 0, 0, 0, 8]],
  ],
)

export function kanaFamily(identity: FontIdentity) {
  const { alias, embedded, family, name, bold } = identity
  if (alias || embedded) return
  const base =
    bold && (family === 'Yu Gothic Bold' || family === 'Yu Mincho Demibold')
      ? japaneseFamily(name)?.[0]
      : family
  if (base === 'Yu Gothic' || base === 'Yu Gothic Light' || base === 'Yu Mincho') return base
}

// The prolonged sound mark can occur on either side. Its neighbour
// selects the script. No pair crosses from hiragana to katakana.
export function kanaKerning(left: string, right: string, identity: FontIdentity) {
  const base = kanaFamily(identity)
  if (!base) return 0
  const katakana = (left === 'ー' ? right : left) >= 'ァ'
  if (base === 'Yu Mincho') return (katakana ? minchoKatakana : minchoHiragana)(left, right, 1)
  const weight = base === 'Yu Gothic Light' ? 2 : identity.bold ? 3 : 1
  return (katakana ? gothicKatakana : gothicHiragana)(left, right, weight)
}

// Differences between synthetic pair advances on a 512px canvas with
// normal and disabled kerning, in 2048 units per em. Each string holds
// consecutive two-character pairs that share the same adjustment.
function pairs(groups: [number, string][]) {
  const table = pairTable(groups)
  return (a: number, b: number) => table().get(String.fromCharCode(a, b)) ?? 0
}
// prettier-ignore
const yuPairs = new Map<string,ReturnType<typeof pairs>>([
  ['Yu Mincho', pairs([
    [-246, "P,P."],
    [-236, "Tu"],
    [-225, "TcTeTo"],
    [-215, "TpTqTvTwTy"],
    [-205, "T-Tg"],
    [-195, "-T"],
    [-184, "AVV,V.VA"],
    [-174, "LTLVPAT,T.TaTdTsY-YcYdYeYgYoYq"],
    [-164, "-Y"],
    [-154, "AWK-T:T;TmTnTrVaVcVdVeVgVoVqWAYpYtYu"],
    [-143, "LYTzVsY,Y.YaYs"],
    [-133, "F,F.LWW,W.Wg"],
    [-123, "-VFAPcPdPePoV-VzWaWcWdWeWoWqYmYnYrYvYw"],
    [-113, "PqTxY:Y;YGYyYzv,v.y,y."],
    [-102, "ATAyDYOYQYTAVGVmVnVrWsWzXyYCYOYQw,w."],
    [-92, "-XAOAQAvDADVDXKvOVOWPaPgQVQWVCVOVQVpVtXv"],
    [-82, "-WACAGAwDWFaKCKGKOKQKwOAOXQAQXTtV:V;VuW-WCWGWOWQWmWnWrX-XCXOXQXwYxr,r."],
    [-72, "-ZAYFgFsPsUzVxWtYA"],
    [-61, "FcFdFeFoFqFzKyLySyUaUgVvVwWpWuYfZy"],
    [-51, "FmFnFrLvRYSvUcUdUeUmUnUoUqUrUsVfVyW:W;WfWxZv"],
    [-41, "A-BYFtGTLwRCRGRORQRVRWSwUpUtUuWvWwZw"],
    [-31, "-ABVBWFGFOFQFpFuPzTfTjUfUxWyf,f."],
    [-20, "BAF-FCFxGVGWGYLgOTPmPnPrQTStSuSxTCTGTOTQTiYSZgZub,b."],
  ])],
  ['Yu Mincho Demibold', pairs([
    [-256, "P,P."],
    [-215, "T-TcTeToTq"],
    [-205, "-TTgTpTuTvTwTy"],
    [-195, "V,V.VA"],
    [-184, "AVLTPAT,T.TaTs"],
    [-174, "-YY-YdYo"],
    [-164, "F,F.TdTnVaVcVdVeVoVqYcYeYgYq"],
    [-154, "AWLVT:T;TmTrVgVsWAYCYGYOYQYp"],
    [-143, "FALYOYQYTzW,W.YaYsYtYu"],
    [-133, "V-WaWd"],
    [-123, "ATLWTxVzWcWeWgWoWqXyY,Y.YmYnYr"],
    [-113, "-V-XK-PcPePoTAVCVGVOVQWsYyy,y."],
    [-102, "-ZKyOVPdPqQVVmVnVrWCWGWOWQWzX-XvY:Y;YvYwYzv,v.w,w."],
    [-92, "AyDXDYKCKGKOKQKvOWQWUzV:V;VfW-XCXOXQ"],
    [-82, "-WAvDADVDWFaFsKwOAOXPaQAQXUaUdUgVpVtVuWmWnWrXwYfYx"],
    [-72, "ACAGAOAQAYAwFcFdFeFgFoFqFzPgRYSyUcUeUjUoUqVxWfYAr,r."],
    [-61, "-AA-BVBWBYPsSvUiUmUnUrUsVvVwW:W;WpWtWuWxZvZy"],
    [-51, "FmFnFrLvLyRCRVRWSwUfUpUtUuUxVyZw"],
    [-41, "FtGTLwRGRORQTtWvWwWy"],
    [-31, "F-FCFpFuFxSxTfUvUwUyf,f."],
    [-20, "AcAeAoAqBADTFGFOFQGVGWGYOTPzQTRTRySVSWSYSfStSuTiTjVSWSXcXeXoXqYSYiYjZg"],
  ])],
  ['Yu Mincho Light', pairs([
    [-246, "P,P."],
    [-205, "TcTdTeToTq"],
    [-184, "TgTuTvTwTyV,V."],
    [-174, "YcYdYeYoYqy,y."],
    [-164, "-TT-TaTsYgv,v.w,w."],
    [-154, "T:T;TzY,Y.YaYs"],
    [-143, "F,F.LVLWTmTnTpTrTx"],
    [-133, "T,T.VcVdVeVoVqW,W.Yr"],
    [-123, "-V-W-YLYPAV-VaVgVsW-Y-Y:Y;YmYnYpYu"],
    [-113, "LTVzWcWdWeWoWqWs"],
    [-102, "AYWaWgYAYvYwYz"],
    [-92, "VmVnVrYtYy"],
    [-82, "FaFsPcPdPePgPoPqV:V;VpVuWrWzYxr,r."],
    [-72, "FgWmWn"],
    [-61, "AVF-FcFeFoFqFzPsTtVtVxWpWuXvXy"],
    [-51, "FmFnFrW:W;WtXwb,b."],
    [-41, "-XFAFpFtFuPaUsUuUzVAVvVwVyWxYff,f."],
    [-31, "FdPzUq"],
    [-20, "ATAWBVFxStTATiTjUaUcUdUeUgUiUjUoUrUtUxWAWvWwWyX-"],
  ])],
  ['Yu Gothic', pairs([
    [-430, "P,P."],
    [-379, "F,F."],
    [-236, "-YT:T;Y,Y-Y."],
    [-225, "-TLYT,T-T."],
    [-215, "TaTcTeTgToTq"],
    [-205, "LVTmTnTpTrTsTu"],
    [-195, "TdTyTzV,V."],
    [-184, "LTTvTwTxYg"],
    [-154, "YaYcYeYoYqYu"],
    [-143, "F-W,W.YmYnYpYrYsr,r."],
    [-133, "V-Y:Y;Ydy,y."],
    [-123, "-Vv,v."],
    [-113, "Yz"],
    [-102, "AYFmFnFpFrFuLCLOLQTtVgYAYxw,w."],
    [-92, "-WFaFeFoFqVaVcVeVoVqW-YvYwYyf,f."],
    [-82, "ATAVAWFAFcFdFgFsLGLWTAVAVmVnVpVrVsVuWA"],
    [-72, "FxFzV:V;VdWaWcWeWgWoWq"],
    [-61, "FvFwFyPAWdWmWnWpWrWsWu"],
    [-51, "FtPgTfW:W;"],
    [-41, "AvAwAyGVGWGYKvKwKyLSPaPcPdPePoPqPsVzXvXwXyYjZvZwZyb,b."],
    [-31, "-A-X-ZA-ACAGAOAQBWDADVDWDXDYFCFGFOFQGTK-KCKGKOKQKtLvLwLyOAOTOVOWOXOYPmPnPpPrPuQAQTQVQWQXQYSyTCTGTOTQVCVGVOVQVjVxWCWGWOWQWjX-XCXOXQXtYCYGYOYQ"],
    [-20, "AtBVBYDTKuL-LtRCRGRORQRcRdReRoRqSTSVSWSYSvSwTSTjVSVvVwVyWSWxWzYS"],
  ])],
  ['Yu Gothic Light', pairs([
    [-430, "P,P."],
    [-379, "F,F."],
    [-236, "-T-YY,Y-Y."],
    [-225, "LYT,T-T.T:T;TaTcTeToTq"],
    [-215, "Tg"],
    [-205, "LVTmTnTpTrTsTuTw"],
    [-195, "TzV,V.Yg"],
    [-184, "LTTvTxTy"],
    [-164, "Td"],
    [-154, "YaYcYeYmYnYoYqr,r."],
    [-143, "F-YpYsYuy,y."],
    [-133, "-VW,W.Y:Y;YdYrv,v."],
    [-123, "LWV-"],
    [-113, "FmFnFpFrYzw,w."],
    [-102, "AYFuLCLOLQVgYA"],
    [-92, "FaFcFeFgFoFqVaVcVeVoVqW-Yxf,f."],
    [-82, "-WATAVAWFdFsLGTtVAVmVnVpVrVuYvYwYy"],
    [-72, "FAFzTAV:V;VsWAWaWg"],
    [-61, "FvFwFxFyPAVdWcWeWmWnWoWpWqWrWub,b."],
    [-51, "FtPsTfW:W;WdWsYj"],
    [-41, "-ZAyGVGWGYKvKwKyLSPaPcPdPePgPoPqVzXvXwXyZvZwZy"],
    [-31, "-A-XA-ACAGAOAQAvAwBYDADTDVDWDXDYFCFGFOFQGTK-KCKGKOKQKtL-LvLwLyOVOWOYPmPnPpPrPuQVQWQYTCTGTOTQVCVGVOVQVjVxWCWGWOWQWjX-XCXOXQYCYGYOYQYi"],
    [-20, "AtBVBWKuLcLdLtOAOTOXQAQTQXRCRGRORQRcRdReRoRqSTSYSvSwSyTiTjVvVwVyWzXtYSZq"],
  ])],
  ['Yu Gothic Bold', pairs([
    [-440, "P,P."],
    [-379, "F,F."],
    [-246, "T:T;Y,Y."],
    [-236, "-T-YT,T-T.Y-"],
    [-215, "TaTcTeTgToTq"],
    [-205, "TmTnTpTrTsTu"],
    [-195, "TvTwTyV,V."],
    [-184, "TdTxTzYg"],
    [-164, "r,r."],
    [-154, "F-YeYoYq"],
    [-143, "YaYcYd"],
    [-133, "Y:Y;YmYnYpYrYsYuy,y."],
    [-123, "-VV-W,W.v,v."],
    [-113, "f,f.w,w."],
    [-102, "AYFmFnFpFrFuVgYz"],
    [-92, "AVAWFaFgVAVcVeVoVqWAYA"],
    [-82, "-WATFAFcFdFeFoFqFsLVLWLYTAVaW-Yx"],
    [-72, "FxFzLTPAV:V;VdVmVnVpVrVsVuYvYwYy"],
    [-61, "FvFwFyWaWcWdWeWgWoWq"],
    [-51, "AvAwAyGVGYKvKwKyW:W;WmWnWpWrWsWuXvXwXyZvZwZy"],
    [-41, "-A-X-ZA-AtDVDYGWK-KtLvLwLyOVOYPaPcPdPePgPoPqQVQYTtVCVGVzWCX-XOXQYCYGYOYQb,b."],
    [-31, "ACAGAOAQBVBWBYDADWDXGTKCKGKOKQL-OAOWOXPmPnPpPrPsPuQAQWQXSvSwSyTjVOVQWGWOWQXCXtYSYj"],
    [-20, "DTFCFGFOFQKuLCLGLOLQLtOTQTRCRGRORQRcRdReRoRqSTSVSWSYTCTGTOTQTSTfVSVjVvVwVxVyWSWjWzXcXdXeXoXq"],
  ])],
  ['Yu Gothic Medium', pairs([
    [-430, "P,P."],
    [-379, "F,F."],
    [-236, "-YT:T;Y,Y-Y."],
    [-225, "-TT,T-T."],
    [-215, "TaTcTeTgTmTnToTpTqTrTu"],
    [-205, "Ts"],
    [-195, "V,V."],
    [-184, "TdTvTwTxTyTzYg"],
    [-154, "YaYcYeYoYqr,r."],
    [-143, "YdYsYu"],
    [-133, "W,W.Y:Y;YmYnYpYr"],
    [-123, "-VV-y,y."],
    [-113, "v,v."],
    [-102, "FmFnFpFrFuVgYzw,w."],
    [-92, "AYF-FaVaVcVeVoVqW-Yxf,f."],
    [-82, "-WAVAWFcFdFeFgFoFqFsLVLWLYVAVdWAYAYvYwYy"],
    [-72, "ATFAFzLTTAV:V;VmVnVpVrVsVuWaWcWeWgWoWq"],
    [-61, "FvFwFxFyPAWdWmWnWpWrWsWu"],
    [-51, "TfW:W;"],
    [-41, "AvAwAyGVGWGYKvKwKyOYPaPcPdPePgPoPqPsQYVzXvXwXyZvZwZyb,b."],
    [-31, "-A-X-ZA-ACAGAOAQAtBWBYDADVDWDXDYGTK-KCKGKOKQKtLvLwLyOAOVOWOXPmPnPpPrPuQAQVQWQXVCVGVOVQVjWCWGWOWQWjX-XCXOXQXtYCYGYOYQYj"],
    [-20, "BVDTFCFGFOFQKuL-LCLGLOLQLtOTQTRCRGRORQRcRdReRoRqSTSVSWSYSvSwSyTCTGTOTQTSTiTjVSVvVwVxVyWSWzYSYiYt"],
  ])],
])

export function yuLatinPair(identity: FontIdentity, openType?: boolean) {
  const names = japaneseFamily(identity.name)
  if (!names || identity.alias || identity.embedded) return
  // As with the advances, bold on the base Mincho family is simulated.
  const family = names[0] === 'Yu Mincho' ? 'Yu Mincho' : identity.family
  if (!family || (!openType && (family === 'Yu Mincho' || family === 'Yu Mincho Demibold'))) return
  return yuPairs.get(family)
}
