import { openPresentation } from '../src/index.ts'

const byId = (id) => document.getElementById(id)
const stage = byId('stage')
const picker = byId('picker')
const previous = byId('previous')
const next = byId('next')
const page = byId('page')
const message = byId('message')
let presentation
let current = 0
let request = 0

function status(text = '', error = false) {
  if (text) (document.fullscreenElement || document.body).append(message)
  message.textContent = text
  message.classList.toggle('error', error)
  message.hidden = !text
}

async function show(index) {
  if (!presentation || index < 0 || index >= presentation.slideCount) return
  const id = ++request
  const { width, height, slideCount } = presentation
  current = index
  page.value = index + 1
  page.max = slideCount
  byId('total').textContent = slideCount
  previous.disabled = index === 0
  next.disabled = index + 1 === slideCount
  const canvas = document.createElement('canvas')
  const scale = 2400 / Math.max(width, height)
  canvas.width = Math.max(1, Math.round(width * scale))
  canvas.height = Math.max(1, Math.round(height * scale))
  canvas.setAttribute('aria-label', '第 ' + (index + 1) + ' 页')
  stage.setAttribute('aria-busy', 'true')
  try {
    await presentation.renderSlide(index, canvas)
    if (id !== request) return
    stage.replaceChildren(canvas)
    status()
  } catch {
    if (id !== request) return
    stage.replaceChildren()
    status('本页无法显示，可以继续翻页。', true)
  } finally {
    if (id === request) stage.removeAttribute('aria-busy')
  }
}

async function open(file) {
  if (!file) return
  if (!/\.pptx$/i.test(file.name)) {
    status('请选择 .pptx 格式的演示文稿。', true)
    return
  }
  const id = ++request
  status('正在打开…')
  try {
    const deck = await openPresentation(file)
    if (id !== request) return
    if (!deck.slideCount) throw new Error('No slides')
    presentation = deck
    document.title = file.name + ' · Folio'
    byId('filename').textContent = file.name
    byId('filename').title = file.name
    byId('welcome').hidden = true
    byId('viewer').hidden = false
    byId('actions').hidden = false
    stage.replaceChildren()
    await show(0)
  } catch {
    if (id !== request) return
    stage.removeAttribute('aria-busy')
    status('无法打开文件。请选择未加密、内容完整的 PPTX 文件。', true)
  }
}

picker.onchange = () => {
  open(picker.files[0])
  picker.value = ''
}
for (const button of document.querySelectorAll('[data-open]')) {
  button.onclick = () => picker.click()
}
document.ondragover = (event) => {
  event.preventDefault()
  document.body.classList.add('drag')
}
document.ondragleave = (event) => {
  if (!event.relatedTarget) document.body.classList.remove('drag')
}
document.ondrop = (event) => {
  event.preventDefault()
  document.body.classList.remove('drag')
  open(event.dataTransfer.files[0])
}

previous.onclick = () => show(current - 1)
next.onclick = () => show(current + 1)
page.onfocus = () => page.select()
page.onchange = () => {
  if (page.value && page.validity.valid) show(page.valueAsNumber - 1)
  else page.value = current + 1
}
page.onkeydown = (event) => {
  if (event.key === 'Enter') page.blur()
}
document.onkeydown = (event) => {
  if (!presentation || event.target === page || event.altKey || event.metaKey || event.ctrlKey) return
  const keys = {
    ArrowLeft: current - 1,
    ArrowRight: current + 1,
    PageDown: current + 1,
    PageUp: current - 1,
    Home: 0,
    End: presentation.slideCount - 1,
  }
  if (Object.hasOwn(keys, event.key)) {
    event.preventDefault()
    show(keys[event.key])
  }
}
const fullscreen = byId('fullscreen')
fullscreen.hidden = !document.fullscreenEnabled
fullscreen.onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen()
    else await byId('viewer').requestFullscreen()
  } catch {
    status('当前浏览器无法使用全屏模式。', true)
  }
}
document.onfullscreenchange = () => {
  if (!message.hidden) (document.fullscreenElement || document.body).append(message)
  fullscreen.title = document.fullscreenElement ? '退出全屏' : '全屏'
  fullscreen.setAttribute('aria-label', fullscreen.title)
}
byId('close').onclick = () => {
  ++request
  presentation = undefined
  stage.replaceChildren()
  stage.removeAttribute('aria-busy')
  byId('actions').hidden = true
  byId('filename').textContent = byId('filename').title = ''
  byId('viewer').hidden = true
  byId('welcome').hidden = false
  document.title = 'Folio'
  status()
  byId('choose').focus()
}
