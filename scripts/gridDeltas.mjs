// node scripts/gridDeltas.mjs widths.tsv
//
// Use the DC, CreateFontW and first 14 TSV columns from device.mjs,
// all four cuts at 18..96 and 2048 ppem. Append GetCharWidth32W
// for printable ASCII then ¥·‘’“”–—…, followed by GetCharABCWidthsW
// triples for printable ASCII. Use one decimal integer per field.
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const officeData = JSON.parse(
  await readFile(new URL('../src/fonts/data/officeAdvances.json', import.meta.url), 'utf8'),
)
const officeCuts = new Map(officeData.officeCuts)
const { officeRows } = officeData

const families = [
  'Book Antiqua',
  'Bookman Old Style',
  'Bradley Hand ITC',
  'Century Gothic',
  'Dubai',
  'Garamond',
  'Haettenschweiler',
  'Kristen ITC',
  'Lucida Handwriting',
  'MS Reference Sans Serif',
  'Microsoft Uighur',
  'Monotype Corsiva',
  'Papyrus',
  'Pristina',
]
const grid = new Map(families.map((name) => [name, Array.from({ length: 4 }, () => new Map())]))
const input = await readFile(process.argv[2], 'utf8')
for (const line of input
  .replace(/^\uFEFF/, '')
  .replace(/\r?\n$/, '')
  .split(/\r?\n/)) {
  const fields = line.split('\t')
  const [name, bold, size, actual] = fields
  const cuts = grid.get(name)
  const em = Number(size)
  const [height, ascent, descent, internal, external, average, weight, charset, italic, slant] =
    fields.slice(4).map(Number)
  const widths = fields.slice(14, 118).map(Number)
  const ink = fields.slice(118).map(Number)
  if (
    !cuts ||
    actual !== name ||
    fields.length !== 403 ||
    !/^[01]$/.test(bold) ||
    !/^[01]$/.test(fields[12]) ||
    !/^\d+$/.test(size) ||
    !(em === 2048 || (em >= 18 && em <= 96)) ||
    !fields.slice(4, 118).every((s) => /^\d+$/.test(s)) ||
    !fields.slice(118).every((s) => /^-?\d+$/.test(s)) ||
    weight !== (bold === '1' ? 700 : 400) ||
    charset !== 0 ||
    slant !== (italic || name === 'Monotype Corsiva' ? 255 : 0) ||
    ![ascent, descent, internal, external, average, ...widths].every((n) => n <= em * 2) ||
    !ascent ||
    !descent ||
    !average ||
    height !== ascent + descent ||
    height !== em + internal ||
    widths.some((w) => !w) ||
    ink.some((n) => Math.abs(n) > em * 2) ||
    widths
      .slice(0, 95)
      .some((w, i) => ink[i * 3 + 1] < 0 || w !== ink[i * 3] + ink[i * 3 + 1] + ink[i * 3 + 2])
  )
    throw Error('Invalid metrics for ' + name + ' at ' + size)
  const samples = cuts[Number(bold) * 2 + italic]
  if (samples.has(em)) throw Error('Duplicate metrics for ' + name + ' at ' + size)
  samples.set(em, widths)
}

// Encode only differences from the Office design grid. Repeated
// characters add one unit each, or subtract one after a tab.
const profiles = []
const data = []
for (const [name, cuts] of grid) {
  const key = name.toLowerCase()
  const face = officeCuts.get(key)
  const ids = cuts.map((samples, cut) => {
    const [units, , simulated, widths] = officeRows[face.cuts[cut]]
    const extra = Number(cut >= 2 && simulated)
    const reference = samples.get(2048)
    if (
      !reference ||
      reference.some((n, i) => Math.round(((n - extra) * units) / 2048) !== widths[i])
    )
      throw Error('Mismatched Office design for ' + name + ' cut ' + cut)
    const rows = []
    for (let em = 18; em <= 96; em++) {
      const actual = samples.get(em)
      if (!actual) throw Error('Missing metrics for ' + name + ' at ' + em)
      const design = face.compressed && extra && em > 50 ? em - 1 : em
      let add = '',
        subtract = ''
      for (let i = 0; i < 95; i++) {
        const delta = actual[i] - Math.round((widths[i] * design) / units) - extra
        const ch = String.fromCharCode(32 + i)
        if (delta > 0) add += ch.repeat(delta)
        else if (delta < 0) subtract += ch.repeat(-delta)
      }
      rows.push(subtract ? add + '\t' + subtract : add)
    }
    const code = JSON.stringify(rows)
    let id = profiles.findIndex((p) => p.code === code)
    if (id < 0) id = profiles.push({ code, rows }) - 1
    return id
  })
  data.push([key, ids])
}
const output = fileURLToPath(new URL('../src/fonts/data/gridDeltas.json', import.meta.url))
const out = {
  gridCuts: data,
  gridDeltas: profiles.map((p) => p.rows),
}
await writeFile(output, JSON.stringify(out) + '\n')
