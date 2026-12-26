import { button, element, input } from './dom.js'
import { t } from './labels.js'

const dialog = element('locked') as HTMLDialogElement
const field = input('password')
const confirm = button('unlock')
const cancel = button('cancel-open')
const issue = element('password-error')

export function cancelPassword() {
  if (dialog.open) cancel.click()
}

// The prompt lives entirely inside the reader. Its value never enters viewer events.
export function requestPassword(filename: string, retry: boolean) {
  return new Promise<string | undefined>((resolve) => {
    function focus() {
      if (!dialog.contains(document.activeElement)) field.focus({ preventScroll: true })
    }
    function finish(value?: string) {
      window.removeEventListener('focus', focus)
      field.value = ''
      dialog.onkeydown = confirm.onclick = cancel.onclick = dialog.oncancel = null
      element('locked-file').textContent = ''
      dialog.close()
      resolve(value)
    }
    element('locked-file').textContent = filename
    field.value = ''
    field.setAttribute('aria-invalid', String(retry))
    issue.textContent = retry ? t('incorrect') : ''
    confirm.onclick = () => finish(field.value)
    cancel.onclick = () => finish()
    dialog.onkeydown = (event) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return
      if (event.key === 'Escape') {
        event.preventDefault()
        finish()
      } else if (event.key === 'Enter' && event.target === field) {
        event.preventDefault()
        finish(field.value)
      } else if (event.key === 'Tab' && !event.altKey && !event.ctrlKey && !event.metaKey) {
        // Native modal tab order can continue outside the iframe at either end.
        if (event.target !== dialog && event.target !== (event.shiftKey ? field : confirm)) return
        event.preventDefault()
        const next = event.shiftKey ? confirm : field
        next.focus()
      }
    }
    dialog.oncancel = (event) => {
      event.preventDefault()
      finish()
    }
    // Defer showModal's autofocus until the host grants focus to the sandbox.
    dialog.hidden = !document.hasFocus()
    dialog.showModal()
    dialog.hidden = false
    if (document.hasFocus()) focus()
    else window.addEventListener('focus', focus, { once: true })
  })
}
