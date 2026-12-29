import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

let cached

export function sdkModule() {
  return (cached ??= build({
    entryPoints: [fileURLToPath(new URL('../dist/index.js', import.meta.url))],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    write: false,
  }).then(({ outputFiles }) => outputFiles[0].text))
}
