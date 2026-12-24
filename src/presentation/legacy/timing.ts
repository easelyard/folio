import type { Binary } from '../../container/binary.js'
import { find, records } from '../../container/officeArt.js'
import type { Action, Timeline } from '../timing.js'

// MS-PPT §2.8.77: speed, acceleration and deceleration affect playback
// timing only. Automatic reverse set to zero also preserves the end state.
// Retain partial status for repetition, reversal and unknown modifiers.
function timingOnly(data: Binary) {
  if (data.length !== 8) return false
  const type = data.u32(0)
  // PowerPoint stores the single-iteration count as IEEE 754 binary32
  // in the modifier value word. Other counts remain unresolved.
  if (type === 0)
    return new DataView(data.data.buffer, data.data.byteOffset, 8).getFloat32(4, true) === 1
  return (type >= 2 && type <= 4) || (type === 5 && data.u32(4) === 0)
}

// MS-PPT §§2.5.24, 2.8.15. Read only the timing extension of the
// documented PowerPoint 10 binary tag, never arbitrary programmable data.
function modern(tags: Binary): Timeline | undefined {
  for (const tag of records(tags)) {
    if (tag.type !== 0x138a) continue
    const fields = records(tag.data)
    if (fields[0]?.data.length !== 16 || fields[0].data.utf16() !== '___PPT10') continue
    const extension = records(find(fields, 0x138b))
    const root = find(extension, 0xf144)
    if (!root) {
      if (find(extension, 0x2b02)) return { actions: [], partial: true }
      continue
    }
    const actions: Action[] = []
    let step = 0,
      partial = false,
      budget = 16000
    function visit(node: Binary, depth: number, inherited?: number) {
      const list = records(node)
      if (depth > 40 || (budget -= list.length + 1) < 0 || actions.length > 1024)
        throw Error('Excessive binary timing')
      const properties = records(find(list, 0xf13d))
      // TimeEffectNodeType and TimeEffectType are integer TimeVariants.
      function property(id: number) {
        const data = properties.find((r) => r.type === 0xf142 && r.instance === id)?.data
        if (data?.length === 5 && data.u8(0) === 1) return data.i32(1)
      }
      const role = property(20),
        effect = property(11) ?? inherited
      if (role === 5) {
        partial = true
        return
      }
      if (role === 1 || role === 6) step++
      if (effect !== undefined && effect !== 1 && effect !== 2) partial = true
      for (const r of list) {
        if (r.type === 0xf144) visit(r.data, depth + 1, effect)
        if (r.type === 0xf145 || (r.type === 0xf129 && !timingOnly(r.data))) partial = true
        if (r.type < 0xf12b || r.type > 0xf132) continue
        if (![0xf12b, 0xf12d, 0xf131].includes(r.type)) partial = true
        const behavior = records(find(records(r.data), 0xf12a))
        const target = find(records(find(behavior, 0xf13c)), 0x2afb)
        if (
          !target ||
          target.length !== 20 ||
          target.u32(4) !== 1 ||
          (effect !== 1 && effect !== 2)
        ) {
          partial = true
          continue
        }
        const action: Action = { step, id: String(target.u32(8)), show: effect === 1 }
        const kind = target.u32(0)
        if (kind === 2) {
          action.range = [target.u32(12), target.u32(16)]
          action.characters = true
        } else if (kind !== 0) {
          partial = true
          continue
        }
        actions.push(action)
      }
    }
    visit(root, 0)
    return { actions, partial: partial || !actions.length }
  }
}

// Older AnimationInfoAtom builds use signed orderID and two-bit flags.
// AI_Hide is deferred to the next click, including a replacement build.
export function legacyTiming(tags: Binary | undefined, atoms: Map<number, Binary>): Timeline {
  const newer = tags && modern(tags)
  if (newer?.actions.length) return newer
  const actions: Action[] = []
  let step = 0,
    partial = !!newer
  if (atoms.size > 1024) return { actions, partial: true }
  const ordered: [number, Binary][] = []
  for (const [key, container] of atoms) {
    const atom = find(records(container), 0xff1)
    if (atom?.length === 28) ordered.push([key, atom])
  }
  if (ordered.length !== atoms.size) partial = true
  ordered.sort((a, b) => a[1].i16(16) - b[1].i16(16))
  for (const [key, data] of ordered) {
    const build = data.u8(20),
      flags = data.u16(4),
      after = data.u8(23)
    if (!build) continue
    if (build !== 1 || data.i16(16) < 0 || flags & 0x300 || ((flags >> 2) & 3) > 1) {
      partial = true
      continue
    }
    if (!(flags & 4)) step++
    const id = String(key)
    actions.push({ step, id, show: true })
    if (after === 2) actions.push({ step: step + 1, id, show: false })
    else if (after === 3) {
      actions.push({ step, id, show: false })
      partial = true
    } else if (after) partial = true
  }
  return { actions, partial }
}
