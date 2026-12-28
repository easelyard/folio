import { extensions } from '../formats.js'
import { input } from './dom.js'

export function bindFilePicker(open: (file: File) => void) {
  const picker = input('picker')
  picker.accept = extensions.map((ext) => '.' + ext).join(',')
  picker.onchange = () => {
    const file = picker.files?.item(0)
    picker.value = ''
    if (file) open(file)
  }
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-open]'))
    button.onclick = () => picker.click()
  bindFileDrop(open)
}

export function bindFileDrop(open: (file: File) => void) {
  document.ondragover = (e) => {
    if (!e.dataTransfer?.types.includes('Files')) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
    document.body.classList.add('drag')
  }
  document.ondragleave = (e) => {
    if (!e.relatedTarget) document.body.classList.remove('drag')
  }
  document.ondrop = (e) => {
    e.preventDefault()
    document.body.classList.remove('drag')
    const file = e.dataTransfer?.files.item(0)
    if (file) open(file)
  }
}
