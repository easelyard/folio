import { inflateSync } from 'fflate'
import { parse } from './package.js'
import { basicPresets, compressedPresets } from './presetsData.js'

// Both build-time partitions use the same DrawingML vocabulary. Common
// shapes can be rendered without inflating the larger definition set.
let basic: Map<string, Element> | undefined
let remaining: Map<string, Element> | undefined

function index(xml: Uint8Array) {
  const root = parse(xml)
  return new Map(Array.from(root.children, (shape) => [shape.localName, shape]))
}

export function presetDefinition(name: string): Element {
  basic ??= index(new TextEncoder().encode(basicPresets))
  const definition = basic.get(name)
  if (definition) return definition

  if (!remaining) {
    const compressed = Uint8Array.from(atob(compressedPresets), (ch) => ch.charCodeAt(0))
    remaining = index(inflateSync(compressed))
  }
  const result = remaining.get(name) ?? basic.get('rect')
  if (!result) throw Error('Missing DrawingML rectangle definition')
  return result
}
