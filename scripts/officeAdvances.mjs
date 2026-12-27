// node scripts/officeAdvances.mjs widths.tsv pairs.tsv shaping.json
//
// Use the DC, CreateFontW and first 14 columns from device.mjs with all
// four cuts at the ppem below. Append GetCharWidth32W values as individual
// fields in alphabet order. For pairs.tsv, call GetKerningPairsW at both
// 1x and 4x ppem. Fields are family, cut (2*bold + italic), ppem,
// GetTextFaceW, height, weight, tmItalic, count, followed by decimal
// first:second:amount triples for pairs in the measured alphabet.
// Include U+2011 for Palatino Linotype to retain its hyphen pairs.
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { format, resolveConfig } from 'prettier'

const families = new Map([
  ['Baskerville Old Face', 'serif'],
  ['Bell MT', 'serif'],
  ['Bodoni MT', 'serif'],
  ['Book Antiqua', 'serif'],
  ['Bookman Old Style', 'serif'],
  ['Bradley Hand ITC', 'script'],
  ['Broadway', 'serif'],
  ['Century Gothic', 'sans'],
  ['Century Schoolbook', 'serif'],
  ['Copperplate Gothic Light', 'serif'],
  ['Dubai', 'sans'],
  ['Elephant', 'serif'],
  ['Garamond', 'serif'],
  ['Georgia', 'serif'],
  ['Gill Sans MT', 'sans'],
  ['Haettenschweiler', 'sans'],
  ['Kristen ITC', 'sans'],
  ['Lato', 'sans'],
  ['Lucida Bright', 'serif'],
  ['Lucida Calligraphy', 'script'],
  ['Lucida Handwriting', 'script'],
  ['MS Reference Sans Serif', 'sans'],
  ['Monotype Corsiva', 'script'],
  ['Papyrus', 'script'],
  ['Pristina', 'script'],
  ['Rockwell', 'serif'],
  ['Candara', 'sans'],
  ['Constantia', 'serif'],
  ['Freestyle Script', 'script'],
  ['French Script MT', 'script'],
  ['Juice ITC', 'sans'],
  ['Mistral', 'script'],
  ['Tempus Sans ITC', 'sans'],
  ['Trebuchet MS', 'sans'],
  ['Franklin Gothic Medium', 'sans'],
  ['Corbel', 'sans'],
  ['Palatino Linotype', 'serif'],
  ['Sylfaen', 'serif'],
  ['Comic Sans MS', 'sans'],
  ['Bahnschrift', 'sans'],
  ['Sitka Text', 'serif'],
  ['MV Boli', 'script'],
  ['Segoe Print', 'script'],
  ['Segoe Script', 'script'],
])
// These measurements describe Windows device advances. Word uses
// different shaping and simulation rules for some of these faces.
const deviceOnly = new Map([
  ['Candara Light', 'sans'],
  ['Corbel Light', 'sans'],
  ['Gabriola', 'script'],
  ['Ink Free', 'script'],
  ['Microsoft Uighur', 'serif'],
])
for (const [name, style] of deviceOnly) families.set(name, style)
const compressed = new Set(['Candara Light', 'Corbel Light', 'Gabriola', 'MV Boli'])
const designSizes = new Map([
  ['Sitka Text', 2250],
  ['Lato', 2000],
  ['Elephant', 1000],
  ['Dubai', 1000],
  ['Ink Free', 1000],
  ['Gabriola', 4096],
])
const emSize = (name) => designSizes.get(name) ?? 2048
const alphabet =
  Array.from({ length: 95 }, (_, i) => String.fromCharCode(i + 32)).join('') + '¥·‘’“”–—…'
