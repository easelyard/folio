import { button, element, input } from './dom.js'
import { t } from './labels.js'

const locked = element('locked')
const field = input('password')
const confirm = button('unlock')
const issue = element('password-error')

let abort: (() => void) | undefined

export function clearPassword() {
  abort?.()
  abort = undefined
  locked.onkeydown = confirm.onclick = null
  field.value = ''
  field.disabled = confirm.disabled = false
  field.setAttribute('aria-invalid', 'false')
  issue.textContent = ''
  locked.hidden = true
}

// The prompt lives entirely inside the reader. Its value never enters viewer events.
export function requestPassword(retry: boolean, onEscape: () => void) {
  abort?.()
  return new Promise<string | undefined>((resolve) => {
    let settled = false
    function settle(value?: string) {
      if (settled) return
      settled = true
      abort = undefined
      locked.onkeydown = confirm.onclick = null
      field.value = ''
      if (value !== undefined) field.disabled = confirm.disabled = true
      resolve(value)
    }
    abort = () => settle()
    field.value = ''
    field.disabled = confirm.disabled = false
    field.setAttribute('aria-invalid', String(retry))
    issue.textContent = retry ? t('incorrect') : ''
    locked.hidden = false
    confirm.onclick = () => settle(field.value)
    locked.onkeydown = (event) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return
      if (event.key === 'Escape') {
        event.preventDefault()
        onEscape()
      } else if (event.key === 'Enter' && event.target === field) {
        event.preventDefault()
        settle(field.value)
      }
    }
    if (document.hasFocus()) field.focus({ preventScroll: true })
  })
}
