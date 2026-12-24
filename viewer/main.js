import { openDocument } from '../src/index.ts'
import { extensions } from './formats.js'
import { pageReader } from './pages.js'
import { sheetReader } from './grid.js'
import { setLanguage, t } from './labels.js'
import { matcher } from './search.js'
import { thumbnails } from './thumbnails.js'

const byId = (id) => document.getElementById(id)
const stage = byId('stage'),
  picker = byId('picker'),
  page = byId('page'),
  query = byId('query')
const tabs = byId('tabs'),
  message = byId('message'),
  sidebar = byId('sidebar')
const embedded = document.body.classList.contains('embedded')
let reader,
  doc,
  port,
  strip,
  hostSteps = false,
  current = 0,
  count = 0,
  scale = 1,
  request = 0
let results = [],
  pointer = -1,
  search,
  debounce
const pressed = (id) => byId(id).getAttribute('aria-pressed') === 'true'

const systemTheme = matchMedia('(prefers-color-scheme: dark)')
let theme = 'system'
function setTheme(value) {
  theme = value
  document.documentElement.classList.toggle(
    'dark',
    value === 'dark' || (value === 'system' && systemTheme.matches),
  )
}
systemTheme.onchange = () => setTheme(theme)
setTheme('system')

function status(text = '', error = false) {
  message.hidden = !text
  message.textContent = text
  message.classList.toggle('error', error)
}
function position(index, ratio) {
  const changed = index !== current || ratio !== scale
  current = index
  scale = ratio
  strip?.select(index)
  if (document.activeElement !== page) page.value = index + 1
  byId('previous').disabled = index === 0
  byId('next').disabled = index + 1 >= count
  byId('fit').textContent = Math.round(scale * 100) + '%'
  byId('smaller').disabled = scale <= 0.15
  byId('larger').disabled = scale >= 4
  if (changed && reader) notify()
}
function notify() {
  port?.postMessage({ state: { kind: doc.kind, index: current, count, scale } })
}
function toggleStrip(enabled) {
  strip?.destroy()
  strip = null
  byId('thumbnails').setAttribute('aria-expanded', enabled)
  sidebar.hidden = !enabled
  if (!enabled) return
  strip = thumbnails(doc, sidebar, (i) => {
    reader.go(i)
    if (matchMedia('(max-width: 760px)').matches) toggleStrip(false)
    stage.focus({ preventScroll: true })
  })
  strip.select(current)
}
function clearSearch() {
  search?.abort()
  clearTimeout(debounce)
  results = []
  pointer = -1
  byId('matches').textContent = ''
  byId('prior').disabled = byId('following').disabled = true
  reader?.focus()
}
function toggleFind(enabled) {
  byId('find').setAttribute('aria-expanded', enabled)
  byId('search').hidden = !enabled
  if (enabled) {
    query.focus()
    query.select()
  } else {
    clearSearch()
    query.value = ''
    if (!embedded) stage.focus({ preventScroll: true })
  }
}
function step(offset) {
  if (!results.length) return
  pointer = (pointer + offset + results.length) % results.length
  byId('matches').textContent = pointer + 1 + ' / ' + results.length + (results.length === 10000 ? '+' : '')
  reader.focus(results[pointer])
}
function lookUp() {
  clearSearch()
  const text = query.value.trim()
  if (!text || !reader) return
  const pattern = matcher(text, pressed('case'), pressed('whole'))
  search = new AbortController()
  const { signal } = search
  byId('matches').textContent = t('searching')
  debounce = setTimeout(async () => {
    try {
      const hits = await reader.search(pattern, signal)
      if (signal.aborted) return
      results = hits
      if (hits.length) {
        byId('prior').disabled = byId('following').disabled = false
        step(1)
      } else byId('matches').textContent = t('noMatch')
    } catch {
      if (!signal.aborted) byId('matches').textContent = t('searchFailed')
    }
  }, 180)
}
function close() {
  ++request
  toggleStrip(false)
  toggleFind(false)
  reader?.destroy()
  reader = null
  doc?.dispose?.()
  doc = null
  stage.replaceChildren()
  byId('file').hidden = byId('reader').hidden = byId('actions').hidden = true
  byId('welcome').hidden = embedded
  document.title = 'Folio'
  byId('filename').textContent = byId('filename').title = ''
  if (!embedded) byId('choose').focus({ preventScroll: true })
  status()
}
function mode(compact) {
  byId('compact').setAttribute('aria-pressed', compact)
  byId('paper').setAttribute('aria-pressed', !compact)
  reader?.mode?.(compact)
  if (query.value) lookUp()
}
async function open(data, filename = data?.name, options) {
  if (!data) return
  close()
  const id = request
  status(t('loading'))
  try {
    const next = await openDocument(data, options)
    if (id !== request) return next.dispose?.()
    doc = next
    const book = 'sheets' in doc
    count = book ? doc.sheets.length : doc.pageCount
    if (!count) throw Error('No pages')
    document.title = filename + ' · Folio'
    byId('filename').textContent = byId('filename').title = filename
    byId('kind').textContent = doc.kind.toUpperCase()
    byId('welcome').hidden = true
    byId('actions').hidden = byId('reader').hidden = byId('file').hidden = false
    byId('modes').hidden = !doc.kind.startsWith('doc')
    byId('pages').hidden = byId('thumbnails').hidden = book
    tabs.hidden = !book
    byId('total').textContent = page.max = count
    position(0, 1)
    mode(true)
    stage.scrollTo(0, 0)
    reader = book ? sheetReader(doc, stage, tabs, position) : pageReader(doc, stage, position)
    await reader.ready
    if (id !== request) return
    status()
    if (!embedded) stage.focus({ preventScroll: true })
    port?.postMessage('ready')
    notify()
  } catch (e) {
    if (id !== request) return
    close()
    const reason = t(
      /too large|too many|oversized/i.test(e.message)
        ? 'limit'
        : /encrypted/i.test(e.message)
          ? 'encrypted'
          : 'failed',
    )
    status(reason, true)
    port?.postMessage({ error: reason })
  }
}

