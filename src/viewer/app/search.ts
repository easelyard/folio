import { button, element, input } from './dom.js'
import { t } from './labels.js'
import { maxResults, type Hit, type Reader } from './reader.js'

// Escape input so the search box always matches literal text. Match indices
// stay in the original UTF-16 coordinates used by the selection layer.
function matcher(text: string, matchCase: boolean, wholeWords: boolean) {
  const escaped = text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const word = '[\\p{L}\\p{N}\\p{M}_]'
  const pattern = wholeWords ? '(?<!' + word + ')' + escaped + '(?!' + word + ')' : escaped
  return new RegExp(pattern, matchCase ? 'gu' : 'giu')
}

export function bindSearch(getReader: () => Reader | undefined, onDismiss: () => void) {
  const panel = element('search'),
    query = input('query'),
    result = element('matches')
  const prior = button('prior'),
    next = button('following'),
    find = button('find')
  const pressed = (id: string) => button(id).getAttribute('aria-pressed') === 'true'
  let hits: Hit[] = []
  let pointer = -1
  let request: AbortController | undefined
  let timer: number | undefined

  function clear() {
    request?.abort()
    clearTimeout(timer)
    hits = []
    pointer = -1
    result.textContent = ''
    prior.disabled = next.disabled = true
    getReader()?.focus()
  }

  function step(offset: number) {
    if (!hits.length) return
    pointer = (pointer + offset + hits.length) % hits.length
    result.textContent = pointer + 1 + ' / ' + hits.length + (hits.length === maxResults ? '+' : '')
    getReader()?.focus(hits[pointer])
  }

  function lookup() {
    clear()
    const text = query.value.trim()
    const reader = getReader()
    if (!text || !reader) return
    const pattern = matcher(text, pressed('case'), pressed('whole'))
    request = new AbortController()
    const { signal } = request
    result.textContent = t('searching')
    timer = window.setTimeout(async () => {
      try {
        const matches = await reader.search(pattern, signal)
        if (signal.aborted) return
        hits = matches
        if (hits.length) {
          prior.disabled = next.disabled = false
          step(1)
        } else result.textContent = t('noMatch')
      } catch {
        if (!signal.aborted) result.textContent = t('searchFailed')
      }
    }, 180)
  }

  function show(value?: string) {
    find.setAttribute('aria-expanded', 'true')
    panel.hidden = false
    if (value !== undefined) {
      query.value = value
      lookup()
    }
    query.focus()
    query.select()
  }

  function hide() {
    find.setAttribute('aria-expanded', 'false')
    panel.hidden = true
    clear()
    query.value = ''
    onDismiss()
  }

  find.onclick = () => (panel.hidden ? show() : hide())
  button('dismiss').onclick = hide
  next.onclick = () => step(1)
  prior.onclick = () => step(-1)
  for (const id of ['case', 'whole']) {
    button(id).onclick = () => {
      button(id).setAttribute('aria-pressed', String(!pressed(id)))
      lookup()
    }
  }
  query.oninput = lookup
  query.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.isComposing) step(e.shiftKey ? -1 : 1)
  }
  return {
    show,
    hide,
    refresh() {
      if (query.value) lookup()
    },
    isOpen: () => !panel.hidden,
  }
}
