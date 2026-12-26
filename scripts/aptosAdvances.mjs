// node scripts/aptosAdvances.mjs widths.tsv pairs.tsv plain.json standard.json
//
// The TSV files use the device and pair columns from officeAdvances.mjs
// at 2048 and 8192 px. Include all four real styles of each family.
// For both JSON files, use a connected canvas at 2048 px with zero
// tracking, textRendering='auto'. Each {alphabet,all} contains the
// measured alphabet and a map from family to styles in the order below.
// With fontKerning='none', record glyphs in alphabet order and liga
// keyed by cluster. For every ordered pair, record the nonzero change
// from 'none' to 'normal' in pairs. Disable liga,clig,calt,dlig for
// plain.json, and use the standard ligatures for standard.json.
// The glyph TSV and standard.json use the first 104 characters.
// Include all 109 for the pairs TSV and plain.json. Keep only
// observations for the selected cut, never a synthesized style.
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { format, resolveConfig } from 'prettier'

const names = ['Aptos', 'Aptos Display', 'Aptos Narrow']
const clusters = ['ff', 'fi', 'fl', 'ffi', 'ffl']
const symbols = '¥·‘’“”–—…°\u00a0•ﬁﬂ'
const ascii = Array.from({ length: 95 }, (_, i) => String.fromCharCode(i + 32)).join('')
const alphabet = ascii + symbols
const [widthFile, pairFile, plainFile, standardFile] = process.argv.slice(2)
async function tsv(path) {
  return (await readFile(path, 'utf8'))
    .replace(/^\uFEFF/, '')
    .trimEnd()
    .split(/\r?\n/)
    .map((line) => line.split('\t'))
}
const plain = JSON.parse(await readFile(plainFile, 'utf8'))
const standard = JSON.parse(await readFile(standardFile, 'utf8'))
if (plain.alphabet !== alphabet || standard.alphabet !== alphabet.slice(0, 104))
  throw Error('Unexpected alphabet')
const cuts = names.flatMap((name) =>
  [0, 1, 2, 3].map((cut) => ({ name, cut, classic: new Map(), samples: new Map() })),
)
function sample(name, index, size, actual, weight, italic) {
  const cut = cuts[4 * names.indexOf(name) + Number(index)]
  if (
    name !== actual ||
    !/^[0-3]$/.test(index) ||
    !['2048', '8192'].includes(size) ||
    Number(weight) !== (cut.cut >= 2 ? 700 : 400) ||
    Number(italic) !== 255 * (cut.cut % 2)
  )
    throw Error('Incorrect style for ' + name)
  return cut
}

for (const fields of await tsv(widthFile)) {
  const [name, bold, size, actual] = fields
  if (!names.includes(name) || !['2048', '8192'].includes(size)) continue
  const [height, ascent, descent, internal, , average, weight, , italic, slant, ...values] = fields
    .slice(4)
    .map(Number)
  const cut = sample(name, String(2 * Number(bold) + italic), size, actual, weight, slant)
  const scale = Number(size) / 2048
  const widths = values.map((v) => v / scale)
  if (
    !/^[01]$/.test(bold) ||
    !fields.slice(4).every((v) => /^\d+$/.test(v)) ||
    ![0, 1].includes(italic) ||
    height !== ascent + descent ||
    height - internal !== Number(size) ||
    cut.samples.has(scale) ||
    widths.length !== 104 ||
    ![average / scale, ...widths].every((v) => Number.isInteger(v) && v > 0 && v < 4096)
  )
    throw Error('Invalid widths for ' + name)
  cut.samples.set(scale, { height, values: [average / scale, ...widths] })
}

const classicKeys = new Set()
for (const [name, index, size, actual, height, weight, italic, count, ...entries] of await tsv(
  pairFile,
)) {
  if (!names.includes(name)) continue
  const cut = sample(name, index, size, actual, weight, italic)
  const scale = Number(size) / 2048
  if (
    cut.classic.has(scale) ||
    cut.samples.get(scale)?.height !== Number(height) ||
    !/^\d+$/.test(count) ||
    !entries.length ||
    entries.length > Number(count)
  )
    throw Error('Invalid pair sample for ' + name)
  const pairs = new Map()
  for (const value of entries) {
    if (!/^\d+:\d+:-?\d+$/.test(value)) throw Error('Invalid pair in ' + name)
    const [left, right, amount] = value.split(':').map(Number)
    const key = String.fromCodePoint(left, right)
    const units = amount / scale
    if (
      key.length !== 2 ||
      !alphabet.includes(key[0]) ||
      !alphabet.includes(key[1]) ||
      !Number.isInteger(units) ||
      !units ||
      Math.abs(units) >= 1024 ||
      (pairs.get(key) ?? units) !== units
    )
      throw Error('Conflicting pair in ' + name)
    pairs.set(key, units)
    classicKeys.add(key)
  }
  cut.classic.set(scale, pairs)
}

