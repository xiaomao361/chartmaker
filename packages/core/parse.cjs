"use strict";

// JSON.parse handles the grammar. Inspect the original tokens as well:
// duplicate keys and integer rounding are no longer visible to a reviver.
module.exports = function parse(json, trial = false) {
  if (typeof json !== "string") throw new TypeError("需要 JSON 文本");
  const result = JSON.parse(json);
  const objects = [];
  const parts = [];
  let start = 0;
  const tokens = /"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[Ee][+-]?\d+)?|[{}]/g;
  for (let match; (match = tokens.exec(json));) {
    const token = match[0];
    if (token === "{") {
      objects.push(new Set());
    } else if (token === "}") {
      objects.pop();
    } else if (token[0] === '"') {
      let next = tokens.lastIndex;
      while (/\s/.test(json[next])) next++;
      if (json[next] !== ":") continue;
      const key = JSON.parse(token);
      const names = objects.at(-1);
      if (names.has(key)) throw new SyntaxError("重复键 " + key);
      names.add(key);
    } else if (/[.eE]/.test(token) || !Number.isSafeInteger(Number(token))) {
      if (!trial) throw new SyntaxError("规则和快照只允许安全整数");
      // Trial values must be scalars. Represent an invalid numeric token as
      // a non-scalar so that 1.0 cannot round-trip as valid integer 1 and
      // the evaluator can still name each bad field in its unknown result.
      parts.push(json.slice(start, match.index), "{}");
      start = tokens.lastIndex;
    }
  }
  if (!parts.length) return result;
  if (!result || typeof result !== "object") return result;
  parts.push(json.slice(start));
  return JSON.parse(parts.join(""));
};
