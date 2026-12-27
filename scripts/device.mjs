// node scripts/device.mjs <metrics.tsv>...
//
// Capture on Windows with CreateCompatibleDC(NULL). For every family, style
// and integer ppem 8..255, SelectObject the result of
// CreateFontW(-ppem, 0, 0, 0, bold ? 700 : 400, italic, 0, 0, 1, 0, 0, 0, 0, family).
// Headerless UTF-8 TSV columns: requested name, bold (0/1), ppem, GetTextFaceW,
// then GetTextMetricsW height, ascent, descent, internal and external leading,
// average width, weight, charset, requested italic (0/1), returned tmItalic.
import { readFile, writeFile } from 'node:fs/promises'
import { format, resolveConfig } from 'prettier'
import { fileURLToPath } from 'node:url'

// Each family has at least one style whose measurements cannot be
// reproduced by rounding a single design cell across the ppem range.
const families = [
  'Arial',
  'Comic Sans MS',
  'Courier New',
  'Ebrima',
  'Franklin Gothic Medium',
  'Georgia',
  'Impact',
  'Leelawadee UI',
  'Lucida Sans Unicode',
  'Malgun Gothic',
  'Meiryo UI',
  'Microsoft JhengHei',
  'Microsoft JhengHei Light',
  'Microsoft JhengHei UI',
  'Microsoft JhengHei UI Light',
  'Microsoft Sans Serif',
  'Microsoft YaHei',
  'Microsoft YaHei Light',
  'Microsoft YaHei UI',
  'Microsoft YaHei UI Light',
  'MV Boli',
  'Nirmala Text',
  'Nirmala UI',
  'Palatino Linotype',
  'Segoe Print',
  'Segoe Script',
  'Segoe UI',
  'Segoe UI Black',
  'Segoe UI Light',
  'Segoe UI Semibold',
  'Segoe UI Semilight',
  'Segoe UI Symbol',
  'Sylfaen',
  'Times New Roman',
  'Trebuchet MS',
  'Verdana',
  'Yu Gothic UI',
  'Yu Gothic UI Light',
  'Yu Gothic UI Semibold',
  'Yu Gothic UI Semilight',
]

// Additional styles verified only for the worksheet grid.
const sheetFamilies = [
  'Arial Narrow',
  'Bodoni MT',
  'Book Antiqua',
  'Bookman Old Style',
  'Cascadia Code',
  'Cascadia Mono',
  'Century Gothic',
  'Century Schoolbook',
  'Freestyle Script',
  'Gill Sans MT',
  'Haettenschweiler',
  'Juice ITC',
  'Kristen ITC',
  'Lucida Bright',
  'Lucida Handwriting',
  'Lucida Sans Typewriter',
  'MS Reference Sans Serif',
  'Microsoft Uighur',
  'Mistral',
  'Monotype Corsiva',
  'Papyrus',
  'Pristina',
  'Rockwell',
]

// Returned tmWeight in regular, italic, bold and bold italic order.
// GDI may select a different weight for a named face in italic.
const ordinary = [400, 400, 700, 700]
const light = [290, 290, 700, 700]
const namedWeights = new Map([
  ['Lucida Bright', [400, 400, 600, 600]],
  ['Lucida Sans Typewriter', [400, 400, 600, 600]],
  ['Microsoft JhengHei Light', light],
  ['Microsoft JhengHei UI Light', light],
  ['Microsoft YaHei Light', light],
  ['Microsoft YaHei UI Light', light],
  ['Segoe UI Black', [900, 900, 900, 900]],
  ['Segoe UI Light', [300, 300, 700, 700]],
  ['Segoe UI Semibold', [600, 600, 600, 600]],
  ['Segoe UI Semilight', [350, 350, 700, 700]],
  ['Yu Gothic UI Light', [300, 300, 700, 700]],
  ['Yu Gothic UI Semibold', [600, 700, 600, 700]],
  ['Yu Gothic UI Semilight', [350, 350, 700, 700]],
])

