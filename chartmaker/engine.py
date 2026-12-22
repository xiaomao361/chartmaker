"""First-match evaluation over validated rules. No executable expressions."""

import operator

from .schema import accepts, resolve

_OPS = {"eq": operator.eq, "ne": operator.ne, "lt": operator.lt,
        "lte": operator.le, "gt": operator.gt, "gte": operator.ge}


def _matches(rule, expr, inputs):
    if "all" in expr:
        return all(_matches(rule, child, inputs) for child in expr["all"])
    if "any" in expr:
        return any(_matches(rule, child, inputs) for child in expr["any"])
    if "not" in expr:
        return not _matches(rule, expr["not"], inputs)
    actual = inputs[expr["input"]]
    op = expr["op"]
    if actual is None and op not in ("eq", "ne"):
        return False
    return _OPS[op](actual, resolve(rule, expr["value"]))


def evaluate(rule, inputs):
    """Check the whole input domain before visiting any branch, including default."""
    issues = []
    if not isinstance(inputs, dict):
        issues.append("invalid_inputs")
    else:
        for key, spec in rule["inputs"].items():
            if key not in inputs:
                issues.append(f"missing:{key}")
            elif not accepts(spec, inputs[key]):
                issues.append(f"invalid:{key}")
        for key in inputs:
            if key not in rule["inputs"]:
                issues.append(f"unexpected:{key}")
    if issues:
        return dict(status="unknown", result=None, branch=None, path=[], issues=issues)

    path = []
    for branch in [*rule["branches"], rule["default"]]:
        hit = "when" not in branch or _matches(rule, branch["when"], inputs)
        path.append({"id": branch["id"], "matched": hit})
        if hit:
            result = {key: resolve(rule, val) for key, val in branch["result"].items()}
            return dict(status="known", result=result, branch=branch["id"], path=path, issues=[])
