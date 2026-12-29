import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

function readPackageMeta(pkgName) {
  const dir = join(root, 'node_modules', ...pkgName.split('/'))
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  for (const name of ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'NOTICE', 'NOTICE.md']) {
    const p = join(dir, name)
    if (existsSync(p)) {
      return { name: pkg.name, version: pkg.version, text: readFileSync(p, 'utf8').trim() }
    }
  }
  throw new Error(`Missing license file for ${pkgName}`)
}

export function buildNotices(inputPaths = []) {
  const pkgs = new Set()
  for (const input of inputPaths) {
    const match = /^node_modules\/(@[^/]+\/[^/]+|[^/]+)\//.exec(input.replace(/\\/g, '/'))
    if (match) pkgs.add(match[1])
  }
  // Fontsource fallback fonts are embedded during build outside esbuild's JS graph.
  pkgs.add('@fontsource/carlito')
  pkgs.add('@fontsource/stix-two-math')

  const sections = [...pkgs].sort().map((pkgName) => {
    const { name, version, text } = readPackageMeta(pkgName)
    return `================================================================================\n${name}@${version}\n================================================================================\n\n${text}`
  })

  return (
    'Third-party notices for bundled dependencies in @easelyard/folio.\n' +
    'The project root LICENSE applies strictly to @easelyard/folio source code.\n\n' +
    sections.join('\n\n') +
    '\n'
  )
}
