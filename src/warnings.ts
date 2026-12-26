import type { FontMetricWarning, OpenOptions } from './api.js'

/** @internal Diagnostics must not interrupt layout or leave a rejected listener promise. */
export function invokeWarning(listener: OpenOptions['onWarning'], warning: FontMetricWarning) {
  if (!listener) return
  try {
    Promise.resolve(listener(warning)).catch(() => {})
  } catch {
    // The listener belongs to the caller.
  }
}
