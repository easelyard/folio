export declare function supports(filename: string): boolean
export declare function createViewer(
  container: HTMLElement,
  options?: { onEscape?: () => void; onStep?: (offset: -1 | 1) => void },
): {
  open(file: { data: Blob | ArrayBuffer | Uint8Array; filename: string }): Promise<void>
  destroy(): void
}
