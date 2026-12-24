import { get, type NodeRef } from '../../container/package.js'
import type { Font, WordStyles } from '../styles.js'
import type { Inline } from '../runs.js'
import { east, tokens, type fitRuns } from '../typography.js'

// Conservative subset of MS-LCID space-delimited primary languages:
// Danish, German, English, Spanish, Finnish, French, Italian, Dutch,
// Norwegian, Portuguese and Swedish. Unknown and neutral LIDs opt out.
const western = new Set([0x06, 0x07, 0x09, 0x0a, 0x0b, 0x0c, 0x10, 0x13, 0x14, 0x16, 0x1d])
function westernSlot(layers: NodeRef[], key: string) {
  for (const layer of layers) {
    const lid = layer?.getAttribute(key)
    if (lid != null) return Number(lid) >= 0x400 && western.has(Number(lid) & 0x3ff)
  }
  return false
}

// MS-DOC §2.6.2 and MS-OI29500 §2.1.67 describe word wrapping by
// language. A non-FE producer alone cannot establish this mode.
export function legacyWordLayout(
  p: Element,
  props: NodeRef[],
  runs: NodeRef[],
  styles: WordStyles,
) {
  if (
    !p.parentElement?.hasAttribute('legacyWestern') ||
    p.hasAttribute('legacyField') ||
    props.some((n) => n?.hasAttribute('legacyBreakControl'))
  )
    return false
  const content = p.textContent ?? ''
  if (
    !content.includes(' ') ||
    !/\p{Script=Han}/u.test(content) ||
    /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Bopomofo}]/u.test(content)
  )
    return false
  for (const r of p.children) {
    if (r.localName === 'pPr') continue
    if (r.localName !== 'r') return false
    const layers = styles.run(get(r, 'rPr'), runs)
    if (
      !westernSlot(layers, 'lid0') ||
      !westernSlot(layers, 'lid1') ||
      layers.some((n) => n?.hasAttribute('legacyBreakControl'))
    )
      return false
    for (const node of r.children)
      if (node.localName !== 'rPr' && node.localName !== 't') return false
  }
  return true
}

type Part = { text: string; font: Font; width?: number }

// Buffer only a candidate following a space, across formatting boundaries.
// A disallowed separator or excessive word length returns the entire word
// to the ordinary character breaker, including its already buffered prefix.
export function* legacyTokens(runs: ReturnType<typeof fitRuns>) {
  let parts: Part[] = []
  let candidate = false
  const flush = function* (complete: boolean): Generator<Inline | { kind: 'word'; parts: Part[] }> {
    if (complete && parts.some((part) => /\p{Script=Han}/u.test(part.text)))
      yield { kind: 'word' as const, parts }
    else for (const part of parts) yield { kind: 'text' as const, ...part }
    parts = []
  }
  for (const run of runs) {
    if (run.kind !== 'content') {
      yield* flush(false)
      candidate = false
      yield run
      continue
    }
    for (const [text] of run.text.matchAll(tokens)) {
      const font = east.test(text) ? run.asian : run.latin
      if (
        candidate &&
        parts.length < 4096 &&
        !font.shift &&
        !font.border &&
        /^[\p{Script=Han}\p{Script=Latin}0-9、。，．：；？！「」『』（）【】]+$/u.test(text)
      ) {
        parts.push({ text, font })
        continue
      }
      if (parts.length) yield* flush(/^\s$/u.test(text))
      candidate = text === ' '
      yield { kind: 'text', text, font } satisfies Inline
    }
  }
  yield* flush(true)
}
