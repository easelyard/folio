import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { build, transform } from 'esbuild'
import { checkBoundaries } from './boundaries.mjs'
import {
  fallbackModule,
  generatedDataPlugin,
  loadFallbackFonts,
  loadPresetData,
  presetsModule,
} from './generated.mjs'

import { buildNotices } from './notices.mjs'

const plugin = generatedDataPlugin()
const bundledInputs = new Set()

async function bundle(entry, options = {}) {
  const { outputFiles, metafile } = await build({
    entryPoints: ['src/' + entry + '.ts'],
    bundle: true,
    target: 'es2022',
    format: 'esm',
    platform: 'browser',
    write: false,
    metafile: true,
    plugins: [plugin],
    ...options,
  })
  checkBoundaries(metafile.inputs)
  for (const key of Object.keys(metafile.inputs)) bundledInputs.add(key)
  return outputFiles[0].text
}

// file:// and the sandbox share a byte-identical reader and policy.
async function reader() {
  const template = await readFile('src/viewer/index.html', 'utf8')
  const css = await readFile('src/viewer/viewer.css', 'utf8')
  const style = await transform(css, { loader: 'css', minify: true })
  const icon = await readFile('assets/folio-icon.svg', 'base64')
  const script = await bundle('viewer/app/main', { format: 'iife', minify: true })
  const hash = createHash('sha256').update(script).digest('base64')
  return template
    .replace('SCRIPT_HASH', hash)
    .replaceAll('FOLIO_ICON', 'data:image/svg+xml;base64,' + icon)
    .replace('/* STYLE */', () => style.code)
    .replace(/<script>\s*\/\* VIEWER \*\/\s*<\/script>/, () => '<script>' + script + '</script>')
}

await rm('dist', { recursive: true, force: true })
await rm('.build', { recursive: true, force: true })

const tsc = 'node_modules/.bin/tsc'
execFileSync(tsc, ['-p', 'tsconfig.sdk.json'], { stdio: 'inherit' })
try {
  execFileSync(tsc, ['--emitDeclarationOnly'], { stdio: 'inherit' })
  await mkdir('dist/viewer', { recursive: true })
  for (const name of ['viewer/embed', 'viewer/types']) {
    await copyFile('.build/types/' + name + '.d.ts', 'dist/' + name + '.d.ts')
  }
} finally {
  await rm('.build', { recursive: true, force: true })
}

const [presets, fonts, html] = await Promise.all([loadPresetData(), loadFallbackFonts(), reader()])

await writeFile('dist/container/presetsData.js', presetsModule(presets))
await copyFile('src/container/presetsData.d.ts', 'dist/container/presetsData.d.ts')
await writeFile('dist/fonts/fallbackData.js', fallbackModule(fonts))
await copyFile('src/fonts/fallbackData.d.ts', 'dist/fonts/fallbackData.d.ts')

// Check the SDK entry graph as well so boundary regressions fail the build.
await bundle('index')

const viewerJs = await bundle('viewer/embed', {
  define: { VIEWER_HTML: JSON.stringify(html) },
})
await writeFile('dist/viewer.js', viewerJs)
await writeFile('dist/folio.html', html)
await writeFile('THIRD-PARTY-NOTICES.txt', buildNotices([...bundledInputs]))
