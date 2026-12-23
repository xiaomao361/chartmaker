"""Compare two validated snapshots on the union of their valid inputs."""

from itertools import product, zip_longest

from .engine import evaluate
from .schema import MAX_INT, NUMERIC, enum_keys, resolve

MAX_ROWS = 10000


def _bounds(spec):
    lower = 0 if spec["type"] == "duration" else -MAX_INT
    return spec.get("min", lower), spec.get("max", MAX_INT)


def _fits(rule, limit):
    size = 1
    for spec in rule["inputs"].values():
        if spec["type"] == "enum":
            count = len(spec["values"])
        elif spec["type"] == "boolean":
            count = 2
        else:
            low, high = _bounds(spec)
            count = high - low + 1
        size *= count + spec.get("nullable", False)
        if size > limit:
            return False
    return True


def _boundaries(*rules):
    """Collect both versions' thresholds, including nested parameter references."""
    points = {}

    def visit(rule, condition):
        if "input" in condition:
            value = resolve(rule, condition["value"])
            if type(value) is int:
                points[condition["input"]].add(value)
        elif "not" in condition:
            visit(rule, condition["not"])
        else:
            for child in condition.get("all", condition.get("any")):
                visit(rule, child)

    for rule in rules:
        for name, spec in rule["inputs"].items():
            if spec["type"] in NUMERIC:
                points.setdefault(name, {0}).update(spec[k] for k in ("min", "max") if k in spec)
        for branch in rule["branches"]:
            visit(rule, branch["when"])
    return points


def _values(spec, points):
    if spec["type"] == "enum":
        values = enum_keys(spec)
    elif spec["type"] == "boolean":
        values = [False, True]
    else:
        low, high = _bounds(spec)
        if points is None:
            values = list(range(low, high + 1))
        else:
            samples = {x + step for x in points for step in (-1, 0, 1)}
            values = sorted(x for x in samples if low <= x <= high)
    if spec.get("nullable"):
        values.append(None)
    return values


def _exclusive(domains, common):
    # Partition by the first input outside the intersection. A Cartesian product
    # of the individual unions would invent rows valid in neither version.
    for i, values in enumerate(domains):
        shared = set(common[i])
        extra = [v for v in values if v not in shared]
        if extra:
            yield from product(*common[:i], extra, *domains[i + 1:])
        if not shared:
            break


def _signature(fields):
    return {name: (spec["type"], spec.get("unit")) for name, spec in fields.items()}


def compare(before, after, limit=256):
    """Report sampled or exhaustive outcomes. Counts refer only to emitted rows."""
    if type(limit) is not int or not 1 <= limit <= MAX_ROWS:
        raise ValueError(f"比较上限必须是 1 到 {MAX_ROWS} 之间的整数")
    reasons, rows = [], []
    counts = dict.fromkeys(("changed", "unchanged", "added", "removed", "unknown"), 0)
    report = {
        "before": {"id": before["id"], "version": before["version"]},
        "after": {"id": after["id"], "version": after["version"]},
        "coverage": "display_only", "reasons": reasons, "counts": counts, "rows": rows,
    }
    if before["id"] != after["id"]:
        reasons.append("规则 ID 不同，无法比较。")
    for key, label in (("inputs", "输入"), ("outputs", "输出")):
        if _signature(before[key]) != _signature(after[key]):
            reasons.append(f"{label}字段、类型或单位不一致，无法直接比较。")
    if reasons:
        return report

    names = list(before["inputs"])
    points = {}
    if not (_fits(before, limit) and _fits(after, limit)):
        points = _boundaries(before, after)
        if points:
            reasons.append(f"输入组合超过 {limit} 组，数值和时长仅抽取零点、两版边界及相邻值。")

    old, new, common = [], [], []
    for name in names:
        left, right = (_values(rule["inputs"][name], points.get(name)) for rule in (before, after))
        right_set = set(right)
        old.append(left)
        new.append(right)
        common.append([x for x in left if x in right_set])
        if set(left) != right_set:
            reasons.append(f"输入 {name} 的有效范围变化，范围外一侧结果未知。")

    if not all(common):
        reasons.append("两版没有共同有效输入，仅列出新增与移除的范围。")

    # Give shared, added and removed inputs a turn even when the limit is small.
    groups = product(*common), _exclusive(new, common), _exclusive(old, common)
    for batch in zip_longest(*groups):
        for kind, values in zip((None, "added", "removed"), batch):
            if values is None:
                continue
            if len(rows) == limit:
                reasons.append(f"仅列出前 {limit} 组输入，还有组合未检查。")
                report["coverage"] = "partial"
                return report
            inputs = dict(zip(names, values))
            a, b = evaluate(before, inputs), evaluate(after, inputs)
            if kind is None:
                if a["status"] != "known" or b["status"] != "known":
                    kind = "unknown"
                    if not counts[kind]:
                        reasons.append("部分共同输入无法确定结果，详见求值记录。")
                else:
                    kind = "changed" if a["result"] != b["result"] else "unchanged"
            counts[kind] += 1
            rows.append({"inputs": inputs, "before": a, "after": b, "kind": kind})
    report["coverage"] = "partial" if reasons else "complete"
    return report
