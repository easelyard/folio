import { build } from 'esbuild'
import { readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'

const license = await readFile('node_modules/fflate/LICENSE', 'utf8')
const common = {
  bundle: true,
  target: 'es2022',
  banner: { js: '/*! fflate\n' + license.trim() + '\n*/' },
}

await build({ ...common, entryPoints: ['src/index.ts'], format: 'esm', outfile: 'dist/index.js' })

// Inline the viewer so the downloaded file also works on file:// without a web server.
const { outputFiles } = await build({
  ...common,
  entryPoints: ['example/viewer.js'],
  format: 'iife',
  minify: true,
  write: false,
})
const script = outputFiles[0].text
const digest = createHash('sha256').update(script).digest('base64')
const template = await readFile('example/viewer.html', 'utf8')
const html = template.replace('SCRIPT_HASH', digest).replace('/* VIEWER */', () => script)
await writeFile('dist/folio.html', html)