if (embedded) {
  window.onmessage = (event) => {
    if (event.source !== parent || !event.ports.length) return
    window.onmessage = null
    port = event.ports[0]
    hostSteps = event.data.hostSteps
    if (event.data.closeable) document.body.classList.add('closeable')
    setLanguage(event.data.language)
    setTheme(event.data.theme)
    port.onmessage = ({ data }) => {
      if ('theme' in data) setTheme(data.theme)
      if (!reader) return
      if ('index' in data) reader.go(data.index)
      if ('scale' in data) reader.zoom(data.scale)
      if ('compact' in data && reader.mode) mode(data.compact)
      if ('query' in data) {
        toggleFind(true)
        query.value = data.query
        lookUp()
      }
    }
    open(event.data.data, event.data.filename, event.data.options)
  }
} else {
  setLanguage(new URLSearchParams(location.search).get('lang') ?? navigator.language)
  picker.accept = extensions.map((ext) => '.' + ext).join(',')
  picker.onchange = () => {
    open(picker.files[0])
    picker.value = ''
  }
  for (const button of document.querySelectorAll('[data-open]')) button.onclick = () => picker.click()
  document.ondragover = (e) => {
    e.preventDefault()
    document.body.classList.add('drag')
  }
  document.ondragleave = (e) => {
    if (!e.relatedTarget) document.body.classList.remove('drag')
  }
  document.ondrop = (e) => {
    e.preventDefault()
    document.body.classList.remove('drag')
    open(e.dataTransfer.files[0])
  }
}
byId('close').onclick = () => (embedded ? port.postMessage('close') : close())
byId('thumbnails').onclick = () => toggleStrip(sidebar.hidden)
byId('find').onclick = () => toggleFind(byId('search').hidden)
byId('dismiss').onclick = () => toggleFind(false)
byId('following').onclick = () => step(1)
byId('prior').onclick = () => step(-1)
for (const id of ['case', 'whole'])
  byId(id).onclick = () => {
    byId(id).setAttribute('aria-pressed', !pressed(id))
    lookUp()
  }
query.oninput = lookUp
query.onkeydown = (e) => {
  if (e.key === 'Enter' && !e.isComposing) step(e.shiftKey ? -1 : 1)
}
byId('compact').onclick = () => mode(true)
byId('paper').onclick = () => mode(false)
byId('previous').onclick = () => reader.go(current - 1)
byId('next').onclick = () => reader.go(current + 1)
byId('fit').onclick = () => reader.zoom()
byId('larger').onclick = () => reader.zoom(Math.min(4, scale * 1.2))
byId('smaller').onclick = () => reader.zoom(Math.max(0.15, scale / 1.2))
page.onfocus = () => page.select()
page.onchange = () => {
  if (page.value && page.validity.valid) reader.go(page.valueAsNumber - 1)
  else page.value = current + 1
}
page.onkeydown = (e) => {
  if (e.key === 'Enter') page.blur()
}
document.onkeydown = (e) => {
  if (!reader || e.defaultPrevented || e.isComposing) return
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
    e.preventDefault()
    toggleFind(true)
  } else if (e.key === 'Escape') {
    if (!byId('search').hidden) toggleFind(false)
    else if (strip) toggleStrip(false)
    else port?.postMessage('escape')
  } else if (
    !e.ctrlKey &&
    !e.metaKey &&
    !e.shiftKey &&
    !e.altKey &&
    tabs.hidden &&
    e.target.tagName !== 'INPUT' &&
    getSelection().isCollapsed
  ) {
    if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
      e.preventDefault()
      const direction = e.key === 'ArrowLeft' ? -1 : 1
      if (hostSteps) port.postMessage(direction)
      else reader.go(current + direction)
    }
  }
}
