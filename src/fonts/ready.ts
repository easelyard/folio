// Measuring or painting with a pending host font can start a download.
// A loaded subset does not guarantee other weights and ranges are ready.
type Pending = { count: number; names: Set<string> }
let pending: WeakMap<FontFaceSet, Pending> | undefined

// A host callback, or a caller between two renders, can replace a
// declaration without changing the number of entries.
export function refreshFonts() {
  pending = undefined
}

const key = (s: string) => s.replace(/^"|"$/g, '').trim().toLowerCase().toUpperCase()

function waiting(fonts: FontFaceSet) {
  const count = fonts.size
  if (!pending) {
    pending = new WeakMap()
    queueMicrotask(refreshFonts)
  }
  const prior = pending.get(fonts)
  if (prior?.count === count) return prior.names
  const names = new Set<string>()
  fonts.forEach((face) => {
    if (face.status === 'unloaded' || face.status === 'loading') names.add(key(face.family))
  })
  pending.set(fonts, { count, names })
  return names
}

// Folio builds these stacks from quoted names, bare fallback names and
// generic families. Keep the optional canvas size prefix and stack order.
export function readyFont(font: string, node?: Node) {
  const fonts = (node?.ownerDocument ?? globalThis.document)?.fonts
  if (!fonts?.size) return font
  const names = waiting(fonts)
  if (!names.size) return font
  const prefix = /^[^",]*?\dpx /.exec(font)?.[0] ?? ''
  // Generated names are plain literals. Do not interpret CSS escapes.
  if (font.includes('\\')) return prefix + 'sans-serif'
  const families = font.slice(prefix.length).match(/"[^"]*"|[^",\s][^",]*/g)
  if (!families) return font
  const ready = families.filter(
    (f) => /^(?:sans-serif|serif|monospace)$/.test(f) || !names.has(key(f)),
  )
  return ready.length === families.length ? font : prefix + (ready.join(', ') || 'sans-serif')
}
