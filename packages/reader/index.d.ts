export interface ReaderHandle {
  destroy(): void;
}

export interface ReaderOptions {
  /** Called only after the reader explicitly requests a development preview. */
  loadWorkspace?: () => Promise<unknown>;
}

/** Validates a protocol 1 response before displaying its contents. */
export function mount(root: HTMLElement, payload: unknown, options?: ReaderOptions): ReaderHandle;
