// The static template is bundled with the app. Fail early on a stale binding.
export function element(id: string): HTMLElement {
  const node = document.getElementById(id)
  if (!node) throw new Error('Missing reader element ' + id)
  return node
}

export function input(id: string) {
  const node = element(id)
  if (!(node instanceof HTMLInputElement)) throw new Error('Expected input ' + id)
  return node
}

export function button(id: string) {
  const node = element(id)
  if (!(node instanceof HTMLButtonElement)) throw new Error('Expected button ' + id)
  return node
}

// Constrain navigation scrolling to the strip, never the embedding page.
export function reveal(parent: HTMLElement, item: Element) {
  const viewport = parent.getBoundingClientRect()
  const box = item.getBoundingClientRect()
  if (box.left < viewport.left) parent.scrollLeft -= viewport.left - box.left
  else if (box.right > viewport.right) parent.scrollLeft += box.right - viewport.right
  if (box.top < viewport.top) parent.scrollTop -= viewport.top - box.top
  else if (box.bottom > viewport.bottom) parent.scrollTop += box.bottom - viewport.bottom
}
