// Chartmaker schema 1. Pure data transforms, shared by all browser hosts and Node.
(function (root) {
  "use strict";

  const MAX = Number.MAX_SAFE_INTEGER;
  const UNITS = { day: "天", hour: "小时", minute: "分钟", second: "秒" };
  const OPS = { eq: "等于", ne: "不等于", lt: "小于", lte: "不超过", gt: "大于", gte: "不少于" };
  const own = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
  const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
  const numeric = spec => spec.type === "integer" || spec.type === "duration";
  const lower = spec => spec.min ?? (spec.type === "duration" ? 0 : -MAX);
  const upper = spec => spec.max ?? MAX;
  const branches = rule => [...rule.branches, rule.default];
  const strip = str => str.replace(/^[\p{White_Space}\u001c-\u001f]+|[\p{White_Space}\u001c-\u001f]+$/gu, "");

  function check(ok, message) {
    if (!ok) throw new Error(message);
  }

  function accepts(spec, value, threshold = false) {
    if (value === null) return spec.nullable === true;
    if (spec.type === "boolean") return typeof value === "boolean";
    if (spec.type === "enum") return typeof value === "string" && own(spec.values, value);
    if (!numeric(spec) || !Number.isSafeInteger(value) || (spec.type === "duration" && value < 0)) return false;
    return threshold || (lower(spec) <= value && value <= upper(spec));
  }

  // Concatenate digits before conversion; never multiply a floating point fraction.
  function parseNumber(spec, text) {
    check(numeric(spec), "需要数值输入");
    check(typeof text === "string", "请输入数值文本");
    check(text.length <= 128 && Array.from(text).length <= 64, "数值输入过长");
    const token = strip(text);
    if (!token) {
      check(spec.nullable, "请填写必填数值");
      return null;
    }
    const match = /^([+-]?)([0-9]+)(?:\.([0-9]+))?$/.exec(token);
    check(match, "请输入普通十进制数值");
    const [, sign, whole, fraction = ""] = match;
    const places = spec.decimal_places || 0;
    check(fraction.length <= places, places ? `最多允许 ${places} 位小数` : "请输入整数");
    const value = Number(sign + whole + fraction.padEnd(places, "0"));
    check(accepts(spec, value), "数值超出有效范围");
    return value === 0 ? 0 : value;
  }

  function resolve(rule, operand) {
    if (!object(operand)) return operand;
    check(own(operand, "param") && own(rule.parameters, operand.param), "未定义参数");
    return rule.parameters[operand.param].value;
  }

  function leaves(expr, visit) {
    if (own(expr, "input")) visit(expr);
    else if (own(expr, "not")) leaves(expr.not, visit);
    else for (const child of expr.all || expr.any) leaves(child, visit);
  }

  function matches(rule, expr, values, trace) {
    let matched;
    if (expr.all || expr.any) {
      const visit = (child, i) => matches(rule, child, values, trace?.children[i]);
      matched = expr.all ? expr.all.every(visit) : expr.any.some(visit);
    } else if (expr.not) {
      matched = !matches(rule, expr.not, values, trace?.children[0]);
    } else {
      matched = matchLeaf(rule, expr, values);
    }
    if (trace) trace.matched = matched;
    return matched;
  }

  function matchLeaf(rule, expr, values) {
    const actual = values[expr.input];
    const target = resolve(rule, expr.value);
    if (expr.op === "eq") return actual === target;
    if (expr.op === "ne") return actual !== target;
    if (actual === null) return false;
    switch (expr.op) {
      case "lt": return actual < target;
      case "lte": return actual <= target;
      case "gt": return actual > target;
      case "gte": return actual >= target;
      default: throw new Error("不支持的运算");
    }
  }

  function outcomes(rule, branch) {
    return Object.fromEntries(Object.entries(branch.result).map(([key, raw]) => [key, resolve(rule, raw)]));
  }

  function inputIssues(rule, values) {
    const issues = [];
    if (!object(values)) issues.push("invalid_inputs");
    else {
      for (const [key, spec] of Object.entries(rule.inputs)) {
        if (!own(values, key)) issues.push("missing:" + key);
        else if (!accepts(spec, values[key])) issues.push("invalid:" + key);
      }
      for (const key of Object.keys(values)) if (!own(rule.inputs, key)) issues.push("unexpected:" + key);
    }
    return issues;
  }

  function firstMatch(rule, values, path) {
    for (const branch of branches(rule)) {
      const matched = !own(branch, "when") || matches(rule, branch.when, values);
      if (path) path.push({ id: branch.id, matched });
      if (matched) return branch;
    }
    throw new Error("缺少默认分支");
  }

  function evaluate(rule, values) {
    const issues = inputIssues(rule, values), path = [];
    if (issues.length) return { status: "unknown", result: null, branch: null, path, issues };
    const branch = firstMatch(rule, values, path);
    return { status: "known", result: outcomes(rule, branch), branch: branch.id, path, issues };
  }

  // Build the entire shape first. Only nodes visited by the normal short-circuit
  // evaluator receive a boolean, including the single child of a negation.
  function traceCondition(rule, expr, values) {
    function empty(node) {
      const children = node.not ? [node.not] : node.all || node.any || [];
      return { matched: null, children: children.map(empty) };
    }
    const trace = empty(expr);
    if (!inputIssues(rule, values).length) matches(rule, expr, values, trace);
    return trace;
  }

  // Each leaf is constant between its integer cuts. Evaluating the first
  // point of every span is exact even for nested conditions and shadowed rules.
  function intervals(rule, values) {
    const used = new Set(), axes = new Map();
    for (const branch of rule.branches) {
      leaves(branch.when, expr => {
        const key = expr.input, spec = rule.inputs[key];
        used.add(key);
        const t = resolve(rule, expr.value);
        if (!numeric(spec) || t === null) return;
        const min = lower(spec), max = upper(spec);
        if (!axes.has(key)) axes.set(key, { thresholds: new Set(), starts: new Set([min]) });
        const { thresholds, starts } = axes.get(key);
        thresholds.add(t);
        // Equality and inequality isolate t. Add only valid starts so neither
        // t + 1 nor the next segment's start - 1 can overflow a safe integer.
        if (t > min && t <= max && ["lt", "gte", "eq", "ne"].includes(expr.op)) starts.add(t);
        if (t >= min && t < max && ["lte", "gt", "eq", "ne"].includes(expr.op)) starts.add(t + 1);
      });
    }

    const result = [];
    const ordered = set => Array.from(set).sort((a, b) => a - b);
    for (const [key, spec] of Object.entries(rule.inputs)) {
      if (!axes.has(key)) continue;
      const axis = axes.get(key), starts = ordered(axis.starts), segments = [];
      const others = Array.from(used).filter(name => name !== key);
      const known = others.every(name => object(values) && own(values, name) && accepts(rule.inputs[name], values[name]));
      // Only the other participating inputs must be bound. The axis varies,
      // and fields absent from the conditions cannot select a branch.
      const fixed = known ? Object.fromEntries(others.map(name => [name, values[name]])) : null;
      function at(value) {
        if (!known) return null;
        fixed[key] = value;
        return firstMatch(rule, fixed).id;
      }
      for (const [i, lo] of starts.entries()) {
        const hi = i + 1 < starts.length ? starts[i + 1] - 1 : upper(spec);
        const branch = at(lo), previous = segments[segments.length - 1];
        if (known && previous?.branch === branch) previous.hi = hi;
        else segments.push({ lo, hi, branch });
      }
      result.push({ key, thresholds: ordered(axis.thresholds), contextual: others.length > 0,
        segments, nullBranch: spec.nullable ? at(null) : null });
    }
    return result;
  }

  function simulate(rule, branchId, outputId, rawValue) {
    check(typeof outputId === "string" && own(rule.outputs, outputId), "未定义输出");
    check(accepts(rule.outputs[outputId], rawValue), "模拟输出值无效");
    const copy = JSON.parse(JSON.stringify(rule));
    const target = branches(copy).find(branch => branch.id === branchId);
    check(target, "未定义分支");
    target.result[outputId] = rawValue;
    return copy;
  }

  // Canonical behavior, as in consent.behavior_digest. Labels and display
  // precision are metadata. Branch order matters, all/any child order does not.
  function behavior(rule) {
    function domains(fields) {
      return Object.keys(fields).sort().map(key => {
        const spec = fields[key];
        return [key, spec.type, spec.nullable || false, spec.unit,
          numeric(spec) ? [lower(spec), upper(spec)] : null,
          spec.type === "enum" ? Object.keys(spec.values).sort() : null];
      });
    }
    function normalize(expr) {
      if (expr.not) return ["not", normalize(expr.not)];
      if (expr.any || expr.all) {
        const parts = (expr.any || expr.all).map(normalize);
        return [expr.any ? "any" : "all", parts.sort(byJSON)];
      }
      return ["test", expr.input, expr.op, resolve(rule, expr.value)];
    }
    return JSON.stringify([rule.schema, rule.id, domains(rule.inputs), domains(rule.outputs),
      branches(rule).map(branch => [
        branch.id, branch.when ? normalize(branch.when) : null,
        Object.entries(outcomes(rule, branch)).sort(byJSON)
      ])]);
  }

  function byJSON(left, right) {
    const a = JSON.stringify(left), b = JSON.stringify(right);
    return a < b ? -1 : a > b ? 1 : 0;
  }

  function sameBehavior(before, after) {
    return behavior(before) === behavior(after);
  }

  function fits(rule, limit) {
    let size = 1;
    for (const spec of Object.values(rule.inputs)) {
      const count = numeric(spec) ? upper(spec) - lower(spec) + 1
        : spec.type === "enum" ? Object.keys(spec.values).length : 2;
      size *= count + (spec.nullable ? 1 : 0);
      if (size > limit) return false;
    }
    return true;
  }

  function boundaries(before, after) {
    const points = new Map();
    for (const rule of [before, after]) {
      for (const [key, spec] of Object.entries(rule.inputs)) {
        if (!numeric(spec)) continue;
        if (!points.has(key)) points.set(key, new Set([0]));
        for (const bound of ["min", "max"]) if (own(spec, bound)) points.get(key).add(spec[bound]);
      }
      for (const branch of rule.branches) {
        leaves(branch.when, expr => {
          const value = resolve(rule, expr.value);
          if (Number.isSafeInteger(value)) points.get(expr.input).add(value);
        });
      }
    }
    return points;
  }

  function samples(spec, points) {
    let values = [];
    if (spec.type === "enum") values = Object.keys(spec.values);
    else if (spec.type === "boolean") values = [false, true];
    else if (points) {
      const selection = new Set();
      for (const point of points) {
        for (const n of [point - 1, point, point + 1]) {
          if (lower(spec) <= n && n <= upper(spec)) selection.add(n);
        }
      }
      values = Array.from(selection).sort((a, b) => a - b);
    } else {
      for (let n = lower(spec); n <= upper(spec); n++) values.push(n);
    }
    if (spec.nullable) values.push(null);
    return values;
  }

  // O(number of inputs) cursor, regardless of the size of the full product.
  function* product(domains) {
    if (domains.some(values => !values.length)) return;
    const cursor = domains.map(() => 0);
    while (true) {
      yield cursor.map((index, i) => domains[i][index]);
      let i = cursor.length - 1;
      while (i >= 0 && ++cursor[i] === domains[i].length) cursor[i--] = 0;
      if (i < 0) return;
    }
  }

  function* exclusive(domains, common) {
    // Partition by first differing input. Never emit a row invalid on both sides.
    for (let i = 0; i < domains.length; i++) {
      const shared = new Set(common[i]);
      const extra = domains[i].filter(value => !shared.has(value));
      if (extra.length) yield* product([...common.slice(0, i), extra, ...domains.slice(i + 1)]);
      if (!shared.size) break;
    }
  }

  function compatible(a, b) {
    return Object.keys(a).length === Object.keys(b).length &&
      Object.keys(a).every(key => own(b, key) && a[key].type === b[key].type && a[key].unit === b[key].unit);
  }

  function compare(before, after, limit = 256) {
    check(Number.isInteger(limit) && limit >= 1 && limit <= 10000, "比较上限必须是 1 到 10000 之间的整数");
    const reasons = [], rows = [];
    const counts = { changed: 0, unchanged: 0, added: 0, removed: 0, unknown: 0 };
    const info = ({ id, version }) => ({ id, version });
    const report = { before: info(before), after: info(after), coverage: "display_only", reasons, counts, rows };
    if (before.id !== after.id) reasons.push("规则 ID 不同，无法比较。");
    for (const [key, title] of [["inputs", "输入"], ["outputs", "输出"]]) {
      if (!compatible(before[key], after[key])) reasons.push(title + "字段、类型或单位不一致，无法直接比较。");
    }
    if (reasons.length) return report;

    const names = Object.keys(before.inputs);
    const points = fits(before, limit) && fits(after, limit) ? new Map() : boundaries(before, after);
    if (points.size) reasons.push(`输入组合超过 ${limit} 组，数值和时长仅抽取零点、两版边界及相邻值。`);
    const old = [], current = [], common = [];
    for (const name of names) {
      const left = samples(before.inputs[name], points.get(name));
      const right = samples(after.inputs[name], points.get(name));
      const present = new Set(right);
      const shared = left.filter(value => present.has(value));
      old.push(left);
      current.push(right);
      common.push(shared);
      if (shared.length !== left.length || shared.length !== right.length) {
        reasons.push(`输入 ${name} 的有效范围变化，范围外一侧结果未知。`);
      }
    }
    if (common.some(values => !values.length)) reasons.push("两版没有共同有效输入，仅列出新增与移除的范围。");

    const groups = [[product(common), null], [exclusive(current, common), "added"], [exclusive(old, common), "removed"]];
    // Round-robin ensures a small limit still shows domain expansion and contraction.
    let remaining;
    do {
      remaining = false;
      for (const [iterator, category] of groups) {
        const step = iterator.next();
        if (step.done) continue;
        remaining = true;
        if (rows.length === limit) {
          reasons.push(`仅列出前 ${limit} 组输入，还有组合未检查。`);
          report.coverage = "partial";
          return report;
        }
        const values = Object.fromEntries(names.map((key, i) => [key, step.value[i]]));
        const a = evaluate(before, values), b = evaluate(after, values);
        let kind = category;
        if (!kind) {
          if (a.status !== "known" || b.status !== "known") {
            kind = "unknown";
            if (!counts.unknown) reasons.push("部分共同输入无法确定结果，详见求值记录。");
          } else {
            kind = Object.keys(a.result).some(k => a.result[k] !== b.result[k]) ? "changed" : "unchanged";
          }
        }
        counts[kind]++;
        rows.push({ inputs: values, before: a, after: b, kind });
      }
    } while (remaining);
    report.coverage = reasons.length ? "partial" : "complete";
    return report;
  }

  function compareVersions(before, after) {
    const ids = new Set([...Object.keys(before.rules), ...Object.keys(after.rules)]);
    const rules = Array.from(ids).sort().map(rule => {
      if (!own(before.rules, rule) || !own(after.rules, rule)) {
        const added = own(after.rules, rule);
        const state = (added ? after : before).states[rule];
        return { rule, kind: state.backfill ? "backfill" : added ? "added" : "removed", report: null };
      }
      const left = before.rules[rule], right = after.rules[rule];
      const report = compare(left, right);
      const kind = sameBehavior(left, right) ? "unchanged" : report.coverage === "display_only" ? "unknown" : "changed";
      return { rule, kind, report };
    });
    return { before: before.id, after: after.id, rules };
  }

  // These return plain text. Rendering code must use textContent for all data.
  const plain = value => value === null ? "None" : value === true ? "True" : value === false ? "False" : String(value);

  function label(spec, value) {
    if (value === null) return spec.null_label ?? "空值";
    if (spec.type === "enum" && typeof value === "string") {
      return own(spec.values, value) ? spec.values[value] : value;
    }
    if (spec.type === "boolean" && typeof value === "boolean") {
      return spec.labels?.[value] ?? (value ? "是" : "否");
    }
    if (spec.type === "duration") return `${plain(value)} ${UNITS[spec.unit]}`;
    const places = spec.decimal_places;
    if (places && Number.isSafeInteger(value)) {
      const digits = String(Math.abs(value)).padStart(places + 1, "0");
      const fraction = digits.slice(-places).replace(/0+$/, "");
      return (value < 0 ? "-" : "") + digits.slice(0, -places) + (fraction ? "." + fraction : "");
    }
    return plain(value);
  }

  function domain(spec) {
    let text;
    if (spec.type === "enum") text = Object.entries(spec.values).map(([k, v]) => `${v}（${k}）`).join("、");
    else if (spec.type === "boolean") text = [true, false].map(v => label(spec, v)).join("、");
    else {
      const precision = spec.decimal_places ? `最多 ${spec.decimal_places} 位小数` : "整数";
      text = `${precision}，不低于 ${label(spec, lower(spec))}，不超过 ${label(spec, upper(spec))}`;
    }
    if (spec.nullable) text += "，允许空值" + (spec.null_label ? `（${spec.null_label}）` : "");
    return text;
  }

  function operandText(rule, spec, value) {
    const text = label(spec, resolve(rule, value));
    return object(value) ? `${text}（参数 ${rule.parameters[value.param].label}）` : text;
  }

  function condition(rule, expr) {
    if (expr.not) return `非（${condition(rule, expr.not)}）`;
    if (expr.any || expr.all) {
      const children = (expr.any || expr.all).map(child => condition(rule, child));
      return "（" + children.join(expr.any ? " 或 " : " 且 ") + "）";
    }
    const spec = rule.inputs[expr.input];
    return `${spec.label} ${OPS[expr.op]} ${operandText(rule, spec, expr.value)}`;
  }

  function branchResult(rule, branch) {
    return Object.entries(branch.result).map(([key, value]) => {
      const spec = rule.outputs[key];
      return `${spec.label}：${operandText(rule, spec, value)}`;
    }).join("，");
  }

  function inputs(rule, values) {
    const texts = Object.entries(rule.inputs).map(([key, spec]) =>
      spec.label + "：" + (own(values, key) ? label(spec, values[key]) : "缺失"));
    for (const [key, value] of Object.entries(values)) {
      if (!own(rule.inputs, key)) texts.push(key + "：" + plain(value));
    }
    return texts.join("，") || "无输入";
  }

  function comparisonInputs(before, after, row) {
    if (row.kind === "removed") return inputs(before, row.inputs);
    const current = inputs(after, row.inputs);
    const scaled = Object.keys(row.inputs).some(k => before.inputs[k].decimal_places !== after.inputs[k].decimal_places);
    return row.kind !== "added" && scaled ? `起点（${inputs(before, row.inputs)}） → 目标（${current}）` : current;
  }

  function issueText(rule, issue) {
    const [code, ...parts] = issue.split(":");
    const key = parts.join(":");
    const name = own(rule.inputs, key) ? rule.inputs[key].label : key;
    switch (code) {
      case "invalid_inputs": return "输入格式无效";
      case "missing": return "缺少输入 " + name;
      case "invalid": return name + "的取值无效";
      case "unexpected": return "未知输入 " + name;
      default: return issue;
    }
  }

  function result(rule, evaluation) {
    if (evaluation.status !== "known" || evaluation.result === null) {
      const issues = (evaluation.issues || []).map(issue => issueText(rule, issue)).join("；");
      return issues ? `未知（${issues}）` : "未知";
    }
    return Object.entries(evaluation.result).map(([key, value]) => {
      const spec = own(rule.outputs, key) ? rule.outputs[key] : { label: key };
      return spec.label + "：" + label(spec, value);
    }).join("，");
  }

  function parameterLabels(rule) {
    const uses = new Map(Object.keys(rule.parameters).map(key => [key, new Map()]));
    function record(group, key, operand) {
      if (object(operand)) uses.get(operand.param).set(group + "." + key, [group, rule[group][key]]);
    }
    for (const branch of rule.branches) leaves(branch.when, expr => record("inputs", expr.input, expr.value));
    for (const branch of branches(rule)) {
      for (const [key, value] of Object.entries(branch.result)) record("outputs", key, value);
    }
    return Object.fromEntries(Object.entries(rule.parameters).map(([key, parameter]) => {
      const fields = Array.from(uses.get(key).values());
      const scales = new Set(fields.map(([, spec]) => spec.decimal_places || 0));
      const value = parameter.value;
      if (!fields.some(([, spec]) => spec.decimal_places)) return [key, label(parameter, value)];
      const texts = fields.map(([, spec]) => label(spec, value));
      if (scales.size === 1 && new Set(texts).size === 1) return [key, texts[0]];
      return [key, fields.map(([group, spec], i) =>
        (group === "inputs" ? "输入 " : "输出 ") + spec.label + "：" + texts[i]).join("，")];
    }));
  }

  // Validate decoded JSON at the reader boundary. Only schema fields pass
  // through. Arbitrary IDs and enum keys never address an inherited property.
  function dictionary(value, nonempty = false) {
    check(object(value), "需要对象");
    const proto = Object.getPrototypeOf(value);
    check(proto === null || Object.getPrototypeOf(proto) === null, "无效对象原型");
    if (nonempty) check(Object.keys(value).length, "需要非空对象");
  }

  function shape(value, required, optional = []) {
    dictionary(value);
    const fields = new Set([...required, ...optional]);
    check(required.every(key => own(value, key)) && Object.keys(value).every(key => fields.has(key)), "阅读包字段不符");
  }

  function list(value, nonempty = false) {
    check(Array.isArray(value) && (!nonempty || value.length), "阅读包数组无效");
  }

  // Defense in depth for display text. Hosts must still curate and authorize
  // their payload before sending it to the client (see bundle._check_text).
  const privateText = [
    /(?:^|[^\p{L}\p{N}_])[a-z]:[\\/]|(?:^|[\s（(：=])(?:\/|~[\\/]|\.\.?[\\/])\S+/iu,
    /(?:^|[^\p{L}\p{N}_.-])[\p{L}\p{N}_.-]+[\\/][\p{L}\p{N}_./\\-]+\.(?:py|[cm]?[jt]s|vue|sql|env|ini|json|ya?ml)(?![\p{L}\p{N}_])/iu,
    /(?:api[_-]?key|password|secret|token|密码|密钥)\s*[:=：]\s*\S|bearer\s+\S+|-----BEGIN [\p{L}\p{N}_ ]*PRIVATE KEY-----|:\/\/[^\s/]+:[^\s/]+@/iu
  ];

  function text(value) {
    check(typeof value === "string" && strip(value) && !/[\ud800-\udfff]/u.test(value), "需要有效非空文本");
  }

  // Standalone definitions may mention internal sources. Only a snapshot is
  // deliverable to a reader. Check every string there, including enum literals.
  function checkDisplay(value) {
    if (typeof value === "string") {
      check(!privateText.some(pattern => pattern.test(value)), "阅读字段疑似包含内部路径或凭据，请改为可展示的业务说明");
    } else if (value && typeof value === "object") {
      for (const [key, child] of Object.entries(value)) {
        checkDisplay(key);
        checkDisplay(child);
      }
    }
  }

  function texts(values, nonempty = false) {
    list(values, nonempty);
    for (const value of values) text(value);
  }

  function id(value, seen) {
    check(typeof value === "string" && /^[A-Za-z][A-Za-z0-9_.-]*$/.test(value), "无效 ID");
    if (seen) {
      check(!seen.has(value), "重复 ID");
      seen.add(value);
    }
  }

  function validateField(spec, group) {
    dictionary(spec);
    const required = ["type", "label"];
    const optional = ["nullable", "null_label"];
    if (group === "parameters") required.push("source", "value");
    if (spec.type === "enum") required.push("values");
    else if (spec.type === "boolean") optional.push("labels");
    else {
      check(numeric(spec), "不支持的字段类型");
      optional.push("min", "max");
      if (spec.type === "duration") required.push("unit");
      else if (group === "inputs") optional.push("decimal_places");
    }
    shape(spec, required, optional);
    text(spec.label);
    if (own(spec, "nullable")) check(typeof spec.nullable === "boolean", "可空标记无效");
    if (own(spec, "null_label")) {
      check(spec.nullable, "空值标签仅适用于可空字段");
      text(spec.null_label);
    }
    if (spec.type === "enum") {
      dictionary(spec.values, true);
      for (const [key, name] of Object.entries(spec.values)) {
        text(key);
        text(name);
      }
    } else if (own(spec, "labels")) {
      shape(spec.labels, ["true", "false"]);
      text(spec.labels.true);
      text(spec.labels.false);
    } else if (numeric(spec)) {
      if (spec.type === "duration") check(Object.keys(UNITS).includes(spec.unit), "时长单位无效");
      for (const key of ["min", "max"]) {
        if (own(spec, key)) check(Number.isSafeInteger(spec[key]), "数值范围无效");
      }
      check(lower(spec) <= upper(spec) && (spec.type !== "duration" || lower(spec) >= 0), "数值范围无效");
      if (own(spec, "decimal_places")) {
        const places = spec.decimal_places;
        check(Number.isInteger(places) && places >= 1 && places <= 15, "小数位数无效");
      }
    }
    if (group === "parameters") {
      text(spec.source);
      check(accepts(spec, spec.value), "参数值无效");
    }
  }

  function validateOperand(rule, spec, value, threshold = false) {
    if (object(value)) {
      shape(value, ["param"]);
      id(value.param);
      check(own(rule.parameters, value.param), "未定义参数");
      const param = rule.parameters[value.param];
      check(param.type === spec.type && param.unit === spec.unit, "参数类型或单位不符");
    }
    const literal = resolve(rule, value);
    check(accepts(spec, literal, threshold), "规则取值无效");
    return literal;
  }

  function validateCondition(rule, expr, depth = 0) {
    check(depth <= 32 && object(expr), "条件非法或嵌套过深");
    for (const op of ["all", "any", "not"]) {
      if (!own(expr, op)) continue;
      shape(expr, [op]);
      const children = op === "not" ? [expr.not] : expr[op];
      list(children, true);
      for (const child of children) validateCondition(rule, child, depth + 1);
      return;
    }
    shape(expr, ["input", "op", "value"]);
    id(expr.input);
    check(own(rule.inputs, expr.input), "未定义输入");
    const spec = rule.inputs[expr.input];
    const ordered = ["lt", "lte", "gt", "gte"].includes(expr.op);
    check(["eq", "ne"].includes(expr.op) || (ordered && numeric(spec)), "不支持的运算");
    const target = validateOperand(rule, spec, expr.value, true);
    check(!ordered || target !== null, "不可与空值比较大小");
  }

  function validateRule(rule, rules = {}, key = rule?.id) {
    dictionary(rules);
    shape(rule, ["schema", "id", "version", "name", "notes", "inputs", "parameters", "outputs", "branches", "default"]);
    id(rule.id);
    check(rule.schema === 1 && rule.id === key, "规则版本或 ID 无效");
    text(rule.name);
    text(rule.version);
    const notes = rule.notes;
    shape(notes, ["description", "exceptions", "sources", "references"]);
    text(notes.description);
    texts(notes.sources, true);
    texts(notes.exceptions);
    list(notes.references);
    const refs = new Set([rule.id]);
    for (const ref of notes.references) {
      id(ref, refs);
      check(own(rules, ref), "无效规则引用");
    }
    for (const group of ["inputs", "parameters", "outputs"]) {
      dictionary(rule[group], group !== "parameters");
      for (const [name, spec] of Object.entries(rule[group])) {
        id(name);
        validateField(spec, group);
      }
    }
    list(rule.branches, true);
    const seen = new Set();
    for (const [i, branch] of branches(rule).entries()) {
      const regular = i < rule.branches.length;
      shape(branch, regular ? ["id", "label", "result", "when"] : ["id", "label", "result"]);
      id(branch.id, seen);
      text(branch.label);
      if (regular) validateCondition(rule, branch.when);
      shape(branch.result, Object.keys(rule.outputs));
      for (const [name, value] of Object.entries(branch.result)) validateOperand(rule, rule.outputs[name], value);
    }
    return rule;
  }

  function validateWorkflows(workflows, modules, rules) {
    list(workflows);
    const workflowIds = new Set();
    for (const workflow of workflows) {
      shape(workflow, ["id", "title", "module", "start", "nodes", "edges"]);
      id(workflow.id, workflowIds);
    }
    for (const workflow of workflows) {
      text(workflow.title);
      id(workflow.module);
      check(modules.has(workflow.module), "流程引用未定义模块");
      id(workflow.start);
      list(workflow.nodes, true);
      list(workflow.edges, true);
      const nodes = new Map();
      for (const node of workflow.nodes) {
        shape(node, ["id", "label", "kind"], ["detail", "rules", "workflow", "tone"]);
        id(node.id);
        check(!nodes.has(node.id), "重复节点 ID");
        text(node.label);
        check(["start", "step", "decision", "end"].includes(node.kind), "无效节点类型");
        check((node.kind === "start") === (node.id === workflow.start), "流程需要唯一的起始节点");
        if (own(node, "tone")) check(["info", "success", "warning", "danger", "neutral"].includes(node.tone), "无效节点样式");
        if (own(node, "detail")) text(node.detail);
        if (own(node, "rules")) {
          list(node.rules);
          const seen = new Set();
          for (const ref of node.rules) {
            id(ref, seen);
            check(own(rules, ref), "流程引用未定义规则");
          }
        }
        if (own(node, "workflow")) {
          id(node.workflow);
          check(node.workflow !== workflow.id && workflowIds.has(node.workflow), "无效的关联流程");
        }
        nodes.set(node.id, {kind: node.kind, incoming: [], forwardIncoming: [], outgoing: new Map()});
      }
      check(nodes.has(workflow.start), "流程起始节点未定义");
      for (const edge of workflow.edges) {
        shape(edge, ["from", "to"], ["label", "back"]);
        id(edge.from);
        id(edge.to);
        check(nodes.has(edge.from) && nodes.has(edge.to), "流程连线引用未定义节点");
        const source = nodes.get(edge.from);
        check(!source.outgoing.has(edge.to), "重复流程连线");
        if (own(edge, "label")) text(edge.label);
        const target = nodes.get(edge.to);
        if (own(edge, "back")) {
          check(edge.back === true && own(edge, "label"), "回边需要显式标记和非空标签");
          const kinds = ["step", "decision"];
          check(edge.from !== edge.to && kinds.includes(source.kind) && kinds.includes(target.kind), "回边须连接不同的判断或步骤节点");
        } else {
          target.forwardIncoming.push(edge.from);
        }
        source.outgoing.set(edge.to, edge);
        target.incoming.push(edge.from);
      }
      for (const node of nodes.values()) {
        const count = node.outgoing.size;
        if (node.kind === "decision") {
          check(count >= 2, "判断节点需要至少两个分支");
          const labels = new Set();
          for (const edge of node.outgoing.values()) {
            check(own(edge, "label") && !labels.has(edge.label), "判断分支需要不同的非空标签");
            labels.add(edge.label);
          }
        } else if (node.kind === "end") {
          check(count === 0, "结束节点不能有出边");
        } else {
          check(count === 1, "起始和步骤节点需要一条出边");
        }
      }
      // Visit the forward graph in topological order starting only from the
      // declared root. Explicit back edges do not participate in this DAG.
      check(nodes.get(workflow.start).incoming.length === 0, "起始节点不能有入边");
      const remaining = new Map([...nodes].map(([key, node]) => [key, node.forwardIncoming.length]));
      const order = [workflow.start];
      for (let i = 0; i < order.length; i++) {
        for (const edge of nodes.get(order[i]).outgoing.values()) {
          if (edge.back) continue;
          remaining.set(edge.to, remaining.get(edge.to) - 1);
          if (remaining.get(edge.to) === 0) order.push(edge.to);
        }
      }
      check(order.length === nodes.size, "流程存在循环或不可达节点");

      function reachable(roots, predecessors) {
        const seen = new Set(roots), queue = [...roots];
        for (let i = 0; i < queue.length; i++) {
          for (const previous of predecessors(nodes.get(queue[i]))) {
            if (seen.has(previous)) continue;
            seen.add(previous);
            queue.push(previous);
          }
        }
        return seen;
      }

      for (const node of nodes.values()) {
        const backEdges = [...node.outgoing.values()].filter(edge => edge.back);
        if (!backEdges.length) continue;
        const ancestors = reachable(node.forwardIncoming, item => item.forwardIncoming);
        for (const edge of backEdges) check(ancestors.has(edge.to), "回边须指向严格上游节点");
      }
      const ends = [...nodes].filter(([, node]) => node.kind === "end").map(([key]) => key);
      check(reachable(ends, node => node.incoming).size === nodes.size, "每个流程节点都须有通向结束节点的路径");
    }
  }

  function validateProject(project, rules) {
    dictionary(rules);
    shape(project, ["name", "overview", "flow", "concepts", "structure", "relationships", "modules"], ["workflows"]);
    text(project.name);
    text(project.overview);
    texts(project.flow, true);
    for (const key of ["concepts", "structure", "relationships"]) texts(project[key]);
    list(project.modules, true);
    const modules = new Set(), questions = new Set();
    for (const item of project.modules) {
      shape(item, ["id", "name", "summary", "questions"]);
      id(item.id, modules);
      text(item.name);
      text(item.summary);
      list(item.questions);
      const linked = new Set();
      for (const question of item.questions) {
        shape(question, ["id", "question"], ["rule"]);
        id(question.id, questions);
        text(question.question);
        if (own(question, "rule")) {
          id(question.rule, linked);
          check(own(rules, question.rule), "问题引用未定义规则");
        }
      }
    }
    if (own(project, "workflows")) validateWorkflows(project.workflows, modules, rules);
    return project;
  }

  function validateSnapshot(snapshot, working = false) {
    shape(snapshot, ["id", "project", "rules", "states"]);
    text(snapshot.id);
    check((snapshot.id === "working") === working && strip(snapshot.id) === snapshot.id, "项目版本号无效");
    const { rules, states } = snapshot;
    dictionary(rules);
    shape(states, Object.keys(rules));
    for (const [key, rule] of Object.entries(rules)) {
      validateRule(rule, rules, key);
      const state = states[key];
      shape(state, ["technical", "business", "backfill"]);
      check(["needs_review", "reviewed"].includes(state.technical), "技术状态无效");
      check(["pending", "confirmed", "reconfirmation_required", "unknown"].includes(state.business), "业务状态无效");
      check(typeof state.backfill === "boolean", "补录状态无效");
    }
    validateProject(snapshot.project, rules);
    checkDisplay(snapshot);
    return snapshot;
  }

  function validateBundle(bundle) {
    shape(bundle, ["schema", "versions", "working"]);
    check(bundle.schema === 1, "不支持的阅读包版本");
    list(bundle.versions);
    const names = new Set();
    for (const snapshot of bundle.versions) {
      validateSnapshot(snapshot);
      check(!names.has(snapshot.id), "项目版本号重复");
      names.add(snapshot.id);
    }
    if (bundle.working !== null) validateSnapshot(bundle.working, true);
    check(names.size || bundle.working, "没有可以阅读的版本");
    return bundle;
  }

  const api = Object.freeze({
    validateRule, validateProject, validateBundle, validateSnapshot, evaluate, compare, compareVersions, sameBehavior,
    parseNumber, resolve, simulate, label, condition, result, inputs, parameterLabels,
    domain, branchResult, comparisonInputs, intervals, traceCondition
  });
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ChartmakerEngine = api;
})(globalThis);
