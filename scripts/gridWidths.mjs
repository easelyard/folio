// node scripts/gridWidths.mjs widths.tsv bounds.tsv
//
// Use the DC, CreateFontW and first 14 TSV columns from device.mjs.
// Append two reserved columns, printable ASCII (32..126) in order,
// comma-separated measurements and a reserved column. Record widths
// with GetCharWidth32W at 18..60 and 2048 ppem. Record A/B/C triples
// with GetCharABCWidthsW at 2048 ppem. Use both upright weights.
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const ascii = Array.from({ length: 95 }, (_, i) => String.fromCharCode(i + 32)).join('')
const sizes = Array.from({ length: 43 }, (_, i) => i + 18)
const families = ['Arial', 'Times New Roman', 'Verdana', 'Calibri']
const key = (name, bold) => (bold ? 'bold ' : '') + name.toLowerCase()
const grid = new Map(
  families.flatMap((name) => [false, true].map((bold) => [key(name, bold), new Map()])),
)
const probes = '1fWi'

for (const [path, ink] of [
  [process.argv[2], false],
  [process.argv[3], true],
]) {
  const source = await readFile(path, 'utf8')
  for (const line of source
    .replace(/^\uFEFF/, '')
    .trimEnd()
    .split(/\r?\n/)) {
    const fields = line.split('\t')
    const [name, bold, size, actual] = fields
    if (!families.includes(name) || fields[12] === '1') continue
    const em = Number(size)
    if (em !== 2048 && !ink && Number.isInteger(em) && !sizes.includes(em)) continue
    if (
      fields.length !== 19 ||
      actual !== name ||
      !/^[01]$/.test(bold) ||
      !/^\d+$/.test(size) ||
      (ink && em !== 2048) ||
      fields[10] !== (bold === '1' ? '700' : '400') ||
      fields[12] !== '0' ||
      fields[13] !== '0' ||
      fields[16] !== ascii
    )
      throw Error('Invalid face or glyphs for ' + name + ' at ' + size)
    const samples = grid.get(key(name, bold === '1'))
    const id = ink ? 'ink' : em
    if (samples.has(id)) throw Error('Duplicate measurements for ' + name)
    const values = fields[17].split(',')
    if (values.length !== ascii.length) throw Error('Incomplete measurements for ' + name)
    samples.set(
      id,
      values.map((value, i) => {
        if (!ink && /^[1-9]\d*$/.test(value) && Number(value) <= em * 2) return Number(value)
        if (ink && /^-?\d+\/\d+\/-?\d+$/.test(value)) {
          const [a, b, c] = value.split('/').map(Number)
          if (a + b + c === samples.get(2048)?.[i]) return a + b
        }
        throw Error('Invalid measurement for ' + name + ' at ' + size)
      }),
    )
  }
}

// Store each distinct width curve once per face. Its first character
// gives the initial width. Pairs of steps in [-2, 6] fit one printable
// character in base nine, with the same alphabet for the glyph index.
function encode(n) {
  if (!(n >= 0 && n <= 80)) throw Error('Width or profile index outside alphabet')
  return String.fromCharCode(42 + n)
}
function delta(n) {
  if (n < -2 || n > 6) throw Error('Width step outside alphabet')
  return n + 2
}
const data = []
for (const [name, samples] of grid) {
  if (![...sizes, 2048, 'ink'].every((id) => samples.has(id)))
    throw Error('Missing samples for ' + name)
  const check = Array.from(probes).flatMap((ch) => {
    const i = ascii.indexOf(ch)
    return [samples.get(2048)[i], samples.get('ink')[i]]
  })
  const profiles = []
  let index = ''
  for (let i = 0; i < ascii.length; i++) {
    const values = sizes.map((em) => samples.get(em)[i])
    let code = encode(values[0])
    for (let j = 1; j < values.length; j += 2) {
      code += encode(delta(values[j] - values[j - 1]) * 9 + delta(values[j + 1] - values[j]))
    }
    if (!profiles.includes(code)) profiles.push(code)
    index += encode(profiles.indexOf(code))
  }
  data.push([name, { check, index, profiles }])
}
const output = fileURLToPath(new URL('../src/fonts/data/gridWidthData.json', import.meta.url))
await writeFile(output, JSON.stringify({ probes, gridWidths: data }) + '\n')
