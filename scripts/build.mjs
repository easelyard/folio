import { presetConstants } from './presets.mjs'
import { build, transform } from 'esbuild'
import { readFile, writeFile, copyFile, mkdir, rm } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { checkBoundaries } from './boundaries.mjs'

const license = await readFile('LICENSE', 'utf8')
const geometry = await presetConstants()
const carlito = 'node_modules/@fontsource/carlito'
const stix = 'node_modules/@fontsource/stix-two-math'
const math = await readFile(stix + '/files/stix-two-math-latin-400-normal.woff2', 'base64')
const latin = await Promise.all(
  ['400-normal', '700-normal', '400-italic', '700-italic'].map((face) =>
    Promise.all([
      readFile(`${carlito}/files/carlito-latin-${face}.woff2`, 'base64'),
      readFile(`${carlito}/files/carlito-vietnamese-${face}.woff2`, 'base64'),
    ]),
  ),
)
const thirdParty = [
  'Folio third-party notices',
  (await readFile('vendor/ecma-376/NOTICE', 'utf8')).trim(),
  'fflate',
  (await readFile('node_modules/fflate/LICENSE', 'utf8')).trim(),
  'STIX Two Math (SIL Open Font License 1.1)',
  (await readFile(stix + '/LICENSE', 'utf8')).trim(),
  'Carlito Latin and Vietnamese (SIL Open Font License 1.1)',
  (await readFile(carlito + '/LICENSE', 'utf8')).trim(),
  '@noble/hashes',
  (await readFile('node_modules/@noble/hashes/LICENSE', 'utf8')).trim(),
  '@noble/ciphers',
  (await readFile('node_modules/@noble/ciphers/LICENSE', 'utf8')).trim(),
  'CryptoJS 4.2.0 (legacy document compatibility)',
  (await readFile('node_modules/crypto-js/LICENSE', 'utf8')).trim(),
  'mtx-decompressor 1.9.0 by ChristopherVR, based on libeot by Brennan Vincent.',
  'The unmodified source of this MPL-2.0 component is available at',
  'https://github.com/ChristopherVR/mtx-decompressor/tree/bb0e738720f36828aedb14c26667bdde0740355c',
  (await readFile('node_modules/mtx-decompressor/LICENSE', 'utf8')).trim(),
  '',
].join('\n')

// Saved readers must carry their licenses outside the npm package.
const banner = { js: '/*! Folio - Apache-2.0\n' + license + '\n' + thirdParty + '*/' }

async function bundle(entry, options = {}) {
  const { outputFiles, metafile } = await build({
    entryPoints: ['src/' + entry + '.ts'],
    bundle: true,
    target: 'es2022',
    format: 'esm',
    platform: 'browser',
    write: false,
    metafile: true,
    define: {
      ...geometry,
      LATIN_FALLBACK: JSON.stringify(latin),
      MATH_FALLBACK: JSON.stringify(math),
    },
    ...options,
  })
  checkBoundaries(metafile.inputs)
  return outputFiles[0].text
}

// file:// and the sandbox share a byte-identical reader and policy.
async function reader() {
  const template = await readFile('src/viewer/index.html', 'utf8')
  const css = await readFile('src/viewer/viewer.css', 'utf8')
  const style = await transform(css, { loader: 'css', minify: true })
  const script = await bundle('viewer/app/main', { format: 'iife', banner, minify: true })
  const hash = createHash('sha256').update(script).digest('base64')
  return template
    .replace('SCRIPT_HASH', hash)
    .replace('/* STYLE */', () => style.code)
    .replace(/<script>\s*\/\* VIEWER \*\/\s*<\/script>/, () => '<script>' + script + '</script>')
}

const html = await reader()
const outputs = {
  'THIRD-PARTY-NOTICES.txt': thirdParty,
  'folio.html': html,
  'index.js': await bundle('index', { banner }),
  'viewer.js': await bundle('viewer/embed', { define: { VIEWER_HTML: JSON.stringify(html) } }),
  'support.js': await bundle('viewer/formats'),
}
await rm('dist', { recursive: true, force: true })
await mkdir('dist/viewer', { recursive: true })
for (const [name, content] of Object.entries(outputs)) await writeFile('dist/' + name, content)
for (const name of ['api', 'index', 'viewer/types', 'viewer/embed', 'viewer/formats']) {
  await copyFile('.build/types/' + name + '.d.ts', 'dist/' + name + '.d.ts')
}
