import type {Snapshot} from "@xiaomao361/chartmaker-core";

export interface WorkspacePayload {
  snapshot: Snapshot;
  review: {
    status: "passed" | "needs_review";
    pending: {rule: string; changes: number}[];
    gaps: number;
  };
}

export function loadWorkspace(root: string): Promise<WorkspacePayload>;
