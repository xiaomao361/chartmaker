"use strict";

const {readFile} = require("node:fs/promises");
const {join, resolve} = require("node:path");
const assets = require("./assets.cjs");
const {projectPayload, workspaceJson} = require("./payload.cjs");

const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; " +
  "img-src 'self' data:; font-src 'self'; base-uri 'none'; form-action 'none'; " +
  "object-src 'none'; frame-ancestors 'self'";

async function allowed(callback, req) {
  try { return (await callback(req)) === true; }
  catch { return false; }
}

function send(req, res, status, type, body) {
  if (res.destroyed || res.writableEnded) return true;
  res.statusCode = status;
  // A host may enable CORS globally for unrelated API routes.
  res.removeHeader("Access-Control-Allow-Origin");
  res.removeHeader("Access-Control-Allow-Credentials");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Type", type + "; charset=utf-8");
  res.setHeader("Content-Length", Buffer.byteLength(body));
  res.end(req.method === "HEAD" ? undefined : body);
  return true;
}

function pass(next) {
  if (next) next();
  return false;
}

function createChartmaker(options = {}) {
  if (options.enabled !== true) return async (_req, _res, next) => pass(next);
  const {authorize, developer, loadWorkspace, path = "/rules"} = options;
  if (typeof authorize !== "function") throw new TypeError("authorize must be a request callback");
  if (developer !== undefined && developer !== false && typeof developer !== "function") {
    throw new TypeError("developer must be a separate request callback");
  }
  if (loadWorkspace !== undefined && typeof loadWorkspace !== "function") {
    throw new TypeError("loadWorkspace must be a function");
  }
  if (typeof options.root !== "string" || !options.root.trim() || options.root.includes("\0")) {
    throw new TypeError("root must be a fixed project directory");
  }
  const root = resolve(options.root);
  const prefix = typeof path === "string" ? path.replace(/\/+$/, "") : "";
  if (!/^\/[A-Za-z0-9._~-]+(?:\/[A-Za-z0-9._~-]+)*$/.test(prefix) ||
      prefix.split("/").some(part => part === "." || part === "..")) {
    throw new TypeError("path must be a fixed, non-root URL path");
  }

  const canPreview = async req => Boolean(loadWorkspace && developer) && allowed(developer, req);
  return async function chartmaker(req, res, next) {
    // Match the original bytes under this router. Never decode or normalize
    // path segments, and never pass unknown children on to a static handler.
    const pathname = req.url.split("?", 1)[0];
    if (pathname !== prefix && !pathname.startsWith(prefix + "/") &&
        !pathname.startsWith(prefix + "%") && !pathname.startsWith(prefix + "\\")) return pass(next);
    const route = pathname.slice(prefix.length);
    const deny = () => send(req, res, 404, "application/json", '{"detail":"Not Found"}');
    if (req.method !== "GET" && req.method !== "HEAD") return deny();
    if (!(await allowed(authorize, req))) return deny();

    try {
      if (route === "") {
        res.setHeader("Location", prefix.slice(prefix.lastIndexOf("/") + 1) + "/");
        return send(req, res, 307, "text/plain", "");
      }
      if (route === "/data") {
        const data = await projectPayload(root, await canPreview(req));
        return send(req, res, 200, "application/json", JSON.stringify(data));
      }
      if (route === "/workspace") {
        if (!(await canPreview(req))) return deny();
        const body = workspaceJson(await loadWorkspace(root));
        return send(req, res, 200, "application/json", body);
      }
      const name = route === "/" ? "index.html" : route.slice(1);
      if (route[0] !== "/" || !Object.hasOwn(assets, name) || route === "/index.html") return deny();
      const body = await readFile(join(__dirname, "web", name));
      if (route === "/") {
        res.setHeader("Content-Security-Policy", CSP);
        res.setHeader("Referrer-Policy", "no-referrer");
      }
      return send(req, res, 200, assets[name], body);
    } catch {
      return send(req, res, 503, "application/json", '{"detail":"Chartmaker unavailable"}');
    }
  };
}

function mountChartmaker(app, options = {}) {
  if (options.enabled !== true) return false;
  app.use(createChartmaker(options));
  return true;
}

module.exports = {createChartmaker, mountChartmaker};
