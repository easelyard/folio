// node scripts/notoAdvances.mjs widths.tsv pairs.tsv office.json local.json
// Use the 14 device.mjs metrics followed by GetCharWidth32W advances and
// GetGlyphIndicesW coverage bits in alphabet order at 2048 and 8192 ppem.
// Pairs use the officeAdvances.mjs fields plus both counts (zero here).
// office.json has alphabet and rows of {family,cut,asc,des,widths,off,pairs,
// shaped}. At 2048 units, collect isolated widths and pair deltas with
// optimizeSpeed kerning off, then on, then optimizeLegibility kerning on.
// local.json has alphabet and records[family][cut] with g (plain advances)
// and kern (pair deltas) in 1000 units. Measure at 4096 CSS px without
// tracking. The regular, italic, bold, bold italic order applies to both.
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const [widthPath, pairPath, officePath, localPath] = process.argv.slice(2)
const tab = async (path) =>
  (await readFile(path, 'utf8'))
    .trim()
    .split(/\r?\n/)
    .map((line) => line.split('\t'))
const widths = await tab(widthPath)
const classic = await tab(pairPath)
const office = JSON.parse(await readFile(officePath, 'utf8'))
const local = JSON.parse(await readFile(localPath, 'utf8'))
const ascii = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join('')
const symbols = '¥·‘’“”–—…°\u00a0•ﬁﬂ▪○◦■●'
const alphabet = ascii + symbols + '▶‣'
if (office.alphabet !== alphabet || local.alphabet !== alphabet)
  throw Error('Unexpected measurement alphabet')
const valid = (a, em) => Number.isInteger(a) && a > 0 && a <= em * 2
function one(rows) {
  if (rows.length !== 1) throw Error('Missing or duplicate cut')
  return rows[0]
}
function device(name, cut, scale) {
  const em = 2048 * scale
  const row = one(
    widths.filter(
      (r) => r[0] === name && Number(r[1]) * 2 + Number(r[12]) === cut && Number(r[2]) === em,
    ),
  )
  const pairs = one(
    classic.filter((r) => r[0] === name && Number(r[1]) === cut && Number(r[2]) === em),
  )
  const data = row.slice(4).map(Number)
  const [height, up, down, internal, gap, average, weight, , italic, slant] = data
  const advances = data.slice(10, 10 + alphabet.length)
  const coverage = data.slice(10 + alphabet.length)
  if (
    row[3] !== name ||
    height !== 2789 * scale ||
    up !== 2189 * scale ||
    down !== 600 * scale ||
    internal !== 741 * scale ||
    gap !== 0 ||
    !valid(average, em) ||
    weight !== (cut < 2 ? 400 : 700) ||
    italic !== cut % 2 ||
    slant !== 255 * italic ||
    coverage.length !== alphabet.length ||
    !coverage.every((v, i) => v === Number(i < alphabet.length - 2)) ||
    !advances.every((a) => valid(a, em)) ||
    pairs.length !== 9 ||
    pairs[3] !== name ||
    ![height, weight, slant, 0, 0].every((v, i) => v === Number(pairs[4 + i]))
  )
    throw Error('Invalid device data for ' + name)
  return [average, ...advances.slice(0, -2)]
}
const groups = []
const rows = []
for (const name of ['Noto Sans', 'Noto Serif'])
  for (let cut = 0; cut < 4; cut++) {
    const data = device(name, cut, 1)
    const large = device(name, cut, 4)
    if (!data.every((v, i) => large[i] === 4 * v)) throw Error('Inconsistent design scale')
    const [average, ...advances] = data
    const css = one(office.rows.filter((v) => v.family === name && v.cut === cut))
    // The browser gives the grave accent zero advance in this edition.
    // Use its positive, cross-checked GDI advance like the other letters.
    if (
      css.asc !== 2189 ||
      css.des !== 600 ||
      css.widths.length !== alphabet.length ||
      !advances.every((v, i) => css.widths[i] === (i === 64 ? 0 : v)) ||
      Object.keys(css.off).length ||
      Object.keys(css.shaped).length !== Object.keys(css.pairs).length
    )
      throw Error('Unexpected Office cut')
    const table = new Map()
    for (const [p, d] of Object.entries(css.pairs)) {
      if (
        p.length !== 2 ||
        ![...p].every((c) => (ascii + symbols).includes(c)) ||
        !valid(Math.abs(d), 512) ||
        css.shaped[p] !== d
      )
        throw Error('Invalid OpenType pair')
      table.set(d, (table.get(d) ?? '') + p)
    }
    const group = [...table].sort(([a], [b]) => a - b)
    let index = groups.findIndex((r) => JSON.stringify(r) === JSON.stringify(group))
    if (index < 0) index = groups.push(group) - 1
    const { g, kern } = local.records[name][cut]
    const sample = g.slice(0, 95).map(Math.round)
    if (
      sample.length !== 95 ||
      !sample.every((v, i) => valid(v, 1000) && Math.abs(g[i] - v) < 0.01) ||
      ![kern.AV, kern.AT].every((v) => valid(Math.abs(v), 250))
    )
      throw Error('Inconclusive local cut')
    rows.push([average, advances, index, sample, kern.AV, kern.AT])
  }
const output = fileURLToPath(new URL('../src/fonts/data/notoAdvances.json', import.meta.url))
const data = {
  notoSymbols: symbols,
  notoRows: rows,
  notoPairs: groups,
}
await writeFile(output, JSON.stringify(data) + '\n')
