import type {DefineComponent} from "vue";

export interface ChartmakerReaderProps {
  enabled?: boolean;
  /** Change on every session, tenant or permission change. Never sent to the server. */
  identityKey?: string | number;
  /** Same-origin absolute path. Defaults to /rules/. */
  endpoint?: string;
}

export const ChartmakerReader: DefineComponent<ChartmakerReaderProps>;