const keys = new Set()
const rows = []
for (const { name, cut, classic, samples } of cuts) {
  const design = samples.get(1)?.values
  const one = classic.get(1),
    four = classic.get(4)
  if (
    !design ||
    !design.every((v, i) => v === samples.get(4)?.values[i]) ||
    !one?.size ||
    one.size !== four?.size ||
    [...one].some(([k, v]) => four.get(k) !== v)
  )
    throw Error('Inconsistent scales for ' + name)
  const [average, ...gdi] = design
  const { glyphs, pairs, liga } = plain.all[name][cut]
  const active = standard.all[name][cut]
  // Word uses the canvas middle dot. On slides it matches the GDI
  // period instead, including the two Narrow cuts where those differ.
  if (
    glyphs.length !== alphabet.length ||
    active.glyphs.length !== 104 ||
    gdi[alphabet.indexOf('·')] !== gdi[alphabet.indexOf('.')] ||
    !glyphs.every(
      (v, i) =>
        Number.isInteger(v) &&
        v > 0 &&
        v < 4096 &&
        (i >= 104 ||
          v === gdi[i] ||
          (name === 'Aptos Narrow' && cut % 2 === 0 && alphabet[i] === '·')) &&
        (i >= 104 || v === active.glyphs[i]),
    )
  )
    throw Error('Mismatched glyphs for ' + name)
  const ligatures = clusters.map((key) => {
    const total = [...key].reduce((sum, ch) => sum + glyphs[alphabet.indexOf(ch)], 0)
    const value = active.liga[key]
    if (liga[key] !== total || !Number.isInteger(value) || Math.abs(value - total) > 128)
      throw Error('Unverified cluster in ' + name)
    return value
  })
  // The two surveys overlap except for pairs that form a ligature.
  for (const a of standard.alphabet)
    for (const b of standard.alphabet)
      if (!clusters.includes(a + b) && active.pairs[a + b] !== pairs[a + b])
        throw Error('Inconsistent canvas pair for ' + name)
  for (const [k, v] of Object.entries(pairs)) {
    if (
      k.length !== 2 ||
      !alphabet.includes(k[0]) ||
      !alphabet.includes(k[1]) ||
      !Number.isInteger(v) ||
      !v ||
      Math.abs(v) >= 1024
    )
      throw Error('Invalid adjustment for ' + name)
    if ((one.get(k) ?? 0) !== (classicKeys.has(k) ? v : 0))
      throw Error('Inconsistent classic subset for ' + name)
    keys.add(k)
  }
  if ([...one].some(([k, v]) => pairs[k] !== v)) throw Error('Missing canvas pair for ' + name)
  rows.push([average, glyphs, ligatures])
}

// Share a row whenever two pairs follow the same sequence of advances
// across all twelve cuts. The first string applies in both shaping modes.
const groups = new Map()
for (const key of [...keys].sort()) {
  const values = cuts.map(({ name, cut }) => plain.all[name][cut].pairs[key] ?? 0)
  const id = values.join(',')
  if (!groups.has(id)) groups.set(id, ['', '', values])
  groups.get(id)[classicKeys.has(key) ? 0 : 1] += key
}
const output = fileURLToPath(new URL('../src/fonts/aptosAdvances.ts', import.meta.url))
const text = [
  '// Generated by scripts/aptosAdvances.mjs from Windows and canvas measurements.',
  '// Aptos, Display, Narrow. Each has regular, italic, bold and bold italic.',
  '// Advances at 2048 units per em, printable ASCII followed by aptosSymbols.',
  'export const aptosSymbols=' + JSON.stringify(symbols),
  'export const aptosClusters=' + JSON.stringify(clusters),
  'export const aptosRows: [average:number,widths:number[],ligatures:number[]][]=' +
    JSON.stringify(rows),
  '// Consecutive pairs in both shaping modes, then additional OpenType pairs.',
  '// Each vector contains their signed adjustments in the cut order above.',
  '// prettier-ignore',
  'export const aptosPairs: [classic: string, extra: string, values: number[]][] = [',
  ...[...groups.values()].map(
    ([a, b, d]) =>
      '  [' + JSON.stringify(a) + ', ' + JSON.stringify(b) + ', [' + d.join(', ') + ']],',
  ),
  ']',
]
  .join('\n')
  .replaceAll('\u00a0', '\\u00a0')
await writeFile(output, await format(text, { ...(await resolveConfig(output)), filepath: output }))
