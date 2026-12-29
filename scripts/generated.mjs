import { readFile } from 'node:fs/promises'
import { presetData } from './presets.mjs'

const root = new URL('..', import.meta.url)
let cachedPresets
let cachedFonts

export function loadPresetData() {
  return (cachedPresets ??= presetData())
}

export function loadFallbackFonts() {
  return (cachedFonts ??= (async () => {
    const carlito = new URL('node_modules/@fontsource/carlito/files/', root)
    const stix = new URL('node_modules/@fontsource/stix-two-math/files/', root)
    const mathFallback = await readFile(
      new URL('stix-two-math-latin-400-normal.woff2', stix),
      'base64',
    )
    const latinFallback = await Promise.all(
      ['400-normal', '700-normal', '400-italic', '700-italic'].map((face) =>
        Promise.all([
          readFile(new URL(`carlito-latin-${face}.woff2`, carlito), 'base64'),
          readFile(new URL(`carlito-vietnamese-${face}.woff2`, carlito), 'base64'),
        ]),
      ),
    )
    return { latinFallback, mathFallback }
  })())
}

export function presetsModule({ basicPresets, compressedPresets }) {
  return (
    'export const basicPresets = ' +
    JSON.stringify(basicPresets) +
    '\nexport const compressedPresets = ' +
    JSON.stringify(compressedPresets) +
    '\n'
  )
}

export function fallbackModule({ latinFallback, mathFallback }) {
  return (
    'export const latinFallback = ' +
    JSON.stringify(latinFallback) +
    '\nexport const mathFallback = ' +
    JSON.stringify(mathFallback) +
    '\n'
  )
}

export function generatedDataPlugin({ emptyFonts = false } = {}) {
  return {
    name: 'folio-generated-data',
    setup(build) {
      build.onResolve({ filter: /^\.\/presetsData\.js$/ }, (args) => {
        if (args.importer.endsWith('/container/presets.ts'))
          return { path: 'src/container/presetsData.js', namespace: 'generated' }
      })
      build.onResolve({ filter: /^\.\/fallbackData\.js$/ }, (args) => {
        if (args.importer.endsWith('/fonts/registry.ts'))
          return { path: 'src/fonts/fallbackData.js', namespace: 'generated' }
      })
      build.onLoad({ filter: /.*/, namespace: 'generated' }, async (args) => {
        if (args.path === 'src/container/presetsData.js')
          return { contents: presetsModule(await loadPresetData()), loader: 'js' }
        if (args.path === 'src/fonts/fallbackData.js') {
          const data = emptyFonts
            ? { latinFallback: [], mathFallback: '' }
            : await loadFallbackFonts()
          return { contents: fallbackModule(data), loader: 'js' }
        }
      })
    },
  }
}