const grid = new Map(
  [...families, ...sheetFamilies].map((name) => [name, Array.from({ length: 4 }, () => [])]),
)
for (const path of process.argv.slice(2)) {
  const input = await readFile(path, 'utf8')
  const seen = new Set()
  for (const row of input
    .replace(/^\uFEFF/, '')
    .trimEnd()
    .split(/\r?\n/)) {
    const fields = row.split('\t')
    const [name, bold, size, actual] = fields
    const variants = grid.get(name)
    if (!variants) continue
    if (actual !== name) throw Error('Substitution for ' + name + ' by ' + actual)
    const [height, ascent, descent, internal, external, , weight, , italic, slant] = fields
      .slice(4)
      .map(Number)
    const em = Number(size)
    // Large-em design probes can accompany device measurements.
    if (em >= 1000) continue
    const style = Number(bold) * 2 + italic
    if (
      fields.length !== 14 ||
      !/^[01]$/.test(bold) ||
      weight !== (namedWeights.get(name) ?? ordinary)[style] ||
      !/^[01]$/.test(fields[12]) ||
      ![size, ...fields.slice(4, 9), fields[13]].every((n) => /^\d+$/.test(n)) ||
      // Monotype Corsiva exposes only a slanted face.
      (!!italic || name === 'Monotype Corsiva') !== !!slant ||
      em < 8 ||
      em > 255 ||
      ascent > 65535 ||
      descent > 255 ||
      external > 255 ||
      height !== ascent + descent ||
      height !== em + internal
    )
      throw Error('Invalid metrics for ' + name + ' at ' + size)
    const key = name + ':' + style + ':' + em
    if (seen.has(key)) throw Error('Duplicate metrics for ' + name)
    seen.add(key)
    // Overlapping captures must agree independent of input order.
    const samples = variants[style]
    const value = ascent * 65536 + descent * 256 + external
    if ((samples[em - 8] ??= value) !== value) throw Error('Conflicting metrics for ' + name)
  }
}

const profiles = []
const counts = new Map()
const familiesByStyle = []
const sheetStyles = []
for (const [name, variants] of grid) {
  const ids = variants.map((samples) => {
    if (samples.length !== 248 || samples.includes(undefined))
      throw Error('Incomplete metrics for ' + name)
    const steps = samples.map((value, i) => value - (samples[i - 1] ?? 0))
    const prior = profiles.findIndex((p) => p.every((step, i) => step === steps[i]))
    if (prior >= 0) return prior
    for (const step of steps) counts.set(step, (counts.get(step) ?? 0) + 1)
    return profiles.push(steps) - 1
  })
  const target = sheetFamilies.includes(name) ? sheetStyles : familiesByStyle
  target.push([name.toLowerCase(), ids])
}

// Two three-bit codes per character. Code 7 consumes a full index in
// the suffix for a less frequent delta. Only the suffix can address
// characters beyond the first 64. Ties sort by numeric value.
const digits =
  '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_.~!#$%()*+,/:;=?@[]^{}|'
const deltas = [...counts.keys()].sort((a, b) => counts.get(b) - counts.get(a) || a - b)
if (deltas.length > 2 * digits.length) throw Error('Too many distinct device deltas')
const packed = profiles.map((steps) => {
  let pairs = '',
    suffix = ''
  function code(step) {
    const index = deltas.indexOf(step)
    if (index < 7) return index
    // Indices 0..6 are inline. In the suffix, 0 introduces a second page.
    suffix += index < digits.length ? digits[index] : digits[0] + digits[index - digits.length]
    return 7
  }
  for (let i = 0; i < steps.length; i += 2) pairs += digits[code(steps[i]) * 8 + code(steps[i + 1])]
  return pairs + suffix
})

const output = fileURLToPath(new URL('../src/fonts/deviceData.ts', import.meta.url))
const source = [
  '// Generated by scripts/device.mjs from Windows GetTextMetricsW measurements.',
  '// Style order is regular, italic, bold, bold italic.',
  'export const styles = new Map<string, number[]>(' + JSON.stringify(familiesByStyle) + ')',
  'export const sheetStyles = new Map<string, number[]>(' + JSON.stringify(sheetStyles) + ')',
  'export const digits = ' + JSON.stringify(digits),
  'export const deltas = ' + JSON.stringify(deltas),
  'export const profiles = ' + JSON.stringify(packed),
].join('\n')
await writeFile(
  output,
  await format(source, { ...(await resolveConfig(output)), filepath: output }),
)