async function tsv(path) {
  const s = await readFile(path, 'utf8')
  return s
    .replace(/^\uFEFF/, '')
    .trimEnd()
    .split(/\r?\n/)
    .map((line) => line.split('\t'))
}
const runs = new Map([...families.keys()].map((name) => [name, []]))
for (const fields of await tsv(process.argv[2])) {
  const [name, bold, size, actual] = fields
  const cuts = runs.get(name)
  const em = emSize(name)
  if (!cuts || Number(size) !== em) continue
  const [height, ascent, descent, internal, , average, weight, , italic, slant, ...widths] = fields
    .slice(4)
    .map(Number)
  const regular = name === 'Corbel Light' ? 300 : 400
  const expected = bold === '0' ? regular : name === 'Lucida Bright' ? 600 : 700
  if (
    actual !== name ||
    !/^[01]$/.test(bold) ||
    !/^[01]$/.test(fields[12]) ||
    !fields.slice(4).every((field) => /^\d+$/.test(field)) ||
    height !== ascent + descent ||
    height - internal !== em ||
    weight !== expected ||
    slant !== (italic || name === 'Monotype Corsiva' ? 255 : 0) ||
    widths.length !== alphabet.length ||
    ![average, ...widths].every((n) => Number.isInteger(n) && n > 0 && n <= 2 * em)
  )
    throw Error('Invalid measurements for ' + name)
  const cut = Number(bold) * 2 + italic
  if (cuts[cut]) throw Error('Duplicate cut for ' + name)
  cuts[cut] = { height, average, widths, weight, slant, pairs: new Map() }
}
const extended = new Set(['Candara', 'Constantia', 'Corbel'])
// Retain full pair sets for cuts with space, initial and punctuation pairs.
// The positioned cuts have independent OpenType and Windows pairs.
const positioned = new Set([
  'Trebuchet MS',
  'Palatino Linotype',
  'Bahnschrift',
  'Sitka Text',
  'Segoe Print',
  'Segoe Script',
])
const sharedTables = new Set([...positioned, 'Corbel', 'Corbel Light', 'MS Reference Sans Serif'])
const full = new Set([
  ...extended,
  ...positioned,
  'French Script MT',
  'Juice ITC',
  'Franklin Gothic Medium',
  'Bell MT',
  'Corbel Light',
  'MS Reference Sans Serif',
])
const kerned = new Set(['Rockwell', 'Gill Sans MT', 'Garamond', 'Broadway', 'Dubai', ...full])
for (const [name, index, size, actual, height, weight, italic, count, ...values] of await tsv(
  process.argv[3],
)) {
  if (!kerned.has(name)) continue
  const cut = runs.get(name)[index]
  const scale = Number(size) / emSize(name)
  if (
    !/^[0-3]$/.test(index) ||
    !cut ||
    Number(height) !== cut.height * scale ||
    actual !== name ||
    Number(weight) !== cut.weight ||
    Number(italic) !== cut.slant ||
    ![1, 4].includes(scale) ||
    cut.pairs.has(scale) ||
    !/^\d+$/.test(count) ||
    values.length > Number(count)
  )
    throw Error('Invalid pair sample for ' + name)
  const pairs = new Map()
  for (const value of values) {
    if (!/^\d+:\d+:-?\d+$/.test(value)) throw Error('Invalid pair in ' + name)
    const [a, b, amount] = value.split(':').map(Number)
    // Some GDI pair lists identify the hyphen by its nonbreaking alias.
    const key = String.fromCodePoint(a, b).replaceAll('\u2011', '-')
    if (!alphabet.includes(key[0]) || !alphabet.includes(key[1]))
      throw Error('Unknown character in ' + name)
    const units = amount / scale
    if (
      !Number.isInteger(units) ||
      Math.abs(units) >= emSize(name) / 2 ||
      (pairs.get(key) ?? units) !== units
    )
      throw Error('Conflicting pair in ' + name)
    pairs.set(key, units)
  }
  cut.pairs.set(scale, pairs)
}

