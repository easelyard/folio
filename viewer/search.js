// Escape input so the search box always matches literal text. Match indices
// stay in the original UTF-16 coordinates used by the selection layer.
export function matcher(text, matchCase, wholeWords) {
  const escaped = text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const word = '[\\p{L}\\p{N}\\p{M}_]'
  const pattern = wholeWords ? '(?<!' + word + ')' + escaped + '(?!' + word + ')' : escaped
  return new RegExp(pattern, matchCase ? 'gu' : 'giu')
}
