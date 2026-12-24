export { supports } from './formats.js'

/** One opaque origin per document. A new open replaces the previous frame. */
export function createViewer(container, options = {}) {
  let close,
    channel,
    theme = options.theme ?? 'system'
  function destroy() {
    close?.()
    channel = close = undefined
  }
  return {
    destroy,
    setTheme(value) {
      if (!['dark', 'light', 'system'].includes(value)) throw Error('Invalid theme')
      theme = value
      channel?.postMessage({ theme })
    },
    goTo(index) {
      if (!Number.isInteger(index) || index < 0) throw RangeError('Invalid page index')
      channel?.postMessage({ index })
    },
    zoom(scale) {
      if (scale !== undefined && (!Number.isFinite(scale) || scale < 0.15 || scale > 4))
        throw RangeError('Zoom must be between 0.15 and 4')
      channel?.postMessage({ scale })
    },
    setWordView(mode) {
      if (mode !== 'continuous' && mode !== 'paper') throw Error('Invalid Word view')
      channel?.postMessage({ compact: mode === 'continuous' })
    },
    find(query = '') {
      channel?.postMessage({ query: String(query).slice(0, 1024) })
    },
    open({ data, filename }, documentOptions) {
      destroy()
      return new Promise((resolve, reject) => {
        const frame = document.createElement('iframe')
        frame.title = filename
        if (options.tabIndex != null) frame.tabIndex = options.tabIndex
        frame.sandbox = 'allow-scripts'
        frame.referrerPolicy = 'no-referrer'
        frame.style.cssText = 'display:block;border:0;width:100%;height:100%'
        const { port1, port2 } = new MessageChannel()
        const timeout = setTimeout(() => fail('Preview timed out'), 30000)
        function fail(message) {
          reject(new Error(message))
          destroy()
        }
        close = () => {
          clearTimeout(timeout)
          frame.onload = port1.onmessage = null
          port1.close()
          port2.close()
          frame.remove()
          reject(new DOMException('Viewer closed', 'AbortError'))
        }
        port1.onmessage = ({ data }) => {
          if (data === 'escape') options.onEscape?.()
          else if (data === 'close') options.onClose?.()
          else if (data?.state) options.onChange?.(data.state)
          else if (data === 1 || data === -1) options.onStep?.(data)
          else if (data === 'ready') {
            clearTimeout(timeout)
            channel = port1
            channel.postMessage({ theme })
            resolve()
          } else if (data?.error) fail(data.error)
        }
        frame.onload = () => {
          frame.onload = null
          try {
            frame.contentWindow.postMessage(
              {
                data,
                filename,
                theme,
                options: documentOptions,
                language: options.language ?? navigator.language,
                hostSteps: Boolean(options.onStep),
                closeable: Boolean(options.onClose),
              },
              '*',
              [port2],
            )
          } catch {
            fail('Could not pass the document to the viewer')
          }
        }
        frame.srcdoc = VIEWER_HTML.replace('<body>', '<body class="embedded">')
        container.append(frame)
      })
    },
  }
}