// With a fresh canvas at the design ppem and fontKerning='none',
// measure the single glyphs in alphabet order and the clusters below.
// For Lato regular also record kerning as the difference between
// 'normal' and 'none' on each two-character string. Round to integers.
// shaping.json is { alphabet, all: { family: [{glyphs, liga, pairs}, ...] } },
// where glyphs is an array and liga and pairs map strings to measurements.
// Supply all Lato, Candara and Constantia cuts, regular/italic/bold Bell MT,
// and regular/bold Dubai. For Candara and Constantia include allClusters
// and the normal-minus-none kerning changes for each style. Do the
// same for Corbel. For positioned faces supply all cuts, measuring
// pairs with ligatures off. For those faces and Sylfaen supply the
// standard ligatures in modernClusters with contextual alternates off.
// For MV Boli include the uncompressed canvas bold widths.
// Use the same regular, italic, bold, bold italic indices as the TSV.
const survey = JSON.parse(await readFile(process.argv[4], 'utf8'))
if (survey.alphabet !== alphabet) throw Error('Unexpected character order')
const clusters = ['ff', 'fi', 'fj', 'fl', 'ft', 'ffi', 'ffl', 'ti', 'tt']
const allClusters = [...clusters, 'fb', 'fh', 'fk', 'ffb', 'ffh', 'ffj', 'ffk']
// The extended faces join more f sequences but leave ft, ti and tt
// as separate glyphs. Keep the survey order for pair validation.
const joinedClusters = allClusters.filter((s) => !['ft', 'ti', 'tt'].includes(s))
const modernClusters = [...joinedClusters, 'tt']
// Bell MT joins only fi and fl. Standalone ff retains its own pairs,
// including before a following ligature in ffi or ffl.
const isolatedClusters = ['fi', 'fl']
const groups = []
const cache = new Map()
const unique = new Map()
function groupPairs(name, measured, initials = /^[A-Z][a-z]$/) {
  const grouped = new Map()
  for (const [word, change] of measured.sort()) {
    if (
      word.length !== 2 ||
      !alphabet.includes(word[0]) ||
      !alphabet.includes(word[1]) ||
      !Number.isInteger(change) ||
      Math.abs(change) >= emSize(name) / 2
    )
      throw Error('Invalid pair for ' + name)
    // Keep running text and the AV/To probes used to verify local
    // classic faces. Device tables retain initials, and measured text
    // cuts keep all-capital pairs too. Limit shared approximations.
    const common = /^(?:AV|To|[a-z][ a-z.,]| [A-Za-z]|[.,:;] |[0-9/.,-][0-9/.,-])$/.test(word)
    const initial = initials?.test(word)
    const large = /^[A-Z][ A-Za-z.,]$/.test(word) && Math.abs(change) * 25 >= emSize(name)
    if (!full.has(name) && !common && !initial && !large) continue
    if (change) grouped.set(change, (grouped.get(change) ?? '') + word)
  }
  if (!grouped.size) throw Error('Missing pairs for ' + name)

  const table = [...grouped].sort(([a], [b]) => a - b)
  // Some cuts and lighter weights share all measured pairs.
  if (!sharedTables.has(name)) return groups.push(table) - 1
  const key = JSON.stringify([emSize(name), table])
  if (!unique.has(key)) {
    unique.set(key, groups.length)
    groups.push(table)
  }
  return unique.get(key)
}

