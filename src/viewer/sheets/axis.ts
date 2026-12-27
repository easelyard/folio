export function columnName(value: number) {
  let name = ''
  for (let i = value + 1; i; i = Math.floor((i - 1) / 26))
    name = String.fromCharCode(65 + ((i - 1) % 26)) + name
  return name
}

export function offsets(length: number, size: (index: number) => number) {
  const values = new Float64Array(length + 1)
  for (let i = 0; i < length; i++) values[i + 1] = values[i] + size(i)
  return values
}

// Collect visible and frozen cells without expanding a sparse sheet to a DOM table.
export function range(offsets: Float64Array, fixed: number, start: number, extent: number) {
  let lo = fixed,
    hi = offsets.length - 1
  while (lo < hi) {
    const m = (lo + hi) >> 1
    if (offsets[m + 1] <= start + offsets[fixed]) lo = m + 1
    else hi = m
  }
  const result: number[] = []
  for (let i = 0; i < fixed; i++) if (offsets[i + 1] > offsets[i]) result.push(i)
  for (let i = lo; i < offsets.length - 1 && offsets[i] < start + extent; i++) {
    if (offsets[i + 1] > offsets[i]) result.push(i)
  }
  return result
}

export function offsetFor(
  pos: Float64Array,
  i: number,
  frozen: number,
  offset: number,
  view: number,
  owner = i,
  span = 1,
) {
  // Expose a merge across a frozen boundary unless that would scroll
  // the requested part of an oversized merge out of view.
  if (owner < frozen && pos[owner + span] > pos[frozen] && pos[i + 1] <= view) return 0
  if (i < frozen) return offset
  const leading = pos[i] - pos[frozen]
  if (leading < offset || pos[i + 1] - leading > view) return leading
  return Math.max(offset, pos[i + 1] - view)
}
