import type { Parts } from './package.js'
import type { Binary } from './binary.js'

type Attributes = Record<string, string | number | undefined>
const relationships = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'

// Reuse the existing layout vocabulary directly in detached XML documents.
// No serialization, reparsing, temporary archive or application DOM insertion.
export class LegacyParts implements Parts {
  constructor(readonly fonts?: ReadonlyMap<string, string>) {}
  readonly paths = new WeakMap<Document, string>()
  readonly patternFallbacks = new WeakMap<Element, { report: () => void; foreground?: Element }>()
  private roots = new Map<string, Element>()
  private media = new Map<string, Uint8Array>()
  private links = new Map<string, Map<string, string>>()
  private count = 0
  private characters = 0

  text(parent: Element, content: string) {
    if ((this.characters += content.length) > 16000000) throw Error('Too much Office text')
    this.add(parent, 't').textContent = content
  }

  create(path: string, tag: string) {
    if (this.roots.size >= 10000) throw Error('Too many document parts')
    const doc = document.implementation.createDocument(null, tag)
    this.paths.set(doc, path)
    this.roots.set(path, doc.documentElement)
    return doc.documentElement
  }
  add(parent: Element, tag: string, attributes: Attributes = {}) {
    if (++this.count > 600000) throw Error('Too many Office elements')
    const node = parent.ownerDocument.createElement(tag)
    for (const [key, value] of Object.entries(attributes))
      if (value !== undefined) node.setAttribute(key, String(value))
    parent.appendChild(node)
    return node
  }
  connect(node: Element, path: string, key = 'id') {
    const base = this.paths.get(node.ownerDocument)!
    const links = this.links.get(base) ?? new Map()
    const id = 'r' + links.size
    links.set(id, path)
    this.links.set(base, links)
    node.setAttributeNS(relationships, 'r:' + key, id)
  }
  relate(base: string, type: string, path: string) {
    const links = this.links.get(base) ?? new Map()
    links.set(type, path)
    this.links.set(base, links)
  }
  image(parent: Element, data: Uint8Array) {
    const name = 'image' + this.media.size
    this.media.set(name, data)
    const fill = this.add(parent, 'blipFill')
    this.connect(this.add(fill, 'blip'), name, 'embed')
    return fill
  }
  xml(path: string) {
    return this.roots.get(path)
  }
  bytes(path: string) {
    return this.media.get(path)
  }
  link(base: string, type?: string, id?: string) {
    return this.links.get(base)?.get(type ?? id ?? '') ?? ''
  }
}

export function rgb(value: number) {
  return [0, 8, 16].map((shift) => ((value >>> shift) & 255).toString(16).padStart(2, '0')).join('')
}

// MS-ODRAW OfficeArtBlip: a UID, optional second UID, and a one-byte tag
// precede JPEG, PNG and DIB payloads.
export function blip(type: number, instance: number, data: Binary) {
  const skip = instance & 1 ? 33 : 17
  if (data.length <= skip) return
  if ([0xf01d, 0xf01e, 0xf02a].includes(type)) return data.data.subarray(skip)
  if (type !== 0xf01f || data.length < skip + 40 || data.u32(skip) < 40) return
  const dib = data.slice(skip)
  const bits = dib.u16(14)
  const colors = dib.u32(32) || (bits <= 8 ? 1 << bits : 0)
  const result = new Uint8Array(dib.length + 14)
  const header = new DataView(result.buffer)
  header.setUint16(0, 0x4d42, true)
  header.setUint32(2, result.length, true)
  header.setUint32(10, 14 + dib.u32(0) + colors * 4, true)
  result.set(dib.data, 14)
  return result
}
