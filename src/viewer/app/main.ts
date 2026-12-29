import { clearPassword, requestPassword } from './password.js'
import {
  openDocument,
  PasswordError,
  type OfficeDocument,
  type OpenOptions,
  type Storyboard,
} from '../../index.js'
import type { Command, HandOff, Notice } from '../protocol.js'
import type { Theme, ViewerFile } from '../types.js'
import { pageReader } from '../pages/reader.js'
import { thumbnails } from '../pages/thumbnails.js'
import { sheetReader } from '../sheets/grid.js'
import { bindControls } from './controls.js'
import { button, element } from './dom.js'
import { setLanguage, t } from './labels.js'
import type { PageDocument, Reader } from './reader.js'
import type { Preset } from './zoom.js'
import { bindSearch } from './search.js'
import { bindFileDrop, bindFilePicker } from './files.js'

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
let story: Storyboard | undefined
let messageTimer: number | undefined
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
  clearTimeout(messageTimer)
  const message = element('message')
  message.hidden = !text
  message.textContent = text
  message.classList.toggle('error', error)
}
function notify() {
  if (!doc) return
  const state = { kind: doc.kind, index: current, count, scale }
  post({ type: 'change', state: story ? { ...state, frame: story.frames[current] } : state })
}
function position(index: number, ratio: number, preset?: Preset) {
  const changed = index !== current || ratio !== scale
  current = index
  scale = ratio
  strip?.select(index)
  controls.update(index, scale, preset)
  if (changed && reader) notify()
}
// A legacy pattern can fail only when its pixels are first decoded.
// Thumbnails, search and static build states share the same document.
function watchFills(view: PageDocument): PageDocument {
  const source = doc
  if (source?.kind !== 'ppt' || source.incompleteFills) return view
  return {
    ...view,
    async renderPage(...args) {
      const items = await view.renderPage(...args)
      if (source === doc && source.incompleteFills) element('fill-warning').hidden = false
      return items
    },
  }
}
function toggleStrip(enabled: boolean) {
  strip?.destroy()
  strip = undefined
  button('thumbnails').setAttribute('aria-expanded', String(enabled))
  sidebar.hidden = !enabled
  if (!enabled || !doc || 'sheets' in doc) return
  strip = thumbnails(watchFills(story ?? doc), sidebar, (i) => {
    reader?.go(i)
    if (matchMedia('(max-width: 760px)').matches) toggleStrip(false)
    stage.focus({ preventScroll: true })
  })
  strip.select(current)
}
function close() {
  ++request
  clearPassword()
  toggleStrip(false)
  search.hide()
  reader?.destroy()
  reader = undefined
  doc?.dispose?.()
  doc = story = undefined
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

function slideView(expand: boolean) {
  if (!doc || !('storyboard' in doc) || !reader || !!story === expand) return
  const slide = story?.frames[current].slideIndex ?? current
  const next = expand ? doc.storyboard() : undefined
  if (expand && !next) {
    status(t('noSteps'))
    messageTimer = window.setTimeout(() => status(), 2400)
    return
  }
  const start = next ? next.frames.findIndex((frame) => frame.slideIndex === slide) : slide
  const zoom = reader.zoomSetting
  reader.destroy()
  reader = undefined
  story = next
  count = (story ?? doc).pageCount
  controls.reset(doc, story?.frames)
  const active = pageReader(watchFills(story ?? doc), stage, position, start, zoom)
  reader = active
  if (strip) toggleStrip(true)
  search.refresh()
  notify()
  active.ready?.catch(() => {
    if (reader === active) status(t('failed'), true)
  })
}

async function readFile({ data }: ViewerFile, options: OpenOptions | undefined, id: number) {
  let password = options?.password
  let prompted = false
  for (;;) {
    if (!prompted) status(t('loading'))
    try {
      return await openDocument(data, { ...options, password })
    } catch (error) {
      if (id !== request) return
      if (
        !(error instanceof PasswordError) ||
        (error.code !== 'PASSWORD_REQUIRED' && error.code !== 'PASSWORD_INCORRECT')
      )
        throw error
      status()
      element('welcome').hidden = true
      prompted = true
      post({ type: 'prompt', waiting: true })
      password = await requestPassword(error.code === 'PASSWORD_INCORRECT', () =>
        embedded ? post({ type: 'escape' }) : close(),
      )
      if (id !== request || password === undefined) return
      post({ type: 'prompt', waiting: false })
    }
  }
}

async function open(file: ViewerFile, options?: OpenOptions) {
  close()
  const id = request
  const { filename } = file
  try {
    const next = await readFile(file, options, id)
    if (!next) return
    if (id !== request) return next.dispose?.()
    clearPassword()
    doc = next
    const book = 'sheets' in next
    count = book ? next.sheets.length : next.pageCount
    if (!count) throw Error('No pages')
    document.title = filename + ' · Folio'
    element('filename').textContent = element('filename').title = filename
    element('kind').textContent = next.kind.toUpperCase()
    element('welcome').hidden = true
    element('actions').hidden = element('reader').hidden = element('file').hidden = false
    element('fill-warning').hidden = next.kind !== 'ppt' || !next.incompleteFills
    controls.reset(next)
    position(0, 1)
    mode(true)
    stage.scrollTo(0, 0)
    reader = book
      ? sheetReader(next, stage, element('tabs'), position)
      : pageReader(watchFills(next), stage, position)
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
        : e instanceof PasswordError && e.code === 'INTEGRITY_FAILED'
          ? 'integrity'
          : e instanceof PasswordError || /encrypted/i.test(message)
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
    case 'slides':
      slideView(data.mode === 'storyboard')
      break
    case 'find':
      if (reader) search.show(data.query)
  }
}

if (embedded) {
  // The host owns the file name and file actions. Keep a single reading toolbar.
  element('toolbar').prepend(element('actions'))
  window.onmessage = (event: MessageEvent<HandOff>) => {
    if (event.source !== parent || event.ports.length !== 1) return
    window.onmessage = null
    port = event.ports[0]
    hostSteps = event.data.hostSteps
    if (event.data.hostDrops) {
      // Finish the native drop before the host can replace its target frame.
      bindFileDrop((file) => requestAnimationFrame(() => post({ type: 'drop', file })))
    }
    if (event.data.closeable) document.body.classList.add('closeable')
    setLanguage(event.data.language)
    setTheme(event.data.theme)
    port.onmessage = receive
    const options: OpenOptions = { ...event.data.options }
    if (event.data.warnings) options.onWarning = (warning) => post({ type: 'warning', warning })
    open(event.data, options)
  }
} else {
  setLanguage(new URLSearchParams(location.search).get('lang') ?? navigator.language)
  bindFilePicker((file) => open({ data: file, filename: file.name }))
}

button('original').onclick = () => slideView(false)
button('storyboard').onclick = () => slideView(true)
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
