import type {IncomingMessage, ServerResponse} from "node:http";
import type {Snapshot} from "@xiaomao361/chartmaker-core";

export interface WorkspacePayload {
  snapshot: Snapshot;
  review: {
    status: "passed" | "needs_review";
    pending: {rule: string; changes: number}[];
    gaps: number;
  };
}

export type Authorize<R> = (request: R) => boolean | Promise<boolean>;

export interface ChartmakerOptions<R extends IncomingMessage = IncomingMessage> {
  /** Must be exactly true to enable the reader. */
  enabled?: boolean;
  /** Trusted host directory containing .chartmaker/history.json. */
  root: string;
  /** Fixed non-root prefix. Defaults to /rules. */
  path?: string;
  authorize: Authorize<R>;
  /** Preview needs both an independent permission check and a loader. */
  developer?: false | Authorize<R>;
  loadWorkspace?: (root: string) => WorkspacePayload | Promise<WorkspacePayload>;
}

export type ChartmakerMiddleware<R extends IncomingMessage = IncomingMessage> =
  (req: R, res: ServerResponse, next?: () => void) => Promise<boolean>;

type Options<R extends IncomingMessage> = ChartmakerOptions<R> | {enabled?: false};

export function createChartmaker<R extends IncomingMessage = IncomingMessage>(
  options?: Options<R>
): ChartmakerMiddleware<R>;

export function mountChartmaker<R extends IncomingMessage = IncomingMessage>(
  app: {use(handler: ChartmakerMiddleware<R>): unknown},
  options?: Options<R>
): boolean;
