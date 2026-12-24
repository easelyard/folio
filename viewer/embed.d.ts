import type { OfficeDocument, OpenOptions } from './index.js'
export { supports } from './support.js'

export interface ViewerState {
  kind: OfficeDocument['kind']
  /** Zero-based page, slide or sheet. */
  index: number
  count: number
  scale: number
}
export interface ViewerOptions {
  theme?: 'light' | 'dark' | 'system'
  language?: 'zh' | 'en' | 'ja'
  tabIndex?: number
  onEscape?: () => void
  onClose?: () => void
  onStep?: (offset: -1 | 1) => void
  onChange?: (state: ViewerState) => void
}
export declare function createViewer(
  container: HTMLElement,
  options?: ViewerOptions,
): {
  open(
    file: { data: Blob | ArrayBuffer | Uint8Array; filename: string },
    options?: OpenOptions,
  ): Promise<void>
  setTheme(theme: 'light' | 'dark' | 'system'): void
  goTo(index: number): void
  zoom(scale?: number): void
  setWordView(mode: 'paper' | 'continuous'): void
  find(query?: string): void
  destroy(): void
}
