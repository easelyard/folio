import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { DOMParser, XMLSerializer } from '@xmldom/xmldom'
import { deflateSync } from 'fflate'

const original = new URL('../vendor/ecma-376/presetShapeDefinitions.xml', import.meta.url)
const sha256 = '2f7c868d857c1e3c4b5a6068759fe0e07d77ad58377a6618d1b02ba3507b6939'
const basic = new Set(['rect', 'line', 'lineInv', 'straightConnector1', 'ellipse'])
const serializer = new XMLSerializer()
const xml = (node) => serializer.serializeToString(node)

// ECMA-376-1:2016, ST_ShapeType, p. 3056 distinguishes a single upward
// arrow from upDownArrow. Annex D supplies the latter twice, identically.
// Derive a single upward arrow from the downward one, including the text
// rectangle, handles and connection directions. Keep the vendor file intact.
function upwardArrow(down) {
  const doc = down.ownerDocument
  const up = doc.createElement('upArrow')
  for (const child of down.childNodes) up.appendChild(child.cloneNode(true))

  const guides = up.getElementsByTagName('gdLst')[0]
  function reflect(y) {
    if (y === 'b') return 't'
    if (y === 't') return 'b'
    if (y !== 'y1' && y !== 'y2') throw Error('Unexpected vertical arrow guide')
    return 'mirror_' + y
  }
  for (const ref of ['y1', 'y2']) {
    const g = doc.createElementNS(guides.namespaceURI, 'gd')
    g.setAttribute('name', reflect(ref))
    g.setAttribute('fmla', '+- b 0 ' + ref)
    guides.appendChild(g)
  }
  for (const name of ['pos', 'pt']) {
    for (const p of up.getElementsByTagName(name)) p.setAttribute('y', reflect(p.getAttribute('y')))
  }
  const rect = up.getElementsByTagName('rect')[0]
  const top = rect.getAttribute('t')
  rect.setAttribute('t', reflect(rect.getAttribute('b')))
  rect.setAttribute('b', reflect(top))
  for (const cxn of up.getElementsByTagName('cxn')) {
    const angle = cxn.getAttribute('ang')
    if (angle === 'cd4' || angle === '3cd4')
      cxn.setAttribute('ang', angle === 'cd4' ? '3cd4' : 'cd4')
  }
  return up
}

export async function normalizedPresets() {
  const bytes = await readFile(original)
  if (createHash('sha256').update(bytes).digest('hex') !== sha256)
    throw Error(
      'DrawingML source changed. Review Annex D and the arrow normalization before updating.',
    )
  const root = new DOMParser().parseFromString(
    new TextDecoder().decode(bytes),
    'application/xml',
  ).documentElement
  const definitions = new Map()
  let duplicates = 0
  for (const shape of root.childNodes) {
    if (shape.nodeType !== 1) continue
    const key = shape.localName
    const previous = definitions.get(key)
    if (!previous) definitions.set(key, shape)
    else if (key === 'upDownArrow' && xml(previous) === xml(shape)) duplicates++
    else throw Error('Conflicting DrawingML definition for ' + key)
  }
  if (duplicates !== 1 || definitions.has('upArrow') || definitions.size !== 186)
    throw Error('Unexpected ECMA-376 Part 1 preset inventory')
  definitions.set('upArrow', upwardArrow(definitions.get('downArrow')))
  return definitions
}

export async function presetConstants() {
  const shapes = await normalizedPresets()
  // Partition by loading cost only. Both sets have identical XML semantics.
  function section(small) {
    const values = []
    for (const [name, element] of shapes) if (basic.has(name) === small) values.push(xml(element))
    return '<shapes>' + values.join('') + '</shapes>'
  }
  const packed = deflateSync(Buffer.from(section(false)))
  return {
    DRAWINGML_BASIC_PRESETS: JSON.stringify(section(true)),
    DRAWINGML_PRESETS: JSON.stringify(Buffer.from(packed).toString('base64')),
  }
}
