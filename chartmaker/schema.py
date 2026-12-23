"""Strict JSON v1 loader. IDs, not names or filesystem locations, link rules."""

import json
import re
from pathlib import Path

NUMERIC = ("integer", "duration")
UNITS = ("day", "hour", "minute", "second")
MAX_INT = 2**53 - 1  # exact integer interchange with JavaScript


class RuleError(ValueError):
    """Invalid document or broken reference."""


def _require(ok, message):
    if not ok:
        raise RuleError(message)


def _unique(pairs):
    obj = {}
    for key, val in pairs:
        _require(key not in obj, f"重复键 {key}")
        obj[key] = val
    return obj


def _reject_number(token):
    raise RuleError(f"不支持的数值 {token}")


def parse_json(text):
    try:
        return json.loads(text, object_pairs_hook=_unique, parse_constant=_reject_number)
    except (json.JSONDecodeError, RecursionError) as exc:
        raise RuleError(f"JSON 格式错误或嵌套过深 {exc}") from exc


def _text(value, at):
    _require(isinstance(value, str) and value.strip(), f"{at} 需要非空文本")
    _require(not re.search(r"[\ud800-\udfff]", value), f"{at} 包含无效 Unicode")


def _id(value, at):
    _text(value, at)
    _require(re.fullmatch(r"[A-Za-z][A-Za-z0-9_.-]*", value), f"{at} 无效 ID {value!r}")


def _object(obj, at, required, optional=()):
    _require(isinstance(obj, dict), f"{at} 需要对象")
    missing = set(required) - obj.keys()
    extra = obj.keys() - set(required) - set(optional)
    _require(not missing, f"{at} 缺少 {sorted(missing)}")
    _require(not extra, f"{at} 多余字段 {sorted(map(str, extra))}")


def _list(values, at, *, empty=False):
    _require(isinstance(values, list) and (empty or values), f"{at} 需要{'非空' if not empty else ''}数组")


def _int(value):
    return type(value) is int and abs(value) <= MAX_INT


def accepts(spec, value, *, threshold=False):
    if value is None:
        return spec.get("nullable", False)
    kind = spec["type"]
    if kind == "boolean":
        return type(value) is bool
    if kind == "enum":
        return isinstance(value, str) and value in spec["values"]
    if not _int(value) or (kind == "duration" and value < 0):
        return False
    return threshold or spec.get("min", -MAX_INT) <= value <= spec.get("max", MAX_INT)


def enum_keys(spec):
    """Match JS Object.keys for sampling. Array-index keys precede other strings."""
    indices, rest = [], []
    for key in spec["values"]:
        if re.fullmatch(r"0|[1-9][0-9]{0,9}", key) and int(key) < 2**32 - 1:
            indices.append(key)
        else:
            rest.append(key)
    return sorted(indices, key=int) + rest


def parse_number(spec, text):
    """Convert a numeric field's display text to its exact raw integer or null.

    The field definition must already be validated. Decimal places specify the
    scale of the display value, with no rounding or floating-point conversion.
    """
    _require(spec["type"] in NUMERIC, "需要数值输入")
    _require(isinstance(text, str), "请输入数值文本")
    _require(len(text) <= 64, "数值输入过长")
    text = text.strip()
    if not text:
        _require(spec.get("nullable", False), "请填写必填数值")
        return None
    match = re.fullmatch(r"([+-]?)([0-9]+)(?:\.([0-9]+))?", text)
    _require(match is not None, "请输入普通十进制数值")
    sign, whole, fraction = match.groups()
    places = spec.get("decimal_places", 0)
    fraction = fraction or ""
    _require(len(fraction) <= places,
             f"最多允许 {places} 位小数" if places else "请输入整数")
    value = int(whole + fraction.ljust(places, "0"))
    if sign == "-":
        value = -value
    _require(accepts(spec, value), "数值超出有效范围")
    return value


def _field(spec, at, group):
    parameter = group == "parameters"
    required = ["type", "label"]
    optional = ["nullable", "null_label"]
    if parameter:
        required += ["source", "value"]
    _require(isinstance(spec, dict), f"{at} 需要字段定义")
    kind = spec.get("type")
    _require(kind in (*NUMERIC, "enum", "boolean"), f"{at} 不支持类型 {kind!r}")
    if kind == "enum":
        required.append("values")
    elif kind == "boolean":
        optional.append("labels")
    else:
        optional += ["min", "max"]
        if kind == "duration":
            required.append("unit")
        elif group == "inputs":
            optional.append("decimal_places")
    _object(spec, at, required, optional)
    _text(spec["label"], at + ".label")
    _require(type(spec.get("nullable", False)) is bool, f"{at}.nullable 需要布尔值")
    if "null_label" in spec:
        _require(spec.get("nullable"), f"{at}.null_label 仅适用于可空字段")
        _text(spec["null_label"], at + ".null_label")
    if kind == "enum":
        values = spec["values"]
        _require(isinstance(values, dict) and values, f"{at}.values 需要非空枚举")
        for key, label in values.items():
            _text(key, at + ".values")
            _text(label, at + ".values." + key)
    elif "labels" in spec:
        _object(spec["labels"], at + ".labels", ("true", "false"))
        for label in spec["labels"].values():
            _text(label, at + ".labels")
    elif kind in NUMERIC:
        floor = -MAX_INT
        if kind == "duration":
            floor = 0
            _require(spec["unit"] in UNITS, f"{at}.unit 无效")
        lo, hi = spec.get("min", floor), spec.get("max", MAX_INT)
        _require(_int(lo) and _int(hi) and floor <= lo <= hi, f"{at} 范围无效")
        if "decimal_places" in spec:
            places = spec["decimal_places"]
            _require(type(places) is int and 1 <= places <= 15,
                     f"{at}.decimal_places 需要 1 到 15 之间的整数")
    if parameter:
        _text(spec["source"], at + ".source")
        _require(accepts(spec, spec["value"]), f"{at} 参数值无效")


