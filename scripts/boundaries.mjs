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
      // esbuild lists a generated array define as a virtual input on every module.
      if (path === '<define:LATIN_FALLBACK>') continue
      if (path.startsWith('node_modules/fflate/') && owner === 'container') continue
      if (path.startsWith('node_modules/mtx-decompressor/') && owner === 'fonts') continue
      if (
        file.startsWith('src/container/encryption/') &&
        (/^node_modules\/@noble\/(hashes|ciphers)\//.test(path) ||
          /^node_modules\/crypto-js\/(core|rc4)\.js$/.test(path))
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
