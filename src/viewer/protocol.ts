import type { FontMetricWarning, OpenOptions } from '../api.js'
import type { SlideView, Theme, ViewerFile, ViewerState, WordView } from './types.js'

// Only the initial hand-off uses Window.postMessage. All further messages use
// the capability transferred to the single, freshly created sandbox.
export interface HandOff extends ViewerFile {
  options?: Omit<OpenOptions, 'onWarning'>
  warnings: boolean
  theme: Theme
  language: string
  hostSteps: boolean
  hostDrops: boolean
  closeable: boolean
}

export type Command =
  | { type: 'theme'; theme: Theme }
  | { type: 'go'; index: number }
  | { type: 'zoom'; scale?: number }
  | { type: 'mode'; mode: WordView }
  | { type: 'slides'; mode: SlideView }
  | { type: 'find'; query: string }

export type Notice =
  | { type: 'ready' | 'escape' | 'close' | 'cancel' }
  | { type: 'prompt'; waiting: boolean }
  | { type: 'step'; offset: -1 | 1 }
  | { type: 'drop'; file: File }
  | { type: 'change'; state: ViewerState }
  | { type: 'warning'; warning: FontMetricWarning }
  | { type: 'error'; reason: string }

export const minZoom = 0.15
export const maxZoom = 4
export const maxQuery = 1024
