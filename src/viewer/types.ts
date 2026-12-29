import type { OfficeDocument, OpenOptions, SlideFrame } from '../api.js'

export type Theme = 'light' | 'dark' | 'system'
export type WordView = 'paper' | 'continuous'

export type SlideView = 'original' | 'storyboard'

export interface ViewerState {
  kind: OfficeDocument['kind']
  /** Zero-based position in the active reading view. */
  index: number
  count: number
  /** Source slide and optional build step in storyboard view. */
  frame?: SlideFrame
  scale: number
}

export interface ViewerOptions {
  theme?: Theme
  language?: 'zh' | 'en' | 'ja'
  tabIndex?: number
  onEscape?: () => void
  onClose?: () => void
  /** Opt in to receiving a dropped file. The host decides whether to open it. */
  onDrop?: (file: File) => void
  onStep?: (offset: -1 | 1) => void
  onChange?: (state: ViewerState) => void
  /** Called when the in-frame password prompt opens or closes. */
  onPrompt?: (waiting: boolean) => void
}

export interface ViewerFile {
  data: Blob | ArrayBuffer | Uint8Array
  filename: string
}

export interface Viewer {
  open(file: ViewerFile, options?: OpenOptions): Promise<void>
  setTheme(theme: Theme): void
  /** Navigate by zero-based reading position, including storyboard steps. */
  goTo(index: number): void
  zoom(scale?: number): void
  setWordView(mode: WordView): void
  setSlideView(mode: SlideView): void
  find(query?: string): void
  destroy(): void
}
