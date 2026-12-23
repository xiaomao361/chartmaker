/** Schema 1 values. Numeric values are safe integers in their stored units. */
export type Value = number | string | boolean | null;
export type Values = Record<string, Value>;
export type DurationUnit = "day" | "hour" | "minute" | "second";

interface FieldBase {
  label: string;
  nullable?: boolean;
  null_label?: string;
}

export interface IntegerField extends FieldBase {
  type: "integer";
  min?: number;
  max?: number;
}

export interface DecimalInputField extends IntegerField {
  decimal_places?: number;
}

export interface DurationField extends FieldBase {
  type: "duration";
  unit: DurationUnit;
  min?: number;
  max?: number;
}

export interface EnumField extends FieldBase {
  type: "enum";
  values: Record<string, string>;
}

export interface BooleanField extends FieldBase {
  type: "boolean";
  labels?: { true: string; false: string };
}

export type Field = IntegerField | DurationField | EnumField | BooleanField;
export type NumericInputField = DecimalInputField | DurationField;
export type InputField = NumericInputField | EnumField | BooleanField;
export type NumberSpec = (Omit<DecimalInputField, "label"> | Omit<DurationField, "label">) & { label?: string };
export type Parameter = { source: string } & (
  | (IntegerField & { value: number | null })
  | (DurationField & { value: number | null })
  | (EnumField & { value: string | null })
  | (BooleanField & { value: boolean | null })
);

export interface ParameterReference {
  param: string;
}

export type Operand = Value | ParameterReference;
export type ComparisonOperator = "eq" | "ne" | "lt" | "lte" | "gt" | "gte";

export type Condition =
  | ({ input: string; all?: never; any?: never; not?: never } & (
    | { op: "eq" | "ne"; value: Operand }
    | { op: "lt" | "lte" | "gt" | "gte"; value: number | ParameterReference }
  ))
  | { all: Condition[]; any?: never; not?: never; input?: never; op?: never; value?: never }
  | { any: Condition[]; all?: never; not?: never; input?: never; op?: never; value?: never }
  | { not: Condition; all?: never; any?: never; input?: never; op?: never; value?: never };

export interface RuleNotes {
  description: string;
  exceptions: string[];
  sources: string[];
  references: string[];
}

interface BranchBase {
  id: string;
  label: string;
  result: Record<string, Operand>;
}

export interface RuleBranch extends BranchBase {
  when: Condition;
}

export interface DefaultBranch extends BranchBase {
  when?: never;
}

export interface Rule {
  schema: 1;
  id: string;
  version: string;
  name: string;
  notes: RuleNotes;
  inputs: Record<string, InputField>;
  parameters: Record<string, Parameter>;
  outputs: Record<string, Field>;
  branches: RuleBranch[];
  default: DefaultBranch;
}

export interface Question {
  id: string;
  question: string;
  rule?: string;
}

export interface ProjectModule {
  id: string;
  name: string;
  summary: string;
  questions: Question[];
}

export interface WorkflowNode {
  id: string;
  label: string;
  kind: "start" | "step" | "decision" | "end";
  detail?: string;
  rules?: string[];
  workflow?: string;
  tone?: "info" | "success" | "warning" | "danger" | "neutral";
}

export type WorkflowEdge = { from: string; to: string } & (
  | { back?: never; label?: string }
  | { back: true; label: string }
);

export interface Workflow {
  id: string;
  title: string;
  module: string;
  start: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
}

export interface Project {
  name: string;
  overview: string;
  flow: string[];
  concepts: string[];
  structure: string[];
  relationships: string[];
  modules: ProjectModule[];
  workflows?: Workflow[];
}

export interface RuleState {
  technical: "needs_review" | "reviewed";
  business: "pending" | "confirmed" | "reconfirmation_required" | "unknown";
  backfill: boolean;
}

export interface Snapshot {
  id: string;
  project: Project;
  rules: Record<string, Rule>;
  states: Record<string, RuleState>;
}

export interface Bundle {
  schema: 1;
  versions: Snapshot[];
  working: Snapshot | null;
}

export interface PathEntry {
  id: string;
  matched: boolean;
}

export type InputIssue = "invalid_inputs" | `missing:${string}` | `invalid:${string}` | `unexpected:${string}`;

export type Evaluation =
  | { status: "known"; result: Values; branch: string; path: PathEntry[]; issues: [] }
  | { status: "unknown"; result: null; branch: null; path: []; issues: InputIssue[] };

export interface ConditionTrace {
  /** Null indicates the condition was not evaluated. */
  matched: boolean | null;
  children: ConditionTrace[];
}

export interface IntervalSegment {
  lo: number;
  hi: number;
  branch: string | null;
}

export interface IntervalAxis {
  key: string;
  thresholds: number[];
  contextual: boolean;
  segments: IntervalSegment[];
  nullBranch: string | null;
}

export type ComparisonKind = "changed" | "unchanged" | "added" | "removed" | "unknown";
export type ComparisonCoverage = "complete" | "partial" | "display_only";

export interface RuleIdentity {
  id: string;
  version: string;
}

export interface ComparisonRow {
  inputs: Values;
  before: Evaluation;
  after: Evaluation;
  kind: ComparisonKind;
}

export interface ComparisonReport {
  before: RuleIdentity;
  after: RuleIdentity;
  coverage: ComparisonCoverage;
  reasons: string[];
  counts: Record<ComparisonKind, number>;
  rows: ComparisonRow[];
}

export type VersionComparisonRule =
  | { rule: string; kind: "added" | "removed" | "backfill"; report: null }
  | { rule: string; kind: "changed" | "unchanged" | "unknown"; report: ComparisonReport };

export interface VersionComparisonReport {
  before: string;
  after: string;
  rules: VersionComparisonRule[];
}

/** Decode strict JSON before schema-specific validation. */
export function parseDocument(text: string): unknown;
export function validateProject(project: unknown, catalog: Record<string, unknown>): Project;
/** Validate decoded data, including its references, or throw. */
export function validateRule(rule: unknown, catalog?: Record<string, unknown>): Rule;
export function validateBundle(bundle: unknown): Bundle;
export function validateSnapshot(snapshot: unknown, working?: boolean): Snapshot;
export function parseBundle(json: string): Bundle;
export function stringifyBundle(bundle: Bundle): string;
export function parseRule(json: string, catalog?: Record<string, unknown>): Rule;

/** Invalid or missing inputs yield an evaluation with status "unknown". */
export function evaluateJson(rule: Rule, json: string): Evaluation;
export function evaluate(rule: Rule, values: unknown): Evaluation;
export function compare(before: Rule, after: Rule, limit?: number): ComparisonReport;
export function compareVersions(before: Snapshot, after: Snapshot): VersionComparisonReport;
export function sameBehavior(before: Rule, after: Rule): boolean;
/** Return a simulated copy; output values must obey the corresponding field definition. */
export function simulate(rule: Rule, branchId: string, outputId: string, rawValue: Value): Rule;
export function intervals(rule: Rule, values?: unknown): IntervalAxis[];
export function traceCondition(rule: Rule, expr: Condition, values: unknown): ConditionTrace;
export function parseNumber(spec: NumberSpec, text: string): number | null;
export function decisionTable(rule: Rule): string;
export function mermaid(rule: Rule): string;
