import {
  compare, compareVersions, decisionTable, evaluate, intervals, mermaid,
  evaluateJson, parseDocument, validateProject, parseBundle, parseNumber, parseRule, sameBehavior, simulate, stringifyBundle,
  traceCondition, validateBundle, validateRule, validateSnapshot,
} from "@xiaomao361/chartmaker-core";
import type {
  Bundle, ComparisonKind, ComparisonReport, Condition, ConditionTrace,
  Evaluation, IntervalAxis, Parameter, Project, Rule, Snapshot, Value,
  VersionComparisonReport, WorkflowEdge,
} from "@xiaomao361/chartmaker-core";

const rule: Rule = {
  schema: 1,
  id: "example.duration",
  version: "A",
  name: "How long?",
  notes: { description: "Example", sources: ["Sample policy"], exceptions: [], references: [] },
  inputs: {
    score: { type: "integer", label: "Score", decimal_places: 2, nullable: true },
    member: { type: "enum", label: "Membership", values: { premium: "Premium" } },
  },
  parameters: { threshold: { type: "integer", label: "Threshold", value: 50, source: "Policy" } },
  outputs: { days: { type: "duration", unit: "day", label: "Days" } },
  branches: [{
    id: "premium", label: "Premium", when: { all: [
      { input: "score", op: "gte", value: { param: "threshold" } },
      { not: { input: "score", op: "eq", value: null } },
      { input: "member", op: "eq", value: "premium" },
    ] }, result: { days: 30 },
  }],
  default: { id: "standard", label: "Standard", result: { days: 14 } },
};
const project: Project = {
  name: "Example", overview: "Example overview", flow: ["Lend books"],
  concepts: [], structure: [], relationships: [],
  modules: [{ id: "loan", name: "Loan", summary: "Loan policy", questions: [
    { id: "duration", question: "How long?", rule: rule.id },
  ] }],
  workflows: [{ id: "flow", title: "Lending", module: "loan", start: "start",
    nodes: [
      { id: "start", label: "Start", kind: "start" },
      { id: "finish", label: "Finish", kind: "end", rules: [rule.id], tone: "success" },
    ], edges: [{ from: "start", to: "finish" }],
  }],
};
validateProject(parseDocument(JSON.stringify(project)), {[rule.id]: rule});
const snapshot: Snapshot = {
  id: "A", project, rules: { [rule.id]: rule },
  states: { [rule.id]: { technical: "reviewed", business: "confirmed", backfill: false } },
};
const bundle: Bundle = { schema: 1, versions: [snapshot], working: null };
const untrusted: unknown = JSON.parse(stringifyBundle(bundle));
const checkedBundle: Bundle = validateBundle(untrusted);
const roundTrip: Bundle = parseBundle(stringifyBundle(checkedBundle));
const checkedSnapshot: Snapshot = validateSnapshot(roundTrip.versions[0]);
const checkedRule: Rule = validateRule(checkedSnapshot.rules[rule.id]);
const restoredRule: Rule = parseRule(JSON.stringify(checkedRule), { [rule.id]: checkedRule });
const inputs = { score: 80, member: "premium" };
evaluateJson(restoredRule, JSON.stringify(inputs));
const evaluation: Evaluation = evaluate(restoredRule, inputs);
if (evaluation.status === "known") {
  const branch: string = evaluation.branch;
  const days: Value = evaluation.result.days;
  const matched: boolean = evaluation.path[0].matched;
  void [branch, days, matched];
} else {
  const unknownResult: null = evaluation.result;
  const missing: string[] = evaluation.issues;
  void [unknownResult, missing];
  // @ts-expect-error An unknown evaluation has no result values.
  evaluation.result.days;
}
const simulated: Rule = simulate(checkedRule, "premium", "days", 45);
const report: ComparisonReport = compare(restoredRule, simulated, 100);
const kind: ComparisonKind = report.rows[0].kind;
const behavior: boolean = sameBehavior(checkedRule, simulated);
const versionReport: VersionComparisonReport = compareVersions(snapshot, checkedSnapshot);
for (const row of versionReport.rules) {
  if (row.kind === "backfill") {
    const unavailable: null = row.report;
    void unavailable;
  } else if (row.kind === "changed") {
    const impact: number = row.report.counts.changed;
    void impact;
  }
}
const axis: IntervalAxis[] = intervals(rule);
const contextual: IntervalAxis[] = intervals(rule, inputs);
const trace: ConditionTrace = traceCondition(rule, rule.branches[0].when, inputs);
const visited: boolean | null = trace.matched;
const score = rule.inputs.score;
if (score.type === "integer" || score.type === "duration") {
  const parsed: number | null = parseNumber(score, "0.80");
  void parsed;
}
const exact: number | null = parseNumber({ type: "integer", decimal_places: 15 }, "0.123456789012345");
const table: string = decisionTable(rule);
const diagram: string = mermaid(rule);
void [kind, behavior, axis, contextual, visited, exact, table, diagram];

// Never run the intentionally invalid calls in the compiled consumer.
function typeErrorsOnly() {
  // @ts-expect-error A rule's schema version is a literal.
  const invalidRule: Rule = { ...rule, schema: 2 };
  // @ts-expect-error Ordered comparisons require numeric operands or parameter references.
  const invalidCondition: Condition = { input: "score", op: "gte", value: "five" };
  // @ts-expect-error Boolean parameters require boolean or null values.
  const invalidParameter: Parameter = { type: "boolean", label: "Flag", source: "Policy", value: 1 };
  // @ts-expect-error Back edges require labels.
  const invalidEdge: WorkflowEdge = { from: "finish", to: "start", back: true };
  // @ts-expect-error Validation returns a bundle, not an arbitrary unchecked object.
  const invalidBundle: Bundle = untrusted;
  // @ts-expect-error Parse functions accept JSON text.
  parseBundle(bundle);
  // @ts-expect-error Evaluation expects a typed rule, with runtime validation available for unknown data.
  evaluate(untrusted, inputs);
  // @ts-expect-error Simulated output values cannot be parameter references.
  simulate(rule, "premium", "days", { param: "threshold" });
  // @ts-expect-error Enum fields are not numeric.
  parseNumber({ type: "enum", label: "Membership", values: { premium: "Premium" } }, "1");
  // @ts-expect-error A comparison limit is numeric.
  compare(rule, rule, "100");
  void [invalidRule, invalidCondition, invalidParameter, invalidEdge, invalidBundle];
}
