import { attr, children, get, type NodeRef } from '../container/package.js'

export function scriptFor(language?: string) {
  if (/^ja(?:-|$)/i.test(language ?? '')) return 'Jpan'
  if (/^ko(?:-|$)/i.test(language ?? '')) return 'Hang'
  if (/^zh-(?:TW|HK|MO|Hant)/i.test(language ?? '')) return 'Hant'
  return 'Hans'
}

// Both hosts use the same DrawingML font scheme. The generic East Asian
// slot is often empty, with actual names recorded on script-specific entries.
export function themeFace(theme: NodeRef, major: boolean, east: boolean, script: string) {
  const group = get(theme, 'fontScheme', major ? 'majorFont' : 'minorFont')
  return (
    attr(get(group, east ? 'ea' : 'latin'), 'typeface') ||
    (east
      ? attr(
          children(group, 'font').find((f) => attr(f, 'script') === script),
          'typeface',
        )
      : undefined)
  )
}

export function substitute(fonts: ReadonlyMap<string, string> | undefined, name?: string) {
  return name ? fonts?.get(name.trim().toLowerCase()) : undefined
}

// A separate key space keeps the fallback out of caller and embedded aliases.
export const bundledFamilies = new WeakMap<ReadonlyMap<string, string>, string>()

export function calibriStack(fonts: ReadonlyMap<string, string> | undefined, name = 'Calibri') {
  const bundled = fonts && /^calibri$/i.test(name.trim()) && bundledFamilies.get(fonts)
  return 'Calibri, Carlito, ' + (bundled ? '"' + bundled + '", ' : '')
}

export const bundledMath = new WeakMap<ReadonlyMap<string, string>, string>()

export function mathStack(fonts?: ReadonlyMap<string, string>, authored?: string) {
  const names = new Set<string>()
  for (const name of [authored?.trim(), 'Cambria Math', 'STIX Two Math']) {
    if (!name) continue
    const alias = substitute(fonts, name)
    if (alias) names.add(alias)
    if (/^[\p{L}\p{N} ._-]{1,100}$/u.test(name)) names.add(name)
  }
  const bundled = fonts && bundledMath.get(fonts)
  if (bundled) names.add(bundled)
  return [...names].map((name) => '"' + name + '"').join(', ') + ', "DejaVu Serif", serif'
}
