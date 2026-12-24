import { inflateSync } from 'fflate'
import { parse } from './package.js'

// Both build-time partitions use the same DrawingML vocabulary. Common
// shapes can be rendered without inflating the larger definition set.
declare const DRAWINGML_BASIC_PRESETS: string
declare const DRAWINGML_PRESETS: string
let basic: Map<string, Element> | undefined
let remaining: Map<string, Element> | undefined

function index(xml: Uint8Array) {
  const root = parse(xml)
  return new Map(Array.from(root.children, (shape) => [shape.localName, shape]))
}

export function presetDefinition(name: string): Element {
  basic ??= index(new TextEncoder().encode(DRAWINGML_BASIC_PRESETS))
  const definition = basic.get(name)
  if (definition) return definition

  if (!remaining) {
    const compressed = Uint8Array.from(atob(DRAWINGML_PRESETS), (ch) => ch.charCodeAt(0))
    remaining = index(inflateSync(compressed))
  }
  const result = remaining.get(name) ?? basic.get('rect')
  if (!result) throw Error('Missing DrawingML rectangle definition')
  return result
}
