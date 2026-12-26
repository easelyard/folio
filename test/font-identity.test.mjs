import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

test('Japanese aliases and embedded metrics resolve through the same registration', async () => {
  const { outputFiles } = await build({
    stdin: {
      resolveDir: fileURLToPath(new URL('../src/fonts/', import.meta.url)),
      contents: `export { embeddedFaces } from './family.ts'
                 export { fontIdentity, calibratedWidth, digitEm } from './metrics.ts'`,
    },
    bundle: true,
    format: 'esm',
    write: false,
  })
  const url =
    'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
  const { embeddedFaces, fontIdentity, calibratedWidth, digitEm } = await import(url)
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
