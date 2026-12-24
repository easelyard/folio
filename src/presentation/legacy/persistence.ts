import { presentationSession } from '../../container/encryption/legacy.js'
import { Binary, encrypted } from '../../container/binary.js'
import { recordAt, records, type ArtRecord } from '../../container/officeArt.js'

// MS-PPT §2.1.2: start at CurrentUserAtom, newest persist mappings win.
// Scanning all slide records would expose obsolete content from earlier edits.
export function persistence(file: Binary, current: Binary | undefined, password?: string) {
  if (!current || current.u16(2) !== 4086) throw Error('Missing PowerPoint current user')
  let sessionId = 0
  const offsets = new Map<number, number>()
  const visited = new Set<number>()
  let at = current.u32(16),
    documentId = 0,
    budget = 500000
  while (at) {
    if (visited.has(at) || visited.size >= 10000) throw Error('Invalid PowerPoint edit chain')
    visited.add(at)
    const record = recordAt(file, at)
    if (!record || record.type !== 4085) throw Error('Missing PowerPoint user edit')
    const edit = record.data
    if (edit.length >= 32 && edit.u32(28)) {
      if (visited.size !== 1 || edit.u32(8)) throw encrypted()
      sessionId = edit.u32(28)
    }
    documentId ||= edit.u32(16)
    const directory = recordAt(file, edit.u32(12))
    if (!directory || ![6001, 6002].includes(directory.type))
      throw Error('Invalid PowerPoint persist directory')
    const data = directory.data
    for (let i = 0; i + 4 <= data.length; ) {
      const value = data.u32(i),
        first = value & 0xfffff,
        count = value >>> 20
      i += 4
      for (let j = 0; j < count; j++, i += 4) {
        if (--budget < 0) throw Error('Excessive PowerPoint objects')
        if (!offsets.has(first + j)) offsets.set(first + j, data.u32(i))
      }
    }
    at = edit.u32(8)
  }
  let session: ReturnType<typeof presentationSession> | undefined
  if (sessionId || current.u32(12) === 0xf3d1c4df) {
    const pos = offsets.get(sessionId)
    const record = pos === undefined ? undefined : recordAt(file, pos)
    if (!sessionId || record?.type !== 0x2f14) throw encrypted()
    session = presentationSession(record.data, password)
  }
  let referencedBytes = 0
  const get = (id: number) => {
    const pos = offsets.get(id)
    if (pos === undefined || (session && id === sessionId)) return
    const entry = session
      ? recordAt(session.object(file, pos, id, file.length * 2 - referencedBytes), 0)
      : recordAt(file, pos)
    if (entry && (referencedBytes += entry.data.length) > file.length * 2)
      throw Error('Excessive PowerPoint persist references')
    return entry
  }
  const root = get(documentId)
  if (root?.type !== 1000) throw Error('Missing PowerPoint document')
  return { root: records(root.data), get, session }
}

export interface Slide {
  id: number
  ref: number
  text: ArtRecord[]
}

export function slideList(root: ArtRecord[], instance: number) {
  const slides: Slide[] = []
  for (const r of root) {
    if (r.type !== 4080 || r.instance !== instance) continue
    for (const item of records(r.data)) {
      if (item.type === 1011)
        slides.push({ id: item.data.u32(12), ref: item.data.u32(0), text: [] })
      else slides.at(-1)?.text.push(item)
    }
  }
  return slides
}
