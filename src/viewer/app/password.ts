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
    function finish(value?: string) {
      field.value = ''
      field.onkeydown = confirm.onclick = cancel.onclick = dialog.oncancel = null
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
    field.onkeydown = (event) => {
      if (event.key === 'Enter' && !event.isComposing) {
        event.preventDefault()
        finish(field.value)
      }
    }
    dialog.oncancel = (event) => {
      event.preventDefault()
      finish()
    }
    dialog.showModal()
    field.focus()
  })
}
