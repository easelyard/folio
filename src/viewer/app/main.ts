import { openDocument, type OfficeDocument, type OpenOptions } from '../../index.js'
import type { Command, HandOff, Notice } from '../protocol.js'
import type { Theme, ViewerFile } from '../types.js'
import { pageReader } from '../pages/reader.js'
import { thumbnails } from '../pages/thumbnails.js'
import { sheetReader } from '../sheets/grid.js'
import { bindControls } from './controls.js'
import { button, element } from './dom.js'
import { setLanguage, t } from './labels.js'
import type { Reader } from './reader.js'
import { bindSearch } from './search.js'
import { bindFilePicker } from './standalone.js'

const stage = element('stage'),
  sidebar = element('sidebar')
const embedded = document.body.classList.contains('embedded')
const search = bindSearch(
  () => reader,
  () => {
    if (!embedded) stage.focus({ preventScroll: true })
  },
)
const controls = bindControls(() => reader, mode)
const preference = matchMedia('(prefers-color-scheme: dark)')

let reader: Reader | undefined
let doc: OfficeDocument | undefined
let strip: ReturnType<typeof thumbnails> | undefined
let port: MessagePort | undefined
let theme: Theme = 'system'
let hostSteps = false
let current = 0,
  count = 0,
  scale = 1,
  request = 0

function setTheme(value: Theme) {
  theme = value
  document.documentElement.classList.toggle(
    'dark',
    value === 'dark' || (value === 'system' && preference.matches),
  )
}
preference.onchange = () => setTheme(theme)
setTheme('system')

function post(message: Notice) {
  port?.postMessage(message)
}
function status(text = '', error = false) {
  const message = element('message')
  message.hidden = !text
  message.textContent = text
  message.classList.toggle('error', error)
}
function notify() {
  if (doc) post({ type: 'change', state: { kind: doc.kind, index: current, count, scale } })
}
function position(index: number, ratio: number) {
  const changed = index !== current || ratio !== scale
  current = index
  scale = ratio
  strip?.select(index)
  controls.update(index, scale)
  if (changed && reader) notify()
}
function toggleStrip(enabled: boolean) {
  strip?.destroy()
  strip = undefined
  button('thumbnails').setAttribute('aria-expanded', String(enabled))
  sidebar.hidden = !enabled
  if (!enabled || !doc || 'sheets' in doc) return
  strip = thumbnails(doc, sidebar, (i) => {
    reader?.go(i)
    if (matchMedia('(max-width: 760px)').matches) toggleStrip(false)
    stage.focus({ preventScroll: true })
  })
  strip.select(current)
}
function close() {
  ++request
  toggleStrip(false)
  search.hide()
  reader?.destroy()
  reader = undefined
  doc?.dispose?.()
  doc = undefined
  stage.replaceChildren()
  element('file').hidden = element('reader').hidden = element('actions').hidden = true
  element('welcome').hidden = embedded
  document.title = 'Folio'
  element('filename').textContent = element('filename').title = ''
  if (!embedded) button('choose').focus({ preventScroll: true })
  status()
}
function mode(compact: boolean) {
  button('compact').setAttribute('aria-pressed', String(compact))
  button('paper').setAttribute('aria-pressed', String(!compact))
  reader?.mode?.(compact)
  search.refresh()
}

async function open({ data, filename }: ViewerFile, options?: OpenOptions) {
  close()
  const id = request
  status(t('loading'))
  try {
    const next = await openDocument(data, options)
    if (id !== request) return next.dispose?.()
    doc = next
    const book = 'sheets' in next
    count = book ? next.sheets.length : next.pageCount
    if (!count) throw Error('No pages')
    document.title = filename + ' · Folio'
    element('filename').textContent = element('filename').title = filename
    element('kind').textContent = next.kind.toUpperCase()
    element('welcome').hidden = true
    element('actions').hidden = element('reader').hidden = element('file').hidden = false
    controls.reset(count, book, next.kind.startsWith('doc'))
    position(0, 1)
    mode(true)
    stage.scrollTo(0, 0)
    reader = book
      ? sheetReader(next, stage, element('tabs'), position)
      : pageReader(next, stage, position)
    await reader.ready
    if (id !== request) return
    status()
    if (!embedded) stage.focus({ preventScroll: true })
    post({ type: 'ready' })
    notify()
  } catch (e) {
    if (id !== request) return
    close()
    const message = e instanceof Error ? e.message : ''
    const reason = t(
      /too large|too many|oversized/i.test(message)
        ? 'limit'
        : /encrypted/i.test(message)
          ? 'encrypted'
          : 'failed',
    )
    status(reason, true)
    post({ type: 'error', reason })
  }
}

function receive({ data }: MessageEvent<Command>) {
  switch (data.type) {
    case 'theme':
      setTheme(data.theme)
      break
    case 'go':
      reader?.go(data.index)
      break
    case 'zoom':
      reader?.zoom(data.scale)
      break
    case 'mode':
      if (reader?.mode) mode(data.mode === 'continuous')
      break
    case 'find':
      if (reader) search.show(data.query)
  }
}

if (embedded) {
  window.onmessage = (event: MessageEvent<HandOff>) => {
    if (event.source !== parent || event.ports.length !== 1) return
    window.onmessage = null
    port = event.ports[0]
    hostSteps = event.data.hostSteps
    if (event.data.closeable) document.body.classList.add('closeable')
    setLanguage(event.data.language)
    setTheme(event.data.theme)
    port.onmessage = receive
    open(event.data, event.data.options)
  }
} else {
  setLanguage(new URLSearchParams(location.search).get('lang') ?? navigator.language)
  bindFilePicker((file) => open({ data: file, filename: file.name }))
}

button('close').onclick = () => (embedded ? post({ type: 'close' }) : close())
button('thumbnails').onclick = () => toggleStrip(Boolean(sidebar.hidden))
document.onkeydown = (e) => {
  if (!reader || e.defaultPrevented || e.isComposing) return
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
    e.preventDefault()
    search.show()
  } else if (e.key === 'Escape') {
    if (search.isOpen()) search.hide()
    else if (strip) toggleStrip(false)
    else post({ type: 'escape' })
  } else if (
    !e.ctrlKey &&
    !e.metaKey &&
    !e.shiftKey &&
    !e.altKey &&
    doc &&
    'pageCount' in doc &&
    !(e.target instanceof HTMLInputElement) &&
    getSelection()?.isCollapsed &&
    (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
  ) {
    e.preventDefault()
    const offset = e.key === 'ArrowLeft' ? -1 : 1
    if (hostSteps) post({ type: 'step', offset })
    else reader.go(current + offset)
  }
}
