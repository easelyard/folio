import { build } from 'esbuild'
import { readFile, writeFile, copyFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'

const license = await readFile('node_modules/fflate/LICENSE', 'utf8')
const common = {
  bundle: true,
  target: 'es2022',
  banner: { js: '/*! fflate\n' + license.trim() + '\n*/' },
}
await build({ ...common, entryPoints: ['src/index.ts'], format: 'esm', outfile: 'dist/index.js' })

// The sandbox and the file:// reader use exactly the same bundled application.
const template = await readFile('viewer/index.html', 'utf8')
const css = await readFile('viewer/viewer.css', 'utf8')
const icon = await readFile('assets/folio-icon.svg', 'base64')
const { outputFiles } = await build({
  ...common,
  entryPoints: ['viewer/main.js'],
  format: 'iife',
  minify: true,
  write: false,
})
const script = outputFiles[0].text
const hash = createHash('sha256').update(script).digest('base64')
const html = template
  .replace('SCRIPT_HASH', hash)
  .replaceAll('FOLIO_ICON', 'data:image/svg+xml;base64,' + icon)
  .replace('/* STYLE */', () => css)
  .replace('/* VIEWER */', () => script)
await writeFile('dist/folio.html', html)
await build({
  entryPoints: ['viewer/embed.js'],
  format: 'esm',
  bundle: true,
  outfile: 'dist/viewer.js',
  define: { VIEWER_HTML: JSON.stringify(html) },
})
await copyFile('viewer/formats.js', 'dist/support.js')
await copyFile('viewer/formats.d.ts', 'dist/support.d.ts')
await copyFile('viewer/embed.d.ts', 'dist/viewer.d.ts')
