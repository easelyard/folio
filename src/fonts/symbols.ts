export function bulletGlyph(label: string, typeface?: string) {
  if (label.length !== 1) return label
  // Symbol runs may contain the original single byte or its F000 private-use alias.
  const code = label.charCodeAt(0)
  const byte = code >= 0xf000 && code <= 0xf0ff ? code - 0xf000 : code
  const face = typeface?.trim().toLowerCase().replace(/\s/g, '')
  if (byte <= 255 && (face === 'wingdings' || face === 'wingdings2')) {
    const common: Record<number, string> = {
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
    if (face === 'wingdings2' && byte === 0x50) return '✓'
    return common[byte] ?? '•'
  }
  if (face === 'symbol') {
    const marks: Record<number, string> = {
      0xb7: '•',
      0xa8: '♦',
      0xae: '→',
      0xde: '⇒',
      0xe0: '◊',
      0x2d: '−',
    }
    if (marks[byte]) return marks[byte]
  }
  if (face === 'couriernew' && byte === 0x6f) return '○'
  return code >= 0xf000 && code <= 0xf8ff ? '•' : label
}
