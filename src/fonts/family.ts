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
