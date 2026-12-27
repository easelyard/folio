const wingdings: Record<number, string> = {
  0x6c: '●',
  0x6d: '○',
  0x6e: '■',
  0x6f: '□',
  0x70: '□',
  0x71: '❑',
  0x75: '◆',
  0x76: '❖',
  0xa7: '▪',
  0xa8: '▫',
  0xb2: '⟡',
  0xd8: '➢',
  0xe0: '➔',
  0xe8: '➔',
  0xf0: '⇨',
  0xfb: '✗',
  0xfc: '✓',
  0xfe: '☑',
}

// Unicode's Adobe Symbol Encoding mapping, using Greek letters for the
// ambiguous delta, omega and mu slots. Leave font-specific pieces unknown.
function symbol(byte: number) {
  if (byte >= 0x40 && byte <= 0x5f) return '≅ΑΒΧΔΕΦΓΗΙϑΚΛΜΝΟΠΘΡΣΤΥςΩΞΨΖ[∴]⊥_'[byte - 0x40]
  if (byte >= 0x61 && byte <= 0x7e) return 'αβχδεφγηιϕκλμνοπθρστυϖωξψζ{|}∼'[byte - 0x61]
  if (byte >= 0xa0 && byte <= 0xbc) return '€ϒ′≤⁄∞ƒ♣♦♥♠↔←↑→↓°±″≥×∝∂•÷≠≡≈…'[byte - 0xa0]
  if (byte >= 0xc0 && byte <= 0xd1) return 'ℵℑℜ℘⊗⊕∅∩∪⊃⊇⊄⊂⊆∈∉∠∇'[byte - 0xc0]
  if (byte >= 0xd5 && byte <= 0xe1) return '∏√⋅¬∧∨⇔⇐⇑⇒⇓◊〈'[byte - 0xd5]
  if (byte >= 0x20 && byte <= 0x3f) return ' !∀#∃%&∋()∗+,−./0123456789:;<=>?'[byte - 0x20]
  return (
    { 0xbf: '↵', 0xe5: '∑', 0xf1: '〉', 0xf2: '∫', 0xf3: '⌠', 0xf5: '⌡' } as Record<number, string>
  )[byte]
}

function mapped(byte: number, face?: string) {
  if (face === 'symbol') return symbol(byte)
  if (face === 'wingdings3' && byte === 0x7d) return '▶'
  if (face === 'wingdings2' && byte === 0x50) return '✓'
  if (face === 'wingdings' || face === 'wingdings2') return wingdings[byte]
}

const normalizeFace = (name?: string) => name?.trim().toLowerCase().replace(/\s/g, '')

// DrawingML sym is a font slot, not an instruction to reinterpret Latin
// text. An explicit Word sym, in contrast, contains a character code.
export function symbolText(text: string, typeface?: string) {
  const face = normalizeFace(typeface)
  return text.replace(/[\uf000-\uf0ff]/g, (ch) => mapped(ch.charCodeAt(0) - 0xf000, face) ?? ch)
}

function symbolByte(code: number) {
  return code >= 0xf000 && code <= 0xf0ff ? code - 0xf000 : code
}

// A Word symbol code selects a slot in the symbol cmap. The Unicode
// equivalent can be shared by two slots with different shapes and widths.
export function symbolSlot(code: number, typeface?: string) {
  const byte = symbolByte(code)
  const face = normalizeFace(typeface)
  if (!face || !mapped(byte, face)) return
  const name =
    face === 'symbol' ? 'Symbol' : face.replace(/^wingdings([23])?$/, 'Wingdings $1').trim()
  return { name, glyph: String.fromCharCode(0xf000 + byte) }
}

export function explicitSymbol(code: number, typeface?: string) {
  return mapped(symbolByte(code), normalizeFace(typeface)) ?? String.fromCodePoint(code)
}

export function bulletGlyph(label: string, typeface?: string) {
  if (label.length !== 1) return label
  const code = label.charCodeAt(0)
  const byte = symbolByte(code)
  const face = normalizeFace(typeface)
  if (face === 'couriernew' && byte === 0x6f) return '○'
  const fallback =
    (byte <= 255 && (face === 'wingdings' || face === 'wingdings2')) ||
    (code >= 0xf000 && code <= 0xf8ff)
  return mapped(byte, face) ?? (fallback ? '•' : label)
}
