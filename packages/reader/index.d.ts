export interface ReaderHandle {
  destroy(): void;
}

export interface ReaderOptions {
  /** Use top navigation when embedding inside an application layout. Defaults to sidebar navigation. */
  navigation?: "sidebar" | "top";
  /** Called only after the reader explicitly requests a development preview. */
  loadWorkspace?: () => Promise<unknown>;
}

/** Validates a protocol 1 response before displaying its contents. */
export function mount(root: HTMLElement, payload: unknown, options?: ReaderOptions): ReaderHandle;
