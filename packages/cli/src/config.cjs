"use strict";

const {posix} = require("node:path");
const ts = require("typescript");
const {compareText} = require("./files.cjs");

const names = new Set([
  "data", "config", "configs", "configuration", "configurations",
  "policy", "policies", "setting", "settings", "constant", "constants",
  "rule", "rules", "schema", "schemas", "parameter", "parameters",
]);
const extensions = new Set([".js", ".mjs", ".cjs", ".jsx", ".ts", ".mts", ".cts", ".tsx", ".json"]);

function modulePath(path, specifier) {
  // Only infer local project paths. URL escapes, query/fragment suffixes and
  // platform-specific separators can change resolution in a host build.
  if (!(specifier.startsWith("./") || specifier.startsWith("../"))
      || /[\\?#%:\x00-\x1f\x7f-\x9f]/.test(specifier)) return;
  const module = posix.join(posix.dirname(path), specifier).replace(/\/$/, "");
  if (module === ".." || module.startsWith("../")) return;
  const extension = posix.extname(module);
  if (extension && !extensions.has(extension)) return;
  const stem = posix.basename(module, extension);
  if (names.has(stem) || (stem === "index" && names.has(posix.basename(posix.dirname(module))))) return module;
}

function matchesModule(module, path) {
  if (path === module) return true;
  if (posix.extname(module)) return false;
  const extension = posix.extname(path);
  if (!extensions.has(extension)) return false;
  const stem = path.slice(0, -extension.length);
  return stem === module || stem === module + "/index";
}

// Compare against recorded locations only. Do not resolve the imports or
// search for files that the project has not explicitly registered.
function configurationGaps(indexes, links) {
  const gaps = [];
  const seen = new Set();
  for (const [path, {parts}] of indexes) {
    for (const part of parts) {
      for (const node of part.file.statements) {
        if (!ts.isImportDeclaration(node) || !ts.isStringLiteral(node.moduleSpecifier)) continue;
        const clause = node.importClause;
        if (!clause || clause.isTypeOnly) continue;
        const module = modulePath(path, node.moduleSpecifier.text);
        if (!module) continue;

        function add(symbol, binding) {
          if (links.some(link => link.symbol === symbol && matchesModule(module, link.path))) return;
          const line = part.position(binding.getStart(part.file)).line;
          const gap = {path, line, module, symbol};
          const key = JSON.stringify(gap);
          if (!seen.has(key)) gaps.push(gap);
          seen.add(key);
        }

        if (clause.name) add("default", clause.name);
        const bindings = clause.namedBindings;
        if (bindings && ts.isNamespaceImport(bindings)) add("*", bindings);
        if (bindings && ts.isNamedImports(bindings)) {
          for (const binding of bindings.elements) {
            if (!binding.isTypeOnly) add((binding.propertyName ?? binding.name).text, binding);
          }
        }
      }
    }
  }
  return gaps.sort((a, b) => compareText(a.path, b.path) || a.line - b.line
    || compareText(a.module, b.module) || compareText(a.symbol, b.symbol));
}

function matchesConfiguration(gap, path) {
  return gap.path === path || matchesModule(gap.module, path);
}

module.exports = {configurationGaps, matchesConfiguration};
