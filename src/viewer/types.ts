import type { OfficeDocument, OpenOptions } from '../api.js'

export type Theme = 'light' | 'dark' | 'system'
export type WordView = 'paper' | 'continuous'

export interface ViewerState {
  kind: OfficeDocument['kind']
  /** Zero-based page, slide or sheet. */
  index: number
  count: number
  scale: number
}

export interface ViewerOptions {
  theme?: Theme
  language?: 'zh' | 'en' | 'ja'
  tabIndex?: number
  onEscape?: () => void
  onClose?: () => void
  onStep?: (offset: -1 | 1) => void
  onChange?: (state: ViewerState) => void
}

export interface ViewerFile {
  data: Blob | ArrayBuffer | Uint8Array
  filename: string
}

export interface Viewer {
  open(file: ViewerFile, options?: OpenOptions): Promise<void>
  setTheme(theme: Theme): void
  goTo(index: number): void
  zoom(scale?: number): void
  setWordView(mode: WordView): void
  find(query?: string): void
  destroy(): void
}
