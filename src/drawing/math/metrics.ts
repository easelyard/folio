// Independently measured Cambria Math advances at 256 px, in thousandths
// of an em. Latin italic, then Greek italic, bold and bold italic.
// Word display controls use the same advances in joined and split runs.
// prettier-ignore
const alphabets: [number, number[]][] = [
  [0x1d434, [
    633, 656, 597, 692, 625, 611, 630, 728, 379, 382, 698, 532, 851,
    732, 676, 620, 676, 637, 529, 595, 689, 625, 950, 645, 603, 592,
  ]],
  [0x1d44e, [
    557, 539, 460, 580, 496, 550, 612, 555, 317, 359, 552, 316, 838,
    574, 533, 558, 539, 476, 462, 395, 574, 544, 739, 532, 560, 483,
  ]],
  [0x1d6e2, [
    633, 656, 608, 613, 625, 592, 728, 680, 379, 698, 625, 851, 732,
    603, 676, 716, 620, 680, 607, 595, 623, 731, 645, 762, 679, 613,
  ]],
  [0x1d6fc, [
    600, 606, 525, 538, 455, 475, 524, 562, 260, 541, 518, 548, 509,
    482, 533, 593, 564, 432, 585, 458, 506, 677, 581, 704, 726, 556,
    465, 586, 577, 683, 536, 799,
  ]],
  [0x1d6c2, [
    638, 611, 565, 581, 501, 451, 625, 596, 354, 609, 566, 622, 526,
    453, 584, 656, 588, 475, 621, 503, 576, 766, 547, 815, 804, 586,
    486, 631, 573, 776, 581, 868,
  ]],
  [0x1d736, [
    671, 677, 603, 580, 515, 517, 602, 624, 333, 608, 563, 636, 567,
    516, 577, 686, 621, 479, 630, 510, 571, 756, 657, 777, 800, 608,
    497, 656, 623, 764, 588, 872,
  ]],
]

// Optical italic advances in thousandths of an em from synthetic
// Word script and script-script runs. Canvas cannot request ssty.
// prettier-ignore
const scriptVariables: typeof alphabets = [
  [0x1d434, [
    663, 680, 607, 717, 639, 625, 653, 749, 393, 480, 720, 547, 881,
    757, 700, 646, 698, 658, 551, 616, 720, 653, 981, 686, 625, 621,
  ]],
  [0x1d44e, [
    625, 600, 505, 641, 542, 601, 661, 621, 351, 470, 606, 352, 935,
    650, 592, 629, 599, 530, 484, 440, 650, 566, 819, 590, 633, 530,
  ]],
  [0x1d6fc, [
    666, 688, 593, 596, 505, 530, 604, 633, 319, 599, 582, 646, 576,
    542, 592, 663, 644, 484, 650, 508, 576, 753, 670, 791, 812,
  ]],
]
// prettier-ignore
const nestedVariables: typeof alphabets = [
  [0x1d434, [
    741, 754, 664, 795, 705, 690, 729, 835, 435, 540, 801, 605, 975,
    840, 774, 723, 774, 729, 621, 681, 814, 729, 1092, 783, 696, 693,
  ]],
  [0x1d44e, [
    675, 644, 534, 681, 573, 636, 691, 669, 375, 489, 644, 381, 1004,
    705, 630, 684, 644, 570, 495, 470, 705, 575, 874, 634, 690, 561,
  ]],
  [0x1d6fc, [
    714, 744, 645, 639, 540, 570, 660, 690, 365, 639, 630, 723, 627,
    585, 630, 710, 705, 524, 699, 540, 630, 813, 735, 855, 874,
  ]],
]

// Upright punctuation keeps its display advance in Word scripts. Figures
// and infinity use optical forms even in mixed tokens such as "(12)".
const scriptSigns = new Map<string, number>()
// prettier-ignore
for (const [chars, units] of [
  ['±÷', 1530], ['×', 1463], ['∑', 1451], ['∈', 1276], ['{}', 793], ['()', 850],
  ['[]', 717], ['|', 648], [',.', 420], [';:', 540], ['!', 585], ['/', 1004],
] as const) {
  for (const ch of chars) scriptSigns.set(ch, units / 2048)
}

export function signWidth(display: string, deep: boolean) {
  let width = 0
  for (const ch of display) {
    let advance = scriptSigns.get(ch)
    if (ch === '∞') advance = deep ? 1.018 : 0.923
    else if (/\d/.test(ch)) advance = deep ? 0.595 : 0.579
    if (!advance) return 0
    width += advance
  }
  return width
}

export type VariableLevel = 'display' | 'script' | 'nested'

export function variableWidth(display: string, level: VariableLevel = 'display') {
  const table =
    level === 'display' ? alphabets : level === 'script' ? scriptVariables : nestedVariables
  let total = 0
  for (const ch of display) {
    // Unicode encodes italic h separately in Letterlike Symbols.
    const code = ch === 'ℎ' ? 0x1d455 : ch.codePointAt(0)!
    let advance = 0
    for (const [first, widths] of table) {
      advance = widths[code - first]
      if (advance) break
    }
    if (!advance) return 0
    total += advance
  }
  return total / 1000
}

