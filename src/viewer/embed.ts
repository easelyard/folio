import type { Command, HandOff, Notice } from './protocol.js'
import { maxQuery, minZoom, maxZoom } from './protocol.js'
import type { OpenOptions } from '../api.js'
import { invokeWarning } from '../warnings.js'
import type { Viewer, ViewerOptions, ViewerFile } from './types.js'

export type {
  SlideView,
  Theme,
  Viewer,
  ViewerState,
  ViewerOptions,
  ViewerFile,
  WordView,
} from './types.js'
export { supports } from './formats.js'

declare const VIEWER_HTML: string

/** Opens a fresh, opaque-origin frame for each document. */
export function createViewer(container: HTMLElement, options: ViewerOptions = {}): Viewer {
  let active: { port: MessagePort; close(): void } | undefined
  let theme = options.theme ?? 'system'

  function destroy() {
    const current = active
    active = undefined
    current?.close()
  }
  function send(command: Command) {
    active?.port.postMessage(command)
  }

  function open(file: ViewerFile, settings?: OpenOptions) {
    destroy()
    // Functions cannot cross the frame boundary. Keep each listener with its port.
    const { onWarning, ...openOptions } = settings ?? {}
    const owner = container.ownerDocument
    const origin = owner.activeElement
    const frame = owner.createElement('iframe')
    frame.title = file.filename
    if (options.tabIndex != null) frame.tabIndex = options.tabIndex
    frame.sandbox.add('allow-scripts')
    frame.referrerPolicy = 'no-referrer'
    frame.style.cssText = 'display:block;border:0;width:100%;height:100%'
    const { port1, port2 } = new MessageChannel()

    return new Promise<void>((resolve, reject) => {
      const deadline = () => setTimeout(() => fail('Preview timed out'), 30000)
      let timer = deadline()
      let restore: HTMLElement | undefined
      function close() {
        clearTimeout(timer)
        frame.onload = port1.onmessage = null
        port1.close()
        port2.close()
        if (owner.activeElement === frame) {
          frame.blur()
          if (owner.hasFocus() && restore?.isConnected) restore.focus({ preventScroll: true })
        }
        frame.remove()
        reject(new DOMException('Viewer closed', 'AbortError'))
      }
      function fail(message: string) {
        if (active?.port !== port1) return
        reject(new Error(message))
        destroy()
      }
      active = { port: port1, close }
      port1.onmessage = ({ data }: MessageEvent<Notice>) => {
        if (active?.port !== port1) return
        switch (data.type) {
          case 'prompt':
            // Human input is outside the document loading timeout.
            clearTimeout(timer)
            if (!data.waiting) timer = deadline()
            // An opaque frame cannot focus itself. Respect edits and any focus change since open.
            else if (
              !restore &&
              owner.hasFocus() &&
              owner.activeElement === origin &&
              origin instanceof HTMLElement &&
              !origin.isContentEditable &&
              (origin === owner.body || origin === container || origin.matches('button, a[href]'))
            ) {
              restore = origin
              frame.focus({ preventScroll: true })
            }
            break
          case 'cancel':
            // Let Chromium finish dispatching the key or click before detaching its target.
            timer = setTimeout(() => {
              if (active?.port === port1) destroy()
            }, 50)
            break
          case 'ready':
            restore = undefined
            clearTimeout(timer)
            resolve()
            break
          case 'escape':
            options.onEscape?.()
            break
          case 'close':
            options.onClose?.()
            break
          case 'step':
            options.onStep?.(data.offset)
            break
          case 'drop':
            if (data.file instanceof File) options.onDrop?.(data.file)
            break
          case 'change':
            options.onChange?.(data.state)
            break
          case 'warning':
            invokeWarning(onWarning, data.warning)
            break
          case 'error':
            fail(data.reason)
        }
      }
      frame.onload = () => {
        frame.onload = null
        const payload: HandOff = {
          data: file.data,
          filename: file.filename,
          options: openOptions,
          warnings: Boolean(onWarning),
          theme,
          language: options.language ?? navigator.language,
          hostSteps: Boolean(options.onStep),
          hostDrops: Boolean(options.onDrop),
          closeable: Boolean(options.onClose),
        }
        try {
          if (!frame.contentWindow) return fail('Frame unavailable')
          frame.contentWindow.postMessage(payload, '*', [port2])
        } catch {
          fail('Could not pass the document to the viewer')
        }
      }
      frame.srcdoc = VIEWER_HTML.replace('<body>', '<body class="embedded">')
      container.append(frame)
    })
  }

  return {
    open,
    destroy,
    setTheme(value) {
      if (!['dark', 'light', 'system'].includes(value)) throw Error('Invalid theme')
      theme = value
      send({ type: 'theme', theme })
    },
    goTo(index) {
      if (!Number.isInteger(index) || index < 0) throw RangeError('Invalid page index')
      send({ type: 'go', index })
    },
    zoom(scale) {
      if (scale !== undefined && (!Number.isFinite(scale) || scale < minZoom || scale > maxZoom))
        throw RangeError('Zoom must be between 0.15 and 4')
      send({ type: 'zoom', scale })
    },
    setWordView(mode) {
      if (mode !== 'continuous' && mode !== 'paper') throw Error('Invalid Word view')
      send({ type: 'mode', mode })
    },
    setSlideView(mode) {
      if (mode !== 'original' && mode !== 'storyboard') throw Error('Invalid slide view')
      send({ type: 'slides', mode })
    },
    find(query = '') {
      send({ type: 'find', query: String(query).slice(0, maxQuery) })
    },
  }
}
