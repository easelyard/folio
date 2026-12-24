import { unzipSync } from 'fflate'

export type NodeRef = Element | null | undefined
export const children = (e: NodeRef, name?: string) =>
  Array.from(e?.children ?? []).filter((n) => !name || n.localName === name)
export function get(e: NodeRef, ...path: string[]): Element | undefined {
  for (const name of path) {
    let child = e?.firstElementChild
    while (child && child.localName !== name) child = child.nextElementSibling
    if (!child) return
    e = child
  }
  return e ?? undefined
}
export const attr = (e: NodeRef, key: string) => e?.getAttribute(key) ?? undefined
export function num(e: NodeRef, key: string, fallback = 0) {
  const value = Number(attr(e, key))
  return Number.isFinite(value) ? value : fallback
}
export const yes = (s?: string) => s === '1' || s === 'true' || s === 'on'
export const px = (v: number) => v / 9525
export const rel = (e: NodeRef, name = 'id') =>
  Array.from(e?.attributes ?? []).find(
    (a) => a.localName === name && a.namespaceURI?.endsWith('/relationships'),
  )?.value

function resolve(base: string, target: string) {
  if (/^[a-z]+:|^\/\/|\\/i.test(target)) return ''
  const parts = target.startsWith('/') ? [] : base.split('/').slice(0, -1)
  for (const p of target.split('/')) {
    if (p === '..') {
      if (!parts.pop()) return ''
    } else if (p && p !== '.') parts.push(p)
  }
  return parts.join('/')
}

export function parse(data: Uint8Array) {
  if (data.length > 16_000_000) throw Error('XML part too large')
  const encoding = data[0] === 255 ? 'utf-16le' : data[0] === 254 ? 'utf-16be' : 'utf-8'
  const xml = new TextDecoder(encoding).decode(data)
  if (/<!DOCTYPE|<\?(?!xml\s)/i.test(xml)) throw Error('Unsupported XML declaration')
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  if (doc.getElementsByTagName('parsererror').length || doc.getElementsByTagName('*').length > 200000)
    throw Error('Invalid or oversized XML')
  return doc.documentElement
}

export interface PackageLimits {
  /** Maximum archive length in bytes. Defaults to 50 MiB. */
  maxBytes?: number
  /** Maximum number of ZIP entries, including directories. Defaults to 10,000. */
  maxEntries?: number
  /** Maximum combined uncompressed ZIP size in bytes. Defaults to 256 MiB. */
  maxUncompressedBytes?: number
}

export class Package {
  private files: Record<string, Uint8Array>
  private parts = new Map<string, Element>()
  private links = new Map<string, Map<string, string>>()
  readonly paths = new WeakMap<Document, string>()

  constructor(data: Uint8Array, limits: PackageLimits) {
    const { maxEntries = 10000, maxUncompressedBytes = 256 * 1024 * 1024 } = limits
    let total = 0,
      count = 0
    this.files = unzipSync(data, {
      filter: (entry) => {
        if (
          ++count > maxEntries ||
          entry.originalSize > 64_000_000 ||
          (total += entry.originalSize) > maxUncompressedBytes
        )
          throw Error('Document too large')
        return (
          !entry.name.endsWith('/') && !entry.name.split('/').some((p) => ['..', '__proto__'].includes(p))
        )
      },
    })
  }

  bytes(path: string) {
    if (Object.hasOwn(this.files, path)) return this.files[path]
    if (path.includes('%')) {
      try {
        const decoded = decodeURIComponent(path)
        if (Object.hasOwn(this.files, decoded)) return this.files[decoded]
      } catch {
        /* Malformed OPC URI */
      }
    }
    return undefined
  }

  xml(path: string) {
    const data = this.bytes(path)
    if (data && !this.parts.has(path)) {
      const root = parse(data)
      this.paths.set(root.ownerDocument, path)
      if (this.parts.size >= 64) this.parts.delete(this.parts.keys().next().value!)
      this.parts.set(path, root)
    }
    return this.parts.get(path)
  }

  link(base: string, type?: string, id?: string) {
    if (!this.links.has(base)) {
      const i = base.lastIndexOf('/') + 1
      const root = this.xml(base.slice(0, i) + '_rels/' + base.slice(i) + '.rels')
      const links = new Map<string, string>()
      for (const n of children(root, 'Relationship')) {
        if (attr(n, 'TargetMode') === 'External') continue
        const target = attr(n, 'Target')
        if (!target) continue
        const path = resolve(base, target)
        const id = attr(n, 'Id'),
          kind = attr(n, 'Type')?.split('/').pop()
        if (id) links.set('id/' + id, path)
        if (kind && !links.has('type/' + kind)) links.set('type/' + kind, path)
      }
      this.links.set(base, links)
    }
    return this.links.get(base)!.get(type ? 'type/' + type : 'id/' + (id ?? '')) ?? ''
  }
}
