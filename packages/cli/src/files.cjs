"use strict";

const fs = require("node:fs");
const path = require("node:path");
const {createHash, randomUUID} = require("node:crypto");
const {parseDocument} = require("@xiaomao361/chartmaker-core");

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function text(value, at) {
  check(typeof value === "string" && /[^\p{White_Space}\u001c-\u001f]/u.test(value)
    && !/[\ud800-\udfff]/u.test(value), at + " 需要有效非空文本");
}

function id(value, at) {
  text(value, at);
  check(/^[A-Za-z][A-Za-z0-9_.-]*$/.test(value), at + " ID 无效");
}

function shape(value, at, required, optional = []) {
  check(value && typeof value === "object" && !Array.isArray(value)
    && required.every(k => Object.hasOwn(value, k))
    && Object.keys(value).every(k => required.includes(k) || optional.includes(k)), at + " 字段不符");
}

// UTF-8 byte order matches Python's code point order, including astral symbols.
// Emit keys directly, since JSON.stringify reorders integer-like object keys.
function compareText(a, b) {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function canonical(value) {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object") {
    const fields = Object.keys(value).sort(compareText).map(k => JSON.stringify(k) + ":" + canonical(value[k]));
    return "{" + fields.join(",") + "}";
  }
  check(value === null || ["string", "boolean"].includes(typeof value) || Number.isSafeInteger(value),
    "无法规范化非 JSON 数据");
  return JSON.stringify(value);
}

function digest(value) {
  return createHash("sha256").update(value).digest("hex");
}

function relativePath(value) {
  text(value, "path");
  check(!/^[A-Za-z]:|[\\\0]/.test(value) && value.split("/").every(p => p && p !== "." && p !== ".."),
    "无效的项目相对路径 " + value);
  return value;
}

function rootPath(root) {
  text(root, "项目根目录");
  const base = path.resolve(root);
  check(fs.lstatSync(base).isDirectory(), "项目根目录无效或为符号链接");
  return base;
}

function directory(root, parts, create = false) {
  let dir = rootPath(root);
  for (const part of parts) {
    dir = path.join(dir, part);
    if (create && !fs.lstatSync(dir, {throwIfNoEntry: false})) {
      try { fs.mkdirSync(dir); } catch (err) { if (err.code !== "EEXIST") throw err; }
    }
    check(fs.lstatSync(dir).isDirectory(), "目录无效或为符号链接 " + part);
  }
  return dir;
}

function location(root, name, create = false) {
  const parts = relativePath(name).split("/");
  const file = parts.pop();
  return path.join(directory(root, parts, create), file);
}

function readFile(file) {
  check(fs.lstatSync(file).isFile(), "需要普通文件，不能使用符号链接 " + file);
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    check(fs.fstatSync(fd).isFile(), "需要普通文件 " + file);
    return new TextDecoder("utf-8", {fatal: true, ignoreBOM: true}).decode(fs.readFileSync(fd));
  } finally {
    fs.closeSync(fd);
  }
}

function readSource(root, name) {
  return readFile(location(root, name));
}

function readJson(root, name, optional = false) {
  try {
    return parseDocument(readSource(root, name));
  } catch (error) {
    if (optional && error.code === "ENOENT") return undefined;
    throw new Error(name + " · " + error.message, {cause: error});
  }
}

function listDir(root, name) {
  try {
    return fs.readdirSync(directory(root, relativePath(name).split("/"))).sort(compareText);
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

function save(root, name, value, exclusive) {
  check(name.startsWith(".chartmaker/"), "仅允许写入项目配置目录");
  const target = location(root, name, true);
  const current = fs.lstatSync(target, {throwIfNoEntry: false});
  check(!current || (!exclusive && current.isFile()), "文件已存在或类型无效 " + name);
  const tmp = path.join(path.dirname(target), "." + randomUUID() + ".tmp");
  const fd = fs.openSync(tmp, "wx", 0o600);
  try {
    try {
      fs.writeFileSync(fd, JSON.stringify(value, null, 2) + "\n");
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    // link publishes complete data without ever clobbering an existing record.
    if (exclusive) fs.linkSync(tmp, target);
    else fs.renameSync(tmp, target);
  } finally {
    try { fs.unlinkSync(tmp); } catch (error) { if (error.code !== "ENOENT") throw error; }
  }
}

function createJson(root, name, value) { save(root, name, value, true); }
function writeJson(root, name, value) { save(root, name, value, false); }

// Hold one project lock across the fresh read, binding check and atomic write.
// Never steal a lock by timeout. A terminated writer needs manual inspection.
function withWriteLock(root, fn) {
  const lock = location(root, ".chartmaker/.node-write.lock");
  try { fs.mkdirSync(lock); } catch (error) {
    if (error.code !== "EEXIST") throw error;
    throw new Error("项目写入锁已存在，请检查运行中的写入任务和 .chartmaker/.node-write.lock");
  }
  try { return fn(); } finally { fs.rmdirSync(lock); }
}

module.exports = {
  check, text, id, shape, canonical, digest, compareText, relativePath, rootPath,
  readJson, readFile, readSource, listDir, createJson, writeJson, withWriteLock,
};
