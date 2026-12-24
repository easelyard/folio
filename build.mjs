import { build } from 'esbuild'
import { readFile, writeFile, copyFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { basename, extname } from 'node:path'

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
async function reader(samples) {
  const { outputFiles } = await build({
    ...common,
    entryPoints: ['viewer/main.js'],
    format: 'iife',
    minify: true,
    write: false,
    define: { SAMPLES: JSON.stringify(samples) },
  })
  const script = outputFiles[0].text
  const hash = createHash('sha256').update(script).digest('base64')
  return template
    .replace('SCRIPT_HASH', hash)
    .replace('/* STYLE */', () => css)
    .replace('/* VIEWER */', () => script)
}
const html = await reader([])
await writeFile('dist/folio.html', html)
await build({
  entryPoints: ['viewer/embed.js'],
  format: 'esm',
  bundle: true,
  outfile: 'dist/viewer.js',
  define: { VIEWER_HTML: JSON.stringify(html) },
})
await copyFile('viewer/embed.d.ts', 'dist/viewer.d.ts')

// Optional, explicit sample inputs go into a separate demo file only.
if (process.argv.length > 2) {
  const samples = []
  for (const file of process.argv.slice(2)) {
    samples.push({
      name: basename(file),
      kind: extname(file).slice(1).toLowerCase(),
      data: await readFile(file, 'base64'),
    })
  }
  await writeFile('dist/demo.html', await reader(samples))
}