function verifyPairs(name, { pairs }) {
  if (!kerned.has(name)) return
  const one = pairs.get(1),
    four = pairs.get(4)
  if (
    !one ||
    (!one.size && !positioned.has(name)) ||
    one.size !== four?.size ||
    [...one].some(([s, v]) => four.get(s) !== v)
  )
    throw Error('Unverified pairs for ' + name)
}
function shaping(name, cut, { widths }) {
  const sample = survey.all[name]?.[cut]
  if (positioned.has(name) || name === 'Sylfaen') {
    if (!widths.every((v, i) => v === sample?.glyphs[i])) throw Error('Unexpected cut for ' + name)
    // A longer sequence can remain nominal while blocking a shorter
    // ligature, such as fl inside Segoe Script's ffl.
    const advances = modernClusters.map((s) => sample.liga[s])
    if (!advances.every((v) => Number.isInteger(v) && v > 0 && v < emSize(name) * 3))
      throw Error('Invalid clusters for ' + name)
    const joined = modernClusters.some(
      (s, i) => advances[i] !== [...s].reduce((sum, c) => sum + widths[alphabet.indexOf(c)], 0),
    )
    if (name === 'Sylfaen') return [null, advances]
    const classic = new Map(runs.get(name)[cut].pairs.get(1))
    // Trebuchet's pairs match in both modes, including the hyphens
    // omitted by the alphabet-only GDI survey.
    if (name === 'Trebuchet MS') {
      for (const [s, v] of classic)
        if (sample.pairs[s] !== v) throw Error('Missing pair for ' + name)
      for (const [s, v] of Object.entries(sample.pairs)) if (s.includes('-')) classic.set(s, v)
    }
    return [
      classic.size ? groupPairs(name, [...classic]) : null,
      joined ? advances : null,
      groupPairs(name, Object.entries(sample.pairs)),
    ]
  }
  if (name === 'MS Reference Sans Serif') return []
  const lato = name === 'Lato'
  if (!lato && !kerned.has(name)) return []
  const shared = lato || name === 'Dubai'
  // Approximate Dubai's two weights with a sample for each slant,
  // and Lato's four styles with the upright OpenType measurements.
  const style = lato ? 0 : name === 'Dubai' ? cut % 2 : cut
  const id = name + style
  if (!cache.has(id)) {
    const measured = lato
      ? Object.entries(survey.all[name][0].pairs)
      : [...runs.get(name)[style].pairs.get(1)]
    const modern = []
    if (extended.has(name)) {
      // Word keeps the hyphen pairs in both modes. They are absent
      // from the GDI sample. Use the remaining canvas adjustments
      // only in modern compatibility mode.
      const css = survey.all[name][style].pairs
      const classic = new Map(measured)
      for (const [word, change] of Object.entries(css).sort()) {
        if (
          word.length !== 2 ||
          !alphabet.includes(word[0]) ||
          !alphabet.includes(word[1]) ||
          !Number.isInteger(change) ||
          !change ||
          Math.abs(change) >= emSize(name) / 2
        )
          throw Error('Invalid canvas pair for ' + name)
        if (change === classic.get(word)) continue
        if (word.includes('-') && !classic.has(word)) measured.push([word, change])
        else modern.push([change, word])
      }
      for (const [word] of classic)
        if (!Object.hasOwn(css, word) && !allClusters.includes(word))
          throw Error('Missing canvas pair for ' + name)
    }
    cache.set(id, [groupPairs(name, measured, shared ? null : /^[A-Z][A-Za-z]$/), modern])
  }
  const [group, modern] = cache.get(id)
  if (!shared && !extended.has(name) && name !== 'Bell MT') return [group]
  // Dubai italics are synthesized from the upright style by browsers.
  // Estimate fi and fl using six repetitions of fi#, fl#, ffi# and ffl#
  // in Word at 20 and 50pt, standard ligatures on and kerning off.
  // Subtract # and the separate leading f in the longer clusters.
  const italicDubai = name === 'Dubai' && cut % 2
  const f = widths[alphabet.indexOf('f')]

  if (!italicDubai && !widths.slice(0, 95).every((v, i) => sample?.glyphs[i] === v))
    throw Error('Unexpected cut for ' + name)
  const [fi, fl] = cut === 1 ? [525, 532] : [570, 574]
  const liga = italicDubai ? { fi, fl, ffi: f + fi, ffl: f + fl } : sample.liga
  const keys =
    name === 'Bell MT' ? isolatedClusters : extended.has(name) ? joinedClusters : clusters
  const advances = keys.map((s) =>
    lato || extended.has(name) || /f[il]$/.test(s)
      ? liga[s]
      : [...s].reduce((sum, c) => sum + widths[alphabet.indexOf(c)], 0),
  )
  if (!advances.every((v) => Number.isInteger(v) && v > 0 && v < emSize(name) * 3))
    throw Error('Invalid clusters for ' + name)
  return modern.length ? [group, advances, modern] : [group, advances]
}

