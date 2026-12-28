import type { PackageLimits } from '../api.js'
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

export function parse(data: Uint8Array, maxElements = 200000) {
  if (data.length > 16_000_000) throw Error('XML part too large')
  const encoding = data[0] === 255 ? 'utf-16le' : data[0] === 254 ? 'utf-16be' : 'utf-8'
  const xml = new TextDecoder(encoding).decode(data)
  if (/<!DOCTYPE|<\?(?!xml\s)/i.test(xml)) throw Error('Unsupported XML declaration')
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  if (
    doc.getElementsByTagName('parsererror').length ||
    doc.getElementsByTagName('*').length > maxElements
  )
    throw Error('Invalid or oversized XML')
  return doc.documentElement
}

export class Package {
  readonly fonts = new Map<string, string>()
  private files: Record<string, Uint8Array>
  private deferred = new Map<string, number>()
  private archive?: Uint8Array
  private parts = new Map<string, Element>()
  private links = new Map<string, Map<string, string>>()
  readonly paths = new WeakMap<Document, string>()

  constructor(data: Uint8Array, limits: PackageLimits) {
    const { maxEntries = 10000, maxUncompressedBytes = 256 * 1024 * 1024 } = limits
    let total = 0,
      count = 0
    // fflate reads the central directory and checks every entry up front.
    // Defer media and non-rendering parts in batches to bound repeat scans.
    let group = 0,
      size = 0,
      entries = 0
    this.files = unzipSync(data, {
      filter: (entry) => {
        if (
          ++count > maxEntries ||
          entry.originalSize > 64_000_000 ||
          (total += entry.originalSize) > maxUncompressedBytes
        )
          throw Error('Document too large')
        const name = entry.name
        if (name.endsWith('/') || name.split('/').some((p) => p === '..' || p === '__proto__'))
          return false
        if (/\.(xml|rels)$/i.test(name) && !/\/(slides|notesSlides|charts|diagrams)\//.test(name))
          return true
        if (size + entry.originalSize > 8 * 1024 * 1024 || entries >= 64) {
          group++
          entries = size = 0
        }
        entries++
        size += entry.originalSize
        this.deferred.set(name, group)
        return false
      },
    })
    if (this.deferred.size) this.archive = data.slice()
  }

  bytes(path: string, decode = true): Uint8Array | undefined {
    const group = this.deferred.get(path)
    if (group !== undefined && this.archive) {
      const expanded = unzipSync(this.archive, {
        filter: (entry) => this.deferred.get(entry.name) === group,
      })
      for (const [name, bytes] of Object.entries(expanded)) {
        this.files[name] = bytes
        this.deferred.delete(name)
      }
      if (!this.deferred.size) this.archive = undefined
    }
    if (Object.hasOwn(this.files, path)) return this.files[path]
    if (decode && path.includes('%')) {
      try {
        const decoded = decodeURIComponent(path)
        if (decoded !== path) return this.bytes(decoded, false)
      } catch {
        /* Malformed OPC URI */
      }
    }
    return undefined
  }

  // Dense worksheet data uses several XML elements per value. Parse only
  // workbook-referenced parts under a separate cumulative budget and let the
  // DOM go once the sparse cell model has been built.
  private sheetElements = 1_500_000
  sheetPart(path: string, tag: 'worksheet' | 'sst') {
    const data = this.bytes(path)
    if (!data) return
    if (this.sheetElements <= 0) throw Error('Workbook XML too large')
    // Large rectangular exports often store a cell for every styled blank.
    // Only worksheets get the extra space, within the same aggregate limit.
    const otherLimit = 600_000
    const limit = tag === 'worksheet' ? 1_000_000 : otherLimit
    const root = parse(data, Math.min(limit, this.sheetElements))
    const count = root.ownerDocument.getElementsByTagName('*').length
    if (count > otherLimit && root.localName !== 'worksheet')
      throw Error('Invalid or oversized XML')
    this.sheetElements -= count
    if (root.localName !== tag && !(tag === 'worksheet' && root.localName === 'chartsheet')) return
    this.paths.set(root.ownerDocument, path)
    return root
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
        const id = attr(n, 'Id'),
          kind = attr(n, 'Type')?.split('/').pop()
        // Local hyperlink fragments refer to locations, not package parts.
        if (kind === 'hyperlink') {
          if (id && target.startsWith('#') && (attr(n, 'TargetMode') ?? 'Internal') === 'Internal')
            links.set('type/hyperlink/id/' + id, target)
          continue
        }
        const path = resolve(base, target)
        if (id) {
          links.set('id/' + id, path)
          if (kind) links.set('type/' + kind + '/id/' + id, path)
        }
        if (kind && !links.has('type/' + kind)) links.set('type/' + kind, path)
      }
      this.links.set(base, links)
    }
    const key = type ? 'type/' + type + (id ? '/id/' + id : '') : 'id/' + (id ?? '')
    return this.links.get(base)!.get(key) ?? ''
  }
}

// Both OPC and legacy Office readers supply the layout engines with local parts.
export type Parts = Pick<Package, 'xml' | 'bytes' | 'link' | 'paths'> & {
  fonts?: ReadonlyMap<string, string>
}
