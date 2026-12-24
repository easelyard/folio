import { openDocument } from '../src/index.ts'
import { pageReader } from './pages.js'
import { sheetReader } from './grid.js'

const byId = (id) => document.getElementById(id)
const stage = byId('stage'),
  picker = byId('picker'),
  page = byId('page'),
  query = byId('query')
const tabs = byId('tabs'),
  message = byId('message')
const embedded = document.body.classList.contains('embedded')
let reader,
  port,
  current = 0,
  count = 0,
  scale = 1,
  request = 0
let results = [],
  pointer = -1,
  search,
  debounce

function status(text = '', error = false) {
  message.hidden = !text
  message.textContent = text
  message.classList.toggle('error', error)
}
function position(index, ratio) {
  current = index
  scale = ratio
  if (document.activeElement !== page) page.value = index + 1
  byId('previous').disabled = index === 0
  byId('next').disabled = index + 1 >= count
  byId('fit').textContent = Math.round(scale * 100) + '%'
  byId('smaller').disabled = scale <= 0.15
  byId('larger').disabled = scale >= 4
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
  const text = query.value.trim().toLowerCase()
  if (!text || !reader) return
  search = new AbortController()
  const { signal } = search
  byId('matches').textContent = '查找中…'
  debounce = setTimeout(async () => {
    try {
      const hits = await reader.search(text, signal)
      if (signal.aborted) return
      results = hits
      if (hits.length) {
        byId('prior').disabled = byId('following').disabled = false
        step(1)
      } else byId('matches').textContent = '未找到'
    } catch {
      if (!signal.aborted) byId('matches').textContent = '查找失败'
    }
  }, 180)
}
function close() {
  ++request
  toggleFind(false)
  reader?.destroy()
  reader = null
  stage.replaceChildren()
  byId('file').hidden = byId('reader').hidden = byId('actions').hidden = true
  byId('welcome').hidden = embedded
  document.title = 'Folio'
  byId('filename').textContent = byId('filename').title = ''
  if (!embedded) byId('choose').focus()
  status()
}
function mode(compact) {
  byId('compact').setAttribute('aria-pressed', compact)
  byId('paper').setAttribute('aria-pressed', !compact)
  reader?.mode?.(compact)
  if (query.value) lookUp()
}
async function open(data, filename = data?.name) {
  if (!data) return
  close()
  const id = request
  status('正在打开…')
  try {
    const doc = await openDocument(data)
    if (id !== request) return
    const book = 'sheets' in doc
    count = book ? doc.sheets.length : doc.pageCount
    if (!count) throw Error('No pages')
    document.title = filename + ' · Folio'
    byId('filename').textContent = byId('filename').title = filename
    byId('kind').textContent = doc.kind.toUpperCase()
    byId('welcome').hidden = true
    byId('actions').hidden = byId('reader').hidden = byId('file').hidden = false
    byId('modes').hidden = !doc.kind.startsWith('doc')
    byId('pages').hidden = book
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
  } catch (e) {
    if (id !== request) return
    close()
    const reason = /too large|too many|oversized/i.test(e.message)
      ? '文件超出预览限制。'
      : '文件无法显示。请选择支持的、未加密的 Office 文件。'
    status(reason, true)
    port?.postMessage({ error: reason })
  }
}

if (embedded) {
  window.onmessage = (event) => {
    if (event.source !== parent || !event.ports.length) return
    window.onmessage = null
    port = event.ports[0]
    open(event.data.data, event.data.filename)
  }
} else {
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
  for (const sample of SAMPLES) {
    byId('examples').hidden = false
    const button = document.createElement('button')
    const icon = document.createElement('i'),
      label = document.createElement('b'),
      ext = document.createElement('small')
    const kind = sample.kind.slice(0, 3)
    icon.className = kind
    icon.textContent = { doc: 'W', xls: 'X', ppt: 'P' }[kind]
    label.textContent = { doc: '海湾潮位月报', xls: '潮位观测记录', ppt: '观测简报' }[kind]
    ext.textContent = sample.kind.toUpperCase()
    label.append(ext)
    button.append(icon, label)
    button.dataset.format = sample.kind
    button.onclick = () =>
      open(
        Uint8Array.from(atob(sample.data), (c) => c.charCodeAt(0)),
        sample.name,
      )
    byId('samples').append(button)
  }
}
byId('close').onclick = close
byId('find').onclick = () => toggleFind(byId('search').hidden)
byId('dismiss').onclick = () => toggleFind(false)
byId('following').onclick = () => step(1)
byId('prior').onclick = () => step(-1)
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
    else port?.postMessage('escape')
  } else if (
    !e.ctrlKey &&
    !e.metaKey &&
    !e.shiftKey &&
    !e.altKey &&
    reader.go &&
    e.target.tagName !== 'INPUT' &&
    getSelection().isCollapsed
  ) {
    if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
      e.preventDefault()
      const direction = e.key === 'ArrowLeft' ? -1 : 1
      if (port) port.postMessage(direction)
      else reader.go(current + direction)
    }
  }
}