// Share repeated cuts. The base average belongs to the selected style,
// before Windows adds one unit to each simulated bold glyph.
const rows = []
const index = []
for (const [name, cuts] of runs) {
  if (![0, 1, 2, 3].every((i) => cuts[i])) throw Error('Missing cut for ' + name)
  // GDI compresses MV Boli's simulated bold cut. Word keeps the
  // original outlines and increases each advance by one design unit.
  const simulated = cuts.slice(2).every(({ average, widths }, i) => {
    const base = cuts[i]
    if (compressed.has(name)) {
      const em = emSize(name)
      const scale = (em - Math.floor(em / 50)) / em
      const advance = (units) => Math.round(Math.round(units * scale * 64) / 64) + 1
      if (!widths.every((v, j) => v === advance(base.widths[j])))
        throw Error('Unexpected device simulation for ' + name)
      if (average !== base.average + 1) throw Error('Unexpected bold average for ' + name)
      if (name !== 'MV Boli') return true
    }
    if (name === 'MV Boli') {
      const glyphs = survey.all[name][i + 2].glyphs
      if (average !== base.average + 1 || !base.widths.every((v, j) => glyphs[j] === v))
        throw Error('Unexpected simulated bold cut for ' + name)
      return true
    }
    return widths.every((v, j) => v === base.widths[j] + 1)
  })
  const indices = []
  for (const [cut, data] of cuts.entries()) {
    const same =
      simulated && cut >= 2
        ? cut - 2
        : cuts.findIndex((other) => other.widths.every((v, j) => v === data.widths[j]))
    verifyPairs(name, data)
    if (same < cut) indices.push(indices[same])
    else {
      indices.push(rows.length)
      rows.push([emSize(name), data.average, simulated, data.widths, ...shaping(name, cut, data)])
    }
  }
  index.push([
    name.toLowerCase(),
    {
      style: families.get(name),
      deviceOnly: deviceOnly.has(name) || undefined,
      compressed: compressed.has(name) || undefined,
      cuts: indices,
      isolated: name === 'Bell MT' || undefined,
      joined:
        extended.has(name) ||
        ((positioned.has(name) || name === 'Sylfaen') && indices.some((i) => rows[i][5])) ||
        undefined,
    },
  ])
}

// Keep independently measured device pairs for cuts where the
// existing text shaping tables approximate or omit classic positioning.
for (const name of ['MS Reference Sans Serif', 'Dubai']) {
  const face = index.find(([key]) => key === name.toLowerCase())[1]
  face.devicePairs = runs.get(name).map((cut) => groupPairs(name, [...cut.pairs.get(1)]))
}

const output = fileURLToPath(new URL('../src/fonts/officeAdvances.ts', import.meta.url))
const text = [
  '// Generated by scripts/officeAdvances.mjs from Windows and canvas measurements.',
  '// Cuts in regular, italic, bold, bold italic order. Widths begin at U+0020',
  '// and end with ' + alphabet.slice(95) + '. Ligatures follow the order below.',
  'export const clusters=' + JSON.stringify(clusters),
  'export const joinedClusters=' + JSON.stringify(modernClusters),
  'export const isolatedClusters=' + JSON.stringify(isolatedClusters),
  'export const officeCuts=new Map<string,{style:"serif"|"sans"|"script",cuts:number[],joined?:boolean,isolated?:boolean,deviceOnly?:boolean,compressed?:boolean,devicePairs?:number[]}>(' +
    JSON.stringify(index) +
    ')',
  'export const officeRows:[em:number,average:number,simulatedBold:boolean,widths:number[],pairs?:number|null,ligatures?:number[]|null,modern?:number|[number,string][]][]=' +
    JSON.stringify(rows),
  'export const officePairs:[number,string][][]=' + JSON.stringify(groups),
].join('\n')
await writeFile(output, await format(text, { ...(await resolveConfig(output)), filepath: output }))
