import type { Binary } from '../../container/binary.js'
import { find, type ArtRecord } from '../../container/officeArt.js'
import { attr, children, get, Package, yes, type NodeRef } from '../../container/package.js'
import type { Level } from './text.js'

type Thresholds = (number | undefined)[]
export type MasterKerning = Map<number, Thresholds>

// DrawingML ST_TextNonNegativePoint, in hundredths of a point.
// An authored zero cancels any inherited threshold.
function threshold(rp: NodeRef) {
  const value = attr(rp, 'kern')
  if (value && /^\d{1,6}$/.test(value) && Number(value) <= 400000) return Number(value)
}

// MS-ODRAW §§2.3.4.41–42. Complex values follow the property headers.
// Only read the local shape's own alternative DrawingML.
function metroBlob(group: ArtRecord[]) {
  for (const { type, data, instance } of group) {
    if (type !== 0xf122) continue
    let at = 6 * instance
    for (let i = 0; i < instance && at <= data.length; i++) {
      const op = data.u16(6 * i)
      if (!(op & 0x8000)) continue
      const length = data.u32(6 * i + 2)
      if (at + length > data.length) return
      if ((op & 0x3fff) === 0x3a9) return data.slice(at, length)
      at += length
    }
  }
}

const presentation = 'http://schemas.openxmlformats.org/presentationml/2006/main'
const drawing = 'http://schemas.openxmlformats.org/drawingml/2006/main'

// Use the missing-style threshold for title, body and other text.
// Binary IndentLevel (§2.2.13) ranges from zero through four.
const defaultKerning: MasterKerning = new Map(
  [0, 1, 4].map((type) => [type, Array<number>(5).fill(1200)]),
)

// MS-PPT §2.9.14 has no kerning field. Newer PowerPoint saves this
// property in the optional master and shape round-trip packages.
export class TextKerning {
  private bytes = 32 * 1024 * 1024
  private packages = 4096

  private read(data: Binary | undefined, master: boolean) {
    if (!data || data.length < 22 || data.length > 262144 || data.u32(0) !== 0x04034b50) return
    // Charge the entire expansion allowance up front, even on failure.
    const limit = Math.min(262144, data.length * 12)
    if (--this.packages < 0 || (this.bytes -= limit) < 0) return
    try {
      const pkg = new Package(data.data, { maxEntries: 8, maxUncompressedBytes: limit })
      const root = pkg.xml(pkg.link('', master ? 'slideMaster' : 'shapeXml'))
      if (root?.namespaceURI !== presentation) return
      if (master) return root.localName === 'txStyles' ? root : undefined
      if (root.localName !== 'sp') return
      const id = attr(get(root, 'nvSpPr', 'cNvPr'), 'id')
      const info = pkg.xml(pkg.link('', 'downRev'))
      if (
        !id ||
        info?.namespaceURI !== drawing ||
        info.localName !== 'downRevStg' ||
        attr(info, 'shapeId') !== id
      )
        return
      return get(root, 'txBody')
    } catch {
      // A damaged optional package cannot invalidate the binary story.
      return
    }
  }

  // MS-PPT §2.11.19. Extract only the level's kerning threshold.
  master(records: ArtRecord[], mainLength?: number) {
    const data = find(records, 0x0423)
    // Only a complete list establishes omission. Preserve the existing
    // fallback for damaged or over-budget packages and truncated lists.
    if (
      !data &&
      mainLength !== undefined &&
      records.reduce((size, r) => size + 8 + r.data.length, 0) === mainLength
    )
      return defaultKerning
    const styles = this.read(data, true)
    if (!styles) return
    const result: MasterKerning = new Map()
    for (const [type, name] of [
      [0, 'titleStyle'],
      [1, 'bodyStyle'],
      [4, 'otherStyle'],
    ] as const) {
      const style = get(styles, name)
      if (!style) continue
      const levels: Thresholds = []
      for (let i = 1; i <= 9; i++) levels.push(threshold(get(style, 'lvl' + i + 'pPr', 'defRPr')))
      result.set(type, levels)
    }
    return result
  }

  shape(group: ArtRecord[]) {
    return this.read(metroBlob(group), false)
  }
}

// Office masks alternate runs one UTF-16 unit at a time, including two
// spaces for a surrogate pair. The binary story supplies all visible text.
function matches(source: string, value: string) {
  if (source.includes('\r') || (source.includes('\v') && source !== '\v')) return false
  if (source === value) return true
  for (let i = 0; i < source.length; i++) {
    if (value[i] !== (/\p{Ll}/u.test(source[i]) ? '_' : ' ')) return false
  }
  return true
}

export function runKerning(
  body: NodeRef,
  text: string,
  characters: { end: number; value: Level['character'] }[],
  fonts: string[],
) {
  if (!body) return
  const ranges: { end: number; kern?: number }[] = []
  let at = 0,
    ci = 0
  for (const [index, p] of children(body, 'p').entries()) {
    if (p.namespaceURI !== drawing) return
    if (index && text[at++] !== '\r') return
    const inherited = threshold(get(p, 'pPr', 'defRPr'))
    for (const run of children(p)) {
      if (run.localName === 'pPr' || run.localName === 'endParaRPr') continue
      if (run.localName === 'br') {
        if (text[at++] !== '\v') return
        continue
      }
      if (run.localName !== 'r') return
      const value = get(run, 't')?.textContent
      if (value == null) return
      if (!value) continue
      const end = at + value.length
      if (end > text.length || /[\udc00-\udfff]/.test(text[end] ?? '')) return
      if (!matches(text.slice(at, end), value)) return
      // Masks cannot distinguish all stale edits. Also check directly
      // stored character properties wherever both representations have them.
      const rp = get(run, 'rPr')
      const size = attr(rp, 'sz'),
        bold = attr(rp, 'b'),
        font = attr(get(rp, 'latin'), 'typeface')
      while (ci < characters.length && characters[ci].end <= at) ci++
      for (; ci < characters.length; ci++) {
        const { value: style, end: stop } = characters[ci]
        if (size && style.size != null && Number(size) !== style.size * 100) return
        if (bold && style.bold != null && yes(bold) !== style.bold) return
        if (font && !font.startsWith('+') && style.font != null && font !== fonts[style.font])
          return
        if (stop >= end) break
      }
      const kern = threshold(rp) ?? inherited
      ranges.push({ end, kern })
      at = end
    }
  }
  if (at === text.length && ranges.some((r) => r.kern !== undefined)) return ranges
}
