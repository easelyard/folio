import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { generatedDataPlugin } from './generated.mjs'

// Use the bundler's resolved import graph, including lazy imports. An
// explicit list keeps format fixes out of the browser UI and other parsers.
const infrastructure = ['container', 'fonts', 'render', 'drawing', 'charts']
const allowed = {
  'api.ts': [],
  'warnings.ts': [],
  'index.ts': ['api.ts', ...infrastructure, 'word', 'presentation', 'spreadsheet'],
  container: ['api.ts'],
  render: ['fonts'],
  fonts: ['container', 'warnings.ts'],
  drawing: ['container', 'fonts', 'render'],
  charts: ['container', 'fonts', 'render', 'drawing'],
  word: infrastructure,
  presentation: infrastructure,
  spreadsheet: infrastructure,
  viewer: ['index.ts', 'warnings.ts'],
}

export function checkBoundaries(inputs) {
  const visited = new Set()
  const active = new Set()
  function visit(file) {
    if (visited.has(file) || !file.startsWith('src/')) return
    if (active.has(file)) throw Error('Circular dependency at ' + file)
    active.add(file)
    const owner = file.split('/')[1]
    if (!Object.hasOwn(allowed, owner)) throw Error('Unknown module ' + owner)
    for (const { path } of inputs[file].imports) {
      if (file === 'src/container/presets.ts' && path === 'generated:src/container/presetsData.js')
        continue
      if (file === 'src/fonts/registry.ts' && path === 'generated:src/fonts/fallbackData.js')
        continue
      if (path.startsWith('node_modules/fflate/') && owner === 'container') continue
      if (path.startsWith('node_modules/mtx-decompressor/') && owner === 'fonts') continue
      if (
        file.startsWith('src/container/encryption/') &&
        /^node_modules\/@noble\/(hashes|ciphers)\//.test(path)
      )
        continue
      const target = path.split('/')[1]
      // The grid and the workbook share cell sizing. Keep format parsers
      // behind the public entry point, including in the standalone reader.
      const cellLayout =
        file === 'src/viewer/sheets/layout.ts' && path === 'src/spreadsheet/typography.ts'
      if (
        !path.startsWith('src/') ||
        (owner !== target && !allowed[owner].includes(target) && !cellLayout)
      )
        throw Error('Unexpected dependency from ' + file + ' to ' + path)
      visit(path)
    }
    active.delete(file)
    visited.add(file)
  }
  for (const file of Object.keys(inputs)) visit(file)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const plugin = generatedDataPlugin({ emptyFonts: true })
  for (const entry of [
    'src/index.ts',
    'src/viewer/embed.ts',
    'src/viewer/formats.ts',
    'src/viewer/app/main.ts',
  ]) {
    const { metafile } = await build({
      entryPoints: [entry],
      bundle: true,
      target: 'es2022',
      format: 'esm',
      platform: 'browser',
      write: false,
      metafile: true,
      plugins: [plugin],
      define: entry === 'src/viewer/embed.ts' ? { VIEWER_HTML: '""' } : undefined,
    })
    checkBoundaries(metafile.inputs)
  }
}
