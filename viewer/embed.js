const extensions = ['docx', 'xlsx', 'pptx']
export function supports(filename) {
  return extensions.includes(filename.split('.').pop().toLowerCase()) && filename.includes('.')
}

/** One opaque origin per document. A new open replaces the previous frame. */
export function createViewer(container, options = {}) {
  let close
  function destroy() {
    close?.()
    close = undefined
  }
  return {
    destroy,
    open({ data, filename }) {
      destroy()
      return new Promise((resolve, reject) => {
        const frame = document.createElement('iframe')
        frame.title = filename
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
          port1.close()
          port2.close()
          frame.remove()
          reject(new DOMException('Viewer closed', 'AbortError'))
        }
        port1.onmessage = ({ data }) => {
          if (data === 'escape') options.onEscape?.()
          else if (data === 1 || data === -1) options.onStep?.(data)
          else if (data === 'ready') {
            clearTimeout(timeout)
            resolve()
          } else if (data?.error) fail(data.error)
        }
        frame.onload = () => {
          frame.onload = null
          try {
            frame.contentWindow.postMessage({ data, filename }, '*', [port2])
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
