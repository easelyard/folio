// Use the bundler's resolved import graph, including lazy imports. An
// explicit list keeps format fixes out of the browser UI and other parsers.
const infrastructure = ['container', 'fonts', 'render', 'drawing', 'charts']
const allowed = {
  'index.ts': [...infrastructure, 'word', 'presentation', 'spreadsheet'],
  container: [],
  render: [],
  fonts: ['container'],
  drawing: ['container', 'fonts', 'render'],
  charts: ['container', 'fonts', 'render', 'drawing'],
  word: infrastructure,
  presentation: infrastructure,
  spreadsheet: infrastructure,
  viewer: ['index.ts'],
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
      if (path.startsWith('node_modules/fflate/') && owner === 'container') continue
      if (path.startsWith('node_modules/mtx-decompressor/') && owner === 'fonts') continue
      const target = path.split('/')[1]
      if (!path.startsWith('src/') || (owner !== target && !allowed[owner].includes(target)))
        throw Error('Unexpected dependency from ' + file + ' to ' + path)
      visit(path)
    }
    active.delete(file)
    visited.add(file)
  }
  for (const file of Object.keys(inputs)) visit(file)
}
