import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

async function loadFonts() {
  const { outputFiles } = await build({
    stdin: {
      resolveDir: fileURLToPath(new URL('../src/fonts/', import.meta.url)),
      contents: `export { embeddedFaces } from './family.ts'
                 export { prepareFonts } from './registry.ts'
                 export { fontIdentity, calibratedWidth, digitEm } from './metrics.ts'`,
    },
    banner: { js: 'const document = { fonts: new Set() }, FontFace = class { load() {} }' },
    bundle: true,
    format: 'esm',
    write: false,
  })
  const url =
    'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
  return import(url)
}

test('Japanese aliases and embedded metrics resolve through the same registration', async () => {
  const { embeddedFaces, fontIdentity, calibratedWidth, digitEm } = await loadFonts()
  const registered = 'ＭＳ　ゴシック'.toLowerCase()
  const fonts = new Map([[registered, 'PrivateFace']])
  const metrics = { ascent: 0.8, leading: 1.15 }
  embeddedFaces.set(fonts, new Map([[registered, new Map([['embedRegular', metrics]])]]))

  const identity = fontIdentity('MS Gothic', fonts)
  assert.equal(identity.alias, 'PrivateFace')
  assert.equal(identity.embedded, metrics)
  const font = { identity, face: '16px PrivateFace', size: 16, spacing: 0, widthScale: 1 }
  assert.equal(calibratedWidth(font, '12', 19, 'fixed'), 19)
  assert.equal(fontIdentity('ＭＳ Ｐゴシック', fonts).alias, undefined)

  fonts.set('ms gothic', 'Verdana')
  const direct = fontIdentity('MS Gothic', fonts)
  assert.equal(direct.alias, 'Verdana')
  assert.equal(direct.embedded, undefined)
  assert.equal(digitEm(direct), 0.636)
})

// Minimal table records for registration tests. No outlines or installed font required.
function suppliedFont(before, after) {
  const data = new Uint8Array(324)
  const view = new DataView(data.buffer)
  const words = (at, ...values) => values.forEach((v, i) => view.setUint16(at + 2 * i, v))
  const tables = [
    ['head', 92, 54],
    ['OS/2', 148, 78],
    ['maxp', 228, 6],
    ['cmap', 236, 52],
    ['kern', 288, 36],
  ]
  words(0, 1, 0, tables.length)
  tables.forEach(([tag, offset, length], i) => {
    data.set(new TextEncoder().encode(tag), 12 + 16 * i)
    words(20 + 16 * i, 0, offset, 0, length)
  })
  words(92 + 18, 2048)
  words(148 + 74, 1900, 500)
  words(228, 0, 0x5000, 4)
  // Unicode format 4 maps space, f and g to glyphs 1, 2 and 3.
  words(236, 0, 1, 3, 1, 0, 12)
  words(248, 4, 40, 0, 6, 4, 1, 2, 32, 103, 65535, 0, 32, 102, 65535, -31, -100, 1, 0, 0, 0)
  words(288, 0, 1, 0, 32, 1, 3, 12, 1, 6, 1, 3, after, 2, 1, before, 2, 3, -20)
  return data
}

test('fontFaces keep only signed space adjustments, including for synthetic bold', async (t) => {
  const { prepareFonts, fontIdentity } = await loadFonts()
  const fonts = new Map()
  const invalid = suppliedFont(42, 0)
  new DataView(invalid.buffer).setUint16(250, 42) // exceeds the declared cmap
  const fontFaces = [
    { family: 'Pairs', data: suppliedFont(128, -64) },
    { family: 'Plain', data: suppliedFont(0, 0).buffer },
    { family: 'Invalid', data: invalid },
  ]
  t.after(await prepareFonts(fonts, { fontFaces }))
  const regular = fontIdentity('Pairs', fonts).embedded
  const bold = fontIdentity('Pairs', fonts, true).embedded
  assert.deepEqual(
    regular.spacePairs,
    new Map([
      ['f ', 1 / 16],
      [' g', -1 / 32],
    ]),
  )
  assert.equal(bold.syntheticBold, true)
  assert.equal(bold.spacePairs, regular.spacePairs)
  for (const name of ['Plain', 'Invalid'])
    assert.equal(fontIdentity(name, fonts).embedded.spacePairs, undefined)
})