// Optical script forms have a taller x-height and shorter ascenders.
// Use the same estimate for an isolated script and a row of script runs.
export function scriptInk(
  text: string,
  em: number,
  above: number,
  below: number,
  deep = false,
  slide = false,
) {
  let height = above > em * 0.6 ? 0.67 : 0.5
  if (/^[0-9]+$/.test(text)) {
    height = deep ? 0.604 : 0.635
    // Small differences in first-level figure ascents can move a
    // centered fence across the threshold for its next display form.
    if (slide && !deep) {
      if (text.includes('5')) height = 0.655
      else if (/^[147]+$/.test(text)) height = /^7+$/.test(text) ? 0.61 : 0.627
    }
  } else if (deep && !slide && text.includes('f')) height = 0.706
  else if (/[ij]/.test(text)) height = 0.695
  return { above: em * height, below: below > em * 0.1 ? em * (deep ? 0.215 : 0.191) : below }
}

// Right corner corrections from synthetic Word equations and optical script metrics,
// in thousandths of the base em. Each row gives the adjustment for
// a tall subscript, superscript, low subscript and nested subscript.
const corners = new Map<string, readonly [number, number, number, number]>()
// prettier-ignore
for (const [chars, lower, upper, low, nested] of [
  ['a', 0, 22, 0, 0], ['b', 32, 30, 32, 40], ['c', 22, 50, 22, 26], ['d', 0, 32, 0, 0],
  ['e', 30, 50, 30, 50], ['f', 158, 60, 197, 180], ['g', 32, 18, 32, 26], ['h', 0, 18, 0, 0],
  ['i', 0, 52, 0, 0], ['j', 32, 48, 60, 40], ['k', 0, 50, 0, 0], ['l', 0, 32, 0, 0],
  ['mn', 0, 18, 0, 0], ['o', 32, 30, 40, 28], ['p', 32, 20, 40, 28], ['q', 20, 30, 20, 16],
  ['r', 111, 48, 168, 98], ['s', 22, 48, 42, 31], ['t', 13, 55, 13, 0], ['u', 0, 28, 0, 0],
  ['v', 10, 60, 60, 28], ['w', 32, 60, 60, 26], ['x', 10, 52, 10, 0], ['y', 30, 50, 88, 47],
  ['z', 22, 50, 22, 26], ['A', 0, -10, 0, 0], ['B', 44, 27, 88, 59], ['C', 59, 59, 59, 47],
  ['D', 59, 29, 59, 62], ['E', 54, 39, 54, 54], ['F', 110, 40, 197, 139], ['G', 30, 60, 60, 54],
  ['H', 59, 29, 59, 54], ['I', 59, 32, 59, 54], ['J', 59, 20, 59, 54], ['K', 80, 52, 80, 68],
  ['L', 0, -58, 0, 0], ['M', 59, 24, 59, 54], ['N', 83, 55, 83, 54], ['O', 44, 24, 88, 49],
  ['P', 107, 24, 195, 110], ['Q', 32, 29, 32, 49], ['R', 17, 29, 17, 20], ['S', 44, 51, 44, 44],
  ['T', 107, 54, 137, 142], ['U', 61, 37, 61, 51], ['V', 133, 55, 234, 156], ['W', 133, 62, 215, 156],
  ['X', 42, 45, 42, 57], ['Y', 164, 42, 164, 166], ['Z', 29, 42, 29, 54],
  ['α', 0, 50, 0, 0], ['β', 62, 30, 62, 50], ['γ', 34, 60, 98, 80], ['δ', 28, 60, 28, 0],
  ['ν', 22, 50, 42, 0], ['λ', 0, -19, 0, 0], ['μ', 0, 30, 0, 0], ['ρ', 32, 22, 42, 30], ['φ', 0, 30, 42, 0], ['ω', 0, 22, 42, 0],
] as const) {
  for (const ch of chars) corners.set(ch, [lower, upper, low, nested])
}

export function scriptKern(base: string, text: string, above: boolean, nested: boolean) {
  const last = base.at(-1)
  if (!last) return
  const row = corners.get(last)
  if (!row || !/^[a-z0-9]/.test(text)) return
  const [lower, upper, low, deep] = row
  const ch = text[0]
  // Descending tails reach the sloping corner of the base.
  const tail = /[fgj]/.test(ch)
  if (above) {
    if (nested) return
    if (tail) return (/[abdghlpquxyαβλ]/.test(last) ? upper + 25 : last === 'μ' ? 98 : 46) / 1000
    if (ch === 'x' && !/[ijt]/.test(last)) return (upper + 21) / 1000
    if (/[bdfhkl]/.test(ch) && /[ijk]/.test(last)) return last === 'j' ? 0.018 : 0.032
    return (upper - (ch === '1' ? 20 : 0)) / 1000
  }
  const tall = /[bdfhijklt]/.test(ch)
  if (nested) return tall ? 0 : -deep / 1000
  if (tail) {
    if (/[fgjpqyγμρφ]/.test(last)) return -low / 1000
    if (ch === 'g') return -(low + 42) / 1000
    return -(lower + (ch === 'j' ? 88 : 56)) / 1000
  }
  if (/\d/.test(ch)) return -(lower + (ch === '1' ? 22 : 0)) / 1000
  return -(tall ? lower : low) / 1000
}