def resolve(rule, value):
    if isinstance(value, dict):
        return rule["parameters"][value["param"]]["value"]
    return value


def _operand(rule, spec, value, at, *, threshold=False):
    if isinstance(value, dict):
        _object(value, at, ["param"])
        key = value["param"]
        _id(key, at)
        _require(key in rule["parameters"], f"{at} 未定义参数 {key}")
        param = rule["parameters"][key]
        _require(all(spec.get(k) == param.get(k) for k in ("type", "unit")),
                 f"{at} 参数类型或单位不符")
    literal = resolve(rule, value)
    _require(accepts(spec, literal, threshold=threshold), f"{at} 值无效 {literal!r}")
    return literal


def _condition(rule, expr, at, depth=0):
    _require(depth <= 32 and isinstance(expr, dict), f"{at} 条件非法或嵌套过深")
    for op in ("all", "any", "not"):
        if op in expr:
            _object(expr, at, [op])
            children = [expr[op]] if op == "not" else expr[op]
            _list(children, at)
            for i, child in enumerate(children):
                _condition(rule, child, f"{at}.{op}[{i}]", depth + 1)
            return
    _object(expr, at, ("input", "op", "value"))
    key, op = expr["input"], expr["op"]
    _id(key, at)
    _require(key in rule["inputs"], f"{at} 未定义输入 {key}")
    spec = rule["inputs"][key]
    ordered = op in ("lt", "lte", "gt", "gte")
    _require(op in ("eq", "ne") or (ordered and spec["type"] in NUMERIC),
             f"{at} 不支持运算 {op!r}")
    value = _operand(rule, spec, expr["value"], at, threshold=True)
    _require(not ordered or value is not None, f"{at} 不可与空值比较大小")


def validate(rule, *, known_ids=()):
    """Validate one rule against sibling rule IDs and return the original dict."""
    _object(rule, "rule", ("schema", "id", "version", "name", "notes", "inputs",
                           "parameters", "outputs", "branches", "default"))
    _require(type(rule["schema"]) is int and rule["schema"] == 1, "仅支持 schema 1")
    _id(rule["id"], "id")
    for key in ("name", "version"):
        _text(rule[key], key)
    notes = rule["notes"]
    _object(notes, "notes", ("description", "exceptions", "sources", "references"))
    _text(notes["description"], "notes.description")
    for key in ("exceptions", "sources", "references"):
        _list(notes[key], key, empty=key != "sources")
        for value in notes[key]:
            _text(value, key)
    refs = notes["references"]
    _require(len(set(refs)) == len(refs), "重复引用")
    for ref in refs:
        _id(ref, "references")
        _require(ref != rule["id"] and ref in known_ids, f"无效规则引用 {ref}")

    for group in ("inputs", "parameters", "outputs"):
        fields = rule[group]
        _require(isinstance(fields, dict) and (fields or group == "parameters"),
                 f"{group} 需要字段定义")
        for key, spec in fields.items():
            _id(key, group)
            _field(spec, f"{group}.{key}", group)

    _list(rule["branches"], "branches")
    seen = set()
    for i, branch in enumerate([*rule["branches"], rule["default"]]):
        default = i == len(rule["branches"])
        at = "default" if default else f"branches[{i}]"
        keys = ["id", "label", "result"]
        _object(branch, at, keys if default else keys + ["when"])
        _id(branch["id"], at)
        _require(branch["id"] not in seen, f"{at} 重复分支 {branch['id']}")
        seen.add(branch["id"])
        _text(branch["label"], at)
        if not default:
            _condition(rule, branch["when"], at + ".when")
        _object(branch["result"], at + ".result", rule["outputs"])
        for key, value in branch["result"].items():
            _operand(rule, rule["outputs"][key], value, f"{at}.result.{key}")
    return rule


def load_rule(path, *, known_ids=()):
    return validate(parse_json(Path(path).read_text(encoding="utf-8")), known_ids=known_ids)


def load_catalog(paths):
    """Load one snapshot and check all links, independent of file order."""
    rules, locations = {}, {}
    for path in paths:
        try:
            rule = parse_json(Path(path).read_text(encoding="utf-8"))
            _require(isinstance(rule, dict), "规则需要对象")
            _id(rule.get("id"), "id")
            _require(rule["id"] not in rules, f"重复规则 {rule['id']}")
        except ValueError as exc:
            raise RuleError(f"{Path(path).name} · {exc}") from exc
        rules[rule["id"]] = rule
        locations[rule["id"]] = Path(path).name
    for key, rule in rules.items():
        try:
            validate(rule, known_ids=rules)
        except RuleError as exc:
            raise RuleError(f"{locations[key]} · {key} · {exc}") from exc
    return rules
